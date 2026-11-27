import { test } from 'node:test';
import assert from 'node:assert/strict';
import { retryableNode, retryTargetNodeId } from '../src/core/retry-visibility.ts';
import type { NodeRun, RunRecord } from '../src/core/schema.ts';

function run(overrides: Partial<RunRecord> & { nodes: Record<string, NodeRun> }): RunRecord {
  return {
    id: 'run-1',
    workflowId: 'workflow-1',
    status: 'cancelled',
    startedAt: '2026-11-17T10:00:00Z',
    snapshot: {} as RunRecord['snapshot'],
    ...overrides,
  };
}

test('retryableNode is false for an unran cancelled node (no startedAt)', () => {
  const node: NodeRun = { status: 'cancelled', attempt: 0 };
  assert.equal(retryableNode(node), false);
});

test('retryableNode is true for a cancelled node that actually started', () => {
  const node: NodeRun = { status: 'cancelled', attempt: 1, startedAt: '2026-11-17T10:00:00Z' };
  assert.equal(retryableNode(node), true);
});

test('retryableNode is true for a failed node that actually started', () => {
  const node: NodeRun = { status: 'failed', attempt: 1, startedAt: '2026-11-17T10:00:00Z' };
  assert.equal(retryableNode(node), true);
});

test('retryableNode is false for a failed node that never started', () => {
  const node: NodeRun = { status: 'failed', attempt: 0 };
  assert.equal(retryableNode(node), false);
});

test('retryableNode is false for a stopped node (F1)', () => {
  const node: NodeRun = {
    status: 'cancelled',
    attempt: 1,
    startedAt: '2026-11-17T10:00:00Z',
    waiting: { message: 'Stopped', text: 'Stopped', kind: 'stopped' },
  };
  assert.equal(retryableNode(node), false);
});

test('retryableNode is false for succeeded, running, and pending nodes', () => {
  assert.equal(retryableNode({ status: 'succeeded', attempt: 1, startedAt: '2026-11-17T10:00:00Z' }), false);
  assert.equal(retryableNode({ status: 'running', attempt: 1, startedAt: '2026-11-17T10:00:00Z' }), false);
  assert.equal(retryableNode({ status: 'pending', attempt: 0 }), false);
});

test('retryableNode is false for an undefined node', () => {
  assert.equal(retryableNode(undefined), false);
});

test('retryTargetNodeId picks the node running when the run was stopped', () => {
  const record = run({
    status: 'cancelled',
    nodes: {
      'node-running-at-stop': { status: 'cancelled', attempt: 1, startedAt: '2026-11-17T10:00:01Z' },
      'node-unran': { status: 'cancelled', attempt: 0 },
    },
  });
  assert.equal(retryTargetNodeId(record), 'node-running-at-stop');
});

test('retryTargetNodeId picks the failed node in a failed run', () => {
  const record = run({
    status: 'failed',
    nodes: {
      'node-failed': { status: 'failed', attempt: 1, startedAt: '2026-11-17T10:00:01Z' },
      'node-later': { status: 'cancelled', attempt: 0 },
    },
  });
  assert.equal(retryTargetNodeId(record), 'node-failed');
});

test('retryTargetNodeId returns undefined when only unran nodes were cancelled', () => {
  const record = run({
    status: 'cancelled',
    nodes: {
      'node-a': { status: 'cancelled', attempt: 0 },
      'node-b': { status: 'cancelled', attempt: 0 },
    },
  });
  assert.equal(retryTargetNodeId(record), undefined);
});

test('retryTargetNodeId excludes a stopped node', () => {
  const record = run({
    status: 'cancelled',
    nodes: {
      'node-stopped': {
        status: 'cancelled',
        attempt: 1,
        startedAt: '2026-11-17T10:00:01Z',
        waiting: { message: 'Stopped', text: 'Stopped', kind: 'stopped' },
      },
    },
  });
  assert.equal(retryTargetNodeId(record), undefined);
});

test('retryTargetNodeId returns undefined for a running run', () => {
  const record = run({
    status: 'running',
    nodes: {
      'node-running': { status: 'running', attempt: 1, startedAt: '2026-11-17T10:00:01Z' },
    },
  });
  assert.equal(retryTargetNodeId(record), undefined);
});

test('retryTargetNodeId returns undefined for a null run', () => {
  assert.equal(retryTargetNodeId(null), undefined);
});
