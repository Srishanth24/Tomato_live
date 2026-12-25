import { PrismaClient } from '@prisma/client';
import { env } from './env.js';
const url = new URL(env.DATABASE_URL);
if (!url.searchParams.has('connection_limit'))
  url.searchParams.set('connection_limit', String(env.DATABASE_POOL_SIZE));
export const prisma = new PrismaClient({
  datasourceUrl: url.toString(),
  ...(env.DB_QUERY_METRICS ? { log: [{ level: 'query', emit: 'event' }] } : {})
});
let queryCount = 0;
if (env.DB_QUERY_METRICS)
  prisma.$on('query', () => {
    queryCount++;
  });
export const databaseMetrics = () => ({ queryCount: env.DB_QUERY_METRICS ? queryCount : null });
