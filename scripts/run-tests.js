import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runId = randomUUID().replaceAll('-', '');
const databaseName = `tomato_test_${runId}`;
const namespace = `tomato-test-${runId}`;
const adminUrl = new URL(process.env.TEST_DATABASE_ADMIN_URL || process.env.DATABASE_URL);
if (!['postgres:', 'postgresql:'].includes(adminUrl.protocol))
  throw new Error('A PostgreSQL admin URL is required.');
if (!process.env.TEST_DATABASE_ADMIN_URL) adminUrl.pathname = '/postgres';
const testUrl = new URL(adminUrl);
testUrl.pathname = `/${databaseName}`;
const redisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
const childEnv = {
  ...process.env,
  DATABASE_URL: testUrl.toString(),
  REDIS_URL: redisUrl,
  REDIS_NAMESPACE: namespace,
  TEST_RUN_ID: runId,
  NODE_ENV: 'test',
  ENABLE_EVAL_ACTORS: 'true',
  ASSESSMENT_MODE: 'true'
};
const windowsEngine = resolve(root, 'node_modules/@prisma/engines/schema-engine-windows.exe');
if (process.platform === 'win32' && !childEnv.PRISMA_SCHEMA_ENGINE_BINARY && existsSync(windowsEngine)) {
  childEnv.PRISMA_SCHEMA_ENGINE_BINARY = windowsEngine;
}

let child;
let interrupted = false;
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    interrupted = true;
    child?.kill(signal);
  });
function run(args) {
  return new Promise((resolveRun, reject) => {
    if (interrupted) return reject(new Error('Test run interrupted.'));
    child = spawn(process.execPath, args, { cwd: root, env: childEnv, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      child = undefined;
      resolveRun(code ?? (signal ? 1 : 0));
    });
  });
}
function testFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(dir, entry.name);
    return entry.isDirectory() ? testFiles(path) : entry.name.endsWith('.test.js') ? [path] : [];
  });
}
async function removeNamespace() {
  const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 2, connectTimeout: 3000 });
  try {
    for (const pattern of [`${namespace}:*`, `bull:${namespace}:*`]) {
      let cursor = '0';
      do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 500);
        cursor = next;
        if (keys.length) await redis.unlink(...keys);
      } while (cursor !== '0');
    }
  } finally {
    redis.disconnect();
  }
}

const admin = new PrismaClient({ datasourceUrl: adminUrl.toString() });
let created = false;
try {
  // The identifier is generated locally from a UUID and never supplied by a caller.
  await admin.$executeRawUnsafe(`CREATE DATABASE ${databaseName}`);
  created = true;
  const migrationCode = await run([resolve(root, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy']);
  if (migrationCode !== 0) throw new Error(`Test migrations failed with exit code ${migrationCode}.`);
  const allFiles = testFiles(resolve(root, 'tests'));
  const requested = process.argv.slice(2).map((file) => resolve(root, file));
  if (requested.some((file) => !allFiles.includes(file)))
    throw new Error('Pass only existing test files within tests/.');
  const files = requested.length ? requested : allFiles;
  if (!files.length) throw new Error('No test files found.');
  process.exitCode = await run(['--test', '--test-concurrency=1', ...files]);
} catch (error) {
  console.error(`Test setup failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  if (created) {
    try {
      await removeNamespace();
    } catch (error) {
      console.error(`Redis namespace cleanup failed: ${error.message}`);
      process.exitCode = 1;
    }
    try {
      await admin.$executeRawUnsafe(`DROP DATABASE ${databaseName}`);
    } catch (error) {
      console.error(`Could not drop isolated database ${databaseName}: ${error.message}`);
      process.exitCode = 1;
    }
  }
  await admin.$disconnect();
}
