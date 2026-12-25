import Redis from 'ioredis';
import { env } from './env.js';
import { AppError } from '../errors/AppError.js';
import { errorFields, logger } from './logger.js';

export const redis = new Redis(env.REDIS_URL, {
  lazyConnect: true,
  maxRetriesPerRequest: null,
  enableReadyCheck: true
});
const httpClient = new Redis(env.REDIS_URL, {
  lazyConnect: false,
  maxRetriesPerRequest: 1,
  enableReadyCheck: true,
  enableOfflineQueue: false,
  autoResendUnfulfilledCommands: false,
  commandTimeout: 1500,
  connectTimeout: 1500
});
let readyPromise;
async function httpReady() {
  if (httpClient.status === 'ready') return;
  if (!readyPromise)
    readyPromise = new Promise((resolve, reject) => {
      const finish = (error) => {
        clearTimeout(timer);
        httpClient.off('ready', onReady);
        httpClient.off('error', onError);
        readyPromise = undefined;
        if (error) reject(error);
        else resolve();
      };
      const onReady = () => finish();
      const onError = () => finish(new Error('Redis is unavailable.'));
      const timer = setTimeout(() => finish(new Error('Redis connection timed out.')), 1500);
      httpClient.once('ready', onReady);
      httpClient.once('error', onError);
    });
  await readyPromise;
}
export const httpRedis = new Proxy(httpClient, {
  get(target, property) {
    if (['pipeline', 'multi'].includes(property))
      return (...args) => {
        const pipeline = target[property](...args);
        const exec = pipeline.exec.bind(pipeline);
        pipeline.exec = async () => {
          try {
            await httpReady();
            const results = await exec();
            const failed = results?.find(([error]) => error);
            if (failed) throw failed[0];
            return results;
          } catch {
            throw new AppError(503, 'REDIS_UNAVAILABLE', 'A required Redis operation is unavailable.');
          }
        };
        return pipeline;
      };
    if (
      [
        'get',
        'set',
        'ping',
        'eval',
        'geosearch',
        'geopos',
        'mget',
        'publish',
        'zrem',
        'del',
        'geoadd',
        'zscan'
      ].includes(property)
    ) {
      return async (...args) => {
        try {
          await httpReady();
          return await target[property](...args);
        } catch {
          throw new AppError(503, 'REDIS_UNAVAILABLE', 'A required Redis operation is unavailable.');
        }
      };
    }
    const value = target[property];
    return typeof value === 'function' ? value.bind(target) : value;
  }
});
export const redisKey = (key) => (env.REDIS_NAMESPACE ? `${env.REDIS_NAMESPACE}:${key}` : key);
export const queuePrefix = env.REDIS_NAMESPACE ? `bull:${env.REDIS_NAMESPACE}` : 'bull';
export const orderChannel = (orderId) => redisKey(`order:${orderId}`);
redis.on('error', (error) =>
  logger.warn({ component: 'redis', ...errorFields(error) }, 'Redis background connection error')
);
httpClient.on('error', () => {
  /* HTTP command wrappers translate connection errors into 503. */
});
httpClient.on('connect', () => httpClient.connector.stream?.unref());

export async function closeRedis() {
  httpClient.disconnect();
  if (redis.status === 'ready') await redis.quit();
  else redis.disconnect();
}
