import { z } from 'zod';
import {
  availabilitySchema,
  locationSchema,
  loginSchema,
  menuOrderSchema,
  orderSchema,
  registerSchema,
  statusSchema,
  webhookSchema
} from '../validators/schemas.js';
import { menuItemSchema, menuUpdateSchema } from '../validators/catalogSchemas.js';
import {
  preparationSchema,
  profileProvisionSchema,
  riderStatusSchema
} from '../validators/workspaceSchemas.js';
import { evalActorsSchema } from '../validators/evalSchemas.js';
import { supportQuestionSchema } from '../validators/supportSchemas.js';

const text = { type: 'string' };
const boolean = { type: 'boolean' };
const number = { type: 'number' };
const date = { ...text, format: 'date-time' };
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const array = (items) => ({ type: 'array', items });
const nullable = (schema) => ({ ...schema, nullable: true });
const asJson = (schema, description = 'Successful response') => ({
  description,
  content: { 'application/json': { schema } }
});
const wrapped = (schema) => object({ success: { ...boolean, enum: [true] }, data: schema });
const error = asJson({ $ref: '#/components/schemas/Error' }, 'Error');
const endpoint = (
  summary,
  schema,
  { roles, payload, statuses = [], code = 200, parameters, publicPath = false } = {}
) => ({
  summary,
  ...(roles
    ? { description: 'Allowed roles: ' + roles.join(', ') + '.', security: [{ bearerAuth: [] }] }
    : {}),
  ...(payload
    ? {
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: z.toJSONSchema(payload, { target: 'openapi-3.0', io: 'input' }) }
          }
        }
      }
    : {}),
  ...(parameters ? { parameters } : {}),
  ...(publicPath ? { servers: [{ url: '/' }] } : {}),
  responses: { [code]: asJson(schema), ...Object.fromEntries(statuses.map((status) => [status, error])) }
});
const pathId = (name) => ({ in: 'path', name, required: true, schema: text });
const authErrors = [401, 403, 500];
const bodyErrors = [400, 413, 500];
const location = object({
  latitude: { ...number, minimum: -85.05112878, maximum: 85.05112878 },
  longitude: { ...number, minimum: -180, maximum: 180 },
  timestamp: date
});
const role = { ...text, enum: ['CUSTOMER', 'RESTAURANT', 'RIDER', 'ADMIN'] };
const user = object({ id: text, name: text, email: { ...text, format: 'email' }, role });
const accessSession = wrapped(object({ accessToken: text, tokenType: { ...text, enum: ['Bearer'] }, user }));
const sessionHeader = {
  in: 'header',
  name: 'X-Tomato-Session',
  required: true,
  schema: { ...text, enum: ['1'] }
};
const sessionLogout = (summary, roles) => {
  const operation = endpoint(summary, {}, { roles, parameters: [sessionHeader], statuses: [401, 403, 500] });
  delete operation.responses[200];
  operation.responses[204] = { description: 'Refresh session revoked and cookie cleared' };
  return operation;
};
const orderStatus = { ...text, enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'] };
const paymentStatus = { ...text, enum: ['PENDING', 'SUCCEEDED', 'FAILED'] };
const mockRefundStatus = { ...text, enum: ['REQUESTED', 'PROCESSED', 'FAILED'] };
const order = object({ id: text, status: orderStatus, total: number });
const restaurant = object({ id: text, name: text, latitude: number, longitude: number });
const riderProfile = object({ id: text, capacity: { type: 'integer' }, isAvailable: boolean });
const profile = object(
  { ...user.properties, restaurant: nullable(restaurant), rider: nullable(riderProfile), createdAt: date },
  [...Object.keys(user.properties), 'restaurant', 'rider']
);
const menuItem = object({
  id: text,
  name: text,
  description: text,
  price: number,
  isAvailable: boolean,
  archivedAt: nullable(date),
  createdAt: date,
  updatedAt: date
});
const catalogPage = [
  { in: 'query', name: 'limit', schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 } },
  { in: 'query', name: 'after', schema: text }
];
const workspaceOrder = {
  id: text,
  status: orderStatus,
  paymentStatus,
  total: text,
  riderId: nullable(text),
  createdAt: date,
  updatedAt: date,
  estimatedReadyAt: nullable(date)
};
const queueParameter = (...values) => ({
  in: 'query',
  name: 'queue',
  schema: { ...text, enum: values, default: values[0] }
});
const restaurantPath = [pathId('id')];
const itemPath = [...restaurantPath, pathId('itemId')];
const customerRow = object({
  id: text,
  status: orderStatus,
  total: text,
  customerId: text,
  restaurantId: text,
  paymentStatus,
  deliveryLatitude: nullable(number),
  deliveryLongitude: nullable(number),
  createdAt: date,
  updatedAt: date,
  estimatedReadyAt: nullable(date)
});
const row = object({
  ...customerRow.properties,
  riderId: nullable(text),
  idempotencyKey: text
});
const detail = object({
  ...order.properties,
  paymentStatus,
  createdAt: date,
  updatedAt: date,
  etaMinutes: nullable(number),
  estimatedReadyAt: nullable(date),
  mockRefund: nullable(object({ status: mockRefundStatus, amount: number, updatedAt: date })),
  items: array(
    object({
      menuItemId: text,
      name: text,
      quantity: { type: 'integer' },
      unitPrice: number,
      lineTotal: number
    })
  ),
  restaurant: object({ id: text, name: text }),
  rider: nullable(object({ id: text, name: text, location: nullable(location) })),
  statusHistory: array(object({ previousStatus: orderStatus, newStatus: orderStatus, createdAt: date }))
});
const actor = object({ id: text, token: text });
const delay = nullable(
  object({ category: text, evidence: array(object({ type: text, value: { oneOf: [text, number] } })) })
);
const create = endpoint('Create an order or replay the same payload and key', wrapped(order), {
  roles: ['CUSTOMER'],
  payload: orderSchema,
  statuses: [...bodyErrors, 401, 403, 404, 409],
  code: 201,
  parameters: [
    {
      in: 'header',
      name: 'Idempotency-Key',
      required: true,
      description: 'Unique per customer. Reuse for a retry of the same request.',
      schema: { ...text, minLength: 1, maxLength: 200 }
    }
  ]
});
create.responses[200] = asJson(wrapped(order), 'Matching retry');
const legacyCheckout = create.requestBody.content['application/json'].schema;
create.requestBody.content['application/json'].schema = {
  type: 'object',
  properties: legacyCheckout.properties,
  oneOf: [z.toJSONSchema(menuOrderSchema, { target: 'openapi-3.0', io: 'input' }), legacyCheckout]
};
create.description +=
  ' Prices for items come from the menu. A total-only request is available on an isolated assessment instance with ASSESSMENT_MODE and ENABLE_EVAL_ACTORS enabled. Provide delivery latitude and longitude together when including them.';
const track = endpoint(
  'Track a customer-owned order',
  {},
  { roles: ['CUSTOMER'], parameters: [pathId('id')], statuses: [...authErrors, 404, 429] }
);
track.responses[200] = {
  description:
    'Bearer-authenticated SSE. update events carry a snapshot, rider location, assignment or status. heartbeat events carry order_id and timestamp. Terminal orders omit live position and ETA.',
  content: {
    'text/event-stream': {
      schema: {
        ...text,
        example:
          'event: update\ndata: {"type":"order.snapshot","order_id":"order-id","status":"READY","rider_id":null,"latitude":null,"longitude":null,"eta_minutes":null,"timestamp":"2026-12-23T12:00:00Z"}\n\n'
      }
    }
  }
};
const signed = endpoint(
  'Handle a signed payment provider event',
  wrapped({
    oneOf: [
      object({ duplicate: { ...boolean, enum: [true] } }),
      object({ ignored: { ...boolean, enum: [true] } }),
      object(
        {
          processed: { ...boolean, enum: [true] },
          reviewRequired: boolean,
          refundIssued: boolean,
          mockRefundStatus
        },
        ['processed']
      )
    ]
  }),
  {
    payload: webhookSchema,
    statuses: [...bodyErrors, 401, 404, 409],
    parameters: [
      {
        in: 'header',
        name: 'X-Signature',
        required: true,
        description:
          'HMAC-SHA256 of the literal timestamp, a dot and the raw request bytes. Timestamp must be within 300 seconds.',
        schema: { ...text, pattern: '^t=[0-9]+,v1=[a-fA-F0-9]{64}$' }
      }
    ]
  }
);
const health = (status) =>
  wrapped(
    object(
      status === 'ok'
        ? { status: { ...text, enum: ['ok'] } }
        : {
            status: { ...text, enum: ['ready'] },
            database: { ...text, enum: ['connected'] },
            redis: { ...text, enum: ['connected'] }
          }
    )
  );
const riderPath = [pathId('id')];
const offerPath = [...riderPath, pathId('offerId')];
const signupAccepted = wrapped(object({ accepted: boolean }));
const registration = endpoint(
  'Register a customer',
  wrapped(object({ ...user.properties, createdAt: date })),
  {
    payload: registerSchema,
    code: 201,
    statuses: [...bodyErrors, 409, 429, 503]
  }
);
registration.description =
  'Ordinary deployments acknowledge signup with 202 for new and existing emails. The assessment-mode legacy contract uses 201 or 409.';
registration.responses[202] = asJson(signupAccepted, 'Generic registration acknowledgement');
export const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'Tomato Live API',
    version: '2.0.0',
    description: 'Authentication, orders, dispatch, payment and support.'
  },
  servers: [{ url: '/api' }],
  components: {
    securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
    schemas: {
      Error: object({
        success: { ...boolean, enum: [false] },
        error: object({ code: text, message: text, details: array(object({ path: text, message: text })) }, [
          'code',
          'message'
        ])
      })
    }
  },
  paths: {
    '/auth/register': { post: registration },
    '/auth/signup': {
      post: endpoint('Submit a customer registration without disclosing email existence', signupAccepted, {
        payload: registerSchema,
        code: 202,
        statuses: [...bodyErrors, 429, 503]
      })
    },
    '/auth/login': {
      post: endpoint('Sign in and optionally start a browser session', accessSession, {
        payload: loginSchema,
        parameters: [{ ...sessionHeader, required: false }],
        statuses: [...bodyErrors, 401, 429, 503]
      })
    },
    '/auth/refresh': {
      post: endpoint('Rotate the HttpOnly refresh cookie and issue a new access token', accessSession, {
        parameters: [sessionHeader],
        statuses: [401, 403, 429, 500, 503]
      })
    },
    '/auth/logout': { post: sessionLogout('Revoke the refresh cookie session') },
    '/auth/logout-all': {
      post: sessionLogout('Revoke all refresh sessions for your account', [
        'CUSTOMER',
        'RESTAURANT',
        'RIDER',
        'ADMIN'
      ])
    },
    '/auth/me': {
      get: endpoint('Get your authenticated profile', wrapped(profile), {
        roles: ['CUSTOMER', 'RESTAURANT', 'RIDER', 'ADMIN'],
        statuses: authErrors
      })
    },
    '/restaurants/me/orders': {
      get: endpoint(
        'List your kitchen orders',
        wrapped(
          array(
            object({ ...workspaceOrder, items: array(object({ name: text, quantity: { type: 'integer' } })) })
          )
        ),
        {
          roles: ['RESTAURANT'],
          parameters: [...catalogPage, queueParameter('active', 'paid', 'history')],
          statuses: [...authErrors, 400, 404]
        }
      )
    },
    '/riders/me/orders': {
      get: endpoint(
        'List your delivery assignments',
        wrapped(
          array(
            object(
              {
                ...workspaceOrder,
                restaurant,
                deliveryLatitude: nullable(number),
                deliveryLongitude: nullable(number)
              },
              [...Object.keys(workspaceOrder), 'restaurant']
            )
          )
        ),
        {
          roles: ['RIDER'],
          parameters: [...catalogPage, queueParameter('active', 'history')],
          statuses: [...authErrors, 400, 404]
        }
      )
    },
    '/riders/me/offers': {
      get: endpoint(
        'List your offers with their server deadlines',
        wrapped(array(object({ offer_id: text, order_id: text, expires_at: date }))),
        { roles: ['RIDER'], statuses: [...authErrors, 404] }
      )
    },
    '/riders/me/orders/{id}/status': {
      post: endpoint(
        'Confirm pickup or delivery for an assigned order',
        wrapped(object({ ...order.properties, updatedAt: date })),
        {
          roles: ['RIDER'],
          payload: riderStatusSchema,
          parameters: [pathId('id')],
          statuses: [...authErrors, ...bodyErrors, 404, 409]
        }
      )
    },
    '/admin/profiles': {
      post: endpoint('Provision a restaurant or rider under operator approval', wrapped(profile), {
        roles: ['ADMIN'],
        payload: profileProvisionSchema,
        code: 201,
        statuses: [...authErrors, ...bodyErrors, 409]
      })
    },
    '/admin/overview': {
      get: endpoint(
        'Read aggregate operating counts and dispatch escalations',
        wrapped(
          object({
            orderCounts: { type: 'object', additionalProperties: { type: 'integer' } },
            unassignedReady: { type: 'integer' },
            availableRiders: { type: 'integer' },
            activeDeliveries: { type: 'integer' },
            availableRiderSlots: { type: 'integer' },
            occupiedRiderSlots: { type: 'integer' },
            exhaustedReady: { type: 'integer' },
            dispatchEscalations: array(
              object({ id: text, dispatchExhaustedAt: date, dispatchExhaustionReason: text })
            )
          })
        ),
        { roles: ['ADMIN'], statuses: authErrors }
      )
    },
    '/admin/orders/{id}/retry-dispatch': {
      post: endpoint('Retry an exhausted unassigned order', wrapped(object({ queued: boolean })), {
        roles: ['ADMIN'],
        parameters: [pathId('id')],
        statuses: [...authErrors, 400, 404, 409]
      })
    },
    '/restaurants': {
      get: endpoint('List restaurants with available menu items', wrapped(array(restaurant)), {
        parameters: catalogPage,
        statuses: [400, 500]
      })
    },
    '/restaurants/{id}': {
      get: endpoint('Get restaurant details', wrapped(restaurant), {
        parameters: restaurantPath,
        statuses: [400, 404, 500]
      })
    },
    '/restaurants/{id}/menu': {
      get: endpoint('List available menu items', wrapped(array(menuItem)), {
        parameters: [...restaurantPath, ...catalogPage],
        statuses: [400, 404, 500]
      }),
      post: endpoint('Create an item in your restaurant menu', wrapped(menuItem), {
        roles: ['RESTAURANT'],
        payload: menuItemSchema,
        parameters: restaurantPath,
        statuses: [...authErrors, ...bodyErrors, 404],
        code: 201
      })
    },
    '/restaurants/{id}/menu/manage': {
      get: endpoint('List your restaurant menu including unavailable items', wrapped(array(menuItem)), {
        roles: ['RESTAURANT'],
        parameters: [...restaurantPath, ...catalogPage],
        statuses: [...authErrors, 400, 404]
      })
    },
    '/restaurants/{id}/menu/{itemId}': {
      patch: endpoint('Update an owned menu item', wrapped(menuItem), {
        roles: ['RESTAURANT'],
        payload: menuUpdateSchema,
        parameters: itemPath,
        statuses: [...authErrors, ...bodyErrors, 404]
      }),
      delete: endpoint('Archive an owned menu item', wrapped(menuItem), {
        roles: ['RESTAURANT'],
        parameters: itemPath,
        statuses: [...authErrors, 400, 404]
      })
    },
    '/orders': {
      post: create,
      get: endpoint('List customer orders', wrapped(array(customerRow)), {
        roles: ['CUSTOMER'],
        statuses: [...authErrors, 400],
        parameters: [
          { in: 'query', name: 'cursor', schema: { ...text, minLength: 1, maxLength: 100 } },
          { in: 'query', name: 'limit', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } }
        ]
      })
    },
    '/orders/{id}': {
      get: endpoint('Get customer-owned order', wrapped(detail), {
        roles: ['CUSTOMER'],
        parameters: [pathId('id')],
        statuses: [...authErrors, 404, 503]
      })
    },
    '/orders/{id}/status': {
      post: endpoint('Advance or cancel an order', wrapped({ anyOf: [customerRow, row] }), {
        roles: ['CUSTOMER', 'RESTAURANT'],
        payload: statusSchema,
        parameters: [pathId('id')],
        statuses: [...authErrors, ...bodyErrors, 404, 409]
      })
    },
    '/orders/{id}/preparation': {
      put: endpoint(
        'Revise preparation time on your accepted order',
        wrapped(object({ id: text, estimatedReadyAt: date })),
        {
          roles: ['RESTAURANT'],
          payload: preparationSchema,
          parameters: [pathId('id')],
          statuses: [...authErrors, ...bodyErrors, 404, 409]
        }
      )
    },
    '/orders/{id}/track': { get: track },
    '/riders/{id}/location': {
      post: endpoint(
        'Update rider location',
        wrapped(
          object({ riderId: text, ...location.properties, superseded: boolean }, [
            'riderId',
            'latitude',
            'longitude',
            'timestamp'
          ])
        ),
        {
          roles: ['RIDER'],
          payload: locationSchema,
          parameters: riderPath,
          statuses: [...authErrors, ...bodyErrors, 404, 429, 503]
        }
      )
    },
    '/riders/{id}/availability': {
      put: endpoint('Set rider availability', wrapped(object({ riderId: text, isAvailable: boolean })), {
        roles: ['RIDER'],
        payload: availabilitySchema,
        parameters: riderPath,
        statuses: [...authErrors, ...bodyErrors, 404, 503]
      })
    },
    '/riders/{id}/offers': {
      get: endpoint(
        'List active rider offers',
        object({ offers: array(object({ offer_id: text, order_id: text })) }),
        { roles: ['RIDER'], parameters: riderPath, statuses: [...authErrors, 404] }
      )
    },
    '/riders/{id}/offers/{offerId}/accept': {
      post: endpoint('Accept a rider offer', wrapped(object({ order: row, duplicate: boolean })), {
        roles: ['RIDER'],
        parameters: offerPath,
        statuses: [...authErrors, 404, 409, 503]
      })
    },
    '/riders/{id}/offers/{offerId}/reject': {
      post: endpoint('Reject a rider offer', wrapped(object({ rejected: boolean })), {
        roles: ['RIDER'],
        parameters: offerPath,
        statuses: [...authErrors, 404, 409]
      })
    },
    '/support/ask': {
      post: endpoint(
        'Ask support about owned orders',
        wrapped(
          object({
            answer: text,
            orderId: nullable(text),
            delayClassification: delay,
            provider: { ...text, enum: ['llm_tools_grounded', 'grounded_fallback'] }
          })
        ),
        {
          roles: ['CUSTOMER'],
          payload: supportQuestionSchema,
          statuses: [...authErrors, ...bodyErrors, 429, 503]
        }
      )
    },
    '/payments/webhook': { post: signed },
    '/demo': {
      get: endpoint(
        'Check if the isolated interactive demo is enabled',
        wrapped(object({ enabled: boolean }))
      )
    },
    '/demo/session': {
      post: {
        ...endpoint(
          'Start one isolated synthetic session with its own kitchen menu',
          wrapped(
            object({
              riders: array(object({ ...actor.properties, capacity: { type: 'integer' } })),
              restaurants: array(actor),
              customers: array(actor)
            })
          ),
          { code: 201, statuses: [...bodyErrors, 404, 429, 503] }
        ),
        requestBody: {
          required: false,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                properties: { scenario: { ...text, enum: ['guided', 'capacity'], default: 'guided' } }
              }
            }
          }
        }
      }
    },
    '/demo/rate-limit': {
      get: endpoint(
        'Exercise the synthetic customer’s independent demo rate-limit bucket',
        wrapped(object({ allowed: boolean })),
        { roles: ['CUSTOMER'], statuses: [...authErrors, 404, 429, 503] }
      )
    },
    '/demo/orders/{id}/payment': {
      post: endpoint(
        'Record a mock payment for an owned synthetic order at its stored total',
        wrapped({
          oneOf: [
            object({ processed: { ...boolean, enum: [true] } }),
            object({ duplicate: { ...boolean, enum: [true] } })
          ]
        }),
        {
          roles: ['CUSTOMER'],
          parameters: [pathId('id')],
          statuses: [...authErrors, ...bodyErrors, 404, 409, 429, 503]
        }
      )
    },
    '/eval/actors': {
      post: endpoint(
        'Provision synthetic assessment actors when enabled',
        object({
          riders: array(
            object({ ...actor.properties, capacity: { type: 'integer', minimum: 1, maximum: 10 } })
          ),
          restaurants: array(actor),
          customers: array(actor)
        }),
        { payload: evalActorsSchema, code: 201, statuses: [...bodyErrors, 404, 429, 503] }
      )
    },
    '/health': { get: endpoint('Process liveness', health('ok'), { publicPath: true }) },
    '/health/ready': {
      get: endpoint('Dependency readiness', health('ready'), { publicPath: true, statuses: [503] })
    }
  }
};
