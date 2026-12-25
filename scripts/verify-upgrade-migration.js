import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';

const adminUrl = new URL(process.env.TEST_DATABASE_ADMIN_URL || process.env.DATABASE_URL);
if (!['postgres:', 'postgresql:'].includes(adminUrl.protocol))
  throw new Error('A PostgreSQL maintenance URL is required.');
if (!process.env.TEST_DATABASE_ADMIN_URL) adminUrl.pathname = '/postgres';
const database = 'tomato_upgrade_' + randomUUID().replaceAll('-', '');
const testUrl = new URL(adminUrl);
testUrl.pathname = '/' + database;
const prisma = new PrismaClient({ datasourceUrl: testUrl.toString() });
const admin = new PrismaClient({ datasourceUrl: adminUrl.toString() });
const tempRoot = realpathSync(tmpdir());
const previous = mkdtempSync(join(tempRoot, 'tomato-migrations-'));
let created = false;

function removeFixture() {
  const target = realpathSync(previous);
  if (dirname(target) !== tempRoot || !basename(target).startsWith('tomato-migrations-')) {
    throw new Error('Unexpected migration fixture directory.');
  }
  rmSync(target, { recursive: true, force: true });
}

function migrate(path) {
  const windowsEngine = resolve('node_modules/@prisma/engines/schema-engine-windows.exe');
  const result = spawnSync(
    process.execPath,
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema', path],
    {
      env: {
        ...process.env,
        DATABASE_URL: testUrl.toString(),
        ...(process.platform === 'win32' && existsSync(windowsEngine)
          ? { PRISMA_SCHEMA_ENGINE_BINARY: windowsEngine }
          : {})
      },
      stdio: 'inherit'
    }
  );
  if (result.error) throw result.error;
  assert.equal(result.status, 0, 'Prisma migration command failed');
}

try {
  await admin.$executeRawUnsafe(`CREATE DATABASE ${database}`);
  created = true;
  const oldSchema = join(previous, 'schema.prisma');
  cpSync('prisma/schema.prisma', oldSchema);
  for (const migration of ['20261222000000_init', '20261223000000_dispatch_tracking']) {
    cpSync(join('prisma', 'migrations', migration), join(previous, 'migrations', migration), {
      recursive: true
    });
  }
  migrate(oldSchema);
  await prisma.$executeRaw`INSERT INTO "User" ("id", "name", "email", "passwordHash", "role", "updatedAt") VALUES
    ('old-customer', 'Customer', 'upgrade-customer@example.test', 'invalid-test-hash', 'CUSTOMER', now()),
    ('old-restaurant-user', 'Restaurant', 'upgrade-restaurant@example.test', 'invalid-test-hash', 'RESTAURANT', now()),
    ('old-rider-user', 'Rider', 'upgrade-rider@example.test', 'invalid-test-hash', 'RIDER', now())`;
  await prisma.$executeRaw`INSERT INTO "Restaurant" ("id", "userId", "name", "latitude", "longitude") VALUES ('old-restaurant', 'old-restaurant-user', 'Kitchen', 17.38, 78.48)`;
  await prisma.$executeRaw`INSERT INTO "Rider" ("id", "userId", "updatedAt") VALUES ('old-rider', 'old-rider-user', now())`;
  await prisma.$executeRaw`INSERT INTO "Order" ("id", "customerId", "restaurantId", "total", "status", "paymentStatus", "idempotencyKey", "updatedAt")
    VALUES ('old-order', 'old-customer', 'old-restaurant', 42.55, 'CANCELLED', 'SUCCEEDED', 'legacy-idempotency', now())`;
  await prisma.$executeRaw`INSERT INTO "DispatchOffer" ("id", "orderId", "riderId", "status", "expiresAt") VALUES ('old-offer', 'old-order', 'old-rider', 'REJECTED', now())`;
  await prisma.$executeRaw`INSERT INTO "Payment" ("id", "orderId", "amount", "status", "providerEventId") VALUES ('old-payment', 'old-order', 42.55, 'SUCCEEDED', 'legacy-event')`;
  migrate('prisma/schema.prisma');
  const order = await prisma.order.findUniqueOrThrow({
    where: { id: 'old-order' },
    include: { items: true, mockRefund: true, offers: true, payments: true }
  });
  assert.equal(order.total.toString(), '42.55');
  assert.equal(order.idempotencyKey, 'legacy-idempotency');
  assert.equal(order.status, 'CANCELLED');
  assert.deepEqual(order.items, []);
  assert.equal(order.offers[0].round, 1);
  assert.equal(order.offers[0].id, 'old-offer');
  assert.equal(order.payments[0].providerEventId, 'legacy-event');
  assert.equal(order.payments[0].eventType, 'payment.succeeded');
  assert.equal(order.mockRefund.status, 'REQUESTED');
  assert.equal(await prisma.refreshSession.count(), 0);
  console.log(
    'Baseline-to-upgrade migration verified with preserved order, offer, event and mock refund history.'
  );
} finally {
  await prisma.$disconnect();
  try {
    if (created) await admin.$executeRawUnsafe(`DROP DATABASE ${database}`);
  } finally {
    await admin.$disconnect();
    removeFixture();
  }
}
