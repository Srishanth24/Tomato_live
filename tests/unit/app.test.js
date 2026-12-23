import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import 'dotenv/config';

process.env.DATABASE_URL ??= 'postgresql://postgres:postgres@localhost:5432/tomato_live?schema=public';
process.env.JWT_SECRET ??= 'test_secret_value_longer_than_32_characters';
process.env.JWT_EXPIRES_IN ??= '15m';
process.env.PAYMENT_WEBHOOK_SECRET ??= 'whsec_aiopen_r2_test';
process.env.NODE_ENV = 'test';
process.env.ENABLE_EVAL_ACTORS = 'false';
const { createApp } = await import('../../src/app.js');
const { default: request } = await import('supertest');
const app = createApp();

test('liveness and Swagger endpoints respond without a database query', async () => {
  assert.equal((await request(app).get('/health')).status, 200);
  const docs = await request(app).get('/docs/');
  assert.equal(docs.status, 200);
  assert.match(docs.text, /swagger-ui/);
  assert.equal((await request(app).get('/docs/openapi.json')).body.openapi, '3.0.3');
});

test('missing bearer credentials have a consistent 401 response', async () => {
  const response = await request(app).get('/api/orders');
  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'UNAUTHENTICATED');
});

test('assessment actor creation is hidden while the environment flag is disabled', async () => {
  const response = await request(app).post('/api/eval/actors').send({ riders: 1, restaurants: 1, customers: 1, near: { lat: 17.385, lng: 78.4867 }, rider_capacity: 2 });
  assert.equal(response.status, 404);
});

test('webhook rejects bad signature and expired timestamps before touching PostgreSQL', async () => {
  const raw = JSON.stringify({ id: 'evt-unit', type: 'payment.succeeded', data: { order_id: 'none', amount: 1 } });
  const current = Math.floor(Date.now() / 1000);
  const bad = await request(app).post('/api/payments/webhook').set('Content-Type', 'application/json').set('X-Signature', `t=${current},v1=${'0'.repeat(64)}`).send(raw);
  assert.equal(bad.status, 401);
  const timestamp = current - 301;
  const signature = crypto.createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET).update(`${timestamp}.${raw}`).digest('hex');
  const expired = await request(app).post('/api/payments/webhook').set('Content-Type', 'application/json').set('X-Signature', `t=${timestamp},v1=${signature}`).send(raw);
  assert.equal(expired.status, 401);
});
