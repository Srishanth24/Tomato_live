import crypto from 'node:crypto';
import { env } from '../src/config/env.js';
import { prisma } from '../src/config/prisma.js';
import { getDispatchQueue, closeDispatchQueue } from '../src/queues/dispatchQueue.js';
import { closeRedis } from '../src/config/redis.js';

const baseUrl = (process.env.SIM_BASE_URL || `http://127.0.0.1:${env.PORT}`).replace(/\/$/, '');
const orderCount = Number(process.env.SIM_ORDER_COUNT || 200);
const riderCount = Number(process.env.SIM_RIDER_COUNT || 100);
const customerCount = Number(process.env.SIM_CUSTOMER_COUNT || 10);
const restaurantCount = Number(process.env.SIM_RESTAURANT_COUNT || 10);
const capacity = Number(process.env.SIM_RIDER_CAPACITY || 2);
const timeoutMs = Number(process.env.SIM_TIMEOUT_MS || 180_000);
const near = { lat: 17.385, lng: 78.4867 };
const failures = [];
let offerConflicts = 0;
let transactionRetries = 0;
let requestsWithTransactionRetries = 0;
const acceptedOrderIds = new Set();
const attemptedOffers = new Set();

async function api(path, { method = 'GET', token, body, headers = {} } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000)
  });
  const retries = Number(response.headers.get('x-transaction-retries') || 0);
  if (Number.isSafeInteger(retries) && retries > 0) {
    transactionRetries += retries;
    requestsWithTransactionRetries += 1;
  }
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) throw new Error(`${method} ${path} returned ${response.status}: ${JSON.stringify(data)}`);
  return data;
}

async function postLocation(actor, index) {
  const angle = index * 2 * Math.PI / riderCount;
  const latitude = near.lat + Math.sin(angle) * 0.008;
  const longitude = near.lng + Math.cos(angle) * 0.008;
  return api(`/api/riders/${actor.id}/location`, { method: 'POST', token: actor.token, body: { latitude, longitude } });
}

async function updateLocations(riders) {
  const settled = await Promise.allSettled(riders.map(postLocation));
  for (const result of settled) if (result.status === 'rejected') failures.push({ phase: 'location', message: result.reason.message });
}

async function payAndReady(order, restaurantToken) {
  const event = { id: `evt-sim-${order.id}`, type: 'payment.succeeded', data: { order_id: order.id, amount: order.total } };
  const raw = JSON.stringify(event);
  const timestamp = Math.floor(Date.now() / 1000);
  const digest = crypto.createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET).update(`${timestamp}.${raw}`).digest('hex');
  await api('/api/payments/webhook', { method: 'POST', body: event, headers: { 'X-Signature': `t=${timestamp},v1=${digest}` } });
  await api(`/api/orders/${order.id}/status`, { method: 'POST', token: restaurantToken, body: { status: 'ACCEPTED' } });
  await api(`/api/orders/${order.id}/status`, { method: 'POST', token: restaurantToken, body: { status: 'READY' } });
}

async function acceptVisibleOffers(riders) {
  const settled = await Promise.allSettled(riders.map(async rider => {
    const response = await api(`/api/riders/${rider.id}/offers`, { token: rider.token });
    for (const offer of response.offers) {
      if (attemptedOffers.has(offer.offer_id)) continue;
      attemptedOffers.add(offer.offer_id);
      try {
        const accepted = await api(`/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, { method: 'POST', token: rider.token });
        if (accepted.data?.order?.id) {
          acceptedOrderIds.add(accepted.data.order.id);
        }
      } catch (error) {
        if (error.message.includes(' 409:')) offerConflicts += 1;
        else failures.push({ phase: 'accept', offerId: offer.offer_id, message: error.message });
      }
    }
  }));
  for (const result of settled) if (result.status === 'rejected') failures.push({ phase: 'offers', message: result.reason.message });
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}

let locationLoopBusy = false;
let locationLoop;
try {
  if (!env.ENABLE_EVAL_ACTORS) throw new Error('Set ENABLE_EVAL_ACTORS=true to enable the protected assessment actor hook.');
  if (![orderCount, riderCount, customerCount, restaurantCount, capacity, timeoutMs].every(Number.isFinite) || orderCount < 1 || orderCount > 2_000 || riderCount < 1 || riderCount > 100 || customerCount < 1 || customerCount > 10 || restaurantCount < 1 || restaurantCount > 10 || capacity < 1 || capacity > 10) throw new Error('Simulator counts must be within the evaluation hook limits.');
  const queue = getDispatchQueue();
  const failedJobsBefore = await queue.getFailedCount();
  const actors = await api('/api/eval/actors', { method: 'POST', body: { riders: riderCount, restaurants: restaurantCount, customers: customerCount, near, rider_capacity: capacity } });
  await updateLocations(actors.riders);
  locationLoop = setInterval(async () => {
    if (locationLoopBusy) return;
    locationLoopBusy = true;
    try { await updateLocations(actors.riders); }
    finally { locationLoopBusy = false; }
  }, 5_000);
  locationLoop.unref();

  const orderInputs = Array.from({ length: orderCount }, (_, index) => ({ index, customer: actors.customers[index % actors.customers.length], restaurant: actors.restaurants[index % actors.restaurants.length] }));
  const created = await Promise.allSettled(orderInputs.map(async input => {
    const response = await api('/api/orders', { method: 'POST', token: input.customer.token, headers: { 'Idempotency-Key': `sim-${crypto.randomUUID()}` }, body: { restaurantId: input.restaurant.id, total: 250, deliveryLatitude: near.lat + 0.002, deliveryLongitude: near.lng + 0.002 } });
    return { ...response.data, customer: input.customer, restaurant: input.restaurant };
  }));
  const orders = [];
  for (const result of created) result.status === 'fulfilled' ? orders.push(result.value) : failures.push({ phase: 'create-order', message: result.reason.message });

  const ready = await Promise.allSettled(orders.map(order => payAndReady(order, order.restaurant.token)));
  for (let index = 0; index < ready.length; index += 1) if (ready[index].status === 'rejected') failures.push({ phase: 'ready-order', orderId: orders[index].id, message: ready[index].reason.message });

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && acceptedOrderIds.size < orders.length) {
    await acceptVisibleOffers(actors.riders);
    if (acceptedOrderIds.size >= orders.length) break;
    await new Promise(resolve => setTimeout(resolve, 1_000));
  }
  const finalOrders = await Promise.allSettled(orders.map(order => api(`/api/orders/${order.id}`, { token: order.customer.token })));
  for (let index = 0; index < finalOrders.length; index += 1) {
    const result = finalOrders[index];
    if (result.status === 'rejected') failures.push({ phase: 'read-order', orderId: orders[index].id, message: result.reason.message });
  }
  const ids = orders.map(order => order.id);
  const acceptedGroups = ids.length ? await prisma.dispatchOffer.groupBy({ by: ['orderId'], where: { orderId: { in: ids }, status: 'ACCEPTED' }, _count: { _all: true } }) : [];
  const duplicates = acceptedGroups.filter(group => group._count._all > 1).length;
  const riderCaps = new Map(actors.riders.map(actor => [actor.id, actor.capacity]));
  const loads = actors.riders.length ? await prisma.order.groupBy({ by: ['riderId'], where: { id: { in: ids }, riderId: { in: actors.riders.map(actor => actor.id) }, status: { in: ['READY', 'PICKED_UP'] } }, _count: { _all: true } }) : [];
  const capacityViolations = loads.filter(row => row.riderId && row._count._all > (riderCaps.get(row.riderId) ?? 0)).length;
  const snapshots = ids.length ? await prisma.order.findMany({
    where: { id: { in: ids } },
    select: { id: true, status: true, paymentStatus: true, riderId: true,
      history: { where: { newStatus: 'READY' }, select: { createdAt: true } },
      offers: { select: { status: true, respondedAt: true } } }
  }) : [];
  const unassignedReasons = {};
  const latencies = [];
  for (const order of snapshots) {
    if (!order.riderId) {
      const reason = order.paymentStatus !== 'SUCCEEDED' ? 'payment_not_processed'
        : !order.history.length ? 'not_ready'
        : order.offers.some(offer => offer.status === 'PENDING') ? 'offer_pending'
        : order.offers.length ? 'offers_without_assignment' : 'no_offer_recorded';
      unassignedReasons[reason] = (unassignedReasons[reason] ?? 0) + 1;
      continue;
    }
    const accepted = order.offers.find(offer => offer.status === 'ACCEPTED' && offer.respondedAt);
    if (accepted && order.history[0]) latencies.push(accepted.respondedAt.getTime() - order.history[0].createdAt.getTime());
  }
  const report = {
    totalOrdersCreated: orders.length,
    paymentsProcessed: snapshots.filter(order => order.paymentStatus === 'SUCCEEDED').length,
    totalOrdersDispatched: snapshots.filter(order => order.history.length > 0).length,
    ordersReachedReady: snapshots.filter(order => order.history.length > 0).length,
    totalSuccessfullyAssigned: snapshots.filter(order => order.riderId).length,
    unassignedOrders: snapshots.filter(order => !order.riderId).length,
    unassignedReasons,
    duplicateAssignmentCount: duplicates,
    offerConflicts,
    riderCapacityViolations: capacityViolations,
    transactionRetries,
    requestsWithTransactionRetries,
    latencySampleCount: latencies.length,
    averageDispatchLatencyMs: latencies.length ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length : null,
    p50DispatchLatencyMs: percentile(latencies, 0.50),
    p95DispatchLatencyMs: percentile(latencies, 0.95),
    p99DispatchLatencyMs: percentile(latencies, 0.99),
    failedJobs: Math.max(0, await queue.getFailedCount() - failedJobsBefore),
    requestFailures: failures.length,
    failures
  };
  console.log(JSON.stringify(report, null, 2));
} finally {
  clearInterval(locationLoop);
  await closeDispatchQueue();
  await closeRedis();
  await prisma.$disconnect();
}
