import os from 'node:os';
import { locationService } from '../services/locationService.js';
import { redisKey } from '../config/redis.js';
import { Worker } from 'bullmq';
import { prisma } from '../config/prisma.js';
import { redis, closeRedis, queuePrefix } from '../config/redis.js';
import { env } from '../config/env.js';
import { closeDispatchQueue } from '../queues/dispatchQueue.js';
import { dispatchService } from '../services/dispatchService.js';
import { enqueueRepair } from '../queues/dispatchQueue.js';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function startDispatchWorker() {
  const worker = new Worker('tomato-dispatch', async job => {
    if (job.name === 'dispatch-order') {
      const offer = await dispatchService.offerNext(job.data.orderId);
      return offer;
    }
    if (job.name === 'expire-offer') return dispatchService.expireOffer(job.data.offerId);
    throw new Error(`Unsupported dispatch job: ${job.name}`);
  }, { connection: redis, prefix: queuePrefix, concurrency: env.WORKER_CONCURRENCY });

  worker.on('ready', () => console.info(JSON.stringify({ level: 'info', component: 'dispatch-worker', message: 'ready', concurrency: env.WORKER_CONCURRENCY })));
  worker.on('completed', job => console.info(JSON.stringify({ level: 'info', component: 'dispatch-worker', event: 'completed', jobId: job.id, name: job.name })));
  worker.on('failed', (job, error) => console.error(JSON.stringify({ level: 'error', component: 'dispatch-worker', event: 'failed', jobId: job?.id, name: job?.name, message: error.message })));
  worker.on('error', error => console.error(JSON.stringify({ level: 'error', component: 'dispatch-worker', event: 'worker-error', message: error.message })));

  let reconciling = false, closing = false, repairCursor, lastRepair = 0, reconciliationWork, geoCursor = '0';
  const reconciliation = setInterval(async () => {
    if (reconciling || closing) return;
    reconciling = true;
    reconciliationWork = (async () => { try {
      await dispatchService.publishPendingOutbox();
      await redis.set(redisKey('worker:health:' + os.hostname()), JSON.stringify({ at: Date.now(), pid: process.pid }), 'EX', 30);
      geoCursor = await locationService.cleanupOffline(geoCursor);
      const now = new Date();
      const expired = await prisma.dispatchOffer.findMany({ where: { status: 'PENDING', expiresAt: { lte: now } }, select: { id: true }, take: 100 });
      for (const offer of expired) await dispatchService.expireOffer(offer.id);
      if (Date.now() - lastRepair >= env.DISPATCH_RETRY_DELAY_MS) {
        lastRepair = Date.now();
        const rows = await prisma.order.findMany({
          where: { status: 'READY', riderId: null, ...(repairCursor ? { id: { gt: repairCursor } } : {}),
            offers: { none: { status: 'PENDING', expiresAt: { gt: new Date() } } } },
          orderBy: { id: 'asc' }, take: 100, select: { id: true }
        });
        repairCursor = rows.length === 100 ? rows.at(-1).id : undefined;
        for (const row of rows) await enqueueRepair(row.id);
      }
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', component: 'dispatch-worker', event: 'reconcile-failed', message: error.message }));
    } finally { reconciling = false; } })();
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
  const shutdown = async signal => {
    if (stopping) return;
    stopping = true;
    const deadline = setTimeout(() => process.exit(1), 20000);
    deadline.unref();
    console.info(JSON.stringify({ level: 'info', component: 'dispatch-worker', message: 'shutting down', signal }));
    await runtime.close();
    await closeRedis();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT').catch(() => process.exit(1)));
  process.on('SIGTERM', () => shutdown('SIGTERM').catch(() => process.exit(1)));
}
