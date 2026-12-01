import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runWorkflow } from '../src/core/engine.ts';
import { rejectNote, approveText } from '../src/renderer/approval-decision.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
const at = { x: 0, y: 0 };

/** The mock provider: the fake CLI answers from ORC_MOCK_REPLIES, keyed by the prompt's node/round markers. */
const MOCK_PROVIDER = [{ id: 'mock', name: 'Mock agent', kind: 'custom' as const, command: process.execPath, args: [FAKE, 'mock'], models: [], efforts: [], env: {}, builtin: false }];
const withMock = async (replies: Record<string, string[]>, run: () => Promise<any>) => {
  process.env.ORC_MOCK = '1';
  process.env.ORC_MOCK_REPLIES = JSON.stringify(replies);
  try { return await run(); } finally { delete process.env.ORC_MOCK; delete process.env.ORC_MOCK_REPLIES; }
};

const dialogSource = fs.readFileSync(new URL('../src/renderer/components/ApprovalDialog.tsx', import.meta.url), 'utf8');

test('rejectNote returns the trimmed reason, or null when it is empty', () => {
  assert.equal(rejectNote('  reason-text\n'), 'reason-text');
  assert.equal(rejectNote(''), null);
  assert.equal(rejectNote('   \n\t  '), null);
});

test('approveText keeps an edited text and drops an untouched one', () => {
  assert.equal(approveText('revised plan', 'the plan'), 'revised plan');
  assert.equal(approveText('the plan', 'the plan'), undefined);
});

test('a rejected plan sends the trimmed reason back to the planner as feedback', async () => {
  const doc = {
    schemaVersion: 1, id: 'p-reject', name: 'plan reject',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'the task' } },
      { id: 'planner', type: 'agent', position: at, config: { provider: 'mock', prompt: 'plan {{input}}', args: [], retries: 0 } },
      { id: 'gate', type: 'plan', position: at, config: { message: 'Review {{input}}' } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'planner' },
      { id: 'e1', source: 'planner', target: 'gate' },
      { id: 'e2', source: 'gate', sourceHandle: 'reject', target: 'planner', loop: { maxCycles: 3, onExhausted: 'fail' } },
      { id: 'e3', source: 'gate', sourceHandle: 'approve', target: 'end' },
    ],
  } as any;
  const decisions = [{ approved: false, note: 'reason-text' }, { approved: true }];
  const run = await withMock({ planner: ['plan v1', 'plan v2'] }, () =>
    runWorkflow(doc, { runId: 'approval-dialog-t1', providers: MOCK_PROVIDER, onApproval: async () => decisions.shift()! }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.planner.history?.length, 1, 'the planner re-runs after the reject');
  assert.equal(run.nodes.planner.history?.[0].outputs?.text, 'plan v1');
  assert.equal(run.nodes.planner.outputs!.text, 'plan v2');
  const feedback = run.loopState?.feedback?.planner?.text;
  assert.ok(feedback?.includes('reason-text'), `loop feedback carries the reason: ${feedback}`);
  assert.ok(!feedback?.includes('plan v1'), 'the reason, not the plan text, is the feedback');
});

test('the plan dialog shows Preview and Edit buttons and one textarea in the edit view', () => {
  const group = dialogSource.slice(dialogSource.indexOf('aria-label="Plan view"'));
  assert.match(group, />Preview<\/button>/, 'the preview button is named Preview');
  assert.match(group, />Edit<\/button>/, 'the edit button is named Edit');
  const start = dialogSource.indexOf('{markdown ? (');
  const pane = dialogSource.slice(start, dialogSource.indexOf(') : (', start));
  assert.equal(pane.match(/<Textarea/g)?.length, 1, 'the plan pane renders exactly one textarea');
  assert.match(pane, /aria-label="Approval response"/, 'the pane textarea is the shared response field');
  assert.match(pane, /Restore original/, 'the Restore original button sits beside the in-pane textarea');
});

test('the non-plan dialog keeps its bottom Response section and unchanged approve/reject payload', () => {
  assert.match(dialogSource, /\{!markdown &&/, 'the bottom Response section is gated to the non-plan path');
  assert.match(dialogSource, /note: response/, 'the non-plan reject still sends the edited text as the note');
  const bottom = dialogSource.slice(dialogSource.indexOf('approval-fields'));
  assert.match(bottom, /Response/);
  assert.match(bottom, /aria-label="Approval response"/);
  assert.match(bottom, /Restore original/);
});

test('the plan reject sends the reason the user typed through decide to onDecide', () => {
  assert.match(dialogSource, /onClick=\{\(\) => void decide\(false, reason\)\}/, 'Send back calls decide with the typed reason');
  const rejectBranch = dialogSource.slice(dialogSource.indexOf('if (!approved && markdown)'), dialogSource.indexOf('setPending(true); setError(\'\');\n    try {\n      await onDecide({ approved, note'));
  assert.match(rejectBranch, /rejectNote\(rejectReason \?\? ''\)/, 'the reject note is derived from the reason via rejectNote');
  assert.match(rejectBranch, /if \(note === null\) return;/, 'an empty reason is refused before any decision is sent');
  assert.match(rejectBranch, /onDecide\(\{ approved, note, \.\.\.decision \}\)/, 'the non-empty reason is sent as the note');
});
