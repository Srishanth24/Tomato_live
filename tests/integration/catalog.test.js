import '../setup/assertIsolation.js';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/config/prisma.js';
import { closeRedis } from '../../src/config/redis.js';
import { createFixture } from '../setup/fixtures.js';

const app = createApp();
let owner, foreign, available, soldOut, otherItem;
const bearer = (user) => `Bearer ${user.token}`;
function add(fixture, data) {
  return request(app)
    .post(`/api/restaurants/${fixture.restaurant.id}/menu`)
    .set('Authorization', bearer(fixture.restaurantUser))
    .send(data);
}
function checkout(body, key = randomUUID()) {
  return request(app)
    .post('/api/orders')
    .set('Authorization', bearer(owner.customer))
    .set('Idempotency-Key', key)
    .send(body);
}
function cart(item = available, quantity = 2) {
  return { restaurantId: owner.restaurant.id, items: [{ menuItemId: item.id, quantity }] };
}
before(async () => {
  owner = await createFixture();
  foreign = await createFixture();
  for (const [fixture, input] of [
    [owner, { name: 'Soup', price: 42.55 }],
    [owner, { name: 'Pie', price: 24, isAvailable: false }],
    [foreign, { name: 'Noodles', price: 100 }]
  ]) {
    const response = await add(fixture, input);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    if (fixture === foreign) otherItem = response.body.data;
    else if (input.isAvailable === false) soldOut = response.body.data;
    else available = response.body.data;
  }
});

test('ordinary checkout enforces server prices, available same-restaurant items and bounded quantities', async () => {
  assert.equal((await checkout({ ...cart(), total: 0.01 })).status, 400);
  const injected = cart();
  injected.items[0].unitPrice = 0.01;
  assert.equal((await checkout(injected)).status, 400);
  assert.equal((await checkout(cart(available, 1.5))).status, 400);
  assert.equal((await checkout(cart({ id: 'missing' }))).status, 404);
  assert.equal((await checkout(cart(otherItem))).status, 404);
  assert.equal((await checkout(cart(soldOut))).body.error.code, 'MENU_ITEM_UNAVAILABLE');
});

test('catalog is public and only the owning restaurant manages its items', async () => {
  const url = `/api/restaurants/${owner.restaurant.id}/menu`;
  const listed = await request(app).get('/api/restaurants');
  assert.ok(listed.body.data.some((restaurant) => restaurant.id === owner.restaurant.id));
  assert.deepEqual(
    (await request(app).get(url)).body.data.map((item) => item.id),
    [available.id]
  );
  assert.equal(
    (
      await request(app)
        .get(url + '/manage')
        .set('Authorization', bearer(owner.restaurantUser))
    ).body.data.length,
    2
  );
  assert.equal(
    (
      await request(app)
        .get(url + '/manage')
        .set('Authorization', bearer(foreign.restaurantUser))
    ).status,
    403
  );
  assert.equal(
    (
      await request(app)
        .post(url)
        .set('Authorization', bearer(owner.customer))
        .send({ name: 'Injected', price: 1 })
    ).status,
    403
  );
  assert.equal(
    (
      await request(app)
        .patch(`${url}/${available.id}`)
        .set('Authorization', bearer(foreign.restaurantUser))
        .send({ price: 1 })
    ).status,
    403
  );
  assert.equal(
    (await request(app).delete(`${url}/${otherItem.id}`).set('Authorization', bearer(owner.restaurantUser)))
      .status,
    404
  );
});

test('checkout commits one set of price snapshots and replay survives a later edit or archival', async () => {
  const key = randomUUID();
  const replies = await Promise.all(Array.from({ length: 8 }, () => checkout(cart(), key)));
  assert.equal(replies.filter((reply) => reply.status === 201).length, 1);
  assert.equal(replies.filter((reply) => reply.status === 200).length, 7);
  const first = replies[0].body.data;
  assert.deepEqual(first, { id: first.id, status: 'PLACED', total: 85.1 });
  assert.ok(replies.every((reply) => reply.body.data.id === first.id));
  const item = `/api/restaurants/${owner.restaurant.id}/menu/${available.id}`;
  assert.equal(
    (
      await request(app)
        .patch(item)
        .set('Authorization', bearer(owner.restaurantUser))
        .send({ price: 50, name: 'New soup' })
    ).status,
    200
  );
  assert.equal((await checkout(cart(undefined, 3), key)).body.error.code, 'IDEMPOTENCY_KEY_REUSED');
  assert.equal(
    (await request(app).delete(item).set('Authorization', bearer(owner.restaurantUser))).status,
    200
  );
  assert.deepEqual((await checkout(cart(), key)).body.data, first);
  const details = await request(app)
    .get(`/api/orders/${first.id}`)
    .set('Authorization', bearer(owner.customer));
  assert.deepEqual(details.body.data.items, [
    { menuItemId: available.id, name: 'Soup', quantity: 2, unitPrice: 42.55, lineTotal: 85.1 }
  ]);
});

test('legacy evaluator totals are accepted only when both assessment flags are enabled', async () => {
  const input = { restaurantId: owner.restaurant.id, total: 250 };
  const flags = { assessment: env.ASSESSMENT_MODE, actors: env.ENABLE_EVAL_ACTORS };
  try {
    env.ASSESSMENT_MODE = false;
    assert.equal((await checkout(input)).body.error.code, 'MENU_ITEMS_REQUIRED');
    env.ASSESSMENT_MODE = true;
    env.ENABLE_EVAL_ACTORS = false;
    assert.equal((await checkout(input)).body.error.code, 'MENU_ITEMS_REQUIRED');
  } finally {
    env.ASSESSMENT_MODE = flags.assessment;
    env.ENABLE_EVAL_ACTORS = flags.actors;
  }
  const reply = await checkout(input);
  assert.equal(reply.status, 201);
  assert.equal(reply.body.data.total, 250);
});

after(async () => {
  await owner?.cleanup();
  await foreign?.cleanup();
  await closeRedis();
  await prisma.$disconnect();
});
