import { spawn } from 'node:child_process';
import { randomBytes, createHash, createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(import.meta.dirname, '../..');
const frontend = resolve(root, 'frontend');
const project = 'tomato-ui-' + randomBytes(5).toString('hex');
const password = randomBytes(24).toString('hex');
const octet = 81 + (randomBytes(1)[0] % 110);
async function freePort() {
  const socket = createServer();
  await new Promise((done, fail) => socket.once('error', fail).listen(0, '127.0.0.1', done));
  const port = socket.address().port;
  await new Promise((done) => socket.close(done));
  return port;
}
const apiPort = await freePort(),
  uiPort = await freePort();
const origin = 'http://127.0.0.1:' + apiPort,
  ui = 'http://127.0.0.1:' + uiPort;
const env = {
  ...process.env,
  HTTP_BIND_ADDRESS: '127.0.0.1',
  HTTP_PORT: String(apiPort),
  POSTGRES_USER: 'tomato',
  POSTGRES_DB: 'tomato_live',
  POSTGRES_PASSWORD: password,
  DATABASE_URL: 'postgresql://tomato:' + password + '@postgres:5432/tomato_live',
  REDIS_PASSWORD: password,
  REDIS_URL: 'redis://:' + password + '@redis:6379',
  JWT_SECRET: randomBytes(48).toString('hex'),
  PAYMENT_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
  ENABLE_EVAL_ACTORS: 'true',
  ASSESSMENT_MODE: 'true',
  RATE_LIMIT_EVAL_MAX: '1',
  PROXY_IP: '172.30.' + octet + '.10',
  TRUST_PROXY: '172.30.' + octet + '.10',
  APP_SUBNET: '172.30.' + octet + '.0/24',
  OPENAI_API_KEY: '',
  DEMO_API_ORIGIN: origin,
  VITE_DEV_API_ORIGIN: origin,
  VITE_API_BASE_URL: '/api',
  VITE_ENABLE_DEMO: 'true',
  NODE_ENV: 'development'
};
const compose = [
  'compose',
  '--env-file',
  '.env.production.example',
  '-f',
  'compose.production.yml',
  '-p',
  project
];
function command(program, args, cwd = root) {
  const child = spawn(program, args, { cwd, env, stdio: 'inherit' });
  const done = new Promise((resolvePromise, reject) => {
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolvePromise() : reject(new Error(program + ' exit ' + code))
    );
  });
  return { child, done };
}
const docker = (...args) => command('docker', [...compose, ...args]).done;
async function waitFor(url) {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return;
    } catch {
      /* Startup is polled until the service binds. */
    }
    await new Promise((done) => setTimeout(done, 500));
  }
  throw new Error('Service did not become ready: ' + url);
}
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
let browser, vite;
try {
  await docker('up', '-d', '--build', '--wait', '--wait-timeout', '180');
  vite = command(
    process.execPath,
    [
      resolve(frontend, 'node_modules/vite/bin/vite.js'),
      '--host',
      '127.0.0.1',
      '--port',
      String(uiPort),
      '--strictPort'
    ],
    frontend
  );
  void vite.done.catch(() => {});
  await waitFor(ui);
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_BROWSER || (existsSync(edge) ? edge : undefined),
    headless: true
  });
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  const faults = [];
  page.on('pageerror', (error) => faults.push(error.message));
  const screenshots = process.env.SMOKE_SCREENSHOTS;
  if (screenshots) mkdirSync(screenshots, { recursive: true });
  await page.goto(origin + '/demo');
  await page.getByRole('heading', { name: 'Welcome back.' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Open Demo Lab' }).count(), 0);
  if (screenshots) await page.screenshot({ path: resolve(screenshots, 'sign-in.png') });
  await page.getByRole('button', { name: 'Create an account', exact: true }).click();
  await page.getByLabel('Full name').fill('Smoke Customer');
  const email = 'smoke-' + project + '@example.test';
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Local-smoke-pass-123');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await page.getByText('Registration received. Sign in to continue.').waitFor();
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Incorrect-test-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('alert').getByText('Email or password is incorrect.').waitFor();
  await page.getByLabel('Password', { exact: true }).fill('Local-smoke-pass-123');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Orders', exact: true }).waitFor();
  await page.getByText('No orders yet').waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Orders', exact: true }).waitFor();
  const cookieScope = origin + '/api/auth/refresh';
  const refreshCookie = (await page.context().cookies(cookieScope)).find(
    (cookie) => cookie.name === 'tomato_refresh'
  );
  assert.ok(refreshCookie?.httpOnly && refreshCookie.secure && refreshCookie.sameSite === 'Strict');
  await page.evaluate(() => {
    const session = JSON.parse(sessionStorage.getItem('tomato.session'));
    sessionStorage.setItem(
      'tomato.session',
      JSON.stringify({ ...session, accessToken: 'expired-browser-cache' })
    );
  });
  const refreshed = page.waitForResponse(
    (response) => response.url().endsWith('/api/auth/refresh') && response.request().method() === 'POST'
  );
  await page.reload();
  assert.equal((await refreshed).status(), 200);
  await page.getByRole('heading', { name: 'Orders', exact: true }).waitFor();
  const rotatedCookie = (await page.context().cookies(cookieScope)).find(
    (cookie) => cookie.name === 'tomato_refresh'
  );
  assert.ok(rotatedCookie && rotatedCookie.value !== refreshCookie.value);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('heading', { name: 'Welcome back.' }).waitFor();
  await page.goto(ui);
  await page.getByRole('button', { name: 'Open Demo Lab' }).click();
  await page.getByRole('button', { name: 'Provision actors' }).click();
  await page.getByLabel('Order total').waitFor();
  await page.reload();
  await page.getByLabel('Order total').waitFor();
  const actors = await page.evaluate(() => JSON.parse(sessionStorage.getItem('tomato.demo.actors')));
  const customer = actors.customers[0],
    rider = actors.riders[0],
    restaurant = actors.restaurants[0];
  async function request(path, { token, body, method = body ? 'POST' : 'GET', headers = {} } = {}) {
    const response = await fetch(origin + '/api' + path, {
      method,
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...headers
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000)
    });
    return { status: response.status, body: await response.json() };
  }
  assert.equal(
    (
      await request('/eval/actors', {
        body: {
          customers: 1,
          restaurants: 1,
          riders: 1,
          near: { lat: 17.385, lng: 78.4867 },
          rider_capacity: 2
        }
      })
    ).status,
    429
  );
  await page.getByLabel('Order total').fill('250.001');
  await page.getByRole('button', { name: 'Place order' }).click();
  await page
    .getByRole('alert')
    .getByText(/up to two decimal places/)
    .waitFor();
  await page.getByLabel('Order total').fill('250');
  await page.getByRole('button', { name: 'Place order' }).click();
  await page.getByText('Record payment locally').waitFor();
  const commandText = await page.locator('.command code').innerText();
  const order = commandText.split(' ')[2];
  assert.equal((await request('/orders/' + order, { token: rider.token })).status, 403);
  assert.equal((await fetch(origin + '/api/orders/' + order + '/track')).status, 401);
  await page.getByRole('button', { name: 'Restaurant', exact: true }).click();
  await page.getByRole('button', { name: 'Accept order' }).click();
  await page
    .getByRole('alert')
    .filter({ hasText: /payment/i })
    .waitFor();
  const payment = {
    id: 'qa-payment-' + randomBytes(6).toString('hex'),
    type: 'payment.succeeded',
    data: { order_id: order, amount: 249 }
  };
  const timestamp = Math.floor(Date.now() / 1000);
  const sign = (event) =>
    createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET)
      .update(timestamp + '.' + JSON.stringify(event))
      .digest('hex');
  const webhook = (event, signature) =>
    request('/payments/webhook', {
      body: event,
      headers: { 'X-Signature': 't=' + timestamp + ',v1=' + signature }
    });
  assert.equal((await webhook(payment, '0'.repeat(64))).status, 401);
  assert.equal((await webhook(payment, sign(payment))).body.error.code, 'PAYMENT_AMOUNT_MISMATCH');
  await command(process.execPath, ['scripts/demo-payment.js', order, '250']).done;
  // Wait for the same exact signed event to replay, rather than a second payment being inserted.
  const duplicate = {
    ...payment,
    id:
      'evt-demo-' +
      createHash('sha256')
        .update(order + ':250.00')
        .digest('hex'),
    data: { order_id: order, amount: 250 }
  };
  assert.equal((await webhook(duplicate, sign(duplicate))).body.data.duplicate, true);
  await page.getByRole('button', { name: 'Accept order' }).click();
  await page.getByRole('button', { name: 'Mark ready' }).click();
  await page.getByRole('button', { name: 'Rider', exact: true }).click();
  await page.getByRole('button', { name: 'Start manual pings' }).click();
  await page.getByText('Last location sent at', { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Accept', exact: true }).click({ timeout: 35000 });
  await page.getByText('Assignment confirmed by the API.').waitFor();
  await page.getByText('Rider position', { exact: false }).waitFor();
  if (screenshots) await page.screenshot({ path: resolve(screenshots, 'tracking.png'), fullPage: true });
  await page.getByRole('button', { name: 'Restaurant', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm pickup' }).click();
  await page.getByRole('button', { name: 'Confirm delivery' }).click();
  await page.getByText('Live coordinates are hidden after the order closes.').waitFor();
  await page.getByRole('button', { name: 'Has my payment succeeded?' }).click();
  await page.getByText(/Payment status: SUCCEEDED/).waitFor();
  assert.equal(
    (
      await request('/orders/' + order + '/status', {
        token: restaurant.token,
        body: { status: 'CANCELLED' }
      })
    ).status,
    409
  );
  console.log(
    'PASS delivery, session reload, provision cooldown, invalid input, role access, unpaid order, bad signature, wrong amount, payment replay, SSE and support'
  );

  async function newOrder(total) {
    await page.getByRole('button', { name: 'Customer', exact: true }).click();
    const previous = await page.locator('.command code').innerText();
    await page.getByLabel('Order total').fill(String(total));
    await page.getByRole('button', { name: 'Place order' }).click();
    await page.waitForFunction(
      (old) => document.querySelector('.command code')?.textContent !== old,
      previous
    );
    return (await page.locator('.command code').innerText()).split(' ')[2];
  }
  async function verifyStatus(id, status) {
    const response = await request('/orders/' + id, { token: customer.token });
    assert.equal(response.status, 200);
    assert.equal(response.body.data.status, status);
  }
  async function ready(total) {
    const id = await newOrder(total);
    await command(process.execPath, ['scripts/demo-payment.js', id, String(total)]).done;
    await page.getByRole('button', { name: 'Restaurant', exact: true }).click();
    await page.getByRole('button', { name: 'Accept order' }).click();
    await page.getByRole('button', { name: 'Mark ready' }).click();
    await page.locator('.confirmed').getByText('Ready', { exact: true }).waitFor();
    await verifyStatus(id, 'READY');
    await page.getByRole('button', { name: 'Rider', exact: true }).click();
    return id;
  }
  const cancelled = await newOrder(112);
  await page.getByRole('button', { name: 'Cancel order', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  await page.getByText('Live coordinates are hidden after the order closes.').waitFor();
  await verifyStatus(cancelled, 'CANCELLED');
  console.log('PASS customer cancellation before payment');

  const rejected = await ready(174);
  await page.getByRole('button', { name: 'Reject', exact: true }).click({ timeout: 35000 });
  await page.getByText('Offer rejected.').waitFor();
  const afterRejection = await request('/orders/' + rejected, { token: customer.token });
  assert.equal(afterRejection.body.data.rider, null);
  await page.getByRole('button', { name: 'Restaurant', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel order', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm cancellation' }).click();
  await page.getByText('Live coordinates are hidden after the order closes.').waitFor();
  await verifyStatus(rejected, 'CANCELLED');
  console.log('PASS rider rejection and restaurant cancellation');

  const expiring = await ready(198);
  await page.getByRole('button', { name: 'Accept', exact: true }).waitFor({ timeout: 35000 });
  const offersPath = '/riders/' + rider.id + '/offers';
  const offer = (await request(offersPath, { token: rider.token })).body.offers.find(
    (row) => row.order_id === expiring
  );
  assert.ok(offer);
  // Wait for the visible offer to disappear after the real worker's expiry.
  await page
    .getByRole('button', { name: 'Accept', exact: true })
    .waitFor({ state: 'hidden', timeout: 40000 });
  const late = await request(offersPath + '/' + offer.offer_id + '/accept', {
    token: rider.token,
    method: 'POST'
  });
  assert.equal(late.status, 409);
  assert.match(late.body.error.code, /OFFER_(EXPIRED|UNAVAILABLE)/);
  const afterExpiry = await request('/orders/' + expiring, { token: customer.token });
  assert.equal(afterExpiry.body.data.rider, null);
  await page.getByRole('button', { name: 'Go offline' }).click();
  await page.getByText('Offline', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Go online' }).click();
  await page.getByText('Online', { exact: true }).waitFor();
  console.log('PASS real offer expiry, late acceptance conflict and rider availability controls');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('navigation', { name: 'Workspace' }).waitFor();
  const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  if (overflows || faults.length) throw new Error('Browser issues: ' + JSON.stringify({ overflows, faults }));

  await page.setViewportSize({ width: 1360, height: 900 });
  async function openWorkspace(actor, role) {
    await page.goto(origin + '/');
    const claims = JSON.parse(Buffer.from(actor.token.split('.')[1], 'base64url').toString('utf8'));
    await page.evaluate((value) => sessionStorage.setItem('tomato.session', JSON.stringify(value)), {
      accessToken: actor.token,
      tokenType: 'Bearer',
      user: { id: claims.sub, role, name: role }
    });
    await page.reload();
  }
  await openWorkspace(restaurant, 'RESTAURANT');
  await page.getByLabel('Item name').fill('Browser smoke soup');
  await page.getByLabel('Price', { exact: true }).fill('42.55');
  await page.getByRole('button', { name: 'Add menu item' }).click();
  await page.getByRole('button', { name: 'Mark unavailable' }).waitFor();
  const listedRestaurants = await request('/restaurants');
  assert.equal(listedRestaurants.status, 200);
  assert.ok(listedRestaurants.body.data.some((row) => row.id === restaurant.id));
  const normalCustomer = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  normalCustomer.on('pageerror', (error) => faults.push(error.message));
  await normalCustomer.goto(origin);
  await normalCustomer.getByLabel('Email address').fill(email);
  await normalCustomer.getByLabel('Password', { exact: true }).fill('Local-smoke-pass-123');
  await normalCustomer.getByRole('button', { name: 'Sign in', exact: true }).click();
  await normalCustomer.getByRole('button', { name: 'New order' }).click();
  await normalCustomer.getByLabel('Restaurant', { exact: true }).selectOption(restaurant.id);
  await normalCustomer.getByLabel('Browser smoke soup quantity').fill('2');
  await normalCustomer.getByLabel('Latitude', { exact: true }).fill('17.386');
  await normalCustomer.getByLabel('Longitude', { exact: true }).fill('78.487');
  await normalCustomer.getByRole('button', { name: 'Place order' }).click();
  await normalCustomer.getByText('Order placed. Total 85.10.').waitFor();
  const productOrder = new URL(normalCustomer.url()).pathname.split('/').at(-1);
  const queued = page.getByRole('button').filter({ hasText: '#' + productOrder.slice(-8) });
  await queued.click({ timeout: 15000 });
  assert.equal(await page.getByRole('button', { name: 'Accept order' }).isEnabled(), false);
  const purchase = {
    id: 'qa-menu-' + randomBytes(6).toString('hex'),
    type: 'payment.succeeded',
    data: { order_id: productOrder, amount: 85.1 }
  };
  assert.equal((await webhook(purchase, sign(purchase))).body.data.processed, true);
  await page.getByLabel('Preparation minutes').fill('15');
  await page.getByRole('button', { name: 'Accept order' }).click({ timeout: 15000 });
  await page.getByRole('button', { name: 'Mark ready' }).click({ timeout: 15000 });
  await openWorkspace(rider, 'RIDER');
  await page.context().grantPermissions(['geolocation'], { origin });
  await page.context().setGeolocation({ latitude: 17.385, longitude: 78.4867 });
  await page.getByRole('button', { name: 'Use my location' }).click({ timeout: 15000 });
  const productOffer = page.locator('.offer').filter({ hasText: '#' + productOrder.slice(-8) });
  await productOffer.getByText(/seconds remaining/).waitFor({ timeout: 40000 });
  await productOffer.getByRole('button', { name: 'Accept', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm pickup' }).click({ timeout: 15000 });
  await page.getByRole('button', { name: 'Confirm delivery' }).click({ timeout: 15000 });
  await page.getByLabel('Delivery queue').selectOption('history');
  await page
    .getByText('#' + productOrder.slice(-8), { exact: false })
    .first()
    .waitFor();
  await normalCustomer.reload();
  await normalCustomer.getByText('Live coordinates are hidden after the order closes.').waitFor();
  if (screenshots)
    await normalCustomer.screenshot({ path: resolve(screenshots, 'menu-order.png'), fullPage: true });
  await normalCustomer.close();
  if (faults.length) throw new Error('Browser issues: ' + JSON.stringify(faults));
  console.log(
    'PASS menu publication, server-priced checkout, kitchen queue and preparation, rider self-profile, offer deadline and delivery history'
  );
  console.log(
    'Browser smoke passed: registration, login, logout, demo actors, order, unpaid conflict, signed payment, READY, rider pings and offer acceptance, SSE, delivery, support and mobile navigation.'
  );
} finally {
  await browser?.close();
  vite?.child.kill();
  await docker('down', '--volumes', '--remove-orphans', '--rmi', 'local');
}
