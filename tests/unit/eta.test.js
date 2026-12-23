import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateEtaMinutes } from '../../src/utils/geo.js';

const now = Date.now();
const riderLocation = { latitude: 1, longitude: 1, timestamp: new Date(now).toISOString() };
const restaurant = { latitude: 1, longitude: 1.01 };
const order = { status: 'ACCEPTED', deliveryLatitude: 1, deliveryLongitude: 1.02 };
const estimate = overrides => estimateEtaMinutes({ order, riderLocation, restaurant, speedKmh: 60, prepMinutes: 5, deliveryMinutes: 3, now, ...overrides });

test('ETA includes preparation before readiness and the remaining route after pickup', () => {
  assert.equal(estimate(), 11);
  assert.equal(estimate({ order: { ...order, status: 'READY' } }), 6);
  assert.equal(estimate({ order: { ...order, status: 'PICKED_UP' } }), 6);
  assert.equal(estimate({ order: { ...order, status: 'PICKED_UP' }, riderLocation: { ...riderLocation, longitude: 1.02 } }), 3);
});
test('ETA requires fresh location, destination and an active stage', () => {
  assert.equal(estimate({ riderLocation: { ...riderLocation, timestamp: new Date(now - 60_001).toISOString() } }), null);
  assert.equal(estimate({ riderLocation: { ...riderLocation, timestamp: new Date(now + 1).toISOString() } }), null);
  assert.equal(estimate({ order: { ...order, deliveryLongitude: null } }), null);
  assert.equal(estimate({ order: { ...order, status: 'DELIVERED' } }), null);
});
