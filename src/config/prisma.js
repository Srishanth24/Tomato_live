import { PrismaClient } from '@prisma/client';
import { env } from './env.js';
const url = new URL(env.DATABASE_URL);
if (!url.searchParams.has('connection_limit')) url.searchParams.set('connection_limit', String(env.DATABASE_POOL_SIZE));
export const prisma = new PrismaClient({ datasourceUrl: url.toString() });
