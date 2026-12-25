import '../setup/assertIsolation.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/config/prisma.js';
import { closeRedis } from '../../src/config/redis.js';
import { closeDispatchQueue } from '../../src/queues/dispatchQueue.js';
import { dispatchService } from '../../src/services/dispatchService.js';
import { authService } from '../../src/services/authService.js';
import { locationService } from '../../src/services/locationService.js';
import { createFixture } from '../setup/fixtures.js';
import { startDispatchWorker } from '../../src/workers/dispatchWorker.js';

const app = createApp();
const token = (user) => 'Bearer ' + user.token;
const getOrder = (id) => prisma.order.findUnique({ where: { id } });
const due = (id) =>
  prisma.order.update({ where: { id }, data: { dispatchNextAt: new Date(Date.now() - 1) } });
let f, foreign;
async function until(work, timeout) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await work();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Expected dispatch state did not appear');
}
before(async () => {
  f = await createFixture();
  foreign = await createFixture();
});

test('paid preparation estimates are owned and create no offer until the READY transition', async () => {
  const order = await f.order({ paymentStatus: 'SUCCEEDED' });
  const route = `/api/orders/${order.id}`;
  const apply = (user) =>
    request(app)
      .put(route + '/preparation')
      .set('Authorization', token(user))
      .send({ preparationMinutes: 25 });
  const accepted = await request(app)
    .post(route + '/status')
    .set('Authorization', token(f.restaurantUser))
    .send({ status: 'ACCEPTED', preparationMinutes: 12 });
  assert.equal(accepted.status, 200);
  assert.ok(Date.parse(accepted.body.data.estimatedReadyAt) > Date.now() + 11 * 60_000);
  assert.equal(await dispatchService.offerNext(order.id), null);
  assert.equal((await apply(foreign.restaurantUser)).status, 403);
  assert.equal((await apply(f.restaurantUser)).status, 200);
  assert.equal(await prisma.dispatchOutbox.count({ where: { orderId: order.id } }), 0);
  const tracked = await request(app).get(route).set('Authorization', token(f.customer));
  assert.ok(tracked.body.data.etaMinutes >= 25);
});

test('no-rider rounds survive repeated jobs and earlier rejects can be offered again after cooldown', async () => {
  const order = await f.order({ status: 'READY', paymentStatus: 'SUCCEEDED' });
  await locationService.markUnavailable(f.rider.id);
  await Promise.all(Array.from({ length: 5 }, () => dispatchService.offerNext(order.id)));
  assert.equal((await getOrder(order.id)).dispatchRound, 1);
  assert.equal((await getOrder(order.id)).dispatchRoundsUsed, 0);
  await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
  assert.equal(await dispatchService.offerNext(order.id), null);
  await due(order.id);
  const first = await dispatchService.offerNext(order.id);
  assert.equal(first.round, 1);
  await dispatchService.rejectOffer(f.rider.id, f.riderUser.id, first.id);
  assert.equal(await dispatchService.offerNext(order.id), null);
  await due(order.id);
  const next = await Promise.all(Array.from({ length: 5 }, () => dispatchService.offerNext(order.id)));
  const latest = next.find(Boolean);
  assert.notEqual(first.id, latest.id);
  assert.equal(latest.riderId, first.riderId);
  assert.equal(latest.round, 2);
  assert.equal(await prisma.dispatchOffer.count({ where: { orderId: order.id, status: 'PENDING' } }), 1);
  await request(app)
    .post(`/api/orders/${order.id}/status`)
    .set('Authorization', token(f.restaurantUser))
    .send({ status: 'CANCELLED' })
    .expect(200);
  assert.equal(await dispatchService.offerNext(order.id), null);
  assert.equal(await prisma.dispatchOffer.count({ where: { orderId: order.id, status: 'PENDING' } }), 0);
});

test('exhaustion keeps the order paid and an operator can authorize a single retry', async () => {
  const previous = env.DISPATCH_MAX_ROUNDS;
  env.DISPATCH_MAX_ROUNDS = 2;
  const operator = await prisma.user.create({
    data: { name: 'Dispatcher', email: randomUUID() + '@example.test', passwordHash: 'unused', role: 'ADMIN' }
  });
  try {
    const order = await f.order({ status: 'READY', paymentStatus: 'SUCCEEDED' });
    await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
    const first = await dispatchService.offerNext(order.id);
    await dispatchService.rejectOffer(f.rider.id, f.riderUser.id, first.id);
    await Promise.all(Array.from({ length: 5 }, () => dispatchService.offerNext(order.id)));
    const next = await getOrder(order.id);
    assert.equal(next.dispatchRoundsUsed, 1);
    assert.equal(next.dispatchRound, 2);
    assert.ok(next.dispatchNextAt > new Date());
    await due(order.id);
    const second = await dispatchService.offerNext(order.id);
    assert.equal(second.round, 2);
    await prisma.dispatchOffer.update({
      where: { id: second.id },
      data: { expiresAt: new Date(Date.now() - 1) }
    });
    await dispatchService.expireOffer(second.id);
    await Promise.all(Array.from({ length: 5 }, () => dispatchService.offerNext(order.id)));
    const exhausted = await getOrder(order.id);
    assert.equal(exhausted.dispatchExhaustionReason, 'ROUND_CANDIDATES_EXHAUSTED');
    assert.equal(exhausted.dispatchRoundsUsed, 2);
    assert.ok(exhausted.dispatchExhaustedAt);
    assert.equal(exhausted.status, 'READY');
    assert.equal(exhausted.paymentStatus, 'SUCCEEDED');
    await request(app)
      .post(`/api/admin/orders/${order.id}/retry-dispatch`)
      .set('Authorization', token(f.customer))
      .expect(403);
    const retry = () =>
      request(app)
        .post(`/api/admin/orders/${order.id}/retry-dispatch`)
        .set('Authorization', token({ token: authService.createAccessToken(operator) }));
    const replies = await Promise.all([retry(), retry()]);
    assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409]);
    assert.equal((await getOrder(order.id)).dispatchExhaustedAt, null);
    await request(app)
      .post(`/api/orders/${order.id}/status`)
      .set('Authorization', token(f.restaurantUser))
      .send({ status: 'CANCELLED' })
      .expect(200);
  } finally {
    env.DISPATCH_MAX_ROUNDS = previous;
    await prisma.user.delete({ where: { id: operator.id } });
  }
});

test('a fresh ping from an unavailable rider does not bypass the retry cooldown', async () => {
  await prisma.rider.update({ where: { id: f.rider.id }, data: { isAvailable: false } });
  const order = await f.order({ status: 'READY', paymentStatus: 'SUCCEEDED' });
  try {
    await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
    assert.equal(await dispatchService.offerNext(order.id), null);
    assert.ok((await getOrder(order.id)).dispatchNextAt > new Date());
    await Promise.all(Array.from({ length: 5 }, () => dispatchService.offerNext(order.id)));
    assert.equal((await getOrder(order.id)).dispatchRoundsUsed, 0);
    await request(app)
      .post(`/api/orders/${order.id}/status`)
      .set('Authorization', token(f.restaurantUser))
      .send({ status: 'CANCELLED' })
      .expect(200);
  } finally {
    await prisma.rider.update({ where: { id: f.rider.id }, data: { isAvailable: true } });
  }
});

test('delivery wakes due repair before the normal polling interval and frees capacity', async () => {
  const previous = env.DISPATCH_RETRY_DELAY_MS;
  env.DISPATCH_RETRY_DELAY_MS = 60_000;
  await prisma.rider.update({ where: { id: f.rider.id }, data: { capacity: 1 } });
  const assigned = await f.order({ status: 'PICKED_UP', paymentStatus: 'SUCCEEDED', riderId: f.rider.id });
  const queued = await f.order({ status: 'READY', paymentStatus: 'SUCCEEDED' });
  await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
  const runtime = startDispatchWorker();
  try {
    await until(async () => (await getOrder(queued.id)).dispatchNextAt, 8000);
    assert.equal((await getOrder(queued.id)).dispatchRoundsUsed, 0);
    await request(app)
      .post(`/api/orders/${assigned.id}/status`)
      .set('Authorization', token(f.restaurantUser))
      .send({ status: 'DELIVERED' })
      .expect(200);
    const next = await until(
      () => prisma.dispatchOffer.findFirst({ where: { orderId: queued.id, status: 'PENDING' } }),
      8000
    );
    assert.equal(next.riderId, f.rider.id);
    await dispatchService.rejectOffer(f.rider.id, f.riderUser.id, next.id);
    await request(app)
      .post(`/api/orders/${queued.id}/status`)
      .set('Authorization', token(f.restaurantUser))
      .send({ status: 'CANCELLED' })
      .expect(200);
  } finally {
    await runtime.close();
    env.DISPATCH_RETRY_DELAY_MS = previous;
  }
});

test('more full-fleet scans than the round limit preserve dispatchability and assign only once after release', async () => {
  const previous = env.DISPATCH_MAX_ROUNDS;
  env.DISPATCH_MAX_ROUNDS = 2;
  await prisma.rider.update({ where: { id: f.rider.id }, data: { capacity: 1 } });
  const busy = await f.order({ status: 'PICKED_UP', paymentStatus: 'SUCCEEDED', riderId: f.rider.id });
  const queued = await f.order({ status: 'READY', paymentStatus: 'SUCCEEDED' });
  try {
    await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
    for (let cycle = 0; cycle < env.DISPATCH_MAX_ROUNDS + 2; cycle++) {
      await due(queued.id);
      const attempts = await Promise.all(
        Array.from({ length: 4 }, () => dispatchService.offerNext(queued.id))
      );
      assert.ok(attempts.every((result) => result === null));
      const state = await getOrder(queued.id);
      assert.equal(state.dispatchRound, 1);
      assert.equal(state.dispatchRoundsUsed, 0);
      assert.equal(state.dispatchExhaustedAt, null);
      assert.ok(state.dispatchNextAt > new Date());
    }
    assert.equal(await prisma.dispatchOffer.count({ where: { orderId: queued.id } }), 0);
    await request(app)
      .post(`/api/orders/${busy.id}/status`)
      .set('Authorization', token(f.restaurantUser))
      .send({ status: 'DELIVERED' })
      .expect(200);
    await due(queued.id);
    const offers = await Promise.all(Array.from({ length: 4 }, () => dispatchService.offerNext(queued.id)));
    const offer = offers.find(Boolean);
    const accepts = await Promise.all(
      Array.from({ length: 4 }, () => dispatchService.acceptOffer(f.rider.id, f.riderUser.id, offer.id))
    );
    assert.equal(accepts.filter((result) => !result.duplicate).length, 1);
    assert.equal(await prisma.dispatchOffer.count({ where: { orderId: queued.id, status: 'ACCEPTED' } }), 1);
    assert.equal(
      await prisma.order.count({ where: { riderId: f.rider.id, status: { in: ['READY', 'PICKED_UP'] } } }),
      1
    );
    await request(app)
      .post(`/api/orders/${queued.id}/status`)
      .set('Authorization', token(f.restaurantUser))
      .send({ status: 'CANCELLED' })
      .expect(200);
  } finally {
    env.DISPATCH_MAX_ROUNDS = previous;
  }
});

test('a rider becoming full after preselection does not close a round with earlier rejections', async () => {
  const busy = await f.order({ status: 'PICKED_UP', paymentStatus: 'SUCCEEDED' });
  const queued = await f.order({ status: 'READY', paymentStatus: 'SUCCEEDED' });
  await prisma.dispatchOffer.create({
    data: {
      orderId: queued.id,
      riderId: foreign.rider.id,
      status: 'REJECTED',
      expiresAt: new Date()
    }
  });
  await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
  let attempt;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Rider" WHERE "id" = ${f.rider.id} FOR UPDATE`;
    const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
    attempt = dispatchService.offerNext(queued.id);
    await until(async () => {
      const [row] =
        await prisma.$queryRaw`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${pid} = ANY(pg_blocking_pids(pid))) AS blocked`;
      return row.blocked;
    }, 3000);
    await tx.order.update({ where: { id: busy.id }, data: { riderId: f.rider.id } });
  });
  assert.equal(await attempt, null);
  const state = await getOrder(queued.id);
  assert.equal(state.dispatchRoundsUsed, 0);
  assert.equal(state.dispatchRound, 1);
  assert.equal(state.dispatchExhaustedAt, null);
  assert.equal(await prisma.dispatchOffer.count({ where: { orderId: queued.id } }), 1);
});

after(async () => {
  await f?.cleanup();
  await foreign?.cleanup();
  await closeDispatchQueue();
  await closeRedis();
  await prisma.$disconnect();
});
