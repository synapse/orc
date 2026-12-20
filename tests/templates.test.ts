import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fillAsks, findAsks } from '../src/core/asks.ts';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import { runWorkflow } from '../src/core/engine.ts';
import { validate } from '../src/core/graph.ts';
import type { Workflow } from '../src/core/schema.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
/** Swap every agent for a fake CLI printing `replies[id]` (default: echo the prompt), tests gates for `exit <code>`, and every
 *  other script (git checkpoint / rollback!) for a harmless echo: these tests run inside this repository. */
function fake(id: string, replies: Record<string, string>, testsExit = 0): Workflow {
  const doc = structuredClone(WORKFLOW_TEMPLATES.find((w) => w.id === id)!);
  for (const n of doc.nodes) {
    const c = n.config as any;
    // The replacement snippets are bash whatever the node's own language (the severity gate runs on node):
    // writing `exit 0` into a node-language script fails it, which reads as a failing gate.
    if (n.type === 'code') { c.language = 'bash'; c.code = c.branch ? `exit ${testsExit}` : `echo ran ${n.id}`; }
    else if ('prompt' in c || n.type === 'start') Object.assign(c, { provider: 'custom', command: process.execPath, args: replies[n.id] ? [FAKE, 'echo', replies[n.id]] : [FAKE, 'stdin'], permissionMode: undefined, ...(n.type === 'start' ? { text: 'the task' } : {}) });
  }
  return doc;
}

test('Plan, approve & build each task: builds every planned task, then reviews', async () => {
  const approvals: string[] = [];
  const doc = fake('template-each', { plan: '```json\n["task A", "task B"]\n```', 'plan-review': 'VERDICT: GOOD', 'final-review': 'VERDICT: GOOD' });
  // fake() blanks every code node for determinism, but initialize-tasks must really parse the plan's
  // fenced JSON array — the tasks foreach iterates its output, so restore the shipped code.
  const rawInit = WORKFLOW_TEMPLATES.find((w) => w.id === 'template-each')!.nodes.find((n) => n.id === 'initialize-tasks')!;
  Object.assign(doc.nodes.find((n) => n.id === 'initialize-tasks')!.config, structuredClone(rawInit.config));
  const run = await runWorkflow(doc,
    { runId: 't1', onApproval: async ({ message }) => { approvals.push(message); return { approved: true }; } });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.match(approvals[0], /task A/);
  assert.equal(run.nodes.build.history!.length, 1, 'built twice');
  assert.match(String(run.nodes.build.inputs!.prompt), /Task 2:\ntask B/);
  assert.match(run.nodes.tasks.outputs!.text, /Item 1: task A[\s\S]*Item 2: task B/);
  assert.equal(run.nodes['test-fixer'].status, 'skipped');
});

test('Requirements first reviews the requirements before planning', async () => {
  const run = await runWorkflow(fake('template-requirements', {
    clarifier: '## Requirement candidates\nR-po-1: the API returns 429.',
    'requirements-review': '<requirements>R-po-1: the API returns 429.</requirements>\nVERDICT: GOOD',
    planner: '<plan>plan</plan>',
    'plan-review': 'VERDICT: GOOD',
    implementer: 'done',
    review: 'VERDICT: GOOD',
  }), { runId: 't-req', onApproval: async () => ({ approved: true }) });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes['requirements-review'].outputs!.verdict, 'good');
  assert.match(String(run.nodes.planner.inputs!.prompt), /R-po-1: the API returns 429/, 'the planner reads the reviewed requirement contract');
  assert.match(String(run.nodes.review.inputs!.prompt), /R-po-1: the API returns 429/, 'the implementation review sees the reviewed requirements');
});

test('Triage & route only runs the chosen path', async () => {
  const run = await runWorkflow(fake('template-triage', { triage: 'ROUTE: docs', review: 'VERDICT: GOOD' }), { runId: 't2' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual(['bug', 'feature', 'docs'].map((id) => run.nodes[id].status), ['skipped', 'skipped', 'succeeded']);
});

test('Role review runs the panel in parallel and merges its findings into one verdict', async () => {
  const run = await runWorkflow(fake('template-review', { review: 'VERDICT: GOOD' }), { runId: 't3' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  // One role-review node holds all three roles; every role's reply is recorded under its own label.
  const review = run.nodes.review;
  assert.equal(review.status, 'succeeded');
  assert.match(review.outputs!.text, /^## Correctness[\s\S]*## Security[\s\S]*## Tests/);
  assert.match(String(review.inputs!.prompt), /## Your role: Correctness[\s\S]*## Your role: Security[\s\S]*## Your role: Tests/);
  assert.equal(review.outputs!.verdict, 'good');
  assert.equal(run.nodes.fix.status, 'skipped');
  // The summary text node reads the merged verdict and findings.
  assert.match(run.nodes.summary.outputs!.text, /^## Verdict\n\ngood\n\n## Findings\n\n## Correctness/);
  assert.equal(run.nodes.end.status, 'succeeded');
});

test('Fix until tests pass: five failed fix rounds roll back and notify instead of failing', async () => {
  const notes: string[] = [];
  const run = await runWorkflow(fake('template-green', {}, 1), { runId: 't4', notify: (n) => notes.push(n.title), onApproval: async () => ({ approved: true }) });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  for (const id of ['fix', 'fix-1', 'fix-2', 'fix-3', 'fix-4']) {
    assert.equal(run.nodes[id].status, 'succeeded', `${id} ran once`);
  }
  assert.equal(run.nodes.tests.exit, 'fail', 'tests exit fail, not error, when the test command exits non-zero');
  assert.equal(run.nodes['tests-5'].exit, 'fail');
  assert.equal(run.nodes.rollback.outputs!.text, 'ran rollback');
  // The rollback sits behind the Confirm approval, so the exhausted run asks a person first, then notifies.
  assert.deepEqual(notes, ['Approval needed: Confirm', 'Tests still failing']);
  const green = await runWorkflow(fake('template-green', {}, 0), { runId: 't5', onApproval: async () => ({ approved: true }) });
  assert.deepEqual([green.status, green.nodes.rollback.status], ['succeeded', 'skipped']);
});

test('Explore options checkpoints before building and rolls back when the review never passes', async () => {
  const run = await runWorkflow(fake('template-explore', { propose: 'BEST: 1', review: 'VERDICT: BAD' }), { runId: 't6', onApproval: async () => ({ approved: true }) });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual(['checkpoint', 'rollback', 'gave-up', 'done'].map((id) => run.nodes[id].status), ['succeeded', 'succeeded', 'succeeded', 'skipped']);
  assert.match(String(run.nodes['gave-up'].inputs!.message), /Verification did not pass\. Rollback result:\nran rollback/);
});

test('a loop into the implementer delivers the review once, without a duplicated feedback block', async () => {
  // template-feature: the implementation review sends the work back to the implementer once, then passes.
  const doc = fake('template-feature', {}, 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-feature-'));
  try {
    doc.cwd = dir;
    for (const node of doc.nodes) {
      if (node.type === 'end' || node.type === 'script' || node.type === 'code') continue;
      const responses = node.type !== 'review' ? [] : node.name === 'Implementation review' ? ['VERDICT: BAD', 'VERDICT: GOOD'] : ['VERDICT: GOOD'];
      const args = responses.length ? [FAKE, 'seq', path.join(dir, node.id), ...responses] : [FAKE, 'echo', 'done'];
      Object.assign(node.config, { provider: 'custom', command: process.execPath, args });
    }
    const run = await runWorkflow(doc, { runId: 't-feature' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    const implementer = run.nodes['step-2'];
    assert.equal(implementer.history!.length, 1, 'the implementer ran twice');
    const second = String(implementer.inputs!.prompt);
    assert.equal(second.split('Loop feedback:').length - 1, 1, 'the review arrives once');
    assert.doesNotMatch(second, /## Feedback from Implementation review/, 'the prompt places {{loop.feedback}} itself');
    assert.doesNotMatch(second, /## Mode:/, 'this node declares no mode directive');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('every workflow template loads, validates and has only resolvable references', () => {
  const skills = new Set(WORKFLOW_TEMPLATES.flatMap((w) => w.skills.map((s) => s.id)));
  for (const template of WORKFLOW_TEMPLATES) {
    const issues = validate(template).issues;
    assert.deepEqual(issues, [], `${template.id}: ${issues.map((i) => i.message).join('; ')}`);
    const nodeIds = new Set(template.nodes.map((n) => n.id));
    assert.ok(nodeIds.has('start'), `${template.id} has a start node`);
    assert.ok(nodeIds.has('end'), `${template.id} has an end node`);
    for (const node of template.nodes) {
      // Every skill a node attaches resolves to a skill bundled in the template.
      for (const id of node.skillIds ?? []) assert.ok(skills.has(id), `${template.id}/${node.id} → ${id} is not bundled`);
    }
    for (const edge of template.edges) {
      assert.ok(nodeIds.has(edge.source), `${template.id} edge ${edge.id} has an unknown source`);
      assert.ok(nodeIds.has(edge.target), `${template.id} edge ${edge.id} has an unknown target`);
    }
    // The unique ids the graph relies on are the same across start/end references.
    assert.equal(nodeIds.size, template.nodes.length, `${template.id} has duplicate node ids`);
  }
});

test('Release & commit: a clean review writes the notes and report, then commits', async () => {
  const doc = fake('template-release', {
    review: 'VERDICT: GOOD',
    notes: '# Release notes — Foo\n\n## Added\n- x',
    report: '# Final report — Foo\n\n## Verdict\ndone',
  });
  // The {{ask[reviewedPaths]…}} lives in the start node's task text and the review reads it back as
  // {{vars.reviewedPaths}}: the launch dialog collects it and fills it in at launch, the same way the
  // app does. fake() blanks the start text, so put the ask back before collecting.
  const rawStart = WORKFLOW_TEMPLATES.find((w) => w.id === 'template-release')!.nodes.find((n) => n.id === 'start')!;
  Object.assign(doc.nodes.find((n) => n.id === 'start')!.config, { text: (rawStart.config as any).text });
  const askKey = findAsks(doc)[0];
  assert.ok(askKey, 'the review ask is collected for the launch dialog');
  const launched = fillAsks(doc, { [askKey]: 'src/foo.ts' });
  const run = await runWorkflow(launched, { runId: 't-release', onApproval: async () => ({ approved: true }) });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.review.outputs!.verdict, 'good');
  assert.match(String(run.nodes.notes.outputs!.text), /# Release notes — Foo/);
  assert.match(String(run.nodes.report.outputs!.text), /# Final report — Foo/);
  assert.equal(run.nodes.commit.status, 'succeeded');
  assert.equal(run.nodes.commit.outputs!.text ?? '', 'ran commit');
});

test('Security & hardening audit: a confirmed finding is fixed and re-verified before the run ends', async () => {
  const doc = fake('template-security', {});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-security-'));
  try {
    doc.cwd = dir;
    for (const node of doc.nodes) {
      if (node.type === 'end' || node.type === 'script' || node.type === 'code') continue;
      const args = node.id === 'review' ? [FAKE, 'seq', path.join(dir, 'review'), 'VERDICT: BAD', 'VERDICT: GOOD']
        : node.id === 'fix' ? [FAKE, 'echo', 'fixed']
        : [FAKE, 'stdin'];
      Object.assign(node.config, { provider: 'custom', command: process.execPath, args });
    }
    const run = await runWorkflow(doc, { runId: 't-security' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(run.nodes.fix.history!.length, 1, 'the fixer ran once');
    assert.equal(run.nodes.review.history!.length, 1, 'the review ran twice');
    assert.equal(run.nodes.notify.status, 'succeeded');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Each accepts complete structured slices without losing the approved criteria',async t=>{
  const a={id:'T1',task:'add a test',prerequisites:[],acceptance_criteria:['test runs'],verification:'npm test'};
  for(const [tasks,valid] of [[[a],true],[[a,a],false],[[{...a,prerequisites:['later']}],false],[[{...a,verification:''}],false]] as const) {
    const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'orc-each-'));
    t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
    const doc=fake('template-each',{plan:'\x60\x60\x60json\n'+JSON.stringify(tasks)+'\n\x60\x60\x60','plan-review':'VERDICT: GOOD','final-review':'VERDICT: GOOD'});
    doc.cwd=cwd;
    const init=WORKFLOW_TEMPLATES.find(w=>w.id==='template-each')!.nodes.find(n=>n.id==='initialize-tasks')!;
    Object.assign(doc.nodes.find(n=>n.id===init.id)!.config,init.config);
    const result=await runWorkflow(doc,{runId:'each',onApproval:async()=>({approved:true})});
    assert.equal(result.status,valid?'succeeded':'failed',result.error ?? '');
    if(valid) assert.match(String(result.nodes.build.inputs?.prompt),/test runs/);
    else assert.equal(result.nodes.build.status,'skipped');
  }
});

test('Release & commit: the report runs after the commit so it can cite the commit result', () => {
  const doc = WORKFLOW_TEMPLATES.find(w => w.id === 'template-release')!;
  assert.ok(doc.edges.some(e => e.source === 'notes' && e.target === 'confirm-commit'));
  assert.ok(doc.edges.some(e => e.source === 'commit' && e.target === 'report'));
  assert.ok(doc.edges.some(e => e.source === 'report' && e.target === 'end'));
  const report = doc.nodes.find(n => n.id === 'report')!;
  const prompt = String((report.config as { promptHints?: string }).promptHints ?? '');
  assert.match(prompt, /\{\{nodes\.commit\.output\}\}/, 'the final report must receive the commit result');
  assert.match(prompt, /\{\{nodes\.review\.output\}\}/, 'the final report must receive the review result');
});


test('pre-implementation review nodes do not attach the code-review skill', () => {
  const preImplementation = [
    ['template-feature', 'review-1'], ['template-factory', 'spec-review'],
    ['template-build', 'review-1'], ['template-debug', 'review-1'],
    ['template-refactor', 'plan-review'], ['template-migration', 'plan-review'],
    ['template-cicd', 'plan-review'], ['template-performance', 'plan-review'],
  ] as const;
  for (const [workflowId, nodeId] of preImplementation) {
    const doc = WORKFLOW_TEMPLATES.find(w => w.id === workflowId)!;
    const review = doc.nodes.find(n => n.id === nodeId)!;
    assert.ok(!(review.skillIds ?? []).includes('skill-code-review-and-quality'), `${workflowId}/${nodeId} must not carry the code-review skill`);
  }
  for (const [workflowId, nodeId] of [['template-feature', 'review-2'], ['template-build', 'review-2']] as const) {
    const doc = WORKFLOW_TEMPLATES.find(w => w.id === workflowId)!;
    assert.ok(doc.nodes.find(n => n.id === nodeId)!.skillIds?.includes('skill-code-review-and-quality'), `${workflowId}/${nodeId} keeps the code-review skill`);
  }
});
