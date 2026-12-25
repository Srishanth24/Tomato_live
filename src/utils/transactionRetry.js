import { Prisma } from '@prisma/client';
import { logger } from '../config/logger.js';

// Prisma maps PostgreSQL serialization failures and deadlocks to P2034.
// Business errors and uniqueness conflicts must retain their own semantics.
export async function retryTransaction(
  work,
  {
    operation = 'transaction',
    orderId,
    onRetry,
    maxAttempts = 10,
    baseDelayMs = 20,
    maxDelayMs = 1000,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    random = Math.random
  } = {}
) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      const transient = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034';
      if (!transient) throw error;
      if (attempt >= maxAttempts) {
        logger.warn(
          {
            component: 'transaction',
            event: 'retry_exhausted',
            operation,
            orderId,
            attempts: attempt,
            code: error.code
          },
          'Transaction retry budget exhausted'
        );
        throw error;
      }
      const delayMs = Math.floor(random() * Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1)));
      onRetry?.();
      logger.warn(
        { component: 'transaction', event: 'retry', operation, orderId, attempt, delayMs, code: error.code },
        'Retrying transient transaction failure'
      );
      await sleep(delayMs);
    }
  }
}
