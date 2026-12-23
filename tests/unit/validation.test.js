import test from 'node:test';
import assert from 'node:assert/strict';
import { locationSchema, orderSchema, registerSchema, statusSchema } from '../../src/validators/schemas.js';
import { distanceKm } from '../../src/utils/geo.js';

test('registration normalizes email and rejects client supplied role', () => {
  assert.equal(registerSchema.parse({ name: 'A', email: 'USER@EXAMPLE.COM', password: 'password123' }).email, 'user@example.com');
  assert.throws(() => registerSchema.parse({ name: 'A', email: 'a@example.com', password: 'password123', role: 'ADMIN' }));
});

test('order payload requires a positive finite cent precision total', () => {
  assert.equal(orderSchema.parse({ restaurantId: 'r1', total: 250 }).total, 250);
  assert.throws(() => orderSchema.parse({ restaurantId: 'r1', total: 0 }));
  assert.throws(() => orderSchema.parse({ restaurantId: 'r1', total: 1.001 }));
});

test('status payload accepts only known transitions', () => {
  assert.equal(statusSchema.parse({ status: 'CANCELLED' }).status, 'CANCELLED');
  assert.throws(() => statusSchema.parse({ status: 'PLACED' }));
});

test('location coordinates are bounded and Haversine ranking is symmetric', () => {
  assert.throws(() => locationSchema.parse({ latitude: 90.1, longitude: 0 }));
  const a = { latitude: 17.4, longitude: 78.4 };
  const b = { latitude: 17.5, longitude: 78.5 };
  assert.ok(distanceKm(a, b) > 0);
  assert.ok(Math.abs(distanceKm(a, b) - distanceKm(b, a)) < 1e-10);
});
