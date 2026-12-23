import test from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp, openapi } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { closeRedis } from '../../src/config/redis.js';
import { after } from 'node:test';
test('request IDs reject unsafe input and metrics require configured credentials', async () => {
  const app = createApp(), old = env.METRICS_TOKEN;
  env.METRICS_TOKEN = 'operational-test-token-of-at-least-32-characters';
  try {
    const valid = await request(app).get('/health').set('X-Request-Id', 'test-123');
    assert.equal(valid.headers['x-request-id'], 'test-123');
    const invalid = await request(app).get('/health').set('X-Request-Id', '<unsafe>');
    assert.notEqual(invalid.headers['x-request-id'], '<unsafe>');
    assert.equal((await request(app).get('/metrics')).status, 401);
    const metrics = await request(app).get('/metrics').set('Authorization', 'Bearer ' + env.METRICS_TOKEN);
    assert.equal(metrics.status, 200); assert.ok(metrics.body.requests >= 2); assert.equal(metrics.body.tracking.connections, 0);
    assert.ok(openapi.paths['/health/ready'].get.responses[503]);
    assert.ok(openapi.paths['/orders'].post.responses[413]);
  } finally { env.METRICS_TOKEN = old; }
});
after(closeRedis);
