import { Prisma } from '@prisma/client';

// Prisma maps PostgreSQL serialization failures and deadlocks to P2034.
// Business errors and uniqueness conflicts must retain their own semantics.
export async function retryTransaction(work, {
  operation = 'transaction', orderId, onRetry,
  maxAttempts = 10, baseDelayMs = 20, maxDelayMs = 1000,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  random = Math.random
} = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      const transient = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034';
      if (!transient) throw error;
      if (attempt >= maxAttempts) {
        console.warn(JSON.stringify({ level: 'warn', component: 'transaction', event: 'retry_exhausted', operation, orderId, attempts: attempt, code: error.code }));
        throw error;
      }
      const delayMs = Math.floor(random() * Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1)));
      onRetry?.();
      console.warn(JSON.stringify({ level: 'warn', component: 'transaction', event: 'retry', operation, orderId, attempt, delayMs, code: error.code }));
      await sleep(delayMs);
    }
  }
}
