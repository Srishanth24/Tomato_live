import crypto from 'node:crypto';
import { logger } from '../config/logger.js';
const started = process.hrtime.bigint();
const buckets = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, Infinity];
const counts = buckets.map(() => 0);
const statuses = {};
let requests = 0,
  active = 0,
  totalMs = 0;
export function observeRequests(req, res, next) {
  const supplied = req.get('x-request-id');
  req.requestId = supplied && /^[a-zA-Z0-9_-]{1,80}$/.test(supplied) ? supplied : crypto.randomUUID();
  res.set('X-Request-Id', req.requestId);
  active++;
  const begin = process.hrtime.bigint();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    const ms = Number(process.hrtime.bigint() - begin) / 1e6;
    active--;
    requests++;
    totalMs += ms;
    statuses[res.statusCode] = (statuses[res.statusCode] || 0) + 1;
    counts[buckets.findIndex((limit) => ms <= limit)]++;
    const route = typeof req.route?.path === 'string' ? req.route.path : undefined;
    const orderId =
      route?.includes('/orders/') && /^[A-Za-z0-9_-]{8,100}$/.test(req.params?.id ?? '')
        ? req.params.id
        : undefined;
    const internal = res.locals.internalError;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'info' : 'debug';
    logger[level](
      {
        component: 'http',
        requestId: req.requestId,
        method: req.method,
        route,
        status: res.statusCode,
        durationMs: Number(ms.toFixed(2)),
        orderId,
        ...internal
      },
      internal ? 'Unexpected request failure' : 'Request completed'
    );
  };
  res.once('finish', finish);
  res.once('close', finish);
  next();
}
export function requestMetrics() {
  return {
    uptimeSeconds: Number(process.hrtime.bigint() - started) / 1e9,
    requests,
    activeRequests: active,
    statusCounts: { ...statuses },
    totalRequestMs: totalMs,
    latencyBuckets: buckets.map((le, index) => ({
      le: Number.isFinite(le) ? le : 'Infinity',
      count: counts[index]
    })),
    memory: process.memoryUsage(),
    cpuMicroseconds: process.cpuUsage()
  };
}
