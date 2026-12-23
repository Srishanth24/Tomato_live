import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import 'dotenv/config';
import '../setup/assertIsolation.js';

process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@localhost:5432/tomato_live?schema=public';
process.env.JWT_SECRET ??= 'test_secret_value_longer_than_32_characters';
process.env.JWT_EXPIRES_IN ??= '15m';
process.env.PAYMENT_WEBHOOK_SECRET ??= 'whsec_aiopen_r2_test';
process.env.OPENAI_API_KEY = '';
process.env.ENABLE_EVAL_ACTORS = 'true';
process.env.NODE_ENV = 'test';
const { createApp } = await import('../../src/app.js');
const { prisma } = await import('../../src/config/prisma.js');
const { redis, redisKey, closeRedis } = await import('../../src/config/redis.js');
const { getDispatchQueue, closeDispatchQueue } = await import('../../src/queues/dispatchQueue.js');
const { dispatchService } = await import('../../src/services/dispatchService.js');
const { locationService } = await import('../../src/services/locationService.js');
const { startDispatchWorker } = await import('../../src/workers/dispatchWorker.js');
const { default: request } = await import('supertest');

const app = createApp();
const suffix = crypto.randomUUID();
const email = `tomato-${suffix}@example.test`;
const restaurantEmail = `restaurant-${suffix}@example.test`;
const otherRestaurantEmail = `other-${suffix}@example.test`;
const riderEmail = `rider-${suffix}@example.test`;
const riderBEmail = `rider-b-${suffix}@example.test`;
const riderCEmail = `rider-c-${suffix}@example.test`;
const otherCustomerEmail = `customer-other-${suffix}@example.test`;
const key = n => `${suffix}-${n}`;
const signature = (timestamp, raw) => `t=${timestamp},v1=${crypto.createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET).update(`${timestamp}.${raw}`).digest('hex')}`;
let customer;
let restaurantUser;
let otherRestaurantUser;
let riderUser;
let riderBUser;
let riderCUser;
let otherCustomer;
const evaluationUsers = [];
const evaluationRiders = [];
const evaluationRestaurants = [];
let restaurant;
let otherRestaurant;
let rider;
let riderB;
let riderC;
let customerToken;
let restaurantToken;
let otherRestaurantToken;
let riderToken;
let riderBToken;
let riderCToken;
let otherCustomerToken;
let registeredUserId;
const createdOrderIds = [];

async function makeOrder(idemKey, restaurantId = restaurant.id) {
  const response = await request(app).post('/api/orders').set('Authorization', `Bearer ${customerToken}`).set('Idempotency-Key', idemKey).send({ restaurantId, total: 250 });
  if (response.body?.data?.id) createdOrderIds.push(response.body.data.id);
  return response;
}

async function makeReadyOrder(idemKey) {
  const created = await makeOrder(idemKey);
  assert.equal(created.status, 201);
  await prisma.order.update({ where: { id: created.body.data.id }, data: { status: 'READY' } });
  return created.body.data.id;
}

async function makeOffer(orderId, riderId, expiresAt = new Date(Date.now() + 30_000)) {
  return prisma.dispatchOffer.create({ data: { orderId, riderId, expiresAt } });
}

async function sendEvent(event, timestamp = Math.floor(Date.now() / 1000), raw = JSON.stringify(event), signatureValue = signature(timestamp, raw)) {
  return request(app).post('/api/payments/webhook').set('Content-Type', 'application/json').set('X-Signature', signatureValue).send(raw);
}

beforeEach(async () => {
  // Each case uses the same riders. Release reservations and assignments
  // belonging to earlier cases so their capacity cannot affect this case.
  if (!createdOrderIds.length) return;
  await prisma.dispatchOffer.updateMany({ where: { orderId: { in: createdOrderIds }, status: 'PENDING' }, data: { status: 'EXPIRED', respondedAt: new Date() } });
  await prisma.order.updateMany({ where: { id: { in: createdOrderIds }, riderId: { not: null } }, data: { riderId: null } });
});

before(async () => {
  // Fail loudly if the configured PostgreSQL database is missing or unreachable.
  await prisma.$connect();
  let redisTimeout;
  try {
    await Promise.race([redis.ping(), new Promise((_, reject) => { redisTimeout = setTimeout(() => reject(new Error('Redis health check timed out')), 3000); })]);
  } catch (error) {
    redis.disconnect();
    throw error;
  } finally { clearTimeout(redisTimeout); }
  customer = await prisma.user.create({ data: { name: 'Test customer', email, passwordHash: await bcrypt.hash('password123', 4), role: 'CUSTOMER' } });
  restaurantUser = await prisma.user.create({ data: { name: 'Test restaurant', email: restaurantEmail, passwordHash: await bcrypt.hash('password123', 4), role: 'RESTAURANT' } });
  otherRestaurantUser = await prisma.user.create({ data: { name: 'Other restaurant', email: otherRestaurantEmail, passwordHash: await bcrypt.hash('password123', 4), role: 'RESTAURANT' } });
  riderUser = await prisma.user.create({ data: { name: 'Test rider', email: riderEmail, passwordHash: await bcrypt.hash('password123', 4), role: 'RIDER' } });
  riderBUser = await prisma.user.create({ data: { name: 'Test rider B', email: riderBEmail, passwordHash: await bcrypt.hash('password123', 4), role: 'RIDER' } });
  riderCUser = await prisma.user.create({ data: { name: 'Test rider C', email: riderCEmail, passwordHash: await bcrypt.hash('password123', 4), role: 'RIDER' } });
  otherCustomer = await prisma.user.create({ data: { name: 'Other customer', email: otherCustomerEmail, passwordHash: await bcrypt.hash('password123', 4), role: 'CUSTOMER' } });
  restaurant = await prisma.restaurant.create({ data: { userId: restaurantUser.id, name: 'Test Kitchen', latitude: 1, longitude: 1 } });
  otherRestaurant = await prisma.restaurant.create({ data: { userId: otherRestaurantUser.id, name: 'Other Kitchen', latitude: 2, longitude: 2 } });
  rider = await prisma.rider.create({ data: { userId: riderUser.id, isAvailable: true, capacity: 1 } });
  riderB = await prisma.rider.create({ data: { userId: riderBUser.id, isAvailable: true, capacity: 2 } });
  riderC = await prisma.rider.create({ data: { userId: riderCUser.id, isAvailable: true, capacity: 1 } });
  const loginCustomer = await request(app).post('/api/auth/login').send({ email, password: 'password123' });
  assert.equal(loginCustomer.status, 200);
  customerToken = loginCustomer.body.data.accessToken;
  restaurantToken = jwt.sign({ role: 'RESTAURANT' }, process.env.JWT_SECRET, { subject: restaurantUser.id, issuer: 'tomato-live', algorithm: 'HS256', expiresIn: '15m' });
  otherRestaurantToken = jwt.sign({ role: 'RESTAURANT' }, process.env.JWT_SECRET, { subject: otherRestaurantUser.id, issuer: 'tomato-live', algorithm: 'HS256', expiresIn: '15m' });
  riderToken = jwt.sign({ role: 'RIDER' }, process.env.JWT_SECRET, { subject: riderUser.id, issuer: 'tomato-live', algorithm: 'HS256', expiresIn: '15m' });
  riderBToken = jwt.sign({ role: 'RIDER' }, process.env.JWT_SECRET, { subject: riderBUser.id, issuer: 'tomato-live', algorithm: 'HS256', expiresIn: '15m' });
  riderCToken = jwt.sign({ role: 'RIDER' }, process.env.JWT_SECRET, { subject: riderCUser.id, issuer: 'tomato-live', algorithm: 'HS256', expiresIn: '15m' });
  otherCustomerToken = jwt.sign({ role: 'CUSTOMER' }, process.env.JWT_SECRET, { subject: otherCustomer.id, issuer: 'tomato-live', algorithm: 'HS256', expiresIn: '15m' });
  await locationService.update(rider.id, riderUser.id, 1.0001, 1.0001);
  await locationService.update(riderB.id, riderBUser.id, 1.0002, 1.0002);
  await locationService.update(riderC.id, riderCUser.id, 1.0003, 1.0003);
});

after(async () => {
  if (createdOrderIds.length && redis.status === 'ready') {
    const offers = await prisma.dispatchOffer.findMany({ where: { orderId: { in: createdOrderIds } }, select: { id: true } });
    const queue = getDispatchQueue();
    const jobs = await queue.getJobs(['waiting', 'delayed', 'active', 'completed', 'failed']);
    const offerIds = new Set(offers.map(offer => offer.id));
    for (const job of jobs) if (job.data.orderId && createdOrderIds.includes(job.data.orderId) || offerIds.has(job.data.offerId)) await job.remove().catch(() => {});
  }
  if (createdOrderIds.length) {
    await prisma.dispatchOffer.deleteMany({ where: { orderId: { in: createdOrderIds } } });
    await prisma.dispatchOutbox.deleteMany({ where: { orderId: { in: createdOrderIds } } });
    await prisma.orderStatusHistory.deleteMany({ where: { orderId: { in: createdOrderIds } } });
    await prisma.payment.deleteMany({ where: { orderId: { in: createdOrderIds } } });
    await prisma.order.deleteMany({ where: { id: { in: createdOrderIds } } });
  }
  for (const row of [rider, riderB, riderC]) if (row) {
    await locationService.markUnavailable(row.id).catch(() => {});
    await prisma.rider.delete({ where: { id: row.id } });
  }
  if (evaluationRiders.length) await prisma.rider.deleteMany({ where: { id: { in: evaluationRiders } } });
  if (evaluationRestaurants.length) await prisma.restaurant.deleteMany({ where: { id: { in: evaluationRestaurants } } });
  for (const row of [restaurant, otherRestaurant]) if (row) await prisma.restaurant.delete({ where: { id: row.id } });
  for (const row of [customer, restaurantUser, otherRestaurantUser, riderUser, riderBUser, riderCUser, otherCustomer]) if (row) await prisma.user.delete({ where: { id: row.id } });
  if (registeredUserId) await prisma.user.delete({ where: { id: registeredUserId } });
  if (evaluationUsers.length) await prisma.user.deleteMany({ where: { id: { in: evaluationUsers } } });
  await prisma.$disconnect();
  await closeDispatchQueue().catch(() => {});
  await closeRedis().catch(() => {});
});

test('health and Swagger documentation are served', async () => {
  assert.equal((await request(app).get('/health')).status, 200);
  assert.equal((await request(app).get('/health/ready')).body.data.database, 'connected');
  const docs = await request(app).get('/docs/openapi.json');
  assert.equal(docs.status, 200);
  assert.ok(docs.body.paths['/orders']);
});

test('registration, login, incorrect password, missing JWT and role authorization', async () => {
  const registerEmail = `registered-${suffix}@example.test`;
  const registered = await request(app).post('/api/auth/register').send({ name: 'Registered', email: registerEmail, password: 'password123' });
  assert.equal(registered.status, 201);
  registeredUserId = registered.body.data.id;
  assert.equal(registered.body.data.role, 'CUSTOMER');
  const login = await request(app).post('/api/auth/login').send({ email: registerEmail, password: 'password123' });
  assert.equal(login.status, 200);
  assert.equal((await request(app).post('/api/auth/login').send({ email: registerEmail, password: 'wrong-password' })).status, 401);
  assert.equal((await request(app).post('/api/orders').send({ restaurantId: restaurant.id, total: 2 })).status, 401);
  const riderToken = jwt.sign({ role: 'RIDER' }, process.env.JWT_SECRET, { subject: 'rider-fixture', issuer: 'tomato-live', algorithm: 'HS256', expiresIn: '15m' });
  assert.equal((await request(app).get('/api/orders').set('Authorization', `Bearer ${riderToken}`)).status, 403);
  const orderToken = jwt.sign({ role: 'CUSTOMER' }, process.env.JWT_SECRET, { subject: customer.id, issuer: 'tomato-live', algorithm: 'HS256', expiresIn: '15m' });
  assert.equal((await request(app).get('/api/orders').set('Authorization', `Bearer ${orderToken}`)).status, 200);
});

test('enabled evaluation actor hook returns the exact shape and usable role tokens', async () => {
  const response = await request(app).post('/api/eval/actors').send({ riders: 2, restaurants: 1, customers: 1, near: { lat: 17.385, lng: 78.4867 }, rider_capacity: 2 });
  assert.equal(response.status, 201);
  assert.deepEqual(Object.keys(response.body).sort(), ['customers', 'restaurants', 'riders']);
  assert.equal(response.body.riders[0].capacity, 2);
  assert.equal(jwt.verify(response.body.riders[0].token, process.env.JWT_SECRET, { issuer: 'tomato-live' }).role, 'RIDER');
  assert.equal(jwt.verify(response.body.restaurants[0].token, process.env.JWT_SECRET, { issuer: 'tomato-live' }).role, 'RESTAURANT');
  assert.equal(jwt.verify(response.body.customers[0].token, process.env.JWT_SECRET, { issuer: 'tomato-live' }).role, 'CUSTOMER');
  evaluationRiders.push(...response.body.riders.map(actor => actor.id));
  evaluationRestaurants.push(...response.body.restaurants.map(actor => actor.id));
  evaluationUsers.push(...response.body.riders.map(actor => jwt.verify(actor.token, process.env.JWT_SECRET).sub), ...response.body.restaurants.map(actor => jwt.verify(actor.token, process.env.JWT_SECRET).sub), ...response.body.customers.map(actor => jwt.verify(actor.token, process.env.JWT_SECRET).sub));
  const rider = response.body.riders[0];
  const usable = await request(app).post(`/api/riders/${rider.id}/location`).set('Authorization', `Bearer ${rider.token}`).send({ latitude: 17.385, longitude: 78.4867 });
  assert.equal(usable.status, 200);
});

test('order details and support answers use only the authenticated customer data', async () => {
  const order = await makeOrder(key('support'));
  const details = await request(app).get(`/api/orders/${order.body.data.id}`).set('Authorization', `Bearer ${customerToken}`);
  assert.equal(details.status, 200);
  assert.equal(details.body.data.status, 'PLACED');
  assert.equal(details.body.data.rider, null);
  const foreign = await request(app).get(`/api/orders/${order.body.data.id}`).set('Authorization', `Bearer ${otherCustomerToken}`);
  assert.equal(foreign.status, 403);
  const answer = await request(app).post('/api/support/ask').set('Authorization', `Bearer ${customerToken}`).send({ question: 'Where is my order?' });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.data.provider, 'grounded_fallback');
  assert.match(answer.body.data.answer, /PLACED/);
  assert.match(answer.body.data.answer, /awaiting dispatch/);
  assert.match(answer.body.data.answer, /ETA is unavailable/);
});

test('order create, idempotent retry, changed-payload conflict and missing key', async () => {
  const created = await makeOrder(key('same'));
  assert.equal(created.status, 201);
  assert.equal(created.body.data.status, 'PLACED');
  assert.equal(created.body.data.total, 250);
  const retry = await makeOrder(key('same'));
  assert.equal(retry.status, 200);
  assert.equal(retry.body.data.id, created.body.data.id);
  const changed = await request(app).post('/api/orders').set('Authorization', `Bearer ${customerToken}`).set('Idempotency-Key', key('same')).send({ restaurantId: otherRestaurant.id, total: 250 });
  assert.equal(changed.status, 409);
  const concurrentKey = key('concurrent');
  const simultaneous = await Promise.all([
    request(app).post('/api/orders').set('Authorization', `Bearer ${customerToken}`).set('Idempotency-Key', concurrentKey).send({ restaurantId: restaurant.id, total: 250 }),
    request(app).post('/api/orders').set('Authorization', `Bearer ${customerToken}`).set('Idempotency-Key', concurrentKey).send({ restaurantId: restaurant.id, total: 250 })
  ]);
  assert.ok(simultaneous.every(response => [200, 201].includes(response.status)));
  assert.equal(simultaneous[0].body.data.id, simultaneous[1].body.data.id);
  createdOrderIds.push(simultaneous[0].body.data.id);
  const missing = await request(app).post('/api/orders').set('Authorization', `Bearer ${customerToken}`).send({ restaurantId: restaurant.id, total: 250 });
  assert.equal(missing.status, 400);
});

test('ownership and state machine reject cross-restaurant updates and unpaid acceptance', async () => {
  const created = await makeOrder(key('state'));
  const id = created.body.data.id;
  const unauthorized = await request(app).post(`/api/orders/${id}/status`).set('Authorization', `Bearer ${otherRestaurantToken}`).send({ status: 'ACCEPTED' });
  assert.equal(unauthorized.status, 403);
  const unpaid = await request(app).post(`/api/orders/${id}/status`).set('Authorization', `Bearer ${restaurantToken}`).send({ status: 'ACCEPTED' });
  assert.equal(unpaid.status, 409);
  const illegal = await request(app).post(`/api/orders/${id}/status`).set('Authorization', `Bearer ${restaurantToken}`).send({ status: 'DELIVERED' });
  assert.equal(illegal.status, 409);
});

test('location updates validate coordinates, remain rider-owned, and never turn an unavailable rider available', async () => {
  const invalid = await request(app).post(`/api/riders/${rider.id}/location`).set('Authorization', `Bearer ${riderToken}`).send({ latitude: 91, longitude: 1 });
  assert.equal(invalid.status, 400);
  const foreign = await request(app).post(`/api/riders/${rider.id}/location`).set('Authorization', `Bearer ${riderBToken}`).send({ latitude: 1, longitude: 1 });
  assert.equal(foreign.status, 403);
  assert.equal((await request(app).put(`/api/riders/${rider.id}/availability`).set('Authorization', `Bearer ${riderToken}`).send({ isAvailable: false })).status, 200);
  const ping = await request(app).post(`/api/riders/${rider.id}/location`).set('Authorization', `Bearer ${riderToken}`).send({ latitude: 1.001, longitude: 1.001 });
  assert.equal(ping.status, 200);
  assert.equal((await prisma.rider.findUnique({ where: { id: rider.id } })).isAvailable, false);
  assert.equal(await redis.get(redisKey(`rider:last-seen:${rider.id}`)) !== null, true);
  await request(app).put(`/api/riders/${rider.id}/availability`).set('Authorization', `Bearer ${riderToken}`).send({ isAvailable: true });
});

test('offline riders are excluded and GEO ranking creates one nearest-rider offer', async () => {
  await locationService.update(rider.id, riderUser.id, 1.0001, 1.0001);
  await locationService.update(riderB.id, riderBUser.id, 1.0002, 1.0002);
  await redis.set(redisKey(`rider:last-seen:${riderC.id}`), String(Date.now() - 61_000), 'PX', 300_000);
  const nearby = await locationService.nearby(restaurant.latitude, restaurant.longitude, 8);
  assert.ok(!nearby.some(candidate => candidate.riderId === riderC.id));
  await locationService.update(riderC.id, riderCUser.id, 1.0003, 1.0003);
  const orderId = await makeReadyOrder(key('nearest'));
  const dispatches = await Promise.all([dispatchService.offerNext(orderId), dispatchService.offerNext(orderId)]);
  assert.ok(dispatches.some(Boolean));
  assert.equal(await prisma.dispatchOffer.count({ where: { orderId } }), 1);
  const offer = await prisma.dispatchOffer.findFirst({ where: { orderId } });
  assert.equal(offer.riderId, rider.id, JSON.stringify({ candidates: nearby.map(candidate => ({ riderId: candidate.riderId, distanceKm: candidate.distanceKm })) }));
  assert.ok(offer.expiresAt.getTime() - Date.now() <= 30_000);
  const listed = await request(app).get(`/api/riders/${rider.id}/offers`).set('Authorization', `Bearer ${riderToken}`);
  assert.deepEqual(listed.body.offers, [{ offer_id: offer.id, order_id: orderId }]);
  const accepted = await request(app).post(`/api/riders/${rider.id}/offers/${offer.id}/accept`).set('Authorization', `Bearer ${riderToken}`);
  assert.equal(accepted.status, 200);
  const duplicate = await request(app).post(`/api/riders/${rider.id}/offers/${offer.id}/accept`).set('Authorization', `Bearer ${riderToken}`);
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.data.duplicate, true);
});

test('expired offers are rejected and dispatch advances to another rider', async () => {
  const orderId = await makeReadyOrder(key('expiry'));
  const first = await dispatchService.offerNext(orderId);
  assert.ok(first);
  await prisma.dispatchOffer.update({ where: { id: first.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  await dispatchService.expireOffer(first.id);
  assert.equal((await prisma.dispatchOffer.findUnique({ where: { id: first.id } })).status, 'EXPIRED');
  const next = await dispatchService.offerNext(orderId);
  assert.ok(next);
  assert.notEqual(next.riderId, first.riderId);
  const lateOrderId = await makeReadyOrder(key('late'));
  const late = await makeOffer(lateOrderId, riderC.id, new Date(Date.now() - 1000));
  const response = await request(app).post(`/api/riders/${riderC.id}/offers/${late.id}/accept`).set('Authorization', `Bearer ${riderCToken}`);
  assert.equal(response.status, 409);
  assert.equal(response.body.error.code, 'OFFER_EXPIRED');
});

test('rider rejection records the offer and queues the next candidate', async () => {
  const orderId = await makeReadyOrder(key('reject'));
  const first = await dispatchService.offerNext(orderId);
  assert.ok(first);
  const token = first.riderId === rider.id ? riderToken : first.riderId === riderB.id ? riderBToken : riderCToken;
  const rejected = await request(app).post(`/api/riders/${first.riderId}/offers/${first.id}/reject`).set('Authorization', `Bearer ${token}`);
  assert.equal(rejected.status, 200);
  assert.equal((await prisma.dispatchOffer.findUnique({ where: { id: first.id } })).status, 'REJECTED');
  assert.ok(await prisma.dispatchOutbox.findUnique({ where: { dispatchKey: `offer-rejected:${first.id}` } }));
  const next = await dispatchService.offerNext(orderId);
  assert.ok(next);
  assert.notEqual(next.riderId, first.riderId);
});

test('two riders racing for one order cannot both assign it', async () => {
  const orderId = await makeReadyOrder(key('accept-race'));
  const offerA = await makeOffer(orderId, riderB.id);
  const offerB = await makeOffer(orderId, riderC.id);
  const responses = await Promise.all([
    request(app).post(`/api/riders/${riderB.id}/offers/${offerA.id}/accept`).set('Authorization', `Bearer ${riderBToken}`),
    request(app).post(`/api/riders/${riderC.id}/offers/${offerB.id}/accept`).set('Authorization', `Bearer ${riderCToken}`)
  ]);
  assert.equal(responses.filter(response => response.status === 200).length, 1, JSON.stringify(responses.map(response => ({ status: response.status, body: response.body }))));
  assert.equal(responses.filter(response => response.status === 409).length, 1, JSON.stringify(responses.map(response => ({ status: response.status, body: response.body }))));
  assert.ok((await prisma.order.findUnique({ where: { id: orderId } })).riderId);
  await prisma.order.update({ where: { id: orderId }, data: { riderId: null } });
});

test('rider capacity is enforced across simultaneous orders', async () => {
  const orderA = await makeReadyOrder(key('capacity-a'));
  const orderB = await makeReadyOrder(key('capacity-b'));
  const offerA = await makeOffer(orderA, riderC.id);
  const offerB = await makeOffer(orderB, riderC.id);
  const responses = await Promise.all([
    request(app).post(`/api/riders/${riderC.id}/offers/${offerA.id}/accept`).set('Authorization', `Bearer ${riderCToken}`),
    request(app).post(`/api/riders/${riderC.id}/offers/${offerB.id}/accept`).set('Authorization', `Bearer ${riderCToken}`)
  ]);
  assert.equal(responses.filter(response => response.status === 200).length, 1);
  assert.equal(responses.filter(response => response.status === 409).length, 1);
  assert.equal(await prisma.order.count({ where: { riderId: riderC.id, status: { in: ['READY', 'PICKED_UP'] } } }), 1);
});

test('SSE tracking checks JWT and order ownership and sends an initial snapshot', async () => {
  const orderId = await makeOrder(key('track')).then(response => response.body.data.id);
  const noAuth = await request(app).get(`/api/orders/${orderId}/track`);
  assert.equal(noAuth.status, 401);
  const foreign = await request(app).get(`/api/orders/${orderId}/track`).set('Authorization', `Bearer ${otherCustomerToken}`);
  assert.equal(foreign.status, 403);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const controller = new AbortController();
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/orders/${orderId}/track`, { headers: { Authorization: `Bearer ${customerToken}` }, signal: controller.signal });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/event-stream/);
    const reader = response.body.getReader();
    const first = await reader.read();
    assert.match(new TextDecoder().decode(first.value), /order\.snapshot/);
    controller.abort();
    await reader.cancel().catch(() => {});
  } finally {
    controller.abort();
    await new Promise(resolve => server.close(resolve));
  }
});

test('signed webhook validates signature and freshness, then handles amount, missing order and replay', async () => {
  const order = await makeOrder(key('payment'));
  const event = { id: `evt-${suffix}`, type: 'payment.succeeded', data: { order_id: order.body.data.id, amount: 250 } };
  const raw = JSON.stringify(event);
  const valid = await sendEvent(event, Math.floor(Date.now() / 1000), raw);
  assert.equal(valid.status, 200);
  assert.deepEqual(valid.body.data, { processed: true });
  const duplicate = await sendEvent(event, Math.floor(Date.now() / 1000), raw);
  assert.equal(duplicate.status, 200);
  assert.deepEqual(duplicate.body.data, { duplicate: true });
  const badSignature = await sendEvent(event, Math.floor(Date.now() / 1000), raw, `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`);
  assert.equal(badSignature.status, 401);
  const expiredTime = Math.floor(Date.now() / 1000) - 301;
  assert.equal((await sendEvent(event, expiredTime, raw)).status, 401);
  const mismatch = await sendEvent({ ...event, id: `evt-mismatch-${suffix}`, data: { ...event.data, amount: 249 } });
  assert.equal(mismatch.status, 409);
  const missingOrder = await sendEvent({ ...event, id: `evt-missing-${suffix}`, data: { order_id: `absent-${suffix}`, amount: 250 } });
  assert.equal(missingOrder.status, 404);
  assert.equal((await request(app).post(`/api/orders/${order.body.data.id}/status`).set('Authorization', `Bearer ${restaurantToken}`).send({ status: 'ACCEPTED' })).status, 200);
  assert.equal((await request(app).post(`/api/orders/${order.body.data.id}/status`).set('Authorization', `Bearer ${restaurantToken}`).send({ status: 'READY' })).status, 200);
  const outbox = await prisma.dispatchOutbox.findUnique({ where: { dispatchKey: `ready:${order.body.data.id}` } });
  assert.ok(outbox?.publishedAt);
  const runtime = startDispatchWorker();
  try {
    await runtime.worker.waitUntilReady();
    let offer;
    for (let attempt = 0; attempt < 40 && !offer; attempt += 1) {
      offer = await prisma.dispatchOffer.findFirst({ where: { orderId: order.body.data.id, status: 'PENDING' } });
      if (!offer) await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(offer, 'BullMQ worker should turn the READY outbox event into a rider offer');
  } finally { await runtime.close(); }
});
