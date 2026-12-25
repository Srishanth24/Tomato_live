import test from 'node:test';
import assert from 'node:assert/strict';
import SwaggerParser from '@apidevtools/swagger-parser';
import { openapi } from '../../src/config/openapi.js';

test('OpenAPI 3.0 validates and describes exact evaluator payloads', async () => {
  await SwaggerParser.validate(structuredClone(openapi));
  const json = response => response.content['application/json'].schema;
  const body = operation => json(operation.requestBody);
  const create = openapi.paths['/orders'].post;
  const total = body(create).properties.total;
  assert.equal(total.minimum, 0);
  assert.equal(total.exclusiveMinimum, true);
  assert.deepEqual(json(create.responses[201]).properties.data.required, ['id','status','total']);
  const actors = openapi.paths['/eval/actors'].post;
  assert.equal(body(actors).properties.riders.maximum, 100);
  assert.deepEqual(json(actors.responses[201]).properties.riders.items.required, ['id','token','capacity']);
  const offers = openapi.paths['/riders/{id}/offers'].get;
  assert.deepEqual(json(offers.responses[200]).properties.offers.items.required, ['offer_id','order_id']);
  assert.deepEqual(offers.security, [{ bearerAuth: [] }]);
  assert.ok(openapi.paths['/orders/{id}/track'].get.responses[200].content['text/event-stream']);
});
