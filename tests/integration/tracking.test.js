import '../setup/assertIsolation.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prisma } from '../../src/config/prisma.js';
import { redis, orderChannel, closeRedis } from '../../src/config/redis.js';
import { createFixture } from '../setup/fixtures.js';
import jwt from 'jsonwebtoken';
import { env } from '../../src/config/env.js';

let fixture, first, second, order;
const children = [];
async function startApi() {
  const child = fork(fileURLToPath(new URL('../fixtures/api-process.js', import.meta.url)), [], {
    env: process.env, stdio: ['ignore', 'pipe', 'pipe', 'ipc']
  });
  children.push(child);
  child.stdout.resume(); child.stderr.resume();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('API startup timed out.')), 10_000);
    child.once('message', message => { clearTimeout(timer); resolve(`http://127.0.0.1:${message.port}`); });
    child.once('exit', code => { clearTimeout(timer); reject(new Error(`API exited ${code}`)); });
  });
}
async function stopApi(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const done = new Promise(resolve => child.once('exit', resolve));
  child.kill('SIGTERM');
  await done;
}
async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Condition did not become true.');
}
before(async () => {
  fixture = await createFixture();
  order = await fixture.order({ status: 'READY', riderId: fixture.rider.id });
  first = await startApi(); second = await startApi();
});
test('independent APIs deliver location and status over Redis and release subscriptions', async () => {
  const path = `/api/orders/${order.id}/track`;
  const headers = { Authorization: `Bearer ${fixture.customer.token}` };
  assert.equal((await fetch(first + path)).status, 401);
  assert.equal((await fetch(first + path, { headers: { Authorization: `Bearer ${fixture.other.token}` } })).status, 403);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const stream = await fetch(first + path, { headers, signal: controller.signal });
    assert.equal(stream.status, 200);
    const reader = stream.body.getReader();
    let text = '';
    async function readUntil(pattern) {
      while (!pattern.test(text)) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('SSE closed early.');
        text += new TextDecoder().decode(chunk.value);
      }
    }
    await readUntil(/order\.snapshot/);
    const ping = await fetch(`${second}/api/riders/${fixture.rider.id}/location`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixture.riderUser.token}` },
      body: JSON.stringify({ latitude: 17.382, longitude: 78.482 })
    });
    assert.equal(ping.status, 200);
    await readUntil(/rider\.location/);
    const status = await fetch(`${second}/api/orders/${order.id}/status`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fixture.restaurantUser.token}` },
      body: JSON.stringify({ status: 'PICKED_UP' })
    });
    assert.equal(status.status, 200);
    await readUntil(/order\.status/);
    assert.match(text, /"latitude":17\.382/);
    assert.match(text, /"status":"PICKED_UP"/);
    controller.abort();
    await reader.cancel().catch(() => {});
    await waitFor(async () => Number((await redis.pubsub('NUMSUB', orderChannel(order.id)))[1]) === 0);
  } finally { clearTimeout(timer); controller.abort(); }
});
test('delayed location and old status events cannot expose coordinates or regress a terminal order', async () => {
  for (const terminal of ['DELIVERED', 'CANCELLED']) {
    const row = await fixture.order({ status: 'READY', riderId: fixture.rider.id });
    const path = first + '/api/orders/' + row.id + '/track';
    const headers = { Authorization: 'Bearer ' + fixture.customer.token };
    const response = await fetch(path, { headers, signal: AbortSignal.timeout(8000) });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    try {
      const initial = await reader.read();
      assert.match(new TextDecoder().decode(initial.value), /order\.snapshot/);
      await prisma.order.update({ where: { id: row.id }, data: { status: terminal } });
      await redis.publish(orderChannel(row.id), JSON.stringify({ type: 'rider.location', rider_id: fixture.rider.id, latitude: 1.23456, longitude: 2.34567 }));
      await redis.publish(orderChannel(row.id), JSON.stringify({ type: 'order.status', status: 'READY' }));
      let text = '';
      while (!text.includes('order.status')) {
        const chunk = await reader.read();
        assert.equal(chunk.done, false);
        text += new TextDecoder().decode(chunk.value);
      }
      assert.match(text, new RegExp('"status":"' + terminal + '"'));
      assert.match(text, /"latitude":null/);
      assert.doesNotMatch(text, /1\.23456|"status":"READY"|rider\.location/);
    } finally { await reader.cancel(); }
    await waitFor(async () => Number((await redis.pubsub('NUMSUB', orderChannel(row.id)))[1]) === 0);
  }
});
test('existing streams close at JWT expiry and expired reconnect gets 401', async () => {
  const token = jwt.sign({ role: 'CUSTOMER' }, env.JWT_SECRET, { issuer: 'tomato-live', subject: fixture.customer.id, expiresIn: 3 });
  const headers = { Authorization: 'Bearer ' + token };
  const url = first + '/api/orders/' + order.id + '/track';
  const stream = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  assert.equal(stream.status, 200);
  assert.match(await stream.text(), /order\.snapshot/);
  assert.equal((await fetch(url, { headers })).status, 401);
  await waitFor(async () => Number((await redis.pubsub('NUMSUB', orderChannel(order.id)))[1]) === 0);
});
after(async () => {
  for (const child of children) await stopApi(child);
  if (fixture) await fixture.cleanup();
  await closeRedis();
  await prisma.$disconnect();
});
