import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import { runWorkflow } from '../src/core/engine.ts';
import type { Workflow } from '../src/core/schema.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
/** Swap every agent for a fake CLI printing `replies[id]` (default: echo the prompt), tests gates for `exit <code>`, and every
 *  other script (git checkpoint / rollback!) for a harmless echo: these tests run inside this repository. */
function fake(id: string, replies: Record<string, string>, testsExit = 0): Workflow {
  const doc = structuredClone(WORKFLOW_TEMPLATES.find((w) => w.id === id)!);
  for (const n of doc.nodes) {
    const c = n.config as any;
    if (n.type === 'code') c.code = c.branch ? `exit ${testsExit}` : `echo ran ${n.id}`;
    else if ('prompt' in c || n.type === 'start') Object.assign(c, { provider: 'custom', command: process.execPath, args: replies[n.id] ? [FAKE, 'echo', replies[n.id]] : [FAKE, 'stdin'], permissionMode: undefined, ...(n.type === 'start' ? { text: 'the task' } : {}) });
  }
  return doc;
}

test('Plan, approve & build each task: builds every planned task, then reviews', async () => {
  const approvals: string[] = [];
  const run = await runWorkflow(fake('template-each', { plan: '```json\n["task A", "task B"]\n```', 'plan-review': 'VERDICT: GOOD', 'final-review': 'VERDICT: GOOD' }),
    { runId: 't1', onApproval: async ({ message }) => { approvals.push(message); return { approved: true }; } });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.match(approvals[0], /task A/);
  assert.equal(run.nodes.build.history!.length, 1, 'built twice');
  assert.match(String(run.nodes.build.inputs!.prompt), /Task 2:\ntask B/);
  assert.match(run.nodes.tasks.outputs!.text, /Item 1: task A[\s\S]*Item 2: task B/);
  assert.equal(run.nodes['test-fixer'].status, 'skipped');
});

test('Triage & route only runs the chosen path', async () => {
  const run = await runWorkflow(fake('template-triage', { triage: 'ROUTE: docs', review: 'VERDICT: GOOD' }), { runId: 't2' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual(['bug', 'feature', 'docs'].map((id) => run.nodes[id].status), ['skipped', 'skipped', 'succeeded']);
});

test('Parallel code review runs three reviewers and merges their findings', async () => {
  const run = await runWorkflow(fake('template-review', { correctness: 'c', security: 's', simplicity: 'x', blocking: 'VERDICT: GOOD' }), { runId: 't3' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.match(run.nodes.findings.outputs!.text, /From Correctness[\s\S]*From Security[\s\S]*From Simplicity/);
  assert.match(run.nodes.summary.outputs!.text, /## Verdict\n\nVERDICT: GOOD\n\n## All findings\n\n## From Correctness/);
});

test('Fix until tests pass: after five failed fix rounds it rolls back and notifies instead of failing', async () => {
  const notes: string[] = [];
  const run = await runWorkflow(fake('template-green', {}, 1), { runId: 't4', notify: (n) => notes.push(n.title) });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.fix.history!.length, 5, 'five fix rounds');
  assert.deepEqual([run.nodes.tests.status, run.nodes.tests.exit], ['failed', 'error']);
  assert.match(run.nodes.tests.error!, /exhausted after 5/);
  assert.equal(run.nodes.rollback.outputs!.text, 'ran rollback');
  assert.deepEqual(notes, ['Tests still failing']);
  const green = await runWorkflow(fake('template-green', {}, 0), { runId: 't5' });
  assert.deepEqual([green.status, green.nodes.rollback.status], ['succeeded', 'skipped']);
});

test('Explore options checkpoints before building and rolls back when the review never passes', async () => {
  const run = await runWorkflow(fake('template-explore', { propose: 'BEST: 1', review: 'VERDICT: BAD' }), { runId: 't6', onApproval: async () => ({ approved: true }) });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual(['checkpoint', 'rollback', 'gave-up', 'done'].map((id) => run.nodes[id].status), ['succeeded', 'succeeded', 'succeeded', 'skipped']);
  assert.match(String(run.nodes['gave-up'].inputs!.message), /every change was undone\.\n\nLast review:\nVERDICT: BAD/);
});
