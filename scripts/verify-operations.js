import { spawn } from 'node:child_process';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { createServer } from 'node:net';
import { writeFileSync } from 'node:fs';
const project = 'tomato-recovery-' + randomUUID().slice(0, 8);
const password = randomBytes(24).toString('hex');
const subnetOctet = 80 + (randomBytes(1)[0] % 120);
const portServer = createServer();
await new Promise((resolve) => portServer.listen(0, '127.0.0.1', resolve));
const port = portServer.address().port;
await new Promise((resolve) => portServer.close(resolve));
const environment = {
  ...process.env,
  POSTGRES_PASSWORD: password,
  POSTGRES_USER: 'tomato',
  POSTGRES_DB: 'tomato_live',
  REDIS_PASSWORD: password,
  JWT_SECRET: randomBytes(48).toString('hex'),
  DATABASE_URL: `postgresql://tomato:${password}@postgres:5432/tomato_live`,
  REDIS_URL: `redis://:${password}@redis:6379`,
  PAYMENT_WEBHOOK_SECRET: 'whsec_aiopen_r2_test',
  ENABLE_EVAL_ACTORS: 'true',
  ASSESSMENT_MODE: 'true',
  HTTP_PORT: String(port),
  APP_SUBNET: `172.30.${subnetOctet}.0/24`,
  PROXY_IP: `172.30.${subnetOctet}.10`,
  TRUST_PROXY: `172.30.${subnetOctet}.10`,
  REDIS_NAMESPACE: 'tomato-live',
  METRICS_TOKEN: randomBytes(32).toString('hex')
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
const results = [];
function run(command, args, capture = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: environment,
      stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit'
    });
    let output = '';
    if (capture) {
      child.stdout.on('data', (value) => (output += value));
      child.stderr.on('data', () => {});
    }
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve(output.trim()) : reject(new Error(command + ' exited ' + code))
    );
  });
}
const docker = (...args) => run('docker', [...compose, ...args]);
const sql = (statement) =>
  run(
    'docker',
    [...compose, 'exec', '-T', 'postgres', 'psql', '-U', 'tomato', '-d', 'tomato_live', '-Atc', statement],
    true
  );
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const base = 'http://127.0.0.1:' + port;
async function call(
  path,
  { body, token, method = body ? 'POST' : 'GET', headers = {}, expected = [200, 201] } = {}
) {
  const response = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(path + ' HTTP ' + response.status + ' non-JSON response');
  }
  if (!expected.includes(response.status))
    throw new Error(path + ' HTTP ' + response.status + ' ' + JSON.stringify(data));
  return data;
}
async function until(work, timeout = 60000) {
  let lastError;
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const result = await work();
      if (result) return result;
    } catch (error) {
      lastError = error.message;
    }
    await sleep(500);
  }
  throw new Error('Recovery condition timed out. ' + (lastError || ''));
}
try {
  await docker('up', '-d', '--build', '--wait', '--wait-timeout', '180');
  results.push({ test: 'fresh-production-startup', passed: true });
  await call('/docs/openapi.json');
  const docs = await fetch(base + '/docs/');
  if (!docs.ok) throw new Error('Swagger documentation failed.');
  const oversized = await fetch(base + '/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ extra: 'x'.repeat(1048576) })
  });
  if (oversized.status !== 413 || (await oversized.json()).error.code !== 'PAYLOAD_TOO_LARGE')
    throw new Error('Proxy 413 contract failed.');
  results.push({ test: 'swagger-and-proxy-json-413', passed: true });
  const a = await call('/api/eval/actors', {
    body: { riders: 1, restaurants: 1, customers: 1, rider_capacity: 2, near: { lat: 17.38, lng: 78.48 } }
  });
  const c = a.customers[0],
    r = a.restaurants[0],
    rider = a.riders[0];
  await docker('stop', 'worker');
  const order = (
    await call('/api/orders', {
      token: c.token,
      headers: { 'Idempotency-Key': randomUUID() },
      body: { restaurantId: r.id, total: 250, deliveryLatitude: 17.39, deliveryLongitude: 78.49 }
    })
  ).data;
  const event = {
    id: 'evt-' + order.id,
    type: 'payment.succeeded',
    data: { order_id: order.id, amount: 250 }
  };
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', environment.PAYMENT_WEBHOOK_SECRET)
    .update(timestamp + '.' + JSON.stringify(event))
    .digest('hex');
  await call('/api/payments/webhook', {
    body: event,
    headers: { 'X-Signature': `t=${timestamp},v1=${signature}` }
  });
  for (const status of ['ACCEPTED', 'READY'])
    await call('/api/orders/' + order.id + '/status', { token: r.token, body: { status } });
  await docker('stop', 'redis');
  await call('/health/ready', { expected: [503] });
  results.push({ test: 'redis-outage-readiness-503', passed: true });
  await docker('start', 'redis');
  await until(async () => {
    await call('/health/ready');
    return true;
  });
  // This Redis instance belongs exclusively to this generated Compose project.
  await docker('exec', '-T', 'redis', 'sh', '-c', 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli FLUSHDB');
  await call('/api/riders/' + rider.id + '/location', {
    token: rider.token,
    body: { latitude: 17.38, longitude: 78.48 }
  });
  await docker(
    'exec',
    '-T',
    'redis',
    'sh',
    '-c',
    'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli CLIENT PAUSE 2200 ALL'
  );
  await call('/api/riders/' + rider.id + '/location', {
    token: rider.token,
    body: { latitude: 18, longitude: 79 },
    expected: [503]
  });
  await sleep(2500);
  const storedPosition = await run(
    'docker',
    [
      ...compose,
      'exec',
      '-T',
      'redis',
      'sh',
      '-c',
      'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli --raw GEOPOS tomato-live:rider:locations ' + rider.id
    ],
    true
  );
  const coordinates = storedPosition.split(/\s+/).map(Number);
  if (
    coordinates.length !== 2 ||
    !coordinates.every(Number.isFinite) ||
    Math.abs(coordinates[0] - 78.48) > 0.001 ||
    Math.abs(coordinates[1] - 17.38) > 0.001
  )
    throw new Error('Obsolete timed-out location was applied.');
  results.push({ test: 'paused-redis-rejects-obsolete-location-write', passed: true });
  await docker('start', 'worker');
  const offer = await until(
    async () => (await call('/api/riders/' + rider.id + '/offers', { token: rider.token })).offers[0]
  );
  await call('/api/riders/' + rider.id + '/offers/' + offer.offer_id + '/accept', {
    method: 'POST',
    token: rider.token
  });
  results.push({ test: 'lost-redis-state-and-worker-restart-assignment', passed: true });
  const controller = new AbortController();
  const stream = await fetch(base + '/api/orders/' + order.id + '/track', {
    headers: { Authorization: 'Bearer ' + c.token },
    signal: controller.signal
  });
  const reader = stream.body.getReader();
  if (!stream.ok) throw new Error('Proxy SSE failed.');
  await reader.read();
  await call('/api/riders/' + rider.id + '/location', {
    token: rider.token,
    body: { latitude: 17.381, longitude: 78.481 }
  });
  await reader.read();
  await reader.cancel();
  controller.abort();
  results.push({ test: 'nginx-live-sse', passed: true });
  await docker('stop', 'postgres');
  await call('/health/ready', { expected: [503] });
  await docker('start', 'postgres');
  await until(async () => {
    await call('/health/ready');
    return true;
  });
  results.push({ test: 'postgres-outage-and-reconnect', passed: true });
  await docker('restart', 'api', 'worker', 'postgres', 'redis');
  await until(async () => {
    await call('/health/ready');
    return true;
  });
  const persisted = (await call('/api/orders/' + order.id, { token: c.token })).data;
  if (persisted.id !== order.id || persisted.paymentStatus !== 'SUCCEEDED')
    throw new Error('Persistence check failed.');
  results.push({ test: 'container-restart-persistence', passed: true });
  const shutdownStream = await fetch(base + '/api/orders/' + order.id + '/track', {
    headers: { Authorization: 'Bearer ' + c.token },
    signal: AbortSignal.timeout(15000)
  });
  const shutdownReader = shutdownStream.body.getReader();
  await shutdownReader.read();
  await docker('restart', 'api');
  let streamClosed = false;
  try {
    streamClosed = (await shutdownReader.read()).done;
  } catch {
    streamClosed = true;
  }
  if (!streamClosed) throw new Error('SSE remained open across API shutdown.');
  await until(async () => {
    await call('/health/ready');
    return true;
  });
  results.push({ test: 'api-shutdown-closes-active-sse', passed: true });
  await docker(
    'exec',
    '-T',
    'postgres',
    'pg_dump',
    '-U',
    'tomato',
    '-d',
    'tomato_live',
    '-Fc',
    '-f',
    '/tmp/verification.dump'
  );
  await docker('exec', '-T', 'postgres', 'createdb', '-U', 'tomato', 'verification_restore');
  await docker(
    'exec',
    '-T',
    'postgres',
    'pg_restore',
    '-U',
    'tomato',
    '-d',
    'verification_restore',
    '--exit-on-error',
    '/tmp/verification.dump'
  );
  const restored = await run(
    'docker',
    [
      ...compose,
      'exec',
      '-T',
      'postgres',
      'psql',
      '-U',
      'tomato',
      '-d',
      'verification_restore',
      '-Atc',
      'SELECT count(*) FROM "Order";'
    ],
    true
  );
  const source = await sql('SELECT count(*) FROM "Order";');
  if (restored !== source || Number(source) < 1) throw new Error('Restore verification failed.');
  results.push({ test: 'pg-dump-restore-separate-database', passed: true, orders: Number(restored) });
  await docker(
    'exec',
    '-T',
    'api',
    'node',
    '-e',
    "for(const p of ['prisma','@prisma/config','deepmerge-ts','effect'])if(require('fs').existsSync('node_modules/'+p))process.exit(1)"
  );
  results.push({ test: 'runtime-cli-advisory-packages-absent', passed: true });
} catch (error) {
  try {
    await docker('logs', '--tail', '8', 'proxy');
    await docker(
      'exec',
      '-T',
      'api',
      'node',
      '--input-type=module',
      '-e',
      "import {prisma} from './src/config/prisma.js';import {httpRedis,closeRedis} from './src/config/redis.js'; for(const [name,work] of [['db',()=>prisma.$queryRawUnsafe('SELECT 1')],['redis',()=>httpRedis.ping()]]){try{await work();console.log(name,'ok')}catch(e){console.log(name,e.name,e.code||'unknown')}}await closeRedis();await prisma.$disconnect();"
    );
  } catch {
    /* Keep the original verification failure when diagnostics are unavailable. */
  }
  results.push({ test: 'operations', passed: false, error: error.message });
  process.exitCode = 1;
} finally {
  writeFileSync(
    process.env.OPERATIONS_REPORT_PATH || 'docs/remediation-operations.json',
    JSON.stringify(results, null, 2) + '\n'
  );
  console.log(JSON.stringify(results, null, 2));
  await docker('down', '--volumes', '--remove-orphans');
  try {
    await run('docker', [
      'image',
      'rm',
      project + '-api',
      project + '-worker',
      project + '-migrate',
      project + '-proxy'
    ]);
  } catch {
    console.error('Temporary image tags could not all be removed.');
  }
}
