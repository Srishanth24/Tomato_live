import '../setup/assertIsolation.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { rateLimit } from '../../src/middleware/rateLimit.js';
import { prisma } from '../../src/config/prisma.js';
import { redis, redisKey, closeRedis } from '../../src/config/redis.js';
import { authService } from '../../src/services/authService.js';

test('rate limit returns 429 and resets after its window', async () => {
  const app = express();
  app.get('/', rateLimit({ name: randomUUID(), max: 2, windowMs: 300, key: () => 'fixture' }), (req, res) => res.sendStatus(200));
  assert.equal((await request(app).get('/')).status, 200);
  assert.equal((await request(app).get('/')).status, 200);
  const limited = await request(app).get('/');
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'RATE_LIMIT_EXCEEDED');
  assert.ok(limited.headers['retry-after']);
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal((await request(app).get('/')).status, 200);
});

test('Redis failure returns 503 without bypassing the limiter', async () => {
  const child = fork(fileURLToPath(new URL('../fixtures/api-process.js', import.meta.url)), [], {
    env: { ...process.env, REDIS_URL: 'redis://127.0.0.1:1' }, stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });
  child.stdout.resume(); child.stderr.resume();
  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('API startup timed out.')), 10_000);
      child.once('message', message => { clearTimeout(timer); resolve(message.port); });
      child.once('exit', () => { clearTimeout(timer); reject(new Error('API exited early.')); });
    });
    const response = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'test@example.test', password: 'password123' }), signal: AbortSignal.timeout(5000)
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error.code, 'RATE_LIMIT_UNAVAILABLE');
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const done = new Promise(resolve => child.once('exit', resolve));
      child.kill('SIGTERM'); await done;
    }
  }
});

test('100 evaluator riders can ping every five seconds without sharing a rate limit', async () => {
  const users = Array.from({ length: 100 }, () => {
    const id = randomUUID();
    return { id, name: 'Rate fixture', email: `rate-${id}@example.test`, passwordHash: 'unused', role: 'RIDER' };
  });
  const riders = users.map(user => ({ id: randomUUID(), userId: user.id, capacity: 2, isAvailable: true }));
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    await prisma.user.createMany({ data: users });
    await prisma.rider.createMany({ data: riders });
    const ping = async () => Promise.all(riders.map(async (rider, index) => {
      const token = authService.createAccessToken(users[index]);
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/riders/${rider.id}/location`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ latitude: 17.38, longitude: 78.48 }), signal: AbortSignal.timeout(15000)
      });
      assert.equal(response.status, 200, `Rider ${index}`);
      await response.arrayBuffer();
    }));
    await ping();
    await new Promise(resolve => setTimeout(resolve, 5000));
    await ping();
    // Exercise a full minute's expected ping rate for one rider.
    for (let i = 0; i < 10; i++) {
      await new Promise(resolve => setTimeout(resolve, 5000));
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/riders/${riders[0].id}/location`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authService.createAccessToken(users[0])}` },
        body: JSON.stringify({ latitude: 17.38, longitude: 78.48 }), signal: AbortSignal.timeout(15000)
      });
      assert.equal(response.status, 200);
      await response.arrayBuffer();
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    const pipeline = redis.pipeline();
    pipeline.zrem(redisKey('rider:locations'), ...riders.map(rider => rider.id));
    pipeline.del(...riders.map(rider => redisKey(`rider:last-seen:${rider.id}`)));
    pipeline.del(...users.map(user => redisKey(`tomato:rate:location:${user.id}`)));
    await pipeline.exec();
    await prisma.rider.deleteMany({ where: { id: { in: riders.map(rider => rider.id) } } });
    await prisma.user.deleteMany({ where: { id: { in: users.map(user => user.id) } } });
  }
});
after(async () => { await closeRedis(); await prisma.$disconnect(); });
