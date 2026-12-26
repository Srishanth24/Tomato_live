import '../setup/assertIsolation.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/config/prisma.js';
import { closeRedis } from '../../src/config/redis.js';
import { dispatchService } from '../../src/services/dispatchService.js';
import { locationService } from '../../src/services/locationService.js';
import { createFixture } from '../setup/fixtures.js';

const app = createApp();
// Use test-only documentation IPs so these requests do not share an evaluator bucket with other suites.
app.set('trust proxy', 1);
const client = request(app);
const authorized = (call, actor) => call.set('Authorization', 'Bearer ' + actor.token);
const payment = (order, actor) => authorized(client.post('/api/demo/orders/' + order + '/payment'), actor);
const provision = (ip) => client.post('/api/demo/session').set('X-Forwarded-For', ip);
const sessions = [];
let regular;

test('demo availability is false and protected actions return 404 unless all assessment flags are enabled', async () => {
  const settings = [env.ENABLE_INTERACTIVE_DEMO, env.ENABLE_EVAL_ACTORS, env.ASSESSMENT_MODE];
  try {
    for (const [interactive, actors, assessment] of [
      [false, true, true],
      [true, false, true],
      [true, true, false]
    ]) {
      env.ENABLE_INTERACTIVE_DEMO = interactive;
      env.ENABLE_EVAL_ACTORS = actors;
      env.ASSESSMENT_MODE = assessment;
      await client
        .get('/api/demo')
        .expect(200, { success: true, data: { enabled: false } })
        .expect('Cache-Control', 'no-store');
      await provision('192.0.2.100').expect(404);
      await client.post('/api/demo/orders/missing/payment').expect(404);
    }
  } finally {
    [env.ENABLE_INTERACTIVE_DEMO, env.ENABLE_EVAL_ACTORS, env.ASSESSMENT_MODE] = settings;
  }
});

test('interactive demo isolates actors, reserves one server-priced order and idempotently records owned payment', async () => {
  const previous = env.ENABLE_INTERACTIVE_DEMO;
  env.ENABLE_INTERACTIVE_DEMO = true;
  try {
    await client
      .get('/api/demo')
      .expect(200, { success: true, data: { enabled: true } })
      .expect('Cache-Control', 'no-store');
    const first = (await provision('192.0.2.101').expect(201).expect('Cache-Control', 'no-store')).body.data;
    const second = (await provision('192.0.2.102').expect(201)).body.data;
    sessions.push(first, second);
    regular = await createFixture();
    const restaurant = first.restaurants[0];
    const customer = first.customers[0];
    const rider = first.riders[0];
    const sameMenu = (await client.get('/api/restaurants/' + restaurant.id + '/menu').expect(200)).body.data;
    assert.ok(
      !(await client.get('/api/restaurants').expect(200)).body.data.some((row) => row.id === restaurant.id)
    );
    const item = sameMenu[0];
    const orderBody = { restaurantId: restaurant.id, items: [{ menuItemId: item.id, quantity: 2 }] };
    const checkout = (actor, body, key = randomUUID()) =>
      authorized(client.post('/api/orders'), actor).set('Idempotency-Key', key).send(body);
    await checkout(regular.customer, orderBody).expect(404);
    await checkout(second.customers[0], orderBody).expect(404);
    await checkout(customer, { restaurantId: regular.restaurant.id, total: 1 }).expect(404);
    await checkout(customer, { restaurantId: restaurant.id, total: 1 }).expect(400);

    const key = randomUUID();
    const results = await Promise.all([checkout(customer, orderBody, key), checkout(customer, orderBody)]);
    const successful = results.find((result) => result.status === 201);
    assert.ok(successful);
    assert.equal(results.find((result) => result.status === 409).body.error.code, 'DEMO_ORDER_LIMIT');
    const order = successful.body.data.id;
    assert.equal(Number(successful.body.data.total), 2 * item.price);
    const winner = await prisma.order.findUniqueOrThrow({ where: { id: order } });
    await checkout(customer, orderBody, winner.idempotencyKey).expect(200);
    assert.equal(await prisma.order.count({ where: { customerId: customer.id } }), 1);

    await client.post('/api/demo/orders/' + order + '/payment').expect(401);
    await payment(order, restaurant).expect(403);
    await payment(order, second.customers[0]).expect(404);
    await payment(order, customer).send({ amount: 1 }).expect(400);
    const regularOrder = await regular.order();
    await payment(regularOrder.id, regular.customer).expect(404);
    const raw = JSON.stringify({
      id: randomUUID(),
      type: 'payment.succeeded',
      data: { order_id: order, amount: 2 * item.price }
    });
    const time = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET)
      .update(time + '.' + raw)
      .digest('hex');
    await client
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', 't=' + time + ',v1=' + signature)
      .send(raw)
      .expect(404);

    const status = (next) =>
      authorized(client.post('/api/orders/' + order + '/status'), restaurant).send({ status: next });
    await status('ACCEPTED').expect(409);
    const paid = await Promise.all([
      payment(order, customer).expect(200),
      payment(order, customer).expect(200)
    ]);
    assert.equal(paid.filter((result) => result.body.data.processed).length, 1);
    assert.equal(paid.filter((result) => result.body.data.duplicate).length, 1);
    assert.equal(await prisma.payment.count({ where: { orderId: order } }), 1);
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: order } })).status, 'PLACED');
    await status('ACCEPTED').expect(200);
    await status('READY').expect(200);

    const profile = await prisma.restaurant.findUniqueOrThrow({ where: { id: restaurant.id } });
    const ping = (actor, offset = 0) =>
      authorized(client.post('/api/riders/' + actor.id + '/location'), actor).send({
        latitude: profile.latitude + offset,
        longitude: profile.longitude
      });
    await ping(second.riders[0]).expect(200);
    await ping({ ...regular.rider, token: regular.riderUser.token }).expect(200);
    await ping(rider, 0.002).expect(200);
    const nextRider = first.riders[1];
    await ping(nextRider, 0.004).expect(200);
    const offer = await dispatchService.offerNext(order);
    assert.equal(offer.riderId, rider.id);
    await authorized(
      client.post('/api/riders/' + second.riders[0].id + '/offers/' + offer.id + '/accept'),
      second.riders[0]
    ).expect(403);
    // Make the fixture overdue without changing the real worker's 30-second TTL.
    await prisma.dispatchOffer.update({
      where: { id: offer.id },
      data: { expiresAt: new Date(Date.now() - 1) }
    });
    await dispatchService.expireOffer(offer.id);
    const replacement = await dispatchService.offerNext(order);
    assert.equal(replacement.riderId, nextRider.id);
    await authorized(
      client.post('/api/riders/' + rider.id + '/offers/' + offer.id + '/accept'),
      rider
    ).expect(409);
    const accept = () =>
      authorized(
        client.post('/api/riders/' + nextRider.id + '/offers/' + replacement.id + '/accept'),
        nextRider
      ).expect(200);
    const acceptances = await Promise.all([accept(), accept()]);
    assert.equal(acceptances.filter((result) => !result.body.data.duplicate).length, 1);
    assert.equal((await prisma.order.findUniqueOrThrow({ where: { id: order } })).riderId, nextRider.id);
  } finally {
    env.ENABLE_INTERACTIVE_DEMO = previous;
  }
});

test('probe applies a separate rate limit to each synthetic customer and excludes ordinary users', async () => {
  const previous = env.ENABLE_INTERACTIVE_DEMO;
  env.ENABLE_INTERACTIVE_DEMO = true;
  const probe = (actor) => authorized(client.get('/api/demo/rate-limit'), actor);
  try {
    await client.get('/api/demo/rate-limit').expect(401);
    await probe(regular.customer).expect(404);
    const customer = sessions[0].customers[0];
    await probe(customer).expect(200);
    await probe(customer).expect(200);
    await probe(customer).expect(429);
    await probe(sessions[1].customers[0]).expect(200);
  } finally {
    env.ENABLE_INTERACTIVE_DEMO = previous;
  }
});

test('demo session provisioning and evaluator actors share the same rate-limit bucket', async () => {
  env.ENABLE_INTERACTIVE_DEMO = true;
  const ip = '192.0.2.103';
  try {
    for (let index = 0; index < env.RATE_LIMIT_EVAL_MAX; index++) {
      await provision(ip).send({ role: 'ADMIN' }).expect(400);
    }
    await client.post('/api/eval/actors').set('X-Forwarded-For', ip).send({}).expect(429);
  } finally {
    env.ENABLE_INTERACTIVE_DEMO = false;
  }
});

after(async () => {
  for (const actors of sessions) {
    const customerId = actors.customers[0].id;
    const riderIds = actors.riders.map(({ id }) => id);
    const restaurantId = actors.restaurants[0].id;
    for (const riderId of riderIds) await locationService.markUnavailable(riderId);
    const ids = {
      in: (await prisma.order.findMany({ where: { customerId }, select: { id: true } })).map(({ id }) => id)
    };
    const where = { orderId: ids };
    await prisma.dispatchOffer.deleteMany({ where });
    await prisma.dispatchOutbox.deleteMany({ where });
    await prisma.orderStatusHistory.deleteMany({ where });
    await prisma.payment.deleteMany({ where });
    await prisma.order.deleteMany({ where: { id: ids } });
    await prisma.menuItem.deleteMany({ where: { restaurantId } });
    const restaurant = await prisma.restaurant.delete({ where: { id: restaurantId } });
    const riders = await prisma.rider.findMany({ where: { id: { in: riderIds } }, select: { userId: true } });
    await prisma.rider.deleteMany({ where: { id: { in: riderIds } } });
    await prisma.user.deleteMany({
      where: { id: { in: [customerId, restaurant.userId, ...riders.map(({ userId }) => userId)] } }
    });
  }
  await regular?.cleanup();
  await closeRedis();
  await prisma.$disconnect();
});
