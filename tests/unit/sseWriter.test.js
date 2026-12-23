import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createSseWriter } from '../../src/utils/sseWriter.js';

function response() {
  const res = new EventEmitter();
  res.frames = [];
  res.write = frame => { res.frames.push(frame); return !res.block; };
  res.destroy = () => { res.destroyed = true; res.emit('close'); };
  return res;
}
test('SSE backpressure drains in order without duplicating the buffered frame', () => {
  const res = response();
  const writer = createSseWriter(res, { maxBytes: 1000, maxEvents: 3, timeoutMs: 100 });
  res.block = true;
  writer.send({ sequence: 1 }); writer.send({ sequence: 2 });
  assert.equal(res.frames.length, 1);
  res.block = false; res.emit('drain');
  assert.equal(res.frames.length, 2);
  assert.match(res.frames[1], /"sequence":2/);
  writer.close();
  assert.equal(res.listenerCount('drain'), 0);
});
test('slow SSE clients hit byte/event bounds while healthy clients continue', () => {
  const slow = response(), healthy = response();
  const limits = { maxBytes: 1000, maxEvents: 1, timeoutMs: 100 };
  const a = createSseWriter(slow, limits), b = createSseWriter(healthy, limits);
  slow.block = true;
  for (let n = 0; n < 4; n++) { a.send({ n }); b.send({ n }); }
  assert.equal(slow.destroyed, true);
  assert.equal(healthy.frames.length, 4);
  b.close();
  const bytes = response();
  createSseWriter(bytes, { ...limits, maxBytes: 10 }).send({ large: 'too large' });
  assert.equal(bytes.destroyed, true);
});
test('persistently blocked SSE client times out and cleans up exactly once', async () => {
  const res = response(); let closes = 0;
  res.block = true;
  const writer = createSseWriter(res, { maxBytes: 1000, maxEvents: 3, timeoutMs: 15, onClose: () => closes++ });
  writer.send({});
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(res.destroyed, true); assert.equal(closes, 1);
  writer.close(); assert.equal(closes, 1);
});
