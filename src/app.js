import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import swaggerUi from 'swagger-ui-express';
import router from './routes/index.js';
import { errorHandler } from './middleware/errorHandler.js';
import { databaseMetrics, prisma } from './config/prisma.js';
import { httpRedis as redis } from './config/redis.js';
import { withTimeout } from './utils/async.js';
import crypto from 'node:crypto';
import { env } from './config/env.js';
import { observeRequests, requestMetrics } from './middleware/observability.js';
import { trackingService } from './services/trackingService.js';
import { AppError } from './errors/AppError.js';
import { corsOrigins, trustProxy } from './config/env.js';

import { openapi } from './config/openapi.js';
export { openapi };

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(observeRequests);
  app.set('trust proxy', trustProxy);
  app.use(helmet());
  app.use(
    cors({
      credentials: true,
      origin: (origin, callback) => callback(null, !origin || corsOrigins.includes(origin))
    })
  );
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, res, buffer) => {
        req.rawBody = Buffer.from(buffer);
      }
    })
  );
  app.get('/health', (req, res) => res.json({ success: true, data: { status: 'ok' } }));
  app.get('/metrics', (req, res) => {
    if (!env.METRICS_TOKEN) return res.sendStatus(404);
    const supplied = Buffer.from(req.get('authorization') || '');
    const expected = Buffer.from('Bearer ' + env.METRICS_TOKEN);
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected))
      return res
        .status(401)
        .json({
          success: false,
          error: { code: 'UNAUTHENTICATED', message: 'Metrics credentials required.' }
        });
    res.json({ ...requestMetrics(), database: databaseMetrics(), tracking: trackingService.metrics() });
  });
  app.get('/health/ready', async (req, res, next) => {
    try {
      await withTimeout(prisma.$queryRaw`SELECT 1`, 1500, 'Database readiness timed out.');
      await withTimeout(redis.ping(), 1_500, 'Redis readiness check timed out.');
      res.json({ success: true, data: { status: 'ready', database: 'connected', redis: 'connected' } });
    } catch (error) {
      next(new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'A required service is unavailable.'));
    }
  });
  app.get('/docs/openapi.json', (req, res) => res.json(openapi));
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(openapi));
  app.use('/api', router);
  app.use((req, res) =>
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Route not found.' } })
  );
  app.use(errorHandler);
  return app;
}
