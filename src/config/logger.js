import pino from 'pino';
import { env } from './env.js';

const sensitiveKeys = [
  'authorization',
  'cookie',
  'cookies',
  'password',
  'passwordHash',
  'token',
  'accessToken',
  'refreshToken',
  'apiKey',
  'databaseUrl',
  'redisUrl',
  'signature',
  'email',
  'latitude',
  'longitude',
  'body',
  'question',
  'user',
  'customer',
  'headers'
];
export const logger = pino({
  level: env.LOG_LEVEL,
  base: undefined,
  messageKey: 'message',
  formatters: { level: (label) => ({ level: label }) },
  redact: {
    paths: [...sensitiveKeys, ...sensitiveKeys.map((key) => `*.${key}`), 'req.headers', 'res.headers'],
    remove: true
  }
});

const safeLabel = (value, fallback) =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) ? value : fallback;
export function errorFields(error, { stack = false } = {}) {
  const frames =
    stack && typeof error?.stack === 'string'
      ? error.stack
          .split('\n')
          .slice(String(error.message ?? '').split('\n').length)
          .filter((line) => /^\s+at /.test(line))
          .slice(0, 12)
          .join('\n')
      : undefined;
  return {
    errorName: safeLabel(error?.name, 'Error'),
    errorCode: safeLabel(error?.code, 'UNEXPECTED'),
    ...(frames ? { stack: frames } : {})
  };
}
