import crypto from 'node:crypto';
const started = process.hrtime.bigint();
const buckets = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, Infinity];
const counts = buckets.map(() => 0);
const statuses = {};
let requests = 0, active = 0, totalMs = 0;
export function observeRequests(req, res, next) {
  const supplied = req.get('x-request-id');
  req.requestId = supplied && /^[a-zA-Z0-9_-]{1,80}$/.test(supplied) ? supplied : crypto.randomUUID();
  res.set('X-Request-Id', req.requestId);
  active++;
  const begin = process.hrtime.bigint();
  let done = false;
  const finish = () => {
    if (done) return; done = true;
    const ms = Number(process.hrtime.bigint() - begin) / 1e6;
    active--; requests++; totalMs += ms;
    statuses[res.statusCode] = (statuses[res.statusCode] || 0) + 1;
    counts[buckets.findIndex(limit => ms <= limit)]++;
  };
  res.once('finish', finish); res.once('close', finish);
  next();
}
export function requestMetrics() {
  return { uptimeSeconds: Number(process.hrtime.bigint() - started) / 1e9, requests, activeRequests: active,
    statusCounts: { ...statuses }, totalRequestMs: totalMs,
    latencyBuckets: buckets.map((le, index) => ({ le: Number.isFinite(le) ? le : 'Infinity', count: counts[index] })),
    memory: process.memoryUsage(), cpuMicroseconds: process.cpuUsage() };
}
