import '../setup/assertIsolation.js';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { closeRedis } from '../../src/config/redis.js';
import { prisma } from '../../src/config/prisma.js';
import { sessionService } from '../../src/services/sessionService.js';
import { env } from '../../src/config/env.js';

const app = createApp();
const account = { email: randomUUID() + '@example.test', name: 'Browser customer', password: randomUUID() };
const post = (path) => request(app).post('/api/auth/' + path);
const sameOrigin = (path) => post(path).set('X-Tomato-Session', '1');
const getCookie = (response) => response.headers['set-cookie']?.[0]?.split(';')[0];
const login = () => sameOrigin('login').send({ email: account.email, password: account.password });
const refresh = (cookie) => sameOrigin('refresh').set('Cookie', cookie);
let userId;
before(async () => {
  const response = await post('signup').send(account);
  assert.equal(response.status, 202);
  userId = (await prisma.user.findUnique({ where: { email: account.email } })).id;
});
after(async () => {
  await prisma.user.deleteMany({ where: { email: account.email } });
  await closeRedis();
  await prisma.$disconnect();
});

test('browser signup gives a generic response and legacy bearer login stays usable', async () => {
  const repeated = await post('signup').send({ ...account, password: randomUUID() });
  assert.deepEqual(repeated.body, { success: true, data: { accepted: true } });
  assert.equal(repeated.status, 202);
  assert.equal(await prisma.user.count({ where: { email: account.email } }), 1);
  const existing = await post('login').send({ email: account.email, password: 'wrong' });
  const missing = await post('login').send({ email: 'nonexistent@example.test', password: 'wrong' });
  assert.deepEqual(existing.body, missing.body);
  assert.equal(existing.status, 401);
  const bearer = await post('login').send({ email: account.email, password: account.password });
  assert.equal(bearer.status, 200);
  assert.equal(getCookie(bearer), undefined);
  assert.equal(
    (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${bearer.body.data.accessToken}`))
      .status,
    200
  );
});

test('both registration paths hide account existence outside assessment mode and the legacy assessment contract is unchanged', async () => {
  const previous = env.ASSESSMENT_MODE;
  const isolated = createApp();
  isolated.set('trust proxy', 'loopback');
  const postAsNewClient = (path, input) =>
    request(isolated)
      .post('/api/auth/' + path)
      .set('X-Forwarded-For', '198.51.100.81')
      .send(input);
  const addresses = [];
  try {
    const customer = { ...account, email: randomUUID() + '@example.test' };
    addresses.push(customer.email);
    const acknowledged = { success: true, data: { accepted: true } };
    env.ASSESSMENT_MODE = false;
    const newAccount = await postAsNewClient('register', customer).expect(202);
    const duplicate = await postAsNewClient('signup', { ...customer, password: randomUUID() }).expect(202);
    const legacyAliasRetry = await postAsNewClient('register', customer).expect(202);
    for (const reply of [newAccount, duplicate, legacyAliasRetry]) {
      assert.deepEqual(reply.body, acknowledged);
      assert.equal(reply.headers['cache-control'], 'no-store');
    }
    assert.equal(
      Number(duplicate.headers['ratelimit-remaining']),
      Number(newAccount.headers['ratelimit-remaining']) - 1
    );
    assert.equal(await prisma.user.count({ where: { email: customer.email } }), 1);

    env.ASSESSMENT_MODE = true;
    const assessmentCustomer = { ...account, email: randomUUID() + '@example.test' };
    addresses.push(assessmentCustomer.email);
    assert.equal(
      (await postAsNewClient('register', assessmentCustomer).expect(201)).body.data.role,
      'CUSTOMER'
    );
    assert.equal(
      (await postAsNewClient('register', assessmentCustomer).expect(409)).body.error.code,
      'REGISTRATION_UNAVAILABLE'
    );
    assert.deepEqual((await postAsNewClient('signup', assessmentCustomer).expect(202)).body, acknowledged);
  } finally {
    env.ASSESSMENT_MODE = previous;
    await prisma.user.deleteMany({ where: { email: { in: addresses } } });
  }
});

test('refresh hashes and rotates cookies and replay revokes the whole family', async () => {
  const signedIn = await login();
  assert.equal(signedIn.status, 200);
  assert.match(signedIn.headers['set-cookie'][0], /HttpOnly; SameSite=Strict/);
  const cookie = getCookie(signedIn);
  assert.equal((await post('refresh').set('Cookie', cookie)).status, 403);
  const crossOrigin = await request(app)
    .options('/api/auth/refresh')
    .set('Origin', 'https://untrusted.example')
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'x-tomato-session');
  assert.equal(crossOrigin.headers['access-control-allow-origin'], undefined);
  const changed = await refresh(cookie);
  assert.equal(changed.status, 200);
  const next = getCookie(changed);
  assert.notEqual(next, cookie);
  const rows = await prisma.refreshSession.findMany({ where: { userId } });
  assert.ok(rows.every((row) => /^[a-f0-9]{64}$/.test(row.tokenHash) && !cookie.includes(row.tokenHash)));
  assert.equal((await refresh(cookie)).status, 401);
  assert.equal((await refresh(next)).status, 401);
});

test('logout revokes current and all families, and cleanup removes expired tokens', async () => {
  const one = await login(),
    two = await login(),
    three = await login();
  assert.equal((await sameOrigin('logout').set('Cookie', getCookie(one))).status, 204);
  assert.equal((await refresh(getCookie(one))).status, 401);
  const active = await refresh(getCookie(two));
  assert.equal(active.status, 200);
  assert.equal(
    (await sameOrigin('logout-all').set('Authorization', `Bearer ${active.body.data.accessToken}`)).status,
    204
  );
  assert.equal((await refresh(getCookie(active))).status, 401);
  assert.equal((await refresh(getCookie(three))).status, 401);
  const expiring = await login();
  await prisma.refreshSession.updateMany({
    where: { userId, revokedAt: null },
    data: { expiresAt: new Date(Date.now() - 1000) }
  });
  assert.equal((await refresh(getCookie(expiring))).status, 401);
  await sessionService.cleanupExpired();
  assert.equal(await prisma.refreshSession.count({ where: { userId, expiresAt: { lt: new Date() } } }), 0);
});
