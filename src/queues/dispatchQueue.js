import { Queue } from 'bullmq';
import { redis, queuePrefix } from '../config/redis.js';
import { env } from '../config/env.js';

let queue;
export function getDispatchQueue() {
  if (!queue) queue = new Queue('tomato-dispatch', {
    connection: redis, prefix: queuePrefix,
    defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { age: 3600, count: env.QUEUE_COMPLETED_LIMIT },
      removeOnFail: { age: 86400, count: env.QUEUE_FAILED_LIMIT } }
  });
  return queue;
}

export function enqueueDispatch(orderId, cause = 'ready', delay = 0) {
  const jobId = cause === 'ready' ? `dispatch-${orderId}` : `dispatch-${orderId}-${cause}`;
  return getDispatchQueue().add('dispatch-order', { orderId }, { jobId, delay: Math.max(0, delay) });
}

export function enqueueOfferExpiry(offerId, delay) {
  return getDispatchQueue().add('expire-offer', { offerId }, { jobId: `expire-${offerId}`, delay: Math.max(0, delay) });
}

export async function closeDispatchQueue() {
  if (queue) {
    await queue.close();
    queue = undefined;
  }
}

export async function enqueueRepair(orderId) {
  const jobId = `repair-${orderId}`;
  const existing = await getDispatchQueue().getJob(jobId);
  if (existing) {
    if (await existing.getState() === 'failed') {
      try { await existing.retry(); } catch {}
    }
    return;
  }
  await getDispatchQueue().add('dispatch-order', { orderId }, { jobId, removeOnComplete: true });
}
