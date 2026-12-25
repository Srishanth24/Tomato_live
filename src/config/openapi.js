import { z } from 'zod';
import { availabilitySchema, locationSchema, loginSchema, orderSchema, registerSchema, statusSchema, webhookSchema } from '../validators/schemas.js';
import { evalActorsSchema } from '../validators/evalSchemas.js';
import { supportQuestionSchema } from '../validators/supportSchemas.js';

const text = { type: 'string' };
const boolean = { type: 'boolean' };
const number = { type: 'number' };
const date = { ...text, format: 'date-time' };
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required });
const array = items => ({ type: 'array', items });
const nullable = schema => ({ ...schema, nullable: true });
const asJson = (schema, description = 'Successful response') => ({ description, content: { 'application/json': { schema } } });
const wrapped = schema => object({ success: { ...boolean, enum: [true] }, data: schema });
const error = asJson({ $ref: '#/components/schemas/Error' }, 'Error');
const endpoint = (summary, schema, { roles, payload, statuses = [], code = 200, parameters, publicPath = false } = {}) => ({
  summary,
  ...(roles ? { description: 'Allowed roles: ' + roles.join(', ') + '.', security: [{ bearerAuth: [] }] } : {}),
  ...(payload ? { requestBody: { required: true, content: { 'application/json': { schema: z.toJSONSchema(payload, { target: 'openapi-3.0', io: 'input' }) } } } } : {}),
  ...(parameters ? { parameters } : {}),
  ...(publicPath ? { servers: [{ url: '/' }] } : {}),
  responses: { [code]: asJson(schema), ...Object.fromEntries(statuses.map(status => [status, error])) }
});
const pathId = name => ({ in: 'path', name, required: true, schema: text });
const authErrors = [401, 403, 500];
const bodyErrors = [400, 413, 500];
const location = object({ latitude: { ...number, minimum: -85.05112878, maximum: 85.05112878 },
  longitude: { ...number, minimum: -180, maximum: 180 }, timestamp: date });
const role = { ...text, enum: ['CUSTOMER','RESTAURANT','RIDER','ADMIN'] };
const user = object({ id: text, name: text, email: { ...text, format: 'email' }, role });
const orderStatus = { ...text, enum: ['PLACED','ACCEPTED','READY','PICKED_UP','DELIVERED','CANCELLED'] };
const paymentStatus = { ...text, enum: ['PENDING','SUCCEEDED','FAILED'] };
const order = object({ id: text, status: orderStatus, total: number });
const row = object({ id: text, status: orderStatus, total: text, customerId: text, restaurantId: text, riderId: nullable(text),
  paymentStatus, idempotencyKey: text, deliveryLatitude: nullable(number), deliveryLongitude: nullable(number), createdAt: date, updatedAt: date });
const detail = object({ ...order.properties, paymentStatus, createdAt: date, updatedAt: date, etaMinutes: nullable(number),
  restaurant: object({ id: text, name: text }), rider: nullable(object({ id: text, name: text, location: nullable(location) })),
  statusHistory: array(object({ previousStatus: orderStatus, newStatus: orderStatus, changedBy: text, createdAt: date })) });
const actor = object({ id: text, token: text });
const delay = nullable(object({ category: text, evidence: array(object({ type: text, value: { oneOf: [text, number] } })) }));
const create = endpoint('Create an order or replay the same payload and key', wrapped(order), {
  roles: ['CUSTOMER'], payload: orderSchema, statuses: [...bodyErrors,401,403,404,409], code: 201,
  parameters: [{ in: 'header', name: 'Idempotency-Key', required: true, description: 'Unique per customer. Reuse for a retry of the same request.', schema: { ...text, minLength: 1, maxLength: 200 } }]
});
create.responses[200] = asJson(wrapped(order),'Matching retry');
create.description += ' Delivery latitude and longitude are both optional, but must be provided together.';
const track = endpoint('Track a customer-owned order', {}, { roles:['CUSTOMER'], parameters:[pathId('id')], statuses:[...authErrors,404,429] });
track.responses[200] = { description: 'Bearer-authenticated SSE. update events carry a snapshot, rider location, assignment or status. heartbeat events carry order_id and timestamp. Terminal orders omit live position and ETA.',
  content: { 'text/event-stream': { schema: { ...text, example: 'event: update\ndata: {"type":"order.snapshot","order_id":"order-id","status":"READY","rider_id":null,"latitude":null,"longitude":null,"eta_minutes":null,"timestamp":"2026-12-23T12:00:00Z"}\n\n' } } } };
const signed = endpoint('Handle a signed payment provider event', wrapped({ oneOf: [
  object({ duplicate: { ...boolean, enum: [true] } }), object({ ignored: { ...boolean, enum: [true] } }),
  object({ processed: { ...boolean, enum: [true] }, reviewRequired: boolean, refundIssued: boolean }, ['processed'])
] }), { payload: webhookSchema, statuses: [...bodyErrors,401,404,409], parameters: [
  { in: 'header', name: 'X-Signature', required: true, description: 'HMAC-SHA256 of the literal timestamp, a dot and the raw request bytes. Timestamp must be within 300 seconds.',
    schema: { ...text, pattern: '^t=[0-9]+,v1=[a-fA-F0-9]{64}$' } }
] });
const health = status => wrapped(object(status === 'ok' ? { status: { ...text, enum:['ok'] } } :
  { status: { ...text, enum:['ready'] }, database: { ...text, enum:['connected'] }, redis: { ...text, enum:['connected'] } }));
const riderPath = [pathId('id')];
const offerPath = [...riderPath,pathId('offerId')];
export const openapi = {
  openapi: '3.0.3',
  info: { title: 'Tomato Live API', version: '2.0.0', description: 'Authentication, orders, dispatch, payment and support.' },
  servers: [{ url:'/api' }],
  components: { securitySchemes: { bearerAuth: { type:'http', scheme:'bearer', bearerFormat:'JWT' } },
    schemas: { Error: object({ success: { ...boolean, enum:[false] }, error: object({ code:text, message:text, details:array(object({ path:text, message:text })) }, ['code','message']) }) } },
  paths: {
    '/auth/register': { post:endpoint('Register a customer',wrapped(object({ ...user.properties,createdAt:date })),{ payload:registerSchema,code:201,statuses:[...bodyErrors,409,429,503] }) },
    '/auth/login': { post:endpoint('Sign in',wrapped(object({ accessToken:text,tokenType:{...text,enum:['Bearer']},user })),{ payload:loginSchema,statuses:[...bodyErrors,401,429,503] }) },
    '/orders': { post:create, get:endpoint('List customer orders',wrapped(array(row)),{ roles:['CUSTOMER'],statuses:[...authErrors,400],parameters:[
      { in:'query',name:'cursor',schema:{...text,minLength:1,maxLength:100} }, { in:'query',name:'limit',schema:{type:'integer',minimum:1,maximum:100,default:20} }
    ] }) },
    '/orders/{id}': { get:endpoint('Get customer-owned order',wrapped(detail),{ roles:['CUSTOMER'],parameters:[pathId('id')],statuses:[...authErrors,404,503] }) },
    '/orders/{id}/status': { post:endpoint('Advance or cancel an order',wrapped(row),{ roles:['CUSTOMER','RESTAURANT'],payload:statusSchema,parameters:[pathId('id')],statuses:[...authErrors,...bodyErrors,404,409] }) },
    '/orders/{id}/track': { get:track },
    '/riders/{id}/location': { post:endpoint('Update rider location',wrapped(object({ riderId:text,...location.properties,superseded:boolean },['riderId','latitude','longitude','timestamp'])),{ roles:['RIDER'],payload:locationSchema,parameters:riderPath,statuses:[...authErrors,...bodyErrors,404,429,503] }) },
    '/riders/{id}/availability': { put:endpoint('Set rider availability',wrapped(object({ riderId:text,isAvailable:boolean })),{ roles:['RIDER'],payload:availabilitySchema,parameters:riderPath,statuses:[...authErrors,...bodyErrors,404,503] }) },
    '/riders/{id}/offers': { get:endpoint('List active rider offers',object({ offers:array(object({ offer_id:text,order_id:text })) }),{ roles:['RIDER'],parameters:riderPath,statuses:[...authErrors,404] }) },
    '/riders/{id}/offers/{offerId}/accept': { post:endpoint('Accept a rider offer',wrapped(object({ order:row,duplicate:boolean })),{ roles:['RIDER'],parameters:offerPath,statuses:[...authErrors,404,409,503] }) },
    '/riders/{id}/offers/{offerId}/reject': { post:endpoint('Reject a rider offer',wrapped(object({ rejected:boolean })),{ roles:['RIDER'],parameters:offerPath,statuses:[...authErrors,404,409] }) },
    '/support/ask': { post:endpoint('Ask support about owned orders',wrapped(object({ answer:text,orderId:nullable(text),delayClassification:delay,provider:{ ...text, enum:['llm_tools_grounded','grounded_fallback'] } })),{ roles:['CUSTOMER'],payload:supportQuestionSchema,statuses:[...authErrors,...bodyErrors,429,503] }) },
    '/payments/webhook': { post:signed },
    '/eval/actors': { post:endpoint('Provision synthetic assessment actors when enabled',object({ riders:array(object({ ...actor.properties,capacity:{ type:'integer', minimum:1,maximum:10 } })),restaurants:array(actor),customers:array(actor) }),{ payload:evalActorsSchema,code:201,statuses:[...bodyErrors,404,429,503] }) },
    '/health': { get:endpoint('Process liveness',health('ok'),{publicPath:true}) },
    '/health/ready': { get:endpoint('Dependency readiness',health('ready'),{publicPath:true,statuses:[503]}) }
  }
};
