import { trackingService } from './services/trackingService.js';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { closeRedis } from './config/redis.js';
import { closeDispatchQueue } from './queues/dispatchQueue.js';
import { errorFields, logger } from './config/logger.js';
const app = createApp();
const server = app.listen(env.PORT, () =>
  logger.info({ component: 'api', port: env.PORT, nodeEnv: env.NODE_ENV }, 'listening')
);
const workerRuntime = env.DISPATCH_WORKER_ENABLED
  ? (await import('./workers/dispatchWorker.js')).startDispatchWorker()
  : null;
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ component: 'api', signal }, 'shutting down');
  const deadline = setTimeout(() => {
    server.closeAllConnections?.();
    process.exit(1);
  }, 15000);
  deadline.unref();
  await trackingService.closeAll();
  const forceClose = setTimeout(() => server.closeAllConnections?.(), 5000);
  forceClose.unref();
  await new Promise((resolve) => server.close(resolve));
  clearTimeout(forceClose);
  if (workerRuntime) await workerRuntime.close();
  else await closeDispatchQueue();
  await closeRedis();
  await prisma.$disconnect();
  clearTimeout(deadline);
  process.exit(0);
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () =>
    shutdown(signal).catch((error) => {
      logger.error({ component: 'api', signal, ...errorFields(error, { stack: true }) }, 'Shutdown failed');
      process.exitCode = 1;
    })
  );
