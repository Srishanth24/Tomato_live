import { spawn } from 'node:child_process';
import { randomBytes, createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const root = resolve(import.meta.dirname, '../..');
const project = 'tomato-ui-' + randomBytes(5).toString('hex');
const password = randomBytes(24).toString('hex');
const octet = 81 + (randomBytes(1)[0] % 110);
const port = await new Promise((done, fail) => {
  const socket = createServer();
  socket.once('error', fail).listen(0, '127.0.0.1', () => {
    const { port } = socket.address();
    socket.close(() => done(port));
  });
});
const origin = 'http://127.0.0.1:' + port;
const env = {
  ...process.env,
  HTTP_BIND_ADDRESS: '127.0.0.1',
  HTTP_PORT: String(port),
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
  ENABLE_INTERACTIVE_DEMO: 'true',
  RATE_LIMIT_EVAL_MAX: '4',
  PROXY_IP: '172.30.' + octet + '.10',
  TRUST_PROXY: '172.30.' + octet + '.10',
  APP_SUBNET: '172.30.' + octet + '.0/24',
  OPENAI_API_KEY: '',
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
function docker(...args) {
  return new Promise((done, fail) => {
    const child = spawn('docker', [...compose, ...args], { cwd: root, env, stdio: 'inherit' });
    child.once('error', fail);
    child.once('exit', (code) => (code === 0 ? done() : fail(new Error('docker exit ' + code))));
  });
}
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
function webhook(event, invalid = false) {
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = invalid
    ? '0'.repeat(64)
    : createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET)
        .update(timestamp + '.' + JSON.stringify(event))
        .digest('hex');
  return request('/payments/webhook', {
    body: event,
    headers: { 'X-Signature': 't=' + timestamp + ',v1=' + signature }
  });
}
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const screenshots = process.env.SMOKE_SCREENSHOTS;
if (screenshots) mkdirSync(screenshots, { recursive: true });
function capture(page, name, fullPage = false) {
  return screenshots
    ? page.screenshot({ path: resolve(screenshots, name + '.png'), animations: 'disabled', fullPage })
    : undefined;
}
const faults = [];
function monitor(page) {
  page.on('pageerror', (error) => faults.push(error.message));
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin === origin && url.pathname.startsWith('/api/') && response.status() >= 500) {
      faults.push(response.request().method() + ' ' + url.pathname + ' returned ' + response.status());
    }
  });
}
function mapMarkerOffset(page) {
  return page.locator('.tracking-card .leaflet-host').evaluate((map) => {
    const frame = map.getBoundingClientRect();
    const marker = map.querySelector('.leaflet-overlay-pane path').getBoundingClientRect();
    return { x: marker.x + marker.width / 2 - frame.x, y: marker.y + marker.height / 2 - frame.y };
  });
}
async function noOverflow(page) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
}
async function walkthrough(browser, mobile = false) {
  const page = await browser.newPage({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }
  });
  monitor(page);
  if (mobile) {
    await page.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({ status: 503 }));
  }
  const click = (name) =>
    page.getByRole('button', { name, exact: typeof name === 'string' }).click({ timeout: 40000 });
  try {
    await page.goto(origin);
    const started = Date.now();
    await page.getByRole('link', { name: 'Launch Interactive Demo' }).waitFor();
    if (!mobile) await capture(page, 'release-landing', true);
    await page.getByRole('link', { name: 'Launch Interactive Demo' }).click();
    await click(mobile ? /^Rider capacity/ : /^Concurrent acceptance/);
    await click(mobile ? 'Start capacity session' : 'Start demo session');
    await page.getByLabel('Tomato masala bowl quantity').waitFor();
    await page.reload();
    await page.getByLabel('Restaurant', { exact: true }).selectOption({ label: 'Tomato Test Kitchen' });
    await click('Add one Tomato masala bowl');
    await click('Place order');
    await page.getByRole('button', { name: /Pay .*mock/ }).waitFor();
    const { actors, order } = await page.evaluate(() => ({
      actors: JSON.parse(sessionStorage.getItem('tomato.interactive.actors')),
      order: JSON.parse(sessionStorage.getItem('tomato.interactive.order'))
    }));
    const customer = actors.customers[0],
      rider = actors.riders[0],
      restaurant = actors.restaurants[0];
    const first = await request('/orders/' + order, { token: customer.token });
    assert.equal(first.body.data.total, 240);
    assert.equal(first.body.data.paymentStatus, 'PENDING');
    assert.equal((await request('/orders/' + order, { token: rider.token })).status, 403);
    assert.equal((await fetch(origin + '/api/orders/' + order + '/track')).status, 401);
    await click('Retry with the same idempotency key');
    await page.getByText('Checkout replay returned the original order.').waitFor();
    assert.equal(
      (await page.locator('.demo-identifiers code').allTextContents()).every((id) => id === order),
      true
    );
    if (!mobile) {
      await click('Overview');
      await click(/^Authentication/);
      await click('Check roles and unauthorized access');
      await page.getByText(/CUSTOMER, RESTAURANT, RIDER.*HTTP 403/).waitFor();
      await capture(page, 'release-demo-overview');
      await click(/^Concurrent acceptance/);
    }
    await click('Restaurant');
    assert.equal(await page.getByRole('button', { name: /Accept order/ }).isEnabled(), false);
    const unpaid = await request('/orders/' + order + '/status', {
      token: restaurant.token,
      body: { status: 'ACCEPTED' }
    });
    assert.equal(unpaid.status, 409);
    await click('Try skipping to READY');
    await page.getByText(/Illegal transition response: HTTP 409/).waitFor();
    await click('Try unpaid acceptance');
    await page.getByText(/Unpaid acceptance response: HTTP 409/).waitFor();
    await click('Customer');
    await click(/Pay .*mock/);
    await click('Replay mock payment event');
    await page.getByText(/Duplicate mock provider event recognised/).waitFor();
    await click(/Continue as restaurant/);
    await click(/Accept order/);
    await click('Mark food ready');
    await click('Continue as rider');
    await click('Start simulated pings');
    await page.getByText(/seconds remaining/).waitFor({ timeout: 40000 });
    await click(mobile ? 'Accept offer' : 'Race two acceptance requests');
    await page.getByText(/Assignment confirmed for/).waitFor();
    if (!mobile) {
      const response = await page.getByText(/Concurrent responses:/).innerText();
      assert.match(response, /assignment committed/);
      assert.match(response, /idempotent replay/);
    }
    await page.getByText(/^Rider position/).waitFor();
    if (mobile) await page.getByText(/Map tiles unavailable/).waitFor();
    await page.locator('.inspection summary').click();
    const acceptanceRequests = page.getByText('/api/riders/:id/offers/:offerId/accept', { exact: false });
    await acceptanceRequests.first().waitFor();
    assert.equal(await acceptanceRequests.count(), mobile ? 1 : 2);
    const inspection = await page.locator('.inspection').innerText();
    assert.ok(
      !inspection.includes(customer.token) && !inspection.includes(rider.token) && !inspection.includes(order)
    );
    if (!mobile) {
      await page.locator('.demo-progress').scrollIntoViewIfNeeded();
      await capture(page, 'release-demo-tracking');
    }
    await click('Confirm pickup');
    const beforeMovement = await mapMarkerOffset(page);
    const moved = page.waitForResponse(
      (response) =>
        response.url().endsWith('/location') && response.request().postDataJSON()?.latitude === 17.387
    );
    await click('Simulate movement');
    assert.equal((await moved).status(), 200);
    await page.getByLabel('Current rider coordinates').filter({ hasText: '17.38700, 78.49200' }).waitFor();
    const afterMovement = await mapMarkerOffset(page);
    assert.ok(Math.hypot(afterMovement.x - beforeMovement.x, afterMovement.y - beforeMovement.y) > 2);
    if (mobile) {
      await click('Try a second order at capacity');
      await page.getByText('No offer or assignment while Rider 1 is full').waitFor();
    }
    await click('AI Support');
    await click('Where is my order?');
    await page.locator('.answer').first().waitFor();
    await click('Why is my order late?');
    await page.locator('.answer').nth(1).waitFor();
    await click('Has my payment succeeded?');
    await page
      .locator('.answer')
      .nth(2)
      .filter({ hasText: /Payment status: SUCCEEDED/ })
      .waitFor();
    if (!mobile) {
      await click('What is my ETA?');
      await page.locator('.answer').nth(3).waitFor();
      await click('Engineering');
      await click('Run isolated rate-limit probe');
      await page.getByText(/Isolated probe responses: Succeeded · Succeeded · HTTP 429/).waitFor();
      await page.locator('.inspection').scrollIntoViewIfNeeded();
      await capture(page, 'release-demo-inspector');
    }
    await click('Rider');
    await click('Confirm delivery');
    await page.getByText('Delivery complete', { exact: true }).waitFor();
    await page.getByText('Live coordinates are hidden after the order closes.').waitFor();
    if (mobile) {
      await click('Accept capacity order offer');
      await page.getByText('Second assignment confirmed').waitFor();
      const attempt = await page.evaluate(() =>
        JSON.parse(sessionStorage.getItem('tomato.interactive.attempt'))
      );
      const third = await request('/orders', {
        token: customer.token,
        body: attempt.body,
        headers: { 'Idempotency-Key': 'browser-third-capacity-order' }
      });
      assert.equal(third.status, 409);
      assert.equal(third.body.error.code, 'DEMO_ORDER_LIMIT');
    }
    await noOverflow(page);
    if (mobile) {
      await page.getByRole('button', { name: 'Open navigation' }).click();
      await page.getByRole('navigation', { name: 'Workspace', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Close navigation', exact: true }).last().click();
      await page.locator('.demo-progress').scrollIntoViewIfNeeded();
      await capture(page, 'release-demo-mobile');
    } else {
      await page.locator('.timeline').scrollIntoViewIfNeeded();
      await capture(page, 'release-demo-delivered');
    }
    assert.equal(
      (await request('/orders/' + order, { token: customer.token })).body.data.status,
      'DELIVERED'
    );
    assert.equal(
      (
        await request('/orders/' + order + '/status', {
          token: restaurant.token,
          body: { status: 'CANCELLED' }
        })
      ).status,
      409
    );
    await click('End demo session');
    await page
      .getByRole('button', { name: mobile ? 'Start capacity session' : 'Start demo session' })
      .waitFor();
    console.log(
      'PASS guided synthetic delivery, support, tracking and reset at ' +
        (mobile ? '390px' : '1440px') +
        ' in ' +
        Math.round((Date.now() - started) / 1000) +
        ' seconds'
    );
    return { customer, order, rider };
  } finally {
    await page.close();
  }
}

async function expiryWalkthrough(browser) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  monitor(page);
  const click = (name) =>
    page.getByRole('button', { name, exact: typeof name === 'string' }).click({ timeout: 40000 });
  try {
    await page.goto(origin + '/demo');
    await click(/^Offer expiry/);
    await click('Start demo session');
    await click('Add one Tomato masala bowl');
    await click('Place order');
    await click(/Pay .*mock/);
    await click(/Continue as restaurant/);
    await click(/Accept order/);
    await click('Rider');
    await click('Start simulated pings');
    await click('Start Rider 2 pings');
    await page.getByText(/Last accepted ping/).waitFor();
    await click('Restaurant');
    await click('Mark food ready');
    await click('Continue as rider');
    await page.getByText('Incoming offer · Rider 1', { exact: true }).waitFor({ timeout: 35000 });
    await click('Try accepting the expired offer');
    await page.getByText(/Late acceptance response: HTTP 409/).waitFor();
    await page.getByText('Replacement offer observed for Rider 2.').waitFor({ timeout: 40000 });
    await capture(page, 'release-demo-expiry');
    await click('Accept offer');
    await page.getByText(/Assignment confirmed for Evaluation Rider 2/).waitFor();
    const riderTwoId = await page.evaluate(
      () => JSON.parse(sessionStorage.getItem('tomato.interactive.actors')).riders[1].id
    );
    await click('Stop simulated pings');
    const resumed = page.waitForResponse((response) =>
      response.url().endsWith('/riders/' + riderTwoId + '/location')
    );
    await click('Start simulated pings');
    assert.equal((await resumed).status(), 200);
    await click('Simulate movement');
    await page.getByLabel('Current rider coordinates').filter({ hasText: '17.38700, 78.49200' }).waitFor();
    console.log(
      'PASS guided nearest-rider selection, real offer expiry, late acceptance and Rider 2 reassignment'
    );
  } finally {
    await page.close();
  }
}

let browser;
try {
  await docker('up', '-d', '--build', '--wait', '--wait-timeout', '180');
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_BROWSER || (existsSync(edge) ? edge : undefined),
    headless: true
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  monitor(page);
  await page.goto(origin + '/sign-in');
  await page.getByRole('heading', { name: 'Welcome back.' }).waitFor();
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
  await page.getByRole('heading', { name: /From kitchen/ }).waitFor();

  const desktop = await walkthrough(browser);
  const mobile = await walkthrough(browser, true);
  await expiryWalkthrough(browser);
  assert.equal(
    (
      await request('/demo/orders/' + desktop.order + '/payment', {
        token: mobile.customer.token,
        method: 'POST'
      })
    ).status,
    404
  );
  const actorsBody = {
    customers: 1,
    restaurants: 1,
    riders: 1,
    near: { lat: 17.385, lng: 78.4867 },
    rider_capacity: 2
  };
  const legacy = await request('/eval/actors', { body: actorsBody });
  assert.equal(legacy.status, 201);
  assert.deepEqual(Object.keys(legacy.body).sort(), ['customers', 'restaurants', 'riders']);
  assert.equal((await request('/demo/session', { method: 'POST' })).status, 429);
  const {
    customers: [customer],
    restaurants: [restaurant],
    riders: [rider]
  } = legacy.body;
  const putStatus = (id, status) =>
    request('/orders/' + id + '/status', { token: restaurant.token, body: { status } });
  async function createOrder(total) {
    return request('/orders', {
      token: customer.token,
      headers: { 'Idempotency-Key': randomBytes(16).toString('hex') },
      body: { restaurantId: restaurant.id, total, deliveryLatitude: 17.39, deliveryLongitude: 78.49 }
    });
  }
  async function ready(id, total) {
    const payment = {
      id: 'qa-' + randomBytes(6).toString('hex'),
      type: 'payment.succeeded',
      data: { order_id: id, amount: total }
    };
    assert.equal((await webhook(payment, true)).status, 401);
    assert.equal(
      (await webhook({ ...payment, data: { ...payment.data, amount: total - 1 } })).body.error.code,
      'PAYMENT_AMOUNT_MISMATCH'
    );
    assert.equal((await webhook(payment)).body.data.processed, true);
    assert.equal((await webhook(payment)).body.data.duplicate, true);
    assert.equal((await putStatus(id, 'ACCEPTED')).status, 200);
    assert.equal((await putStatus(id, 'READY')).status, 200);
  }
  assert.equal((await createOrder(250.001)).status, 400);
  const cancelled = (await createOrder(112)).body.data.id;
  await request('/orders/' + cancelled + '/status', { token: customer.token, body: { status: 'CANCELLED' } });
  assert.equal(
    (await request('/orders/' + cancelled, { token: customer.token })).body.data.status,
    'CANCELLED'
  );
  async function openWorkspace(actor, role) {
    await page.goto(origin);
    const claims = JSON.parse(Buffer.from(actor.token.split('.')[1], 'base64url').toString('utf8'));
    await page.evaluate((value) => sessionStorage.setItem('tomato.session', JSON.stringify(value)), {
      accessToken: actor.token,
      tokenType: 'Bearer',
      user: { id: claims.sub, role, name: role }
    });
    await page.reload();
  }
  await openWorkspace(rider, 'RIDER');
  await page.context().grantPermissions(['geolocation'], { origin });
  await page.context().setGeolocation({ latitude: 17.385, longitude: 78.4867 });
  await page.getByRole('button', { name: 'Use my location' }).click();
  const rejected = (await createOrder(174)).body.data.id;
  await ready(rejected, 174);
  await page.getByRole('button', { name: 'Reject', exact: true }).click({ timeout: 40000 });
  await page.getByText('Offer rejected.').waitFor();
  assert.equal((await request('/orders/' + rejected, { token: customer.token })).body.data.rider, null);
  assert.equal((await putStatus(rejected, 'CANCELLED')).status, 200);
  const expiring = (await createOrder(198)).body.data.id;
  await ready(expiring, 198);
  await page.getByRole('button', { name: 'Accept', exact: true }).waitFor({ timeout: 40000 });
  const offersPath = '/riders/' + rider.id + '/offers';
  const offer = (await request(offersPath, { token: rider.token })).body.offers.find(
    (row) => row.order_id === expiring
  );
  assert.ok(offer);
  await page
    .getByRole('button', { name: 'Accept', exact: true })
    .waitFor({ state: 'hidden', timeout: 40000 });
  const late = await request(offersPath + '/' + offer.offer_id + '/accept', {
    token: rider.token,
    method: 'POST'
  });
  assert.equal(late.status, 409);
  assert.match(late.body.error.code, /OFFER_(EXPIRED|UNAVAILABLE)/);
  assert.equal((await request('/orders/' + expiring, { token: customer.token })).body.data.rider, null);
  await page.getByRole('button', { name: 'Go offline' }).click();
  await page.getByText('Offline', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Go online' }).click();
  await page.getByText('Online', { exact: true }).waitFor();
  assert.equal((await putStatus(expiring, 'CANCELLED')).status, 200);
  console.log('PASS normal rider rejection, expiry and availability; signed webhook verification and replay');

  await openWorkspace(restaurant, 'RESTAURANT');
  await page.getByLabel('Item name').fill('Browser smoke soup');
  await page.getByLabel('Price', { exact: true }).fill('42.55');
  await page.getByRole('button', { name: 'Add menu item' }).click();
  await page.getByRole('button', { name: 'Mark unavailable' }).waitFor();
  assert.ok((await request('/restaurants')).body.data.some((row) => row.id === restaurant.id));
  const ordinary = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  monitor(ordinary);
  await ordinary.goto(origin + '/sign-in');
  await ordinary.getByLabel('Email address').fill(email);
  await ordinary.getByLabel('Password', { exact: true }).fill('Local-smoke-pass-123');
  await ordinary.getByRole('button', { name: 'Sign in', exact: true }).click();
  await ordinary.getByRole('button', { name: 'New order' }).click();
  await ordinary.getByLabel('Restaurant', { exact: true }).selectOption(restaurant.id);
  await ordinary.getByLabel('Browser smoke soup quantity').fill('2');
  await ordinary.getByLabel('Latitude', { exact: true }).fill('17.386');
  await ordinary.getByLabel('Longitude', { exact: true }).fill('78.487');
  await ordinary.getByRole('button', { name: 'Place order' }).click();
  await ordinary.getByText('Order placed. Total 85.10.').waitFor();
  const productOrder = new URL(ordinary.url()).pathname.split('/').at(-1);
  await page
    .getByRole('button')
    .filter({ hasText: '#' + productOrder.slice(-8) })
    .click({ timeout: 15000 });
  assert.equal(await page.getByRole('button', { name: 'Accept order' }).isEnabled(), false);
  assert.equal(
    (
      await webhook({
        id: 'qa-menu-' + randomBytes(6).toString('hex'),
        type: 'payment.succeeded',
        data: { order_id: productOrder, amount: 85.1 }
      })
    ).body.data.processed,
    true
  );
  await page.getByLabel('Preparation minutes').fill('15');
  await page.getByRole('button', { name: 'Accept order' }).click({ timeout: 15000 });
  await page.getByRole('button', { name: 'Mark ready' }).click({ timeout: 15000 });
  await openWorkspace(rider, 'RIDER');
  await page.getByRole('button', { name: 'Use my location' }).click({ timeout: 15000 });
  await page
    .locator('.offer')
    .filter({ hasText: '#' + productOrder.slice(-8) })
    .getByRole('button', { name: 'Accept', exact: true })
    .click({ timeout: 40000 });
  await page.getByRole('button', { name: 'Confirm pickup' }).click({ timeout: 15000 });
  await page.getByRole('button', { name: 'Confirm delivery' }).click({ timeout: 15000 });
  await page.getByLabel('Delivery queue').selectOption('history');
  await page
    .getByText('#' + productOrder.slice(-8), { exact: false })
    .first()
    .waitFor();
  await ordinary.reload();
  await ordinary.getByText('Live coordinates are hidden after the order closes.').waitFor();
  console.log('PASS ordinary menu checkout, kitchen queue, rider workspace, history and refresh sessions');

  env.ENABLE_INTERACTIVE_DEMO = 'false';
  await docker('up', '-d', '--no-build', '--wait', '--wait-timeout', '90');
  assert.deepEqual(await request('/demo'), {
    status: 200,
    body: { success: true, data: { enabled: false } }
  });
  assert.equal((await request('/demo/session', { method: 'POST' })).status, 404);
  assert.equal(
    (
      await request('/demo/orders/' + desktop.order + '/payment', {
        token: desktop.customer.token,
        method: 'POST'
      })
    ).status,
    404
  );
  const disabled = await browser.newPage();
  await disabled.goto(origin + '/demo');
  await disabled.getByText('The interactive demo is available on the assessment instance.').waitFor();
  assert.equal(await disabled.getByRole('link', { name: 'Launch Interactive Demo' }).count(), 0);
  assert.deepEqual(faults, []);
  console.log('PASS disabled demo behind the same production Nginx configuration');
  console.log('Browser smoke passed on desktop and mobile.');
} finally {
  await browser?.close();
  await docker('down', '--volumes', '--remove-orphans', '--rmi', 'local');
}
