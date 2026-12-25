import os from 'node:os';
import { httpRedis, redisKey, closeRedis } from '../config/redis.js';
const deadline = setTimeout(() => process.exit(1), 4000);
try {
  const value = JSON.parse((await httpRedis.get(redisKey('worker:health:' + os.hostname()))) || 'null');
  if (!value || Date.now() - value.at > 30000) process.exitCode = 1;
} catch {
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  await closeRedis();
}
