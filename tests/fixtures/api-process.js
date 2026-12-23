import '../setup/assertIsolation.js';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { closeRedis } from '../../src/config/redis.js';
import { closeDispatchQueue } from '../../src/queues/dispatchQueue.js';

const server = createApp().listen(0, '127.0.0.1', () => process.send({ port: server.address().port }));
async function stop() {
  server.closeAllConnections();
  server.close(async () => {
    await closeDispatchQueue();
    await closeRedis();
    await prisma.$disconnect();
    process.exit(0);
  });
}
process.on('SIGTERM', stop);
process.on('disconnect', stop);
