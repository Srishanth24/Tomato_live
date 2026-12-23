import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import swaggerUi from 'swagger-ui-express';
import router from './routes/index.js';
import { errorHandler } from './middleware/errorHandler.js';
import { prisma } from './config/prisma.js';
import { httpRedis as redis } from './config/redis.js';
import { withTimeout } from './utils/async.js';
import crypto from 'node:crypto';
import { env } from './config/env.js';
import { observeRequests, requestMetrics } from './middleware/observability.js';
import { trackingService } from './services/trackingService.js';
import { AppError } from './errors/AppError.js';
import { corsOrigins, trustProxy } from './config/env.js';

const errorResponse = { description: 'Error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
const jsonBody = schema => ({ required: true, content: { 'application/json': { schema } } });
export const openapi = {
  openapi: '3.0.3',
  info: { title: 'Tomato Live API', version: '2.0.0', description: 'Tomato Live authentication, order dispatch, rider offers, live tracking and payment webhooks.' },
  servers: [{ url: '/api' }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Error: { type: 'object', properties: { success: { type: 'boolean', example: false }, error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } }, required: ['code', 'message'] } }, required: ['success', 'error'] },
      Credentials: { type: 'object', properties: { email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 1, maxLength: 72 } }, required: ['email', 'password'] }
    }
  },
  paths: {
    '/auth/register': { post: {
      summary: 'Register a customer',
      requestBody: jsonBody({ type: 'object', properties: { name: { type: 'string' }, email: { type: 'string', format: 'email' }, password: { type: 'string', minLength: 8, maxLength: 72 } }, required: ['name', 'email', 'password'] }),
      responses: { 201: { description: 'Customer created' }, 400: errorResponse, 409: errorResponse }
    } },
    '/auth/login': { post: {
      summary: 'Login and obtain access token', requestBody: jsonBody({ $ref: '#/components/schemas/Credentials' }),
      responses: { 200: { description: 'Bearer access token' }, 400: errorResponse, 401: errorResponse }
    } },
    '/orders': {
      post: {
        summary: 'Create an order idempotently', security: [{ bearerAuth: [] }],
        parameters: [{ in: 'header', name: 'Idempotency-Key', required: true, schema: { type: 'string', maxLength: 200 } }],
        requestBody: jsonBody({ type: 'object', properties: { restaurantId: { type: 'string' }, total: { type: 'number', exclusiveMinimum: 0 }, deliveryLatitude: { type: 'number', minimum: -90, maximum: 90 }, deliveryLongitude: { type: 'number', minimum: -180, maximum: 180 } }, required: ['restaurantId', 'total'] }),
        responses: { 201: { description: 'Order created' }, 200: { description: 'Matching retry returned' }, 400: errorResponse, 401: errorResponse, 403: errorResponse, 409: errorResponse }
      },
      get: { summary: 'List authenticated customer orders', security: [{ bearerAuth: [] },], responses: { 200: { description: 'Customer orders' }, 401: errorResponse, 403: errorResponse } }
    },
    '/orders/{id}': { get: {
      summary: 'Get an order with current rider location, ETA and status history', security: [{ bearerAuth: [] }],
      parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
      responses: { 200: { description: 'Owned order details' }, 401: errorResponse, 403: errorResponse, 404: errorResponse }
    } },
    '/orders/{id}/status': { post: {
      summary: 'Advance or cancel an order', security: [{ bearerAuth: [] }],
      parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
      requestBody: jsonBody({ type: 'object', properties: { status: { type: 'string', enum: ['ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'] } }, required: ['status'] }),
      responses: { 200: { description: 'Transition committed with history' }, 400: errorResponse, 401: errorResponse, 403: errorResponse, 404: errorResponse, 409: errorResponse }
    } },
    '/orders/{id}/track': { get: {
      summary: 'Subscribe to order status and rider location events', security: [{ bearerAuth: [] }],
      parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
      responses: { 200: { description: 'Server-Sent Events stream', content: { 'text/event-stream': { schema: { type: 'string', example: 'event: update\\ndata: {"type":"order.snapshot","order_id":"...","status":"READY","eta_minutes":12}\\n\\n' } } } }, 401: errorResponse, 403: errorResponse, 404: errorResponse }
    } },
    '/riders/{id}/location': { post: {
      summary: 'Update authenticated rider location', security: [{ bearerAuth: [] }],
      parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
      requestBody: jsonBody({ type: 'object', properties: { latitude: { type: 'number', minimum: -90, maximum: 90 }, longitude: { type: 'number', minimum: -180, maximum: 180 } }, required: ['latitude', 'longitude'] }),
      responses: { 200: { description: 'Location stored in Redis GEO' }, 400: errorResponse, 401: errorResponse, 403: errorResponse, 404: errorResponse, 503: errorResponse }
    } },
    '/riders/{id}/availability': { put: {
      summary: 'Set rider availability', security: [{ bearerAuth: [] }],
      parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
      requestBody: jsonBody({ type: 'object', properties: { isAvailable: { type: 'boolean' } }, required: ['isAvailable'] }),
      responses: { 200: { description: 'Availability updated' }, 401: errorResponse, 403: errorResponse, 404: errorResponse }
    } },
    '/riders/{id}/offers': { get: {
      summary: 'List unexpired offers for the authenticated rider', security: [{ bearerAuth: [] }],
      parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
      responses: { 200: { description: 'Rider offers', content: { 'application/json': { example: { offers: [{ offer_id: 'offer-id', order_id: 'order-id' }] } } } }, 401: errorResponse, 403: errorResponse, 404: errorResponse }
    } },
    '/riders/{id}/offers/{offerId}/accept': { post: {
      summary: 'Accept a rider offer', security: [{ bearerAuth: [] }],
      parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }, { in: 'path', name: 'offerId', required: true, schema: { type: 'string' } }],
      responses: { 200: { description: 'Order assigned atomically' }, 401: errorResponse, 403: errorResponse, 404: errorResponse, 409: errorResponse }
    } },
    '/riders/{id}/offers/{offerId}/reject': { post: {
      summary: 'Reject an offer and enqueue the next dispatch attempt', security: [{ bearerAuth: [] }],
      parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }, { in: 'path', name: 'offerId', required: true, schema: { type: 'string' } }],
      responses: { 200: { description: 'Offer rejected' }, 401: errorResponse, 403: errorResponse, 404: errorResponse, 409: errorResponse }
    } },
    '/support/ask': { post: {
      summary: 'Ask customer support about owned orders', security: [{ bearerAuth: [] }],
      requestBody: jsonBody({ type: 'object', properties: { question: { type: 'string', minLength: 3, maxLength: 2000 } }, required: ['question'] }),
      responses: { 200: { description: 'Database-grounded support answer' }, 400: errorResponse, 401: errorResponse, 403: errorResponse, 429: errorResponse, 503: errorResponse }
    } },
    '/eval/actors': { post: {
      summary: 'Create temporary assessment actors (disabled by default)',
      requestBody: jsonBody({ type: 'object', properties: { riders: { type: 'integer', minimum: 1, maximum: 100 }, restaurants: { type: 'integer', minimum: 1, maximum: 10 }, customers: { type: 'integer', minimum: 1, maximum: 10 }, near: { type: 'object', properties: { lat: { type: 'number' }, lng: { type: 'number' } }, required: ['lat', 'lng'] }, rider_capacity: { type: 'integer', minimum: 1, maximum: 10 } }, required: ['riders', 'restaurants', 'customers', 'near', 'rider_capacity'] }),
      responses: { 201: { description: 'Actors and usable JWTs created' }, 400: errorResponse, 404: errorResponse }
    } },
    '/payments/webhook': { post: {
      summary: 'Receive signed payment provider event',
      parameters: [{ in: 'header', name: 'X-Signature', required: true, schema: { type: 'string', example: 't=1700000000,v1=<hex HMAC-SHA256>' } }],
      requestBody: jsonBody({ type: 'object', properties: { id: { type: 'string' }, type: { type: 'string' }, data: { type: 'object', properties: { order_id: { type: 'string' }, amount: { type: 'number' } }, required: ['order_id', 'amount'] } }, required: ['id', 'type', 'data'] }),
      responses: { 200: { description: 'Processed, duplicate or ignored event' }, 400: errorResponse, 401: errorResponse, 404: errorResponse, 409: errorResponse }
    } }
  }
};

openapi.components.schemas.Order = { type: 'object', required: ['id', 'status', 'total'], properties: {
  id: { type: 'string' }, status: { type: 'string', enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'] }, total: { type: 'number' }
} };
openapi.components.schemas.OrderResponse = { type: 'object', required: ['success', 'data'],
  properties: { success: { type: 'boolean' }, data: { $ref: '#/components/schemas/Order' } } };
for (const methods of Object.values(openapi.paths)) for (const operation of Object.values(methods)) {
  for (const status of [413, 429, 503]) operation.responses[status] ||= errorResponse;
}
for (const status of [200, 201]) openapi.paths['/orders'].post.responses[status].content = {
  'application/json': { schema: { $ref: '#/components/schemas/OrderResponse' } }
};
openapi.paths['/orders'].get.parameters = [
  { in: 'query', name: 'limit', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } },
  { in: 'query', name: 'cursor', schema: { type: 'string' } }
];
for (const path of ['/health', '/health/ready']) openapi.paths[path] = {
  get: { servers: [{ url: '/' }], summary: path === '/health' ? 'Process liveness' : 'Dependency readiness',
    responses: { 200: { description: 'Healthy', content: { 'application/json': { schema: {
      type: 'object', required: ['success', 'data'], properties: { success: { type: 'boolean' }, data: { type: 'object' } }
    } } } }, 503: errorResponse } }
};

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(observeRequests);
  app.set('trust proxy', trustProxy);
  app.use(helmet());
  app.use(cors({ origin: (origin, callback) => callback(null, !origin || corsOrigins.includes(origin)) }));
  app.use(express.json({ limit: '1mb', verify: (req, res, buffer) => { req.rawBody = Buffer.from(buffer); } }));
  app.get('/health', (req, res) => res.json({ success: true, data: { status: 'ok' } }));
  app.get('/metrics', (req, res) => {
    if (!env.METRICS_TOKEN) return res.sendStatus(404);
    const supplied = Buffer.from(req.get('authorization') || '');
    const expected = Buffer.from('Bearer ' + env.METRICS_TOKEN);
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return res.status(401).json({ success: false, error: { code: 'UNAUTHENTICATED', message: 'Metrics credentials required.' } });
    res.json({ ...requestMetrics(), tracking: trackingService.metrics() });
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
  app.use((req, res) => res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Route not found.' } }));
  app.use(errorHandler);
  return app;
}
