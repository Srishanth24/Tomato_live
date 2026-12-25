import '../setup/assertIsolation.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { env } from '../../src/config/env.js';
import { closeRedis } from '../../src/config/redis.js';
import { createFixture } from '../setup/fixtures.js';

const app = createApp();
let fixture;
before(async () => {
  fixture = await createFixture();
});
after(async () => {
  await fixture?.cleanup();
  await closeRedis();
  await prisma.$disconnect();
});

function webhook(order, type, id = randomUUID()) {
  const body = JSON.stringify({ id, type, data: { order_id: order.id, amount: Number(order.total) } });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return request(app)
    .post('/api/payments/webhook')
    .type('json')
    .set('X-Signature', `t=${timestamp},v1=${signature}`)
    .send(body);
}
const stored = (id) => prisma.order.findUnique({ where: { id }, include: { mockRefund: true } });
const status = (id, token, next) =>
  request(app)
    .post(`/api/orders/${id}/status`)
    .set('Authorization', `Bearer ${token}`)
    .send({ status: next });

test('failed payments block acceptance and delayed failure after success is recorded without regression', async () => {
  const order = await fixture.order();
  assert.deepEqual((await webhook(order, 'payment.failed')).body.data, { processed: true });
  assert.equal((await stored(order.id)).paymentStatus, 'FAILED');
  assert.equal(
    (await status(order.id, fixture.restaurantUser.token, 'ACCEPTED')).body.error.code,
    'PAYMENT_REQUIRED'
  );
  await webhook(order, 'payment.succeeded').expect(200);
  const delayed = randomUUID();
  assert.deepEqual((await webhook(order, 'payment.failed', delayed)).body.data, { ignored: true });
  assert.deepEqual((await webhook(order, 'payment.failed', delayed)).body.data, { duplicate: true });
  assert.equal((await webhook(order, 'payment.succeeded', delayed)).body.error.code, 'PAYMENT_EVENT_REUSED');
  assert.equal((await stored(order.id)).paymentStatus, 'SUCCEEDED');
});

test('cancelled paid orders get one mock refund request and signed outcomes are idempotent', async () => {
  const order = await fixture.order();
  assert.equal((await webhook(order, 'refund.succeeded')).body.error.code, 'REFUND_NOT_REQUESTED');
  await webhook(order, 'payment.succeeded').expect(200);
  await status(order.id, fixture.customer.token, 'CANCELLED').expect(200);
  assert.equal((await stored(order.id)).mockRefund.status, 'REQUESTED');
  const failure = randomUUID();
  assert.equal((await webhook(order, 'refund.failed', failure)).body.data.mockRefundStatus, 'FAILED');
  assert.equal((await webhook(order, 'refund.failed', failure)).body.data.duplicate, true);
  const success = randomUUID();
  const replies = await Promise.all([
    webhook(order, 'refund.succeeded', success),
    webhook(order, 'refund.succeeded', success)
  ]);
  assert.equal(replies.filter((response) => response.body.data?.duplicate).length, 1);
  assert.equal(replies.filter((response) => response.body.data?.mockRefundStatus === 'PROCESSED').length, 1);
  assert.equal((await webhook(order, 'refund.failed')).body.data.ignored, true);
  const details = await request(app)
    .get(`/api/orders/${order.id}`)
    .set('Authorization', `Bearer ${fixture.customer.token}`);
  assert.equal(details.body.data.mockRefund.status, 'PROCESSED');
  assert.equal(details.body.data.status, 'CANCELLED');
});

test('successful payment racing cancellation leaves one refund request and the order cancelled', async () => {
  const order = await fixture.order();
  const results = await Promise.all([
    webhook(order, 'payment.succeeded'),
    status(order.id, fixture.customer.token, 'CANCELLED')
  ]);
  assert.ok(results.every((response) => response.status === 200));
  const row = await stored(order.id);
  assert.equal(row.status, 'CANCELLED');
  assert.equal(row.paymentStatus, 'SUCCEEDED');
  assert.equal(row.mockRefund.status, 'REQUESTED');
});
