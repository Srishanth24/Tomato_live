import crypto from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import { getDispatchQueue, closeDispatchQueue } from '../src/queues/dispatchQueue.js';

// Fixed assessment workload. The API, worker and database are real.
const ridersCount = 100;
const ordersCount = 300;
const scenario = process.env.ASSESSMENT_SCENARIO || 'evaluator';
const creationWindowMs = scenario === 'sustained' ? 900_000 : scenario === 'contention' ? 0 : 120_000;
const startedAt = Date.now();
const apiLatencies = [], statusCounts = {};
const trackingReaders = [], trackingTasks = [];
let sseEvents = 0, sseOpened = 0;
const pingIntervalMs = 5_000;
const near = { lat: 17.385, lng: 78.4867 };
const base = (process.env.SIM_BASE_URL || `http://127.0.0.1:${env.PORT}`).replace(/\/$/, '');
const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
const failures = [];
const orders = new Map();
const attempted = new Set();
const completions = new Set();
let retries = 0;
let requestCount = 0;
let offerConflicts = 0;
let probeId;
let expiry = { offered: false, lateAcceptanceStatus: null, verified: false };
let running = true;
let riders = [];
let restaurants = [];

async function api(path, { method = 'GET', token, body, headers = {}, expected = [200, 201] } = {}) {
  requestCount++;
  const requestStart = performance.now();
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000)
  });
  apiLatencies.push(performance.now() - requestStart);
  statusCounts[response.status] = (statusCounts[response.status] || 0) + 1;
  retries += Number(response.headers.get('x-transaction-retries') || 0);
  const data = await response.json();
  if (!expected.includes(response.status)) throw new Error(`${method} ${path} HTTP ${response.status} ${data.error?.code || ''}`);
  return { ...data, httpStatus: response.status };
}
async function limited(items, concurrency, action) {
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index++];
      try { await action(item); }
      catch (error) { failures.push(error.message); }
    }
  }));
}
async function locations() {
  await limited(riders.map((rider, index) => ({ rider, index })), 20, async ({ rider, index }) => {
    const angle = index * 2 * Math.PI / ridersCount;
    await api(`/api/riders/${rider.id}/location`, { method: 'POST', token: rider.token,
      body: { latitude: near.lat + Math.sin(angle) * 0.008, longitude: near.lng + Math.cos(angle) * 0.008 } });
  });
}
async function status(order, next) {
  return api(`/api/orders/${order.id}/status`, { method: 'POST', token: order.restaurant.token, body: { status: next } });
}
async function createOrder(customer, restaurant) {
  const result = await api('/api/orders', { method: 'POST', token: customer.token,
    headers: { 'Idempotency-Key': `assessment-${crypto.randomUUID()}` },
    body: { restaurantId: restaurant.id, total: 250, deliveryLatitude: near.lat + 0.002, deliveryLongitude: near.lng + 0.002 } });
  return { ...result.data, restaurant, customer };
}
async function payReady(order) {
  const event = { id: `evt-assessment-${order.id}`, type: 'payment.succeeded', data: { order_id: order.id, amount: order.total } };
  const raw = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto.createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET).update(`${timestamp}.${raw}`).digest('hex');
  await api('/api/payments/webhook', { method: 'POST', body: event, headers: { 'X-Signature': `t=${timestamp},v1=${signature}` } });
  await status(order, 'ACCEPTED');
  await status(order, 'READY');
}
function complete(order) {
  const task = (async () => {
    await sleep(8_000);
    await status(order, 'PICKED_UP');
    await sleep(20_000);
    await status(order, 'DELIVERED');
  })().catch(error => failures.push(error.message)).finally(() => completions.delete(task));
  completions.add(task);
}
async function pollOffers() {
  await limited(riders, 20, async rider => {
    const result = await api(`/api/riders/${rider.id}/offers`, { token: rider.token });
    for (const offer of result.offers) {
      if (offer.order_id === probeId || attempted.has(offer.offer_id)) continue;
      attempted.add(offer.offer_id);
      const response = await api(`/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, {
        method: 'POST', token: rider.token, expected: [200, 409] });
      if (response.httpStatus === 409) { offerConflicts++; continue; }
      const order = orders.get(offer.order_id);
      if (order) complete(order);
      else failures.push(`Accepted unknown order ${offer.order_id}`);
    }
  });
}
async function expiryProbe(customer, restaurant) {
  const order = await createOrder(customer, restaurant);
  probeId = order.id;
  await payReady(order);
  let offer;
  const deadline = Date.now() + 20_000;
  while (!offer && Date.now() < deadline) {
    offer = await prisma.dispatchOffer.findFirst({ where: { orderId: order.id }, orderBy: { createdAt: 'asc' } });
    if (!offer) await sleep(250);
  }
  if (!offer) { failures.push('Expiry probe did not receive an offer.'); await status(order, 'CANCELLED'); return; }
  expiry.offered = true;
  await sleep(offer.expiresAt.getTime() - Date.now() + 1000);
  const rider = riders.find(item => item.id === offer.riderId);
  const response = await api(`/api/riders/${rider.id}/offers/${offer.id}/accept`, { method: 'POST', token: rider.token, expected: [409] });
  expiry = { offered: true, lateAcceptanceStatus: response.httpStatus, verified: response.httpStatus === 409 };
  await status(order, 'CANCELLED');
}
function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * fraction) - 1];
}
async function metrics(failedBefore) {
  const ids = [...orders.keys()];
  const rows = await prisma.order.findMany({ where: { id: { in: ids } }, include: {
    history: true, offers: true, payments: true
  } });
  const reasons = {};
  const latencies = [];
  const events = [];
  let duplicates = 0;
  for (const order of rows) {
    const accepted = order.offers.filter(offer => offer.status === 'ACCEPTED');
    if (accepted.length > 1) duplicates++;
    const ready = order.history.find(item => item.newStatus === 'READY');
    const delivered = order.history.find(item => item.newStatus === 'DELIVERED');
    if (!order.riderId) {
      const reason = order.paymentStatus !== 'SUCCEEDED' ? 'payment_not_processed' : !ready ? 'not_ready'
        : order.offers.some(item => item.status === 'PENDING') ? 'offer_pending'
        : order.offers.length ? 'offers_without_assignment' : 'no_offer_recorded';
      reasons[reason] = (reasons[reason] || 0) + 1;
    }
    if (accepted[0]?.respondedAt && ready) latencies.push(accepted[0].respondedAt - ready.createdAt);
    if (accepted[0]?.respondedAt) {
      events.push({ rider: accepted[0].riderId, at: +accepted[0].respondedAt, delta: 1 });
      if (delivered) events.push({ rider: accepted[0].riderId, at: +delivered.createdAt, delta: -1 });
    }
  }
  const capacities = new Map(riders.map(rider => [rider.id, rider.capacity]));
  const loads = new Map();
  const violations = new Set();
  for (const event of events.sort((a, b) => a.at - b.at || a.delta - b.delta)) {
    const load = (loads.get(event.rider) || 0) + event.delta;
    loads.set(event.rider, load);
    if (load > capacities.get(event.rider)) violations.add(event.rider);
  }
  return {
    scenario: { name: scenario, elapsedMs: Date.now() - startedAt, riders: ridersCount, targetOrders: ordersCount, creationWindowMs, riderCapacity: 2, locationPingIntervalMs: pingIntervalMs, pickupDelayMs: 8000, deliveryDelayMs: 20000 },
    ordersCreated: rows.length, paymentsProcessed: rows.filter(order => order.paymentStatus === 'SUCCEEDED').length,
    ordersReachedReady: rows.filter(order => order.history.some(item => item.newStatus === 'READY')).length,
    ordersAssigned: rows.filter(order => order.riderId).length,
    ordersDelivered: rows.filter(order => order.status === 'DELIVERED').length,
    unassignedOrders: rows.filter(order => !order.riderId).length, unassignedReasons: reasons,
    dispatchExhaustedOrders: rows.filter(order => order.dispatchExhaustedAt).length,
    duplicateAssignments: duplicates, riderCapacityViolations: violations.size,
    expirationProbe: expiry, offerConflicts, requestCount, requestFailures: failures.length, failures,
    httpStatusCounts: statusCounts,
    apiLatencyMs: { samples: apiLatencies.length, p50: percentile(apiLatencies, .5), p95: percentile(apiLatencies, .95), p99: percentile(apiLatencies, .99) },
    sse: { opened: sseOpened, receivedChunks: sseEvents },
    queueCounts: await getDispatchQueue().getJobCounts(),
    transactionRetries: retries, dispatchLatencyMs: { samples: latencies.length, p50: percentile(latencies, .5), p95: percentile(latencies, .95), p99: percentile(latencies, .99) },
    failedBullMQJobs: Math.max(0, await getDispatchQueue().getFailedCount() - failedBefore)
  };
}

let locationLoop;
let offerLoop;
try {
  if (!env.ENABLE_EVAL_ACTORS) throw new Error('Assessment actors must be enabled on an isolated API.');
  const failedBefore = await getDispatchQueue().getFailedCount();
  const actors = await api('/api/eval/actors', { method: 'POST', body: { riders: ridersCount, restaurants: 10, customers: 10, near, rider_capacity: 2 } });
  riders = actors.riders;
  restaurants = actors.restaurants;
  const customers = actors.customers;
  await locations();
  locationLoop = (async () => { while (running) { await sleep(pingIntervalMs); if (running) await locations(); } })();
  offerLoop = (async () => { while (running) { await pollOffers(); if (running) await sleep(1000); } })();
  const probe = expiryProbe(customers[0], restaurants[0]).catch(error => failures.push(`Expiry probe: ${error.message}`));
  const start = Date.now();
  const workflows = [];
  for (let index = 0; index < ordersCount; index++) {
    await sleep(start + index * creationWindowMs / ordersCount - Date.now());
    workflows.push((async () => {
      const order = await createOrder(customers[index % customers.length], restaurants[index % restaurants.length]);
      orders.set(order.id, order);
      if (scenario === 'sustained' && index < 10) {
        const response = await fetch(base + '/api/orders/' + order.id + '/track', { headers: { Authorization: 'Bearer ' + order.customer.token } });
        if (!response.ok) throw new Error('Sustained SSE failed: ' + response.status);
        const reader = response.body.getReader();
        trackingReaders.push(reader); sseOpened++;
        trackingTasks.push((async () => { while (true) { const chunk = await reader.read(); if (chunk.done) return; sseEvents++; } })().catch(error => failures.push('SSE: ' + error.message)));
      }
      await payReady(order);
    })().catch(error => failures.push(error.message)));
  }
  await Promise.all(workflows);
  await probe;
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const delivered = await prisma.order.count({ where: { id: { in: [...orders.keys()] }, status: 'DELIVERED' } });
    if (delivered === ordersCount) break;
    await sleep(2000);
  }
  running = false;
  await Promise.all([locationLoop, offerLoop]);
  await Promise.all([...completions]);
  for (const reader of trackingReaders) await reader.cancel();
  await Promise.all(trackingTasks);
  const report = await metrics(failedBefore);
  console.log(JSON.stringify(report, null, 2));
  if (process.env.SIM_REPORT_PATH) await writeFile(process.env.SIM_REPORT_PATH, JSON.stringify(report, null, 2) + '\n');
  if (report.ordersAssigned !== ordersCount || report.ordersDelivered !== ordersCount || report.dispatchExhaustedOrders || report.duplicateAssignments || report.riderCapacityViolations || report.requestFailures || report.failedBullMQJobs || !expiry.verified) process.exitCode = 1;
} finally {
  running = false;
  for (const reader of trackingReaders) await reader.cancel().catch(() => {});
  await Promise.allSettled([locationLoop, offerLoop].filter(Boolean));
  await closeDispatchQueue();
  await closeRedis();
  await prisma.$disconnect();
}
