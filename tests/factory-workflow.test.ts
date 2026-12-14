import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import { runWorkflow } from '../src/core/engine.ts';
import { validate } from '../src/core/graph.ts';
import { Workflow, type RunEvent } from '../src/core/schema.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');

type ApprovalCallback = (req: { runId: string; nodeId: string; message: string; text: string }) => Promise<{ approved: boolean; note?: string; text?: string }>;

const template = () => structuredClone(WORKFLOW_TEMPLATES.find(w => w.id === 'template-factory')!);

test('Factory template is valid and uses the explicit node graph', () => {
  const doc = template();
  assert.deepEqual(validate(doc).issues, []);
  assert.deepEqual(
    doc.nodes.map(n => n.id),
    ['start', 'spec', 'spec-review', 'implement', 'gate', 'fix', 'review', 'approval', 'end', 'size-guard'],
    'nodes carry explicit semantic ids',
  );
  assert.deepEqual(
    doc.nodes.map(n => n.name),
    ['Start', 'Specification', 'Specification review', 'Implement & test', 'Run checks', 'Fix failing checks', 'Implementation review', 'Approval', 'End', 'Diff size guard'],
  );
  const edge = (source: string, handle?: string) => {
    const found = doc.edges.find(e => e.source === source && e.sourceHandle === handle);
    assert.ok(found, `Missing edge from ${source}${handle ? ` (${handle})` : ''}`);
    return found;
  };
  // Straight edges.
  assert.equal(edge('start').target, 'spec');
  assert.equal(edge('spec').target, 'spec-review');
  assert.equal(edge('spec-review', 'good').target, 'implement');
  assert.equal(edge('implement').target, 'size-guard');
  assert.equal(edge('size-guard', 'pass').target, 'gate');
  assert.equal(edge('gate', 'pass').target, 'review');
  assert.equal(edge('gate', 'fail').target, 'fix');
  assert.equal(edge('approval', 'approve').target, 'end');
  // Loops: bounded, with the right exhaustion mode on each.
  const specLoop = edge('spec-review', 'bad');
  assert.equal(specLoop.target, 'spec');
  assert.equal(specLoop.loop?.maxCycles, 3);
  assert.equal(specLoop.loop?.onExhausted, 'fail');
  const fixLoop = edge('fix');
  assert.equal(fixLoop.target, 'gate');
  assert.equal(fixLoop.loop?.maxCycles, 3);
  assert.equal(fixLoop.loop?.onExhausted, 'fail');
  const reviewLoop = edge('review', 'bad');
  assert.equal(reviewLoop.target, 'implement');
  assert.equal(reviewLoop.loop?.maxCycles, 3);
  assert.equal(reviewLoop.loop?.onExhausted, 'fail');
  const sizeGuardLoop = edge('size-guard', 'fail');
  assert.equal(sizeGuardLoop.target, 'implement');
  assert.equal(sizeGuardLoop.loop?.maxCycles, 2);
  assert.equal(sizeGuardLoop.loop?.onExhausted, 'fail');
  const rejectLoop = edge('approval', 'reject');
  assert.equal(rejectLoop.target, 'implement');
  assert.equal(rejectLoop.loop?.maxCycles, 2);
  assert.equal(rejectLoop.loop?.onExhausted, 'fail');
  // Both review nodes name their review with placement hints.
  const specReview = doc.nodes.find(n => n.id === 'spec-review')!;
  const review = doc.nodes.find(n => n.id === 'review')!;
  const hintOf = (node: typeof review) => String((node.config as { promptHints?: string }).promptHints ?? '');
  assert.ok(hintOf(specReview).length > 20, 'spec-review names its review');
  assert.ok(hintOf(review).length > 20, 'review names its review');
  // Spec/review carry their placement-time skills; the gate and fixer carry none.
  assert.deepEqual(doc.nodes.find(n => n.id === 'spec')!.skillIds, ['skill-spec-driven-development']);
  assert.deepEqual(review.skillIds, ['skill-code-review-and-quality']);
  assert.deepEqual(doc.nodes.find(n => n.id === 'gate')!.skillIds, []);
  assert.deepEqual(doc.nodes.find(n => n.id === 'fix')!.skillIds, []);
});

function fake(doc: Workflow, replies: Record<string, string>, gateCode: string, cwd: string): Workflow {
  const out = structuredClone(doc);
  out.cwd = cwd;
  for (const node of out.nodes) {
    const c = node.config as Record<string, unknown>;
    if (node.type === 'code') {
      // Only the tests gate follows gateCode; the other code nodes (the diff size guard)
      // pass, so a failing gate still exercises the fixer loop rather than the size guard's.
      c.code = node.id === 'gate' ? gateCode : 'exit 0';
    } else if (node.type === 'start') {
      c.text = 'the task';
    } else if (node.type === 'end' || node.type === 'approval') {
      // Engine-internal nodes are left alone.
    } else if (node.type === 'agent' || node.type === 'review' || node.type === 'router') {
      const reply = replies[node.id] ?? `done ${node.id}`;
      node.config = {
        ...c,
        provider: 'custom',
        command: process.execPath,
        args: [FAKE, 'echo', reply],
        permissionMode: undefined,
      } as typeof node.config;
    }
  }
  return out;
}

async function simulate(doc: Workflow, replies: Record<string, string>, gateCode: string, onApproval: ApprovalCallback, dir?: string) {
  const own = dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'orc-factory-'));
  try {
    const events: RunEvent[] = [];
    const started = await runWorkflow(fake(doc, replies, gateCode, own), {
      runId: 'factory',
      onEvent: e => events.push(e),
      onApproval,
    });
    const ran = events
      .filter((e): e is Extract<RunEvent, { type: 'node' }> => e.type === 'node' && e.status === 'running')
      .map(e => doc.nodes.find(n => n.id === e.nodeId)!.name)
      .filter(name => name !== 'Start' && name !== 'End');
    return { result: started, ran };
  } finally {
    fs.rmSync(own, { recursive: true, force: true });
  }
}

test('Factory runs the happy path end to end', async () => {
  const approvals: { message: string }[] = [];
  const { result, ran } = await simulate(
    template(),
    { spec: 'spec draft', 'spec-review': 'VERDICT: GOOD', implement: 'implementation', review: 'VERDICT: GOOD' },
    'exit 0',
    async req => { approvals.push({ message: req.message }); return { approved: true }; },
  );
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.equal(approvals.length, 1, 'one approval gate');
  assert.match(approvals[0].message, /Factory run complete/);
  assert.deepEqual(ran, ['Specification', 'Specification review', 'Implement & test', 'Diff size guard', 'Run checks', 'Implementation review', 'Approval']);
  assert.equal(result.nodes.gate.status, 'succeeded');
  assert.equal(result.nodes.end.status, 'succeeded');
});

test('Factory re-checks after a failing gate, with the fixer in the loop', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-factory-gate-'));
  const counter = path.join(dir, 'gate-counter');
  // First gate run fails, the fixer runs, the re-check passes.
  const gateCode = `if [ -f ${JSON.stringify(counter)} ]; then exit 0; else touch ${JSON.stringify(counter)}; exit 1; fi`;
  try {
    const approvals: { message: string }[] = [];
    const { result, ran } = await simulate(
      template(),
      { spec: 'spec', 'spec-review': 'VERDICT: GOOD', implement: 'implementation', review: 'VERDICT: GOOD' },
      gateCode,
      async req => { approvals.push({ message: req.message }); return { approved: true }; },
      dir,
    );
    assert.equal(result.status, 'succeeded', result.error ?? '');
    assert.deepEqual(
      ran,
      ['Specification', 'Specification review', 'Implement & test', 'Diff size guard', 'Run checks', 'Fix failing checks', 'Run checks', 'Implementation review', 'Approval'],
      'the gate fails, the fixer runs, the gate re-runs and passes',
    );
    assert.equal(approvals.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Review-loop exhaustion fails the run with the loop budget named', async () => {
  const approvals: unknown[] = [];
  const { result, ran } = await simulate(
    template(),
    { spec: 'spec', 'spec-review': 'VERDICT: GOOD', implement: 'implementation', review: 'VERDICT: BAD' },
    'exit 0',
    async req => { approvals.push(req); return { approved: true }; },
  );
  assert.equal(result.status, 'failed', 'exhausted loops fail the run, like every other template');
  assert.match(result.error ?? '', /loop back to "implement" exhausted after 3 round\(s\)/);
  assert.equal(approvals.length, 0, 'no human checkpoint is reached on exhaustion');
  const reviewRuns = ran.filter(name => name === 'Implementation review').length;
  assert.equal(reviewRuns, 4, 'three loop-backs plus the final exhausted review');
});

test('A rejection sends the note back to the builder for another round', async () => {
  let calls = 0;
  const approvals: { message: string }[] = [];
  const { result, ran } = await simulate(
    template(),
    { spec: 'spec', 'spec-review': 'VERDICT: GOOD', implement: 'implementation', review: 'VERDICT: GOOD' },
    'exit 0',
    async req => {
      calls += 1;
      approvals.push({ message: req.message });
      return calls === 1 ? { approved: false, note: 'fix the X' } : { approved: true };
    },
  );
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.equal(approvals.length, 2, 'approval is asked twice: once rejected, once approved');
  assert.deepEqual(
    ran,
    [
      'Specification', 'Specification review', 'Implement & test', 'Diff size guard', 'Run checks', 'Implementation review', 'Approval',
      'Implement & test', 'Diff size guard', 'Run checks', 'Implementation review', 'Approval',
    ],
    'the human note re-enters the builder, re-runs the gate and the review, then finishes',
  );
  const rebuilt = result.nodes.implement;
  assert.equal(rebuilt.status, 'succeeded');
  assert.match(String(rebuilt.inputs!.prompt), /fix the X/, 'the reject note is carried back to the builder');
  assert.match(String(rebuilt.inputs!.prompt), /Loop feedback:\nfix the X/, 'the prompt places {{loop.feedback}} itself');
  assert.doesNotMatch(String(rebuilt.inputs!.prompt), /## Feedback from Approval/);
});
