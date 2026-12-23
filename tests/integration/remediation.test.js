import crypto from 'node:crypto';
import '../setup/assertIsolation.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/config/prisma.js';
import { redis, closeRedis, orderChannel } from '../../src/config/redis.js';
import { createFixture } from '../setup/fixtures.js';
import { locationService } from '../../src/services/locationService.js';
import { dispatchService } from '../../src/services/dispatchService.js';
import { orderStatusService } from '../../src/services/orderStatusService.js';
import { paymentService } from '../../src/services/paymentService.js';
import { startDispatchWorker } from '../../src/workers/dispatchWorker.js';
import { getDispatchQueue, closeDispatchQueue } from '../../src/queues/dispatchQueue.js';
import { trackingService } from '../../src/services/trackingService.js';
import { supportService } from '../../src/services/supportService.js';
import { redisKey } from '../../src/config/redis.js';
import { orderSchema, locationSchema } from '../../src/validators/schemas.js';
import { enqueueRepair } from '../../src/queues/dispatchQueue.js';
import { createActors } from '../../src/controllers/evalController.js';
let f, server;
const app = createApp();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(work, timeout = 10000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { const result = await work(); if (result) return result; await sleep(100); }
  throw new Error('Condition timed out.');
}
before(async () => { f = await createFixture(); server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); });
const restaurant = () => ({ id: f.restaurantUser.id, role: 'RESTAURANT' });
test('pickup requires assignment, delivery and cancellation release capacity, late payment is review-only', async () => {
  const order = await f.order({ status: 'READY' });
  await assert.rejects(orderStatusService.transition(order.id, restaurant(), 'PICKED_UP'), { code: 'RIDER_ASSIGNMENT_REQUIRED' });
  await prisma.order.update({ where: { id: order.id }, data: { riderId: f.rider.id } });
  await orderStatusService.transition(order.id, restaurant(), 'PICKED_UP');
  await orderStatusService.transition(order.id, restaurant(), 'DELIVERED');
  await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
  const privateLocation = await request(app).get('/api/orders/' + order.id).set('Authorization', 'Bearer ' + f.customer.token);
  assert.equal(privateLocation.status, 200);
  assert.equal(privateLocation.body.data.rider.location, null);
  assert.equal(await prisma.order.count({ where: { riderId: f.rider.id, status: { in: ['READY', 'PICKED_UP'] } } }), 0);
  const cancelled = await f.order();
  await orderStatusService.transition(cancelled.id, { id: f.customer.id, role: 'CUSTOMER' }, 'CANCELLED');
  const result = await paymentService.handleEvent({ id: 'late-' + cancelled.id, type: 'payment.succeeded', data: { order_id: cancelled.id, amount: 250 } });
  assert.equal(result.reviewRequired, true); assert.equal(result.refundIssued, false);
  assert.equal((await prisma.order.findUnique({ where: { id: cancelled.id } })).status, 'CANCELLED');
});
test('cancellation racing assignment leaves no active work or capacity reservation', async () => {
  await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
  const order = await f.order({ status: 'READY' });
  const offer = await dispatchService.offerNext(order.id);
  assert.ok(offer);
  await Promise.allSettled([
    dispatchService.acceptOffer(f.rider.id, f.riderUser.id, offer.id),
    orderStatusService.transition(order.id, restaurant(), 'CANCELLED')
  ]);
  const row = await prisma.order.findUnique({ where: { id: order.id } });
  assert.equal(row.status, 'CANCELLED');
  assert.equal(await prisma.dispatchOffer.count({ where: { orderId: order.id, status: 'PENDING' } }), 0);
  assert.equal(await prisma.order.count({ where: { riderId: f.rider.id, status: { in: ['READY', 'PICKED_UP'] } } }), 0);
});
test('shared SSE subscription delivers changing ETA and enforces connection limits with cleanup', async () => {
  await locationService.update(f.rider.id, f.riderUser.id, 17.37, 78.47);
  const order = await f.order({ status: 'READY', riderId: f.rider.id });
  const previous = env.SSE_USER_LIMIT; env.SSE_USER_LIMIT = 2;
  const readers = [];
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const path = '/api/orders/' + order.id + '/track';
    const headers = { Authorization: 'Bearer ' + f.customer.token };
    for (let n = 0; n < 2; n++) {
      const response = await fetch(base + path, { headers, signal: AbortSignal.timeout(15000) });
      assert.equal(response.status, 200); readers.push(response.body.getReader());
    }
    assert.equal(Number((await redis.pubsub('NUMSUB', orderChannel(order.id)))[1]), 1);
    assert.equal((await fetch(base + path, { headers })).status, 429);
    async function read(reader, type) {
      while (true) {
        const { value, done } = await reader.read(); assert.equal(done, false);
        const lines = new TextDecoder().decode(value).split('\n').filter(line => line.startsWith('data: '));
        for (const line of lines) { const event = JSON.parse(line.slice(6)); if (event.type === type) return event; }
      }
    }
    const initial = await read(readers[0], 'order.snapshot');
    await read(readers[1], 'order.snapshot');
    const ping = await request(app).post('/api/riders/' + f.rider.id + '/location').set('Authorization', 'Bearer ' + f.riderUser.token).send({ latitude: 17.38, longitude: 78.48 });
    assert.equal(ping.status, 200);
    const moved = await read(readers[0], 'rider.location'); assert.ok(moved.eta_minutes < initial.eta_minutes);
    const pickup = await request(app).post('/api/orders/' + order.id + '/status').set('Authorization', 'Bearer ' + f.restaurantUser.token).send({ status: 'PICKED_UP' });
    assert.equal(pickup.status, 200);
    const picked = await read(readers[0], 'order.status'); assert.equal(typeof picked.eta_minutes, 'number');
    await orderStatusService.transition(order.id, restaurant(), 'DELIVERED');
    assert.equal((await read(readers[0], 'order.status')).eta_minutes, null);
    await readers[1].cancel();
    await until(() => trackingService.metrics().connections === 1);
    const reconnected = await fetch(base + path, { headers, signal: AbortSignal.timeout(15000) });
    assert.equal(reconnected.status, 200);
    const reader = reconnected.body.getReader(); readers.push(reader);
    const finalSnapshot = await read(reader, 'order.snapshot');
    assert.equal(finalSnapshot.latitude, null); assert.equal(finalSnapshot.eta_minutes, null);
  } finally {
    env.SSE_USER_LIMIT = previous;
    for (const reader of readers) await reader.cancel();
    await until(async () => Number((await redis.pubsub('NUMSUB', orderChannel(order.id)))[1]) === 0);
  }
});
test('bounded no-rider retries repair lost queue state and resume after worker restart', async () => {
  const delay = env.DISPATCH_RETRY_DELAY_MS; env.DISPATCH_RETRY_DELAY_MS = 100;
  await prisma.rider.update({ where: { id: f.rider.id }, data: { isAvailable: false } });
  const order = await f.order({ status: 'READY' });
  let runtime = startDispatchWorker();
  try {
    await sleep(62000);
    const queue = getDispatchQueue();
    const jobs = await queue.getJobs(['completed', 'delayed', 'waiting', 'active', 'failed']);
    assert.ok(jobs.filter(job => job.data.orderId === order.id).length <= 1);
    await runtime.close(); runtime = null;
    // Delete only this isolated test order's queue jobs, simulating lost state.
    for (const job of await getDispatchQueue().getJobs(['completed', 'delayed', 'waiting', 'failed'])) {
      if (job.data.orderId === order.id) await job.remove();
    }
    await prisma.rider.update({ where: { id: f.rider.id }, data: { isAvailable: true } });
    await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
    runtime = startDispatchWorker();
    await until(() => prisma.dispatchOffer.findFirst({ where: { orderId: order.id, status: 'PENDING' } }));
  } finally { if (runtime) await runtime.close(); env.DISPATCH_RETRY_DELAY_MS = delay; }
});
test('payment event identity rejects different order, amount and event type including concurrent reuse', async () => {
  const a = await f.order(), b = await f.order();
  const event = { id: 'integrity-' + a.id, type: 'payment.succeeded', data: { order_id: a.id, amount: 250 } };
  const raced = await Promise.allSettled([
    paymentService.handleEvent(event),
    paymentService.handleEvent({ ...event, data: { order_id: b.id, amount: 250 } })
  ]);
  assert.equal(raced.filter(row => row.status === 'fulfilled').length, 1);
  const stored = await prisma.payment.findUnique({ where: { providerEventId: event.id } });
  const valid = { ...event, data: { order_id: stored.orderId, amount: 250 } };
  assert.equal((await paymentService.handleEvent(valid)).duplicate, true);
  for (const modified of [{ ...valid, type: 'payment.failed' }, { ...valid, data: { ...valid.data, amount: 251 } }]) {
    await assert.rejects(paymentService.handleEvent(modified), { code: 'PAYMENT_EVENT_REUSED' });
  }
});
test('stale rider acceptance rejects and releases its offer reservation', async () => {
  await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
  const order = await f.order({ status: 'READY' });
  const offer = await dispatchService.offerNext(order.id); assert.ok(offer);
  await redis.set(redisKey('rider:last-seen:' + f.rider.id), String(Date.now() - 61000));
  await assert.rejects(dispatchService.acceptOffer(f.rider.id, f.riderUser.id, offer.id), { code: 'RIDER_OFFLINE' });
  assert.equal((await prisma.order.findUnique({ where: { id: order.id } })).riderId, null);
  assert.equal((await prisma.dispatchOffer.findUnique({ where: { id: offer.id } })).status, 'REJECTED');
});
test('validation rejects boolean/null coercion and unsupported GEO latitude, oversize is 413', async () => {
  for (const value of [true, false, null]) {
    assert.equal(orderSchema.safeParse({ restaurantId: 'x', total: value }).success, false);
    assert.equal(locationSchema.safeParse({ latitude: value, longitude: 1 }).success, false);
  }
  assert.equal(locationSchema.safeParse({ latitude: 89, longitude: 0 }).success, false);
  const response = await request(app).post('/api/orders').send({ extra: 'x'.repeat(1048576) });
  assert.equal(response.status, 413); assert.equal(response.body.error.code, 'PAYLOAD_TOO_LARGE');
});
test('payment support fallback can retrieve an explicitly requested old owned order', async () => {
  const old = await f.order({ createdAt: new Date('2020-01-01'), paymentStatus: 'SUCCEEDED' });
  const key = env.OPENAI_API_KEY; env.OPENAI_API_KEY = '';
  try {
    const answer = await supportService.ask(f.customer.id, 'Has my payment succeeded for order ' + old.id + '?');
    assert.match(answer.answer, /Payment status: SUCCEEDED/);
    const foreign = await supportService.ask(f.other.id, 'Payment for order ' + old.id);
    assert.equal(foreign.orderId, null);
  } finally { env.OPENAI_API_KEY = key; }
});
test('offline GEO cleanup removes only entries without live timestamps', async () => {
  await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
  const geo = redisKey('rider:locations'), stale = 'historical-offline-rider';
  await redis.geoadd(geo, 78.48, 17.38, stale);
  let cursor = '0';
  do { cursor = await locationService.cleanupOffline(cursor); } while (cursor !== '0');
  assert.equal((await redis.geopos(geo, stale))[0], null);
  assert.ok((await redis.geopos(geo, f.rider.id))[0]);
});
test('fifty HTTP idempotency retries create one order and fifty payments commit exactly once', async () => {
  const key = 'fifty-' + crypto.randomUUID();
  const attempts = await Promise.all(Array.from({ length: 50 }, () => request(app).post('/api/orders')
    .set('Authorization', 'Bearer ' + f.customer.token).set('Idempotency-Key', key)
    .send({ restaurantId: f.restaurant.id, total: 250 })));
  assert.ok(attempts.every(row => [200, 201].includes(row.status)));
  assert.equal(new Set(attempts.map(row => row.body.data.id)).size, 1);
  const rows = await Promise.all(Array.from({ length: 50 }, () => f.order()));
  const responses = await Promise.all(rows.map(order => {
    const body = { id: 'fifty-pay-' + order.id, type: 'payment.succeeded', data: { order_id: order.id, amount: 250 } };
    const t = Math.floor(Date.now() / 1000);
    const signature = crypto.createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET).update(t + '.' + JSON.stringify(body)).digest('hex');
    return request(app).post('/api/payments/webhook').set('X-Signature', 't=' + t + ',v1=' + signature).send(body);
  }));
  assert.ok(responses.every(row => row.status === 200));
  assert.equal(await prisma.payment.count({ where: { orderId: { in: rows.map(row => row.id) } } }), 50);
});
test('retained exhausted repair job can be retried without duplicating its identity', async () => {
  await locationService.update(f.rider.id, f.riderUser.id, 17.38, 78.48);
  const order = await f.order({ status: 'READY' });
  const queue = getDispatchQueue();
  const job = await queue.add('dispatch-order', { orderId: order.id }, { jobId: 'repair-' + order.id, attempts: 1 });
  const original = dispatchService.offerNext;
  dispatchService.offerNext = async function(id) {
    if (id === order.id) throw new Error('Injected exhausted dispatch failure');
    return original.call(this, id);
  };
  const runtime = startDispatchWorker();
  try {
    await until(async () => await job.getState() === 'failed');
    dispatchService.offerNext = original;
    await enqueueRepair(order.id);
    await until(() => prisma.dispatchOffer.findFirst({ where: { orderId: order.id, status: 'PENDING' } }));
    assert.equal(await prisma.dispatchOffer.count({ where: { orderId: order.id } }), 1);
  } finally { dispatchService.offerNext = original; await runtime.close(); }
});
test('owned order pagination remains bounded and pages do not overlap', async () => {
  const token = 'Bearer ' + f.customer.token;
  const first = await request(app).get('/api/orders?limit=2').set('Authorization', token);
  assert.equal(first.status, 200); assert.equal(first.body.data.length, 2);
  const second = await request(app).get('/api/orders').query({ limit: 2, cursor: first.body.data.at(-1).id }).set('Authorization', token);
  assert.equal(second.status, 200);
  assert.ok(second.body.data.every(row => !first.body.data.some(prior => prior.id === row.id)));
  assert.ok(second.body.data.every(row => row.customerId === f.customer.id));
  assert.equal((await request(app).get('/api/orders?limit=101').set('Authorization', token)).status, 400);
});
test('evaluation actor generation near the GEO boundary clamps latitude and wraps longitude', async () => {
  let actors;
  await createActors({ body: { riders: 1, restaurants: 4, customers: 1, rider_capacity: 2, near: { lat: 85.05112878, lng: 180 } } },
    { status() { return this; }, json(value) { actors = value; } });
  const restaurantIds = actors.restaurants.map(row => row.id), riderIds = actors.riders.map(row => row.id);
  const restaurants = await prisma.restaurant.findMany({ where: { id: { in: restaurantIds } } });
  const riders = await prisma.rider.findMany({ where: { id: { in: riderIds } } });
  const userIds = [...restaurants, ...riders].map(row => row.userId).concat(actors.customers.map(row => row.id));
  try {
    assert.ok(restaurants.every(row => row.latitude <= 85.05112878 && row.latitude >= -85.05112878));
    assert.ok(restaurants.every(row => row.longitude >= -180 && row.longitude <= 180));
  } finally {
    await prisma.restaurant.deleteMany({ where: { id: { in: restaurantIds } } });
    await prisma.rider.deleteMany({ where: { id: { in: riderIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  }
});
after(async () => {
  await trackingService.closeAll();
  await new Promise(resolve => server.close(resolve));
  await f.cleanup(); await closeDispatchQueue(); await closeRedis(); await prisma.$disconnect();
});

