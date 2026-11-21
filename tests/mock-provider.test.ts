import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { runWorkflow } from '../src/core/engine.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
const at = { x: 0, y: 0 };

/** The mock provider: the fake CLI answers from ORC_MOCK_REPLIES, keyed by the prompt's node/round markers. */
const MOCK_PROVIDER = [{ id: 'mock', name: 'Mock agent', kind: 'custom' as const, command: process.execPath, args: [FAKE, 'mock'], models: [], efforts: [], env: {}, builtin: false }];
const withMock = async (replies: Record<string, string[]>, run: () => Promise<any>) => {
  process.env.ORC_MOCK = '1';
  process.env.ORC_MOCK_REPLIES = JSON.stringify(replies);
  try { return await run(); } finally { delete process.env.ORC_MOCK; delete process.env.ORC_MOCK_REPLIES; }
};

const review = (issues: unknown[]) => `Review body.\n\n\`\`\`json\n${JSON.stringify({ issues, summary: 'mock' })}\n\`\`\``;

/** start → impl → review → (bad: fixer → review) / (good: end). */
function loop(maxCycles = 3) {
  return {
    schemaVersion: 1, id: 'mockloop', name: 'mock loop',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'the task' } },
      { id: 'impl', type: 'agent', position: at, config: { provider: 'mock', prompt: 'implement {{start}}', args: [], retries: 0 } },
      { id: 'review', type: 'review', position: at, config: { provider: 'mock', prompt: 'review {{input}}', args: [], retries: 0 } },
      { id: 'fixer', type: 'agent', position: at, config: { provider: 'mock', prompt: 'fix {{nodes.review.outputs.issues}}', args: [], retries: 0 } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'impl' },
      { id: 'e1', source: 'impl', target: 'review' },
      { id: 'e2', source: 'review', sourceHandle: 'bad', target: 'fixer' },
      { id: 'e3', source: 'fixer', target: 'review', loop: { maxCycles, onExhausted: 'fail' } },
      { id: 'e4', source: 'review', sourceHandle: 'good', target: 'end' },
    ],
  } as any;
}

test('the mock provider scripts replies per node and round: a fix round turns the review good', async () => {
  const run = await withMock({
    impl: ['implemented'],
    fixer: ['fixed it'],
    review: [review([{ severity: 'critical', title: 'Missing tests' }]), review([])],
  }, () => runWorkflow(loop(), { runId: 'mock1', providers: MOCK_PROVIDER }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual([run.nodes.review.history!.length, run.nodes.review.exit, run.nodes.fixer.history![0].outputs.text], [1, 'good', 'fixed it']);
  assert.equal(run.nodes.end.status, 'succeeded');
});

test('the mock provider drives a loop to exhaustion without a counter file', async () => {
  const run = await withMock({
    impl: ['implemented'],
    fixer: ['still broken'],
    review: [review([{ severity: 'major', title: 'Never fixed' }])],
  }, () => runWorkflow(loop(2), { runId: 'mock2', providers: MOCK_PROVIDER }));
  assert.equal(run.status, 'failed');
  assert.match(run.error ?? '', /exhausted after 2 round/);
  assert.equal(run.nodes.fixer.history!.length, 2, 'two fix rounds for a budget of two, and no extra round');
});

test('a role review keys mock replies per role', async () => {
  const doc = loop();
  doc.nodes[2].config.roles = [{ key: 'correctness', label: 'Correctness', focus: 'logic' }, { key: 'security', label: 'Security', focus: 'safety' }];
  const run = await withMock({
    impl: ['implemented'],
    fixer: ['fixed'],
    'review:correctness': [review([{ severity: 'major', title: 'Off by one' }]), review([])],
    'review:security': [review([]), review([])],
  }, () => runWorkflow(doc, { runId: 'mock3', providers: MOCK_PROVIDER }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(JSON.parse(run.nodes.review.history![0].outputs.review).issues[0].role, 'Correctness');
});
