import test, { before, after } from 'node:test';
import '../setup/assertIsolation.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../src/config/prisma.js';
import { closeRedis } from '../../src/config/redis.js';
import { closeDispatchQueue, getDispatchQueue } from '../../src/queues/dispatchQueue.js';
import { dispatchService } from '../../src/services/dispatchService.js';
import { locationService } from '../../src/services/locationService.js';
import { paymentService } from '../../src/services/paymentService.js';
import { orderStatusService } from '../../src/services/orderStatusService.js';
import { retryTransaction } from '../../src/utils/transactionRetry.js';

const prefix = `tx-${randomUUID()}`;
const orderIds = [];
let customer, restaurantUser, restaurant;

before(async () => {
  await prisma.$connect();
  customer = await prisma.user.create({ data: { name: 'Transaction customer', email: `${prefix}-c@example.test`, passwordHash: 'unused', role: 'CUSTOMER' } });
  restaurantUser = await prisma.user.create({ data: { name: 'Transaction restaurant', email: `${prefix}-r@example.test`, passwordHash: 'unused', role: 'RESTAURANT' } });
  restaurant = await prisma.restaurant.create({ data: { userId: restaurantUser.id, name: 'Transaction kitchen', latitude: 1, longitude: 1 } });
});

async function makeOrders(count) {
  const rows = Array.from({ length: count }, (_, index) => ({ id: randomUUID(), customerId: customer.id, restaurantId: restaurant.id, total: 250, idempotencyKey: `${randomUUID()}-${index}` }));
  await prisma.order.createMany({ data: rows });
  orderIds.push(...rows.map(row => row.id));
  return rows.map(row => row.id);
}
const eventFor = id => ({ id: `evt-${id}`, type: 'payment.succeeded', data: { order_id: id, amount: 250 } });
const actor = () => ({ id: restaurantUser.id, role: 'RESTAURANT' });
const conflict = () => new Prisma.PrismaClientKnownRequestError('Injected transaction conflict', { code: 'P2034', clientVersion: 'test' });

test('concurrent payment webhooks for different orders all commit', async () => {
  const ids = await makeOrders(40);
  const results = await Promise.all(ids.map(id => paymentService.handleEvent(eventFor(id))));
  assert.ok(results.every(result => result.processed));
  assert.equal(await prisma.payment.count({ where: { orderId: { in: ids } } }), ids.length);
});

test('concurrent status updates for different orders preserve history and outbox', async () => {
  const ids = await makeOrders(40);
  await Promise.all(ids.map(id => paymentService.handleEvent(eventFor(id))));
  const results = await Promise.all(ids.map(id => orderStatusService.transition(id, actor(), 'ACCEPTED')));
  assert.ok(results.every(order => order.status === 'ACCEPTED'));
  await Promise.all(ids.map(id => orderStatusService.transition(id, actor(), 'READY')));
  assert.equal(await prisma.orderStatusHistory.count({ where: { orderId: { in: ids }, newStatus: 'READY' } }), ids.length);
  assert.equal(await prisma.dispatchOutbox.count({ where: { orderId: { in: ids } } }), ids.length);
});

test('concurrent duplicate payment events process once', async () => {
  const [id] = await makeOrders(1);
  const results = await Promise.all(Array.from({ length: 8 }, () => paymentService.handleEvent(eventFor(id))));
  assert.equal(results.filter(result => result.processed).length, 1);
  assert.equal(results.filter(result => result.duplicate).length, 7);
  assert.equal(await prisma.payment.count({ where: { orderId: id } }), 1);
});

test('concurrent updates to the same order commit one transition', async () => {
  const [id] = await makeOrders(1);
  await paymentService.handleEvent(eventFor(id));
  const results = await Promise.allSettled(Array.from({ length: 8 }, () => orderStatusService.transition(id, actor(), 'ACCEPTED')));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  for (const result of results.filter(item => item.status === 'rejected')) assert.equal(result.reason.code, 'INVALID_ORDER_TRANSITION');
  assert.equal(await prisma.orderStatusHistory.count({ where: { orderId: id, newStatus: 'ACCEPTED' } }), 1);
});

test('concurrent offers reserve rider capacity before acceptance', async () => {
  const user = await prisma.user.create({ data: { name: 'Reservation rider', email: `${prefix}-rider@example.test`, passwordHash: 'unused', role: 'RIDER' } });
  let rider;
  const ids = await makeOrders(12);
  try {
    await prisma.restaurant.update({ where: { id: restaurant.id }, data: { latitude: 50, longitude: 50 } });
    rider = await prisma.rider.create({ data: { userId: user.id, capacity: 2, isAvailable: true } });
    await locationService.update(rider.id, user.id, 50, 50);
    await prisma.order.updateMany({ where: { id: { in: ids } }, data: { status: 'READY' } });
    await Promise.all(ids.map(id => dispatchService.offerNext(id)));
    const offers = await prisma.dispatchOffer.findMany({ where: { orderId: { in: ids } } });
    assert.equal(offers.length, 2);
    assert.ok(offers.every(offer => offer.riderId === rider.id));
    for (const offer of offers) await getDispatchQueue().remove(`expire-${offer.id}`);
  } finally {
    await prisma.dispatchOffer.deleteMany({ where: { orderId: { in: ids } } });
    if (rider) {
      await locationService.markUnavailable(rider.id);
      await prisma.rider.delete({ where: { id: rider.id } });
    }
    await prisma.user.delete({ where: { id: user.id } });
    await closeDispatchQueue();
  }
});

test('transient transaction retry rolls back failed attempts and commits once', async () => {
  const [id] = await makeOrders(1);
  let attempts = 0, retries = 0;
  await retryTransaction(() => prisma.$transaction(async tx => {
    await tx.order.update({ where: { id }, data: { paymentStatus: 'SUCCEEDED' } });
    if (++attempts < 3) throw conflict();
  }, { isolationLevel: 'Serializable' }), { onRetry: () => retries++, sleep: async () => {} });
  assert.equal(attempts, 3);
  assert.equal(retries, 2);
  assert.equal((await prisma.order.findUnique({ where: { id } })).paymentStatus, 'SUCCEEDED');
});

test('exhausted retries propagate the conflict and roll back every attempt', async () => {
  const [id] = await makeOrders(1);
  let attempts = 0, retries = 0;
  await assert.rejects(retryTransaction(() => prisma.$transaction(async tx => {
    attempts++;
    await tx.order.update({ where: { id }, data: { paymentStatus: 'SUCCEEDED' } });
    throw conflict();
  }, { isolationLevel: 'Serializable' }), { maxAttempts: 3, onRetry: () => retries++, sleep: async () => {} }), { code: 'P2034' });
  assert.equal(attempts, 3);
  assert.equal(retries, 2);
  assert.equal((await prisma.order.findUnique({ where: { id } })).paymentStatus, 'PENDING');
});

after(async () => {
  if (orderIds.length) {
    const where = { orderId: { in: orderIds } };
    await prisma.dispatchOffer.deleteMany({ where });
    await prisma.dispatchOutbox.deleteMany({ where });
    await prisma.orderStatusHistory.deleteMany({ where });
    await prisma.payment.deleteMany({ where });
    await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
  }
  if (restaurant) await prisma.restaurant.delete({ where: { id: restaurant.id } });
  for (const user of [customer, restaurantUser]) if (user) await prisma.user.delete({ where: { id: user.id } });
  await closeRedis();
  await prisma.$disconnect();
});
