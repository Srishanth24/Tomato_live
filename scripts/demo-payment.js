import 'dotenv/config';
import { createHmac, createHash } from 'node:crypto';

const [orderId, input] = process.argv.slice(2);
const amount = Number(input);
const endpoint = new URL(process.env.DEMO_API_ORIGIN || 'http://127.0.0.1:5000');
const secret = process.env.PAYMENT_WEBHOOK_SECRET;
if (process.env.ENABLE_EVAL_ACTORS !== 'true' || process.env.NODE_ENV === 'production' ||
    !['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname) || endpoint.protocol !== 'http:' ||
    !secret || !/^[a-zA-Z0-9_-]{1,100}$/.test(orderId || '') || !/^\d+(?:\.\d{1,2})?$/.test(input || '') || amount <= 0 || amount > 1000000) {
  console.error('Use only with an isolated loopback assessment server. Set ENABLE_EVAL_ACTORS=true and run: node scripts/demo-payment.js ORDER_ID TOTAL');
  process.exit(1);
}
const id = 'evt-demo-' + createHash('sha256').update(orderId + ':' + amount.toFixed(2)).digest('hex');
const body = JSON.stringify({ id, type: 'payment.succeeded', data: { order_id: orderId, amount } });
const timestamp = Math.floor(Date.now() / 1000);
const signature = createHmac('sha256',secret).update(timestamp + '.' + body).digest('hex');
try {
  const response = await fetch(new URL('/api/payments/webhook',endpoint), { method:'POST', headers:{ 'Content-Type':'application/json', 'X-Signature':'t='+timestamp+',v1='+signature }, body, redirect:'error', signal:AbortSignal.timeout(15000) });
  console.log(await response.text());
  if (!response.ok) process.exitCode = 1;
} catch { console.error('Could not reach the local payment webhook. Retry the same command.'); process.exitCode = 1; }
