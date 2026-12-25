import '../setup/assertIsolation.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { closeRedis } from '../../src/config/redis.js';
import { createFixture } from '../setup/fixtures.js';

test('customer responses omit audit actor IDs and private order bookkeeping', async () => {
  const app = createApp();
  const fixture = await createFixture();
  const asCustomer = 'Bearer ' + fixture.customer.token;
  try {
    const order = await fixture.order({ paymentStatus: 'SUCCEEDED' });
    const path = '/api/orders/' + order.id;
    await request(app)
      .post(path + '/status')
      .set('Authorization', 'Bearer ' + fixture.restaurantUser.token)
      .send({ status: 'ACCEPTED' })
      .expect(200);
    const detail = (await request(app).get(path).set('Authorization', asCustomer).expect(200)).body.data;
    assert.deepEqual(Object.keys(detail.statusHistory[0]).sort(), [
      'createdAt',
      'newStatus',
      'previousStatus'
    ]);
    assert.equal(detail.statusHistory[0].newStatus, 'ACCEPTED');
    assert.equal(
      (await prisma.orderStatusHistory.findFirstOrThrow({ where: { orderId: order.id } })).changedBy,
      fixture.restaurantUser.id
    );

    const listed = (await request(app).get('/api/orders').set('Authorization', asCustomer).expect(200)).body
      .data;
    const listRow = listed.find((row) => row.id === order.id);
    const other = await fixture.order();
    const cancelled = (
      await request(app)
        .post(`/api/orders/${other.id}/status`)
        .set('Authorization', asCustomer)
        .send({ status: 'CANCELLED' })
        .expect(200)
    ).body.data;
    assert.equal(cancelled.status, 'CANCELLED');
    assert.equal(listRow.customerId, fixture.customer.id);
    assert.equal(cancelled.customerId, fixture.customer.id);
    assert.ok(!Object.hasOwn(detail, 'customerId'));
    for (const row of [detail, listRow, cancelled]) {
      for (const key of [
        'changedBy',
        'idempotencyKey',
        'dispatchRound',
        'dispatchRoundsUsed',
        'dispatchNextAt',
        'dispatchExhaustedAt',
        'dispatchExhaustionReason'
      ]) {
        assert.ok(!Object.hasOwn(row, key), key);
      }
    }
  } finally {
    await fixture.cleanup();
    await closeRedis();
    await prisma.$disconnect();
  }
});
