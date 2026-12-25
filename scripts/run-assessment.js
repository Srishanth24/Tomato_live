import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';

const id = randomUUID().replaceAll('-', '');
const databaseName = `tomato_assess_${id}`;
const namespace = `tomato-assess-${id}`;
const adminUrl = new URL(process.env.TEST_DATABASE_ADMIN_URL || process.env.DATABASE_URL);
if (!['postgres:', 'postgresql:'].includes(adminUrl.protocol))
  throw new Error('PostgreSQL admin URL required.');
if (!process.env.TEST_DATABASE_ADMIN_URL) adminUrl.pathname = '/postgres';
const dbUrl = new URL(adminUrl);
dbUrl.pathname = `/${databaseName}`;
const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const admin = new PrismaClient({ datasourceUrl: adminUrl.toString() });
const children = new Set();
let created = false;
let interrupted = false;
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

function launch(args, env, onOutput, quiet = false) {
  const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.add(child);
  child.stdout.on('data', (chunk) => {
    if (!quiet) process.stdout.write(chunk);
    onOutput?.(chunk.toString());
  });
  child.stderr.on('data', (chunk) => process.stderr.write(chunk));
  child.once('exit', () => children.delete(child));
  return child;
}
function completion(child) {
  return new Promise((resolveExit, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolveExit(code ?? 1));
  });
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    interrupted = true;
    for (const child of children) child.kill('SIGTERM');
  });
async function freePort() {
  const server = createServer();
  await new Promise((resolveListen, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolveListen)
  );
  const port = server.address().port;
  await new Promise((resolveClose) => server.close(resolveClose));
  return port;
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const done = completion(child);
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
  await done;
  clearTimeout(timer);
}
async function cleanRedis() {
  const client = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2, connectTimeout: 3000 });
  try {
    for (const pattern of [`${namespace}:*`, `bull:${namespace}:*`]) {
      let cursor = '0';
      do {
        const [next, keys] = await client.scan(cursor, 'MATCH', pattern, 'COUNT', 500);
        cursor = next;
        if (keys.length) await client.unlink(...keys);
      } while (cursor !== '0');
    }
  } finally {
    client.disconnect();
  }
}
try {
  await admin.$executeRawUnsafe(`CREATE DATABASE ${databaseName}`);
  created = true;
  const port = await freePort();
  const env = {
    ...process.env,
    DATABASE_URL: dbUrl.toString(),
    REDIS_URL: redisUrl,
    REDIS_NAMESPACE: namespace,
    NODE_ENV: 'test',
    PORT: String(port),
    ENABLE_EVAL_ACTORS: 'true',
    ASSESSMENT_MODE: 'true',
    DISPATCH_WORKER_ENABLED: 'false',
    SIM_BASE_URL: `http://127.0.0.1:${port}`
  };
  const windowsEngine = resolve('node_modules/@prisma/engines/schema-engine-windows.exe');
  if (process.platform === 'win32' && !env.PRISMA_SCHEMA_ENGINE_BINARY && existsSync(windowsEngine))
    env.PRISMA_SCHEMA_ENGINE_BINARY = windowsEngine;
  const migration = launch(['node_modules/prisma/build/index.js', 'migrate', 'deploy'], env);
  if (await completion(migration)) throw new Error('Assessment migrations failed.');
  const scenario = process.env.ASSESSMENT_SCENARIO || 'evaluator';
  if (!['g2', 'evaluator', 'contention', 'sustained'].includes(scenario))
    throw new Error('Unknown assessment scenario.');
  if (scenario === 'sustained') env.JWT_EXPIRES_IN = '1h';
  env.METRICS_TOKEN = randomUUID() + randomUUID();
  let workerReady = false;
  const worker = launch(
    ['src/workers/dispatchWorker.js'],
    env,
    (chunk) => {
      if (chunk.includes('"message":"ready"')) workerReady = true;
      if (chunk.includes('"level":"error"')) process.stderr.write(chunk);
    },
    true
  );
  const extraWorker =
    scenario === 'contention' ? launch(['src/workers/dispatchWorker.js'], env, undefined, true) : undefined;
  const api = launch(['src/server.js'], { ...env, DB_QUERY_METRICS: 'true' }, undefined, true);
  const deadline = Date.now() + 30_000;
  let ready = false;
  while (!interrupted && Date.now() < deadline && api.exitCode === null && worker.exitCode === null) {
    try {
      ready =
        workerReady &&
        (await fetch(`${env.SIM_BASE_URL}/health/ready`, { signal: AbortSignal.timeout(2000) })).ok;
    } catch {
      ready = false;
    }
    if (ready) break;
    await sleep(250);
  }
  if (!ready) throw new Error('Isolated API or worker did not become ready.');
  const samples = [];
  let collecting = false;
  const sample = async () => {
    if (collecting) return;
    collecting = true;
    try {
      const apiMetrics = await (
        await fetch(env.SIM_BASE_URL + '/metrics', {
          headers: { Authorization: 'Bearer ' + env.METRICS_TOKEN },
          signal: AbortSignal.timeout(2000)
        })
      ).json();
      const activity = await admin.$queryRawUnsafe(
        'SELECT state, count(*)::int AS connections FROM pg_stat_activity WHERE datname = $1 GROUP BY state',
        databaseName
      );
      samples.push({ at: new Date().toISOString(), api: apiMetrics, database: activity });
    } catch (error) {
      samples.push({ at: new Date().toISOString(), error: error.message });
    } finally {
      collecting = false;
    }
  };
  await sample();
  const sampler = setInterval(sample, 5000);
  const simulation = launch(
    [scenario === 'g2' ? 'scripts/load-simulator.js' : 'scripts/assessment-simulator.js'],
    env
  );
  process.exitCode = await completion(simulation);
  clearInterval(sampler);
  while (collecting) await sleep(50);
  await sample();
  if (process.env.SIM_REPORT_PATH)
    writeFileSync(process.env.SIM_REPORT_PATH + '.resources.json', JSON.stringify(samples, null, 2));
  await stop(api);
  await stop(worker);
  await stop(extraWorker);
} catch (error) {
  console.error(`Assessment failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  for (const child of [...children]) await stop(child);
  if (created) {
    try {
      await cleanRedis();
    } catch (error) {
      console.error(`Redis cleanup failed: ${error.message}`);
      process.exitCode = 1;
    }
    try {
      await admin.$executeRawUnsafe(`DROP DATABASE ${databaseName}`);
    } catch (error) {
      console.error(`Could not drop ${databaseName}: ${error.message}`);
      process.exitCode = 1;
    }
  }
  await admin.$disconnect();
}
