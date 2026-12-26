import '../setup/assertIsolation.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { closeRedis } from '../../src/config/redis.js';
import { authService } from '../../src/services/authService.js';
import { createFixture } from '../setup/fixtures.js';

const app = createApp();
let home, other, operator, assignment;
const accounts = [];
const bearer = (user) => `Bearer ${user.token}`;
before(async () => {
  home = await createFixture();
  other = await createFixture();
  const admin = await prisma.user.create({
    data: { name: 'Operator', email: randomUUID() + '@example.test', passwordHash: 'unused', role: 'ADMIN' }
  });
  accounts.push(admin.id);
  operator = { ...admin, token: authService.createAccessToken(admin) };
  assignment = await home.order({ status: 'READY', paymentStatus: 'SUCCEEDED', riderId: home.rider.id });
  await home.order();
  await other.order({ status: 'READY', paymentStatus: 'SUCCEEDED', riderId: other.rider.id });
});

test('profile reads are authenticated and expose role profiles without password data', async () => {
  assert.equal((await request(app).get('/api/auth/me')).status, 401);
  const profile = await request(app).get('/api/auth/me').set('Authorization', bearer(home.riderUser));
  assert.equal(profile.status, 200);
  assert.equal(profile.body.data.rider.id, home.rider.id);
  assert.equal(profile.body.data.rider.capacity, 2);
  assert.ok(!('passwordHash' in profile.body.data));
});

test('restaurant queue scopes orders and can show paid orders alone', async () => {
  const path = '/api/restaurants/me/orders';
  assert.equal((await request(app).get(path).set('Authorization', bearer(home.customer))).status, 403);
  const query = (queue) =>
    request(app)
      .get(path + '?queue=' + queue)
      .set('Authorization', bearer(home.restaurantUser));
  assert.deepEqual((await query('active')).body.data.map((order) => order.paymentStatus).sort(), [
    'PENDING',
    'SUCCEEDED'
  ]);
  assert.deepEqual(
    (await query('paid')).body.data.map((order) => order.id),
    [assignment.id]
  );
  assert.deepEqual((await query('history')).body.data, []);
});

test('riders manage only assigned pickup and delivery and history omits destinations', async () => {
  const path = '/api/riders/me/orders';
  const list = (user, queue) =>
    request(app)
      .get(path + '?queue=' + queue)
      .set('Authorization', bearer(user));
  const advance = (user, status) =>
    request(app).post(`${path}/${assignment.id}/status`).set('Authorization', bearer(user)).send({ status });
  assert.equal((await list(home.customer, 'active')).status, 403);
  assert.deepEqual(
    (await list(home.riderUser, 'active')).body.data.map((order) => order.id),
    [assignment.id]
  );
  assert.equal((await advance(other.riderUser, 'PICKED_UP')).status, 403);
  assert.equal((await advance(home.riderUser, 'DELIVERED')).status, 409);
  assert.equal((await advance(home.riderUser, 'PICKED_UP')).status, 200);
  assert.equal((await advance(home.riderUser, 'DELIVERED')).status, 200);
  assert.deepEqual((await list(home.riderUser, 'active')).body.data, []);
  const history = (await list(home.riderUser, 'history')).body.data;
  assert.deepEqual(
    history.map((order) => order.id),
    [assignment.id]
  );
  assert.ok(!('deliveryLatitude' in history[0]));
});

test('self offers include deadlines without changing the evaluator offer response', async () => {
  const order = await home.order({ status: 'READY', paymentStatus: 'SUCCEEDED' });
  const offer = await prisma.dispatchOffer.create({
    data: { orderId: order.id, riderId: home.rider.id, expiresAt: new Date(Date.now() + 30_000) }
  });
  const self = (user) => request(app).get('/api/riders/me/offers').set('Authorization', bearer(user));
  assert.equal((await self(home.customer)).status, 403);
  assert.deepEqual((await self(other.riderUser)).body.data, []);
  assert.deepEqual((await self(home.riderUser)).body.data, [
    { offer_id: offer.id, order_id: order.id, expires_at: offer.expiresAt.toISOString() }
  ]);
  const legacy = await request(app)
    .get(`/api/riders/${home.rider.id}/offers`)
    .set('Authorization', bearer(home.riderUser));
  assert.deepEqual(legacy.body, { offers: [{ offer_id: offer.id, order_id: order.id }] });
});

test('only an operator provisions operational profiles and overview returns aggregates', async () => {
  const body = {
    name: 'Onboarded rider',
    email: randomUUID() + '@example.test',
    password: randomUUID(),
    role: 'RIDER',
    capacity: 2
  };
  const provision = (user, input) =>
    request(app).post('/api/admin/profiles').set('Authorization', bearer(user)).send(input);
  const overview = (user) => request(app).get('/api/admin/overview').set('Authorization', bearer(user));
  assert.equal((await provision(home.customer, body)).status, 403);
  assert.equal((await provision(operator, { ...body, role: 'ADMIN' })).status, 400);
  assert.equal((await overview(home.restaurantUser)).status, 403);
  const result = await provision(operator, body);
  assert.equal(result.status, 201);
  accounts.push(result.body.data.id);
  assert.equal(result.body.data.rider.isAvailable, false);
  assert.equal((await provision(operator, body)).status, 409);
  const login = await request(app)
    .post('/api/auth/login')
    .send({ email: body.email, password: body.password });
  assert.equal(login.body.data.user.role, 'RIDER');
  const beforeOffline = (await overview(operator)).body.data;
  assert.deepEqual(Object.keys(beforeOffline.orderCounts).sort(), [
    'DELIVERED',
    'PLACED',
    'READY'
  ]);
  await prisma.rider.update({ where: { id: home.rider.id }, data: { isAvailable: false } });
  const afterOffline = (await overview(operator)).body.data;
  assert.equal(afterOffline.availableRiders, beforeOffline.availableRiders - 1);
  assert.equal(afterOffline.availableRiderSlots, beforeOffline.availableRiderSlots - home.rider.capacity);
  assert.equal(afterOffline.occupiedRiderSlots, beforeOffline.occupiedRiderSlots - 1);
  assert.equal(afterOffline.activeDeliveries, beforeOffline.activeDeliveries);
  assert.equal(afterOffline.exhaustedReady, afterOffline.dispatchEscalations.length);
});

after(async () => {
  await home?.cleanup();
  await other?.cleanup();
  await prisma.rider.deleteMany({ where: { userId: { in: accounts } } });
  await prisma.user.deleteMany({ where: { id: { in: accounts } } });
  await closeRedis();
  await prisma.$disconnect();
});
