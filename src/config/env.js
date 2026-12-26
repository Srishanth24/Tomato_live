import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().url(),
  DATABASE_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  JWT_SECRET: z.string().min(32),
  JWT_EXPIRES_IN: z.string().default('15m'),
  REFRESH_TTL_SECONDS: z.coerce.number().int().min(300).max(2_592_000).default(604_800),
  PAYMENT_WEBHOOK_SECRET: z.string().min(1),
  REDIS_URL: z.string().url().default('redis://127.0.0.1:6379'),
  REDIS_NAMESPACE: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{0,80}$/)
    .default(''),
  DISPATCH_RADIUS_KM: z.coerce.number().positive().default(8),
  AVERAGE_SPEED_KMH: z.coerce.number().positive().default(20),
  PREPARATION_OVERHEAD_MINUTES: z.coerce.number().nonnegative().default(5),
  DELIVERY_OVERHEAD_MINUTES: z.coerce.number().nonnegative().default(3),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(5),
  DISPATCH_RETRY_DELAY_MS: z.coerce.number().int().positive().default(10_000),
  DISPATCH_REOFFER_COOLDOWN_MS: z.coerce.number().int().min(1000).max(600_000).default(4000),
  DISPATCH_MAX_ROUNDS: z.coerce.number().int().min(1).max(100).default(30),
  DISPATCH_WORKER_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  OPENAI_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  OPENAI_TIMEOUT_MS: z.coerce.number().int().min(100).max(60000).default(12000),
  ENABLE_EVAL_ACTORS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  ASSESSMENT_MODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  ENABLE_INTERACTIVE_DEMO: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  RATE_LIMIT_EVAL_MAX: z.coerce.number().int().min(1).max(10).default(3),
  RATE_LIMIT_EVAL_WINDOW_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),
  RATE_LIMIT_LOGIN_MAX: z.coerce.number().int().positive().default(30),
  RATE_LIMIT_REGISTER_MAX: z.coerce.number().int().positive().default(10),
  RATE_LIMIT_REFRESH_MAX: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_LOCATION_MAX: z.coerce.number().int().positive().default(15),
  RATE_LIMIT_SUPPORT_MAX: z.coerce.number().int().positive().default(20),
  SSE_USER_LIMIT: z.coerce.number().int().positive().default(20),
  SSE_ORDER_LIMIT: z.coerce.number().int().positive().default(100),
  SSE_PROCESS_LIMIT: z.coerce.number().int().positive().default(1000),
  SSE_MAX_BYTES: z.coerce.number().int().positive().default(65536),
  SSE_MAX_EVENTS: z.coerce.number().int().positive().default(100),
  SSE_DRAIN_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  QUEUE_COMPLETED_LIMIT: z.coerce.number().int().positive().default(1000),
  QUEUE_FAILED_LIMIT: z.coerce.number().int().positive().default(1000),
  METRICS_TOKEN: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(32).optional()),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
  DB_QUERY_METRICS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  CORS_ORIGINS: z.string().default(''),
  TRUST_PROXY: z.string().default('false'),
  PORT: z.coerce.number().int().min(1).max(65535).default(5000),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development')
});
const parsed = schema.safeParse(process.env);
if (!parsed.success)
  throw new Error(
    `Invalid environment configuration: ${parsed.error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ')}`
  );
export const env = parsed.data;
if (env.ENABLE_INTERACTIVE_DEMO && !(env.ASSESSMENT_MODE && env.ENABLE_EVAL_ACTORS)) {
  throw new Error('Interactive demo requires isolated ASSESSMENT_MODE and ENABLE_EVAL_ACTORS.');
}
if (!['postgres:', 'postgresql:'].includes(new URL(env.DATABASE_URL).protocol))
  throw new Error('DATABASE_URL must use PostgreSQL.');
if (!['redis:', 'rediss:'].includes(new URL(env.REDIS_URL).protocol))
  throw new Error('REDIS_URL must use Redis.');
if (env.NODE_ENV === 'production' && /^(CHANGE_ME|replace_with)/i.test(env.JWT_SECRET))
  throw new Error('Set a private JWT_SECRET for production.');
if (env.NODE_ENV === 'production') {
  if (env.ENABLE_EVAL_ACTORS && !env.ASSESSMENT_MODE)
    throw new Error('Production actor provisioning requires isolated ASSESSMENT_MODE.');
  if (
    (!env.ASSESSMENT_MODE && env.PAYMENT_WEBHOOK_SECRET.length < 32) ||
    /^(CHANGE_ME|replace_with)/i.test(env.PAYMENT_WEBHOOK_SECRET)
  )
    throw new Error('Set a private payment webhook secret for production.');
  for (const [name, url] of [
    ['DATABASE_URL', env.DATABASE_URL],
    ['REDIS_URL', env.REDIS_URL]
  ]) {
    if (/^(CHANGE_ME|replace_with)$/i.test(decodeURIComponent(new URL(url).password)))
      throw new Error('Replace the placeholder password in ' + name + '.');
  }
}
export const corsOrigins = env.CORS_ORIGINS.split(',')
  .map((value) => value.trim())
  .filter(Boolean)
  .map((value) => {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value)
      throw new Error('CORS_ORIGINS must contain comma-separated HTTP(S) origins.');
    return value;
  });
export const trustProxy =
  env.TRUST_PROXY === 'false' ? false : env.TRUST_PROXY.split(',').map((value) => value.trim());
if (trustProxy && trustProxy.some((value) => !value || value === 'true' || /^\d+$/.test(value))) {
  throw new Error('TRUST_PROXY must be false or a comma-separated list of trusted proxy addresses or CIDRs.');
}
