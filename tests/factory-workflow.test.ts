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
  assert.equal(specLoop.loop?.maxCycles, 4);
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
  // The spec node carries its self-check contract in promptHints: unique ids, probed
  // boundaries, per-R-id mutant proof.
  const specHint = hintOf(doc.nodes.find(n => n.id === 'spec')!);
  assert.ok(specHint.length > 20, 'spec names its review contract');
  for (const marker of ['grep the draft', 'state the boundary values explicitly', 'unproven', 'mutation proves', 'stated count', 'match the enumeration', 'one named test per contract clause', 'justify the floor and ceiling', 'the invalid-input cases that apply to this task', 'exact command and named test behind each R-id', 'list each feedback finding and the exact change that closes it', 'do not declare findings addressed']) {
    assert.ok(specHint.includes(marker), `the spec hint carries ${marker}`);
  }
  const reviewHint = hintOf(review);
  for (const marker of ['Pre-verdict self-check', 'CONFIRMED or SUSPECTED', 'wc -l', 'n/a - no ids supplied', 'checklist section']) {
    assert.ok(reviewHint.includes(marker), `the review hint carries ${marker}`);
  }
  // The review hint also requires test-assertion evidence, quoted Verified commands,
  // major severity for plan-contract violations, and one verdict wording.
  const reviewEvidenceMarkers = ['would fail without the change', 'ls -A', 'npm test', 'plan-contract violation', 'major at minimum', 'single verdict'];
  assert.ok(hintOf(doc.nodes.find(n => n.id === 'review')!).length > 20, 'review hint still names the review');
  for (const marker of reviewEvidenceMarkers) {
    assert.ok(reviewHint.includes(marker), `the review hint carries ${marker}`);
  }
  // The spec-review hint requires its literal Verified line.
  const specReviewHint = hintOf(doc.nodes.find(n => n.id === 'spec-review')!);
  assert.ok(specReviewHint.includes('Verified:'), 'the spec-review hint carries a Verified line');
  // The implementer hint requires a post-completion conformance pass: real outputs,
  // deviations for files beyond the plan, and no false no-change claims.
  const implementHint = hintOf(doc.nodes.find(n => n.id === 'implement')!);
  for (const marker of ['git status --short', 'ls -A', 'record a deviation', 'no changes were made']) {
    assert.ok(implementHint.includes(marker), `the implement hint carries ${marker}`);
  }
  // The planner's verification contract must stay runnable by the project's checks/gate:
  // standard discovery from the repo root, never a runner flag the gate will not pass, and
  // never forbidding a file the test runner needs for discovery.
  const promptOf = (node: typeof review) => String((node.config as { prompt?: string }).prompt ?? '');
  const specPrompt = promptOf(doc.nodes.find(n => n.id === 'spec')!);
  assert.match(specPrompt, /check gate runs as-is/, 'the planner keeps verification gate-compatible');
  assert.match(specPrompt, /standard discovery from the repository root/, 'the planner names standard discovery');
  assert.match(specPrompt, /never removing a file the runner needs for discovery/, 'the planner keeps runner-required discovery files');
  // The implementer treats the checks as the source of truth and never deletes a file a
  // fixer or check added to pass the suite, even when the plan omits it.
  const implementPrompt = promptOf(doc.nodes.find(n => n.id === 'implement')!);
  assert.match(implementPrompt, /Checks are the source of truth/, 'the implementer treats checks as the source of truth');
  assert.ok(implementPrompt.includes('tests/__init__.py'), 'the implementer keeps discovery files a check needs');
  // The implementer prompt permits review-feedback-driven additions with a test.
  assert.match(implementPrompt, /review-feedback-driven/, 'implementer permits review-feedback-driven additions');
  assert.match(implementPrompt, /plan-specified contract/, 'implementer references plan-specified contract');
  // The fixer diagnoses from the check output and flags plan contradictions instead of
  // silently fighting the plan, which is what made the gate/fix loop oscillate.
  const fixPrompt = promptOf(doc.nodes.find(n => n.id === 'fix')!);
  assert.match(fixPrompt, /## Deviations/, 'the fixer records plan contradictions');
  assert.match(fixPrompt, /contradicts the plan/, 'the fixer flags fixes that contradict the plan');
  assert.match(fixPrompt, /quote the failing command/, 'the fixer diagnoses from the check output');
  assert.ok(fixPrompt.includes('{{start}}') && fixPrompt.includes('{{input}}'), 'the fixer keeps its placeholders');
  // The spec-review node now carries a prompt override for numbered requirement ids.
  const specReviewPrompt = promptOf(doc.nodes.find(n => n.id === 'spec-review')!);
  assert.match(specReviewPrompt, /numbered requirement ids/, 'spec-review guides numbered requirement ids');
  assert.match(specReviewPrompt, /One entry per requirement id/, 'spec-review requires one checklist entry per id');
  assert.match(specReviewPrompt, /proving every clause of its R-id/, 'spec-review requires evidence per R-id');

// Spec/review carry their placement-time skills; the gate and fixer carry none.
  assert.deepEqual(doc.nodes.find(n => n.id === 'spec')!.skillIds, ['skill-spec-driven-development']);
  assert.deepEqual(review.skillIds, ['skill-code-review-and-quality']);
  assert.deepEqual(doc.nodes.find(n => n.id === 'gate')!.skillIds, []);
  assert.deepEqual(doc.nodes.find(n => n.id === 'fix')!.skillIds, []);
});

test('Factory prompts carry the smoke-fix clauses for spec reconciliation, verbatim reporting and cache-noise review', () => {
  const doc = template();
  const promptOf = (id: string) => String((doc.nodes.find(n => n.id === id)!.config as { prompt?: string }).prompt ?? '');

  // The spec node inherits the planner charter: the self-consistency pass reconciles test names and
  // assertions against section 8 before emitting, and the reply carries no mid-draft corrections.
  const specPrompt = promptOf('spec');
  assert.match(specPrompt, /first write the final list of test names from \u00a78/, 'the planner fixes the test-name list first');
  assert.match(specPrompt, /correct every test-name reference to match that list/, 'the planner corrects stale test names');
  assert.match(specPrompt, /a renamed or merged test appears only under its final name/, 'renamed tests appear only under their final name');
  assert.match(specPrompt, /include every assertion the invariant demands/, 'invariants demand every assertion they name');
  assert.match(specPrompt, /an invariant that counts calls demands the call-count assertion, not only exception identity/, 'call-count invariants demand call-count assertions');
  assert.match(specPrompt, /never emit mid-draft corrections or revision notes/, 'the reply carries no mid-draft corrections');
  assert.match(specPrompt, /rewrite the section instead of annotating the change/, 'changed names and counts rewrite the section');
  assert.doesNotMatch(specPrompt, /self-consistency pass: every file named/, 'the old file-only self-consistency pass is gone');

  // The implement node keeps its factory prompt override: verbatim quotes, collected-test counts, pinned deviations.
  const implementPrompt = promptOf('implement');
  assert.match(implementPrompt, /Quote command output verbatim in fenced blocks and never paraphrase it inside a block labeled as literal output/, 'command output is quoted verbatim');
  assert.match(implementPrompt, /Failure and error counts you report must equal the number of tests the runner collected \(accounting for subTests explicitly\)/, 'reported counts equal collected tests');
  assert.match(implementPrompt, /if a reported count cannot come from the collected tests, re-run the command and quote the real output/, 'impossible counts trigger a re-run');
  assert.match(implementPrompt, /If a deviation leaves a contract case unpinned by any test, add the smallest test that pins it/, 'deviations pin their contract cases');

  // The review node inherits the reviewer charter: cache artifacts are noise, never findings or verdict gates.
  const reviewPrompt = promptOf('review');
  assert.match(reviewPrompt, /Untracked bytecode\/cache artifacts \(`__pycache__\/`, `\*\.pyc`, etc\.\) are test-run noise regardless of which agent's run created them/, 'cache artifacts are noise from any run');
  assert.match(reviewPrompt, /never raise them as findings, required changes, or a reason to gate the verdict/, 'cache artifacts never gate the verdict');
  assert.match(reviewPrompt, /Never propose config files \(e\.g\. `\.gitignore`\) that the plan excludes from scope/, 'out-of-scope config files are never proposed');
  // The carve-out protects the artifact, not the claim: an explicit clean-tree claim contradicted by an
  // observed artifact is a minor finding (node smoke 2026-12-18_11-58-47 implementer-clean-tree-claim-contradicted).
  assert.match(reviewPrompt, /The bytecode\/cache carve-out never suppresses a claim check/, 'the carve-out cannot bury a contradicted clean-tree claim');
  assert.match(reviewPrompt, /the artifact itself is never a gate and never blocks approval on its own/, 'the artifact itself never gates the verdict');
  assert.doesNotMatch(reviewPrompt, /artifacts your own test run generated/, 'the old own-run-only cleanup clause is gone');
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
