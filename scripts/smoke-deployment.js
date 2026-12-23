import 'dotenv/config';
import crypto from 'node:crypto';

if (!process.env.SMOKE_BASE_URL || !process.env.PAYMENT_WEBHOOK_SECRET) {
  throw new Error('Set SMOKE_BASE_URL and PAYMENT_WEBHOOK_SECRET for an isolated assessment deployment.');
}
const base = process.env.SMOKE_BASE_URL.replace(/\/$/, '');
async function call(path, { method = 'GET', token, body, headers = {} } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${path} HTTP ${response.status} ${data.error?.code || ''}`);
  return data;
}
await call('/health');
await call('/health/ready');
const spec = await call('/docs/openapi.json');
for (const path of ['/auth/register', '/auth/login', '/orders', '/orders/{id}/status', '/orders/{id}/track', '/payments/webhook', '/support/ask', '/eval/actors', '/riders/{id}/offers']) {
  if (!spec.paths[path]) throw new Error(`Missing OpenAPI path ${path}`);
}
const email = `smoke-${crypto.randomUUID()}@example.test`;
const password = crypto.randomBytes(24).toString('base64url');
await call('/api/auth/register', { method: 'POST', body: { name: 'Smoke', email, password } });
await call('/api/auth/login', { method: 'POST', body: { email, password } });
const actors = await call('/api/eval/actors', { method: 'POST', body: { riders: 1, restaurants: 1, customers: 1, near: { lat: 17.385, lng: 78.4867 }, rider_capacity: 2 } });
const rider = actors.riders[0], restaurant = actors.restaurants[0], customer = actors.customers[0];
await call(`/api/riders/${rider.id}/location`, { method: 'POST', token: rider.token, body: { latitude: 17.385, longitude: 78.4867 } });
const order = (await call('/api/orders', { method: 'POST', token: customer.token, headers: { 'Idempotency-Key': crypto.randomUUID() },
  body: { restaurantId: restaurant.id, total: 250, deliveryLatitude: 17.386, deliveryLongitude: 78.487 } })).data;
const stream = await fetch(`${base}/api/orders/${order.id}/track`, { headers: { authorization: `Bearer ${customer.token}` }, signal: AbortSignal.timeout(30_000) });
if (!stream.ok || !stream.headers.get('content-type')?.includes('text/event-stream')) throw new Error('SSE connection failed.');
const reader = stream.body.getReader(), decoder = new TextDecoder();
try {
  let received = decoder.decode((await reader.read()).value);
  const event = { id: `evt-${crypto.randomUUID()}`, type: 'payment.succeeded', data: { order_id: order.id, amount: 250 } };
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto.createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET).update(`${timestamp}.${JSON.stringify(event)}`).digest('hex');
  await call('/api/payments/webhook', { method: 'POST', body: event, headers: { 'X-Signature': `t=${timestamp},v1=${signature}` } });
  for (const status of ['ACCEPTED', 'READY']) await call(`/api/orders/${order.id}/status`, { method: 'POST', token: restaurant.token, body: { status } });
  let offer;
  for (let attempt = 0; attempt < 30 && !offer; attempt++) {
    offer = (await call(`/api/riders/${rider.id}/offers`, { token: rider.token })).offers[0];
    if (!offer) await new Promise(resolve => setTimeout(resolve, 500));
  }
  if (!offer) throw new Error('Worker did not produce an offer.');
  await call(`/api/riders/${rider.id}/offers/${offer.offer_id}/accept`, { method: 'POST', token: rider.token });
  while (!received.includes('order.status')) {
    const { done, value } = await reader.read();
    if (done) throw new Error('SSE ended before the status update.');
    received += decoder.decode(value);
  }
} finally { await reader.cancel(); }
console.log('Deployment smoke passed for health, readiness, OpenAPI, auth, actors, payment, status, worker offer, acceptance and SSE.');
