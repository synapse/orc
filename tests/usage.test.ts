import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runUsage } from '../src/core/usage.ts';
import type { NodeRun } from '../src/core/schema.ts';

const usage = (costUsd: number, extra: Partial<NodeRun['usage']> = {}) => ({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0, costUsd, ...extra });
const node = (patch: Partial<NodeRun>): NodeRun => ({ status: 'succeeded', attempt: 1, ...patch });

test('runUsage sums every node round, including loop history', () => {
  const total = runUsage({
    a: node({ usage: usage(0.30), history: [{ status: 'succeeded', attempt: 1, usage: usage(0.10) }] }),
    b: node({ usage: usage(0.20) }),
    end: node({}),
  });
  assert.equal(total?.costUsd?.toFixed(2), '0.60');
  assert.equal(total?.input, 30);
});

test('runUsage is undefined when no node recorded usage', () => {
  assert.equal(runUsage({ a: node({}) }), undefined);
  assert.equal(runUsage({}), undefined);
});

test('runUsage marks the total estimated when any round was estimated', () => {
  const total = runUsage({ a: node({ usage: usage(0.10) }), b: node({ usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, estimated: true } }) });
  assert.equal(total?.estimated, true);
  assert.equal(total?.costUsd, 0.10);
});
