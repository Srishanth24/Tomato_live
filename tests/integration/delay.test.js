import '../setup/assertIsolation.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '../../src/config/prisma.js';
import { redis, redisKey, closeRedis } from '../../src/config/redis.js';
import { getDispatchQueue, closeDispatchQueue } from '../../src/queues/dispatchQueue.js';
import { locationService } from '../../src/services/locationService.js';
import { delayClassificationService } from '../../src/services/delayClassificationService.js';
import { createFixture } from '../setup/fixtures.js';

let fixture;
const ago = ms => new Date(Date.now() - ms);
const classify = id => delayClassificationService.classify(id, fixture.customer.id);
async function history(orderId, previousStatus, newStatus, createdAt) {
  return prisma.orderStatusHistory.create({ data: { orderId, previousStatus, newStatus, createdAt, changedBy: fixture.restaurantUser.id } });
}
before(async () => { fixture = await createFixture(); });
test('delay classification identifies preparation and protects ownership', async () => {
  const order = await fixture.order({ status: 'ACCEPTED' });
  await history(order.id, 'PLACED', 'ACCEPTED', ago(16 * 60_000));
  const result = await classify(order.id);
  assert.equal(result.category, 'RESTAURANT_PREPARATION');
  assert.ok(result.evidence[0].value >= 16);
  await assert.rejects(delayClassificationService.classify(order.id, fixture.other.id), { code: 'ORDER_NOT_FOUND' });
  await assert.rejects(delayClassificationService.classify(order.id), { code: 'FORBIDDEN' });
});
test('stalled published dispatch jobs have evidence and active offers remain unknown', async () => {
  const order = await fixture.order({ status: 'READY' });
  await history(order.id, 'ACCEPTED', 'READY', ago(180_000));
  const outbox = await prisma.dispatchOutbox.create({ data: { orderId: order.id, dispatchKey: `ready:${order.id}`, publishedAt: ago(120_000) } });
  const jobId = `dispatch-${order.id}-outbox-${outbox.id}`;
  const queue = getDispatchQueue();
  await queue.add('dispatch-order', { orderId: order.id }, { jobId, timestamp: Date.now() - 120_000 });
  try {
    const result = await classify(order.id);
    assert.equal(result.category, 'DISPATCH_DELAY');
    assert.ok(result.evidence.some(item => item.type === 'dispatch_job_state' && item.value === 'waiting'));
    await prisma.dispatchOffer.create({ data: { orderId: order.id, riderId: fixture.rider.id, expiresAt: new Date(Date.now() + 30_000) } });
    assert.equal((await classify(order.id)).category, 'UNKNOWN');
  } finally { await queue.remove(jobId); }
});
test('stale locations do not produce ETA or rider travel explanations', async () => {
  const order = await fixture.order({ status: 'PICKED_UP', riderId: fixture.rider.id });
  await history(order.id, 'READY', 'PICKED_UP', ago(30 * 60_000));
  await locationService.update(fixture.rider.id, fixture.riderUser.id, 17.38, 78.48);
  await redis.set(redisKey(`rider:last-seen:${fixture.rider.id}`), String(Date.now() - 61_000), 'PX', 300_000);
  assert.equal((await classify(order.id)).category, 'UNKNOWN');
});
test('no eligible online riders is supported by evidence', async () => {
  await locationService.markUnavailable(fixture.rider.id);
  const order = await fixture.order({ status: 'READY' });
  await history(order.id, 'ACCEPTED', 'READY', ago(120_000));
  const result = await classify(order.id);
  assert.equal(result.category, 'RIDER_UNAVAILABLE');
  assert.ok(result.evidence.some(item => item.type === 'eligible_rider_count' && item.value === 0));
});
after(async () => {
  if (fixture) await fixture.cleanup();
  await closeDispatchQueue();
  await closeRedis();
  await prisma.$disconnect();
});
