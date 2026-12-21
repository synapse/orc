import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RunRecord } from '../src/core/schema.ts';
import { buildOutputDigest, formatOutputSummary } from '../src/renderer/utils/output-summary.ts';

const T = (s: number) => new Date(Date.parse('2026-01-01T00:00:00.000Z') + s * 1000).toISOString();

const run = (overrides: Partial<RunRecord>): RunRecord => ({
  id: 'run-1',
  workflowId: 'wf',
  status: 'succeeded',
  startedAt: T(0),
  finishedAt: T(60),
  snapshot: {
    id: 'wf', name: 'Release check', nodes: [
      { id: 'plan', name: 'Plan', type: 'agent' },
      { id: 'build', name: 'Build', type: 'code' },
      { id: 'late', name: 'Late', type: 'agent' },
    ], edges: [],
  },
  nodes: {},
  ...overrides,
} as unknown as RunRecord);

test('digest includes only begun nodes, in workflow order, with full text and counts', () => {
  const digest = buildOutputDigest(run({
    nodes: {
      plan: { status: 'succeeded', attempt: 1, startedAt: T(0), finishedAt: T(10), outputs: { text: '  plan body  ', verdict: 'GO' } },
      build: { status: 'failed', attempt: 2, error: 'exit 1', startedAt: T(10), finishedAt: T(20) },
      late: { status: 'pending', attempt: 0 },
    },
  }));
  assert.equal(digest.state, 'ready');
  assert.deepEqual(digest.cards.map((c) => c.id), ['plan', 'build']);
  assert.equal(digest.cards[0].text, 'plan body');
  assert.equal(digest.cards[0].extraOutputs, 1);
  assert.equal(digest.cards[0].durationMs, 10_000);
  assert.equal(digest.cards[1].error, 'exit 1');
  assert.equal(digest.cards[1].rounds, 1);
  assert.equal(digest.pendingCount, 1);
});

test('digest counts loop rounds and pending history rounds as begun', () => {
  const digest = buildOutputDigest(run({
    nodes: {
      plan: { status: 'pending', attempt: 0, history: [{ status: 'failed', attempt: 1 }] },
    },
  }));
  assert.equal(digest.cards.length, 1);
  assert.equal(digest.cards[0].rounds, 1);
  assert.equal(digest.pendingCount, 0);
});

test('empty states: no run, starting, and no text', () => {
  assert.equal(buildOutputDigest(null).state, 'no-run');
  assert.equal(buildOutputDigest(run({ status: 'running', nodes: { plan: { status: 'pending', attempt: 0 } } })).state, 'starting');
  // A begun-but-unfinished node in a running run is in progress, not a settled empty result.
  assert.equal(buildOutputDigest(run({ status: 'running', nodes: { plan: { status: 'running', attempt: 1, startedAt: T(0) } } })).state, 'running');
  assert.equal(buildOutputDigest(run({ nodes: { plan: { status: 'succeeded', attempt: 1 } } })).state, 'no-text');
});

test('formatOutputSummary is deterministic and preserves full text, errors and counts', () => {
  const text = formatOutputSummary(run({
    nodes: {
      plan: { status: 'succeeded', attempt: 1, outputs: { text: '# Plan\n\nFull body here' } },
      late: { status: 'pending', attempt: 0 },
    },
  }));
  assert.match(text, /Release check — succeeded/);
  assert.match(text, /## Plan \(succeeded\)\n# Plan\n\nFull body here/);
  assert.match(text, /1 step not started/);
  assert.equal(formatOutputSummary(null), '');
});

test('formatOutputSummary marks missing text and includes run errors', () => {
  const text = formatOutputSummary(run({ error: 'engine died', nodes: { plan: { status: 'cancelled', attempt: 1 } } }));
  assert.match(text, /Run error: engine died/);
  assert.match(text, /\(no text output\)/);
});
