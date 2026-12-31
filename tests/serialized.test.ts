import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSerializedRunner } from '../src/main/serialized.ts';

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test('serialized runner executes operations one at a time, in request order', async () => {
  const run = createSerializedRunner();
  const order: string[] = [];
  const slow = run(async () => {
    order.push('slow:start');
    await tick();
    await tick();
    order.push('slow:end');
    return 'slow';
  });
  const fast = run(async () => {
    order.push('fast');
    return 'fast';
  });
  assert.deepEqual(await Promise.all([slow, fast]), ['slow', 'fast']);
  assert.deepEqual(order, ['slow:start', 'slow:end', 'fast']);
});

test('serialized runner returns each operation its own result', async () => {
  const run = createSerializedRunner();
  assert.equal(await run(async () => 1), 1);
  assert.equal(await run(async () => 'two'), 'two');
});

test('serialized runner propagates a rejection without poisoning the chain', async () => {
  const run = createSerializedRunner();
  const failing = run(async () => {
    throw new Error('boom');
  });
  const next = run(async () => 'after failure');
  await assert.rejects(failing, /boom/);
  assert.equal(await next, 'after failure');
});
