import os from 'node:os';
import { locationService } from '../services/locationService.js';
import { redisKey } from '../config/redis.js';
import { Worker } from 'bullmq';
import { prisma } from '../config/prisma.js';
import { redis, closeRedis, queuePrefix } from '../config/redis.js';
import { env } from '../config/env.js';
import { closeDispatchQueue } from '../queues/dispatchQueue.js';
import { dispatchService } from '../services/dispatchService.js';
import { enqueueRepair, readCapacitySignal } from '../queues/dispatchQueue.js';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { errorFields, logger } from '../config/logger.js';
import { sessionService } from '../services/sessionService.js';

const log = logger.child({ component: 'dispatch-worker' });
const REPAIR_BATCH_SIZE = 300;

export function startDispatchWorker() {
  const worker = new Worker(
    'tomato-dispatch',
    async (job) => {
      if (job.name === 'dispatch-order') {
        const offer = await dispatchService.offerNext(job.data.orderId);
        return offer;
      }
      if (job.name === 'expire-offer') return dispatchService.expireOffer(job.data.offerId);
      throw new Error(`Unsupported dispatch job: ${job.name}`);
    },
    { connection: redis, prefix: queuePrefix, concurrency: env.WORKER_CONCURRENCY }
  );

  worker.on('ready', () => log.info({ concurrency: env.WORKER_CONCURRENCY }, 'ready'));
  worker.on('completed', (job) =>
    log.debug(
      { event: 'completed', jobId: job.id, name: job.name, orderId: job.data.orderId },
      'Dispatch job completed'
    )
  );
  worker.on('failed', (job, error) =>
    log.error(
      {
        event: 'failed',
        jobId: job?.id,
        name: job?.name,
        orderId: job?.data?.orderId,
        ...errorFields(error, { stack: true })
      },
      'Dispatch job failed'
    )
  );
  worker.on('error', (error) =>
    log.error({ event: 'worker-error', ...errorFields(error, { stack: true }) }, 'Worker error')
  );

  let reconciling = false,
    closing = false,
    repairCursor,
    lastRepair = 0,
    lastSessionCleanup = 0,
    reconciliationWork,
    geoCursor = '0',
    lastCapacitySignal;
  const reconciliation = setInterval(async () => {
    if (reconciling || closing) return;
    reconciling = true;
    reconciliationWork = (async () => {
      try {
        await dispatchService.publishPendingOutbox();
        await redis.set(
          redisKey('worker:health:' + os.hostname()),
          JSON.stringify({ at: Date.now(), pid: process.pid }),
          'EX',
          30
        );
        geoCursor = await locationService.cleanupOffline(geoCursor);
        const now = new Date();
        const expired = await prisma.dispatchOffer.findMany({
          where: { status: 'PENDING', expiresAt: { lte: now } },
          select: { id: true },
          take: 100
        });
        for (const offer of expired) await dispatchService.expireOffer(offer.id);
        const signal = await readCapacitySignal();
        const capacityChanged = signal && signal !== lastCapacitySignal;
        if (capacityChanged || Date.now() - lastRepair >= env.DISPATCH_RETRY_DELAY_MS) {
          lastRepair = Date.now();
          lastCapacitySignal = signal;
          if (capacityChanged) repairCursor = undefined;
          const rows = await prisma.order.findMany({
            where: {
              status: 'READY',
              riderId: null,
              dispatchExhaustedAt: null,
              ...(repairCursor ? { id: { gt: repairCursor } } : {}),
              OR: [{ dispatchNextAt: null }, { dispatchNextAt: { lte: now } }],
              offers: { none: { status: 'PENDING', expiresAt: { gt: new Date() } } }
            },
            orderBy: { id: 'asc' },
            take: REPAIR_BATCH_SIZE,
            select: { id: true }
          });
          repairCursor = rows.length === REPAIR_BATCH_SIZE ? rows.at(-1).id : undefined;
          for (const row of rows) await enqueueRepair(row.id);
        }
        if (Date.now() - lastSessionCleanup >= 600_000) {
          await sessionService.cleanupExpired(now);
          lastSessionCleanup = Date.now();
        }
      } catch (error) {
        log.error(
          { event: 'reconcile-failed', ...errorFields(error, { stack: true }) },
          'Dispatch reconciliation failed'
        );
      } finally {
        reconciling = false;
      }
    })();
    await reconciliationWork;
  }, 2_000);
  reconciliation.unref();

  return {
    worker,
    async close() {
      closing = true;
      clearInterval(reconciliation);
      await reconciliationWork;
      await worker.close();
      await closeDispatchQueue();
    }
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const runtime = startDispatchWorker();
  let stopping = false;
  const shutdown = async (signal) => {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 20000);
    deadline.unref();
    log.info({ signal }, 'shutting down');
    await runtime.close();
    await closeRedis();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT').catch(() => process.exit(1)));
  process.on('SIGTERM', () => shutdown('SIGTERM').catch(() => process.exit(1)));
}
