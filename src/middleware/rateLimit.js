import { httpRedis as redis, redisKey } from '../config/redis.js';
import { AppError } from '../errors/AppError.js';
import { withTimeout } from '../utils/async.js';

const incrementScript =
  "local count = redis.call('INCR', KEYS[1]); if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]); end; return {count, redis.call('PTTL', KEYS[1])}";

export function rateLimit({ name, max, windowMs, key = (req) => req.ip }) {
  return async (req, res, next) => {
    const identity = String(key(req) || req.ip || 'unknown')
      .replace(/[^a-zA-Z0-9:._-]/g, '_')
      .slice(0, 160);
    try {
      const [count, ttl] = await withTimeout(
        redis.eval(incrementScript, 1, redisKey(`tomato:rate:${name}:${identity}`), windowMs),
        1_500,
        'Redis rate limit check timed out.'
      );
      res.set('RateLimit-Limit', String(max));
      res.set('RateLimit-Remaining', String(Math.max(0, max - Number(count))));
      if (Number(count) > max) {
        const seconds = Math.max(1, Math.ceil(Number(ttl) / 1000));
        res.set('Retry-After', String(seconds));
        return res.status(429).json({
          success: false,
          error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests. Please retry later.' }
        });
      }
      next();
    } catch (error) {
      next(new AppError(503, 'RATE_LIMIT_UNAVAILABLE', 'Request protection is temporarily unavailable.'));
    }
  };
}
