import '../setup/assertIsolation.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { redis, httpRedis, redisKey, closeRedis } from '../../src/config/redis.js';
import { prisma } from '../../src/config/prisma.js';

const app = createApp();
test('Redis MULTI respects WATCH while pipeline is an ordinary batch', async () => {
  const key = redisKey('transaction:' + randomUUID());
  await httpRedis.set(key, 'initial');
  try {
    await httpRedis.watch(key);
    await redis.set(key, 'raced');
    assert.equal(await httpRedis.multi().set(key, 'incorrect').exec(), null);
    assert.equal(await httpRedis.get(key), 'raced');
    const result = await httpRedis.pipeline().set(key, 'batched').get(key).exec();
    assert.deepEqual(result, [[null, 'OK'], [null, 'batched']]);
  } finally { await httpRedis.unwatch(); await httpRedis.del(key); }
});

test('bounded repeat actor provisioning preserves exact evaluator contract', async () => {
  const payload = { riders: 100, restaurants: 1, customers: 1, near: { lat: 17.385, lng: 78.4867 }, rider_capacity: 2 };
  // The integration runner shares a Redis namespace across files. Use a dedicated
  // synthetic client IP rather than consuming the HTTP suite's loopback bucket.
  const actorApp = createApp();
  actorApp.set('trust proxy', 'loopback');
  const create = value => request(actorApp).post('/api/eval/actors').set('X-Forwarded-For', '198.51.100.42').send(value);
  const first = await create(payload);
  assert.equal(first.status, 201);
  assert.deepEqual(Object.keys(first.body).sort(), ['customers','restaurants','riders']);
  assert.equal(first.body.riders.length, 100);
  const rider = first.body.riders[0];
  assert.deepEqual(Object.keys(rider).sort(), ['capacity','id','token']);
  assert.equal(rider.capacity, 2);
  for (const role of ['restaurants','customers']) assert.deepEqual(Object.keys(first.body[role][0]).sort(), ['id','token']);
  const offers = await request(app).get('/api/riders/' + rider.id + '/offers').set('Authorization', 'Bearer ' + rider.token);
  assert.equal(offers.status, 200);
  assert.deepEqual(offers.body, { offers: [] });
  for (let i = 1; i < env.RATE_LIMIT_EVAL_MAX; i++) {
    const repeated = await create({ ...payload, riders: 1 });
    assert.equal(repeated.status, 201);
    assert.notEqual(repeated.body.riders[0].id, rider.id);
  }
  assert.equal((await create(payload)).status, 429);
});

test('admin CLI provisions a login JWT without granting ownership-route bypass', async () => {
  const email = 'admin-' + randomUUID() + '@example.test';
  const password = randomBytes(24).toString('base64url');
  const run = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['scripts/create-admin.js', email], { stdio: ['pipe','ignore','ignore'] });
    child.once('error', reject); child.once('exit', resolve);
    child.stdin.end(password);
  });
  assert.equal(await run(), 0);
  assert.equal(await run(), 1);
  const login = await request(app).post('/api/auth/login').send({ email, password });
  assert.equal(login.status, 200);
  const token = login.body.data.accessToken;
  assert.equal(jwt.verify(token, env.JWT_SECRET).role, 'ADMIN');
  assert.equal((await request(app).get('/api/orders').set('Authorization', 'Bearer ' + token)).status, 403);
  assert.equal((await request(app).post('/api/auth/register').send({ name: 'Attempt', email, password, role: 'ADMIN' })).status, 400);
});
after(async () => { await closeRedis(); await prisma.$disconnect(); });
