import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import { runWorkflow } from '../src/core/engine.ts';
import { validate } from '../src/core/graph.ts';
import { Workflow, type RunEvent } from '../src/core/schema.ts';

const template = () => structuredClone(WORKFLOW_TEMPLATES.find(w => w.id === 'template-build')!);

const TASKS = [
  { id: 't1', dependencies: [], paths: ['src/a.ts'], acceptance: ['a works'], verify: 'npm test -- a' },
  { id: 't2', dependencies: ['t1'], paths: ['src/b.ts'], acceptance: ['b works'], verify: 'npm test -- b' },
];

// A review may quote the plan. Only the original planner output drives implementation.
const planReply = (verdict: 'GOOD' | 'BAD') => {
  const issues = verdict === 'BAD' ? [{ severity: 'major', title: 'plan is incomplete', detail: 'missing a step' }] : [];
  return `<plan>
Plan body.

\`\`\`json
${JSON.stringify(TASKS)}
\`\`\`
</plan>

\`\`\`json
{ "issues": ${JSON.stringify(issues)}, "summary": "review", "checklist": [] }
\`\`\`

VERDICT: ${verdict}`;
};

test('Plan & build separates planning, task validation, acceptance and completion decisions', () => {
  const doc = template();
  assert.deepEqual(validate(doc).issues, []);
  const named = (name: string) => {
    const node = doc.nodes.find(n => n.name === name);
    assert.ok(node, `Missing ${name}`);
    return node;
  };
  const planner = named('Planner');
  const planReview = named('Plan Reviewer');
  const init = named('Validate approved task list');
  const implementer = named('Task Implementer');
  const reviewer = named('Task Reviewer');
  const fixer = named('Task Fixer');
  const tasks = named('Run tasks in order');
  const approve = named('Approve');
  const summary = named('Task review summary');
  const end = named('End');
  assert.equal(init.type, 'code', 'the task list is validated by a script, not a node that approves it');
  assert.equal(tasks.type, 'foreach');
  assert.equal(summary.type, 'text');
  const edge = (source: string, handle?: string) => doc.edges.find(e => e.source === source && e.sourceHandle === handle)!;
  // The plan review loops straight back to the planner, which revises in a directive-named mode: no plan fixer node.
  assert.equal(edge(planReview.id, 'bad').target, planner.id);
  assert.ok(edge(planReview.id, 'bad').loop);
  // A person approves the reviewed plan before the task list is validated; rejecting loops back to the planner.
  assert.equal(edge(planReview.id, 'good').target, approve.id);
  assert.equal(edge(approve.id, 'approve').target, init.id);
  assert.equal(edge(approve.id, 'reject').target, planner.id);
  assert.ok(edge(approve.id, 'reject').loop);
  assert.ok(!doc.nodes.some(n => /Plan Fixer/.test(n.name)));
  assert.match((planner.config as { modeDirectives: Record<string, string> }).modeDirectives.revise, /cold re-plan/);
  assert.match((planner.config as { prompt: string }).prompt, /Acceptance mapping/, 'the planner inherits the catalog contract instead of copying it');
  assert.equal(init.config.env.PLAN,'{{nodes.step-1.output}}');
  assert.match((approve.config as {message:string}).message,/nodes\.step-1\.output/);
  // The validated task list is the only entry into the task loop; nothing loops back into the validator.
  assert.equal(edge(init.id).target, tasks.id);
  assert.equal(edge(tasks.id, 'each').target, implementer.id);
  assert.equal(edge(implementer.id).target, reviewer.id);
  assert.equal(edge(reviewer.id, 'bad').target, fixer.id);
  assert.equal(edge(fixer.id).target, reviewer.id);
  assert.ok(edge(fixer.id).loop);
  // Accepted tasks loop back to the task list to advance to the next task; the loop is bounded by the task count.
  assert.equal(edge(reviewer.id, 'good').target, tasks.id);
  assert.ok(edge(reviewer.id, 'good').loop, 'task acceptance loops back to the task list');
  assert.equal(edge(tasks.id, 'done').target, summary.id);
  assert.equal(edge(summary.id).target, end.id);
  assert.ok(!doc.edges.some(e => e.loop && e.target === init.id), 'no loop re-enters the task validator');
  for (const node of [init, implementer, reviewer, fixer]) {
    assert.ok(['agent', 'review', 'code'].includes(node.type));
  }
});

async function simulate(doc: Workflow, reviewVerdicts: string[], completionVerdicts: string[] = [], planVerdicts = ['GOOD'], planBody = 'Plan body.\n```json\n'+JSON.stringify(TASKS)+'\n```') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-plan-build-'));
  try {
    doc.cwd = dir;
    const homemade = doc.nodes.some(n => n.type === 'foreach' && n.id === 'tasks');
    for (const node of doc.nodes) {
      if (node.type === 'start') {
        node.config = { ...node.config, text: 'Example task' } as typeof node.config;
        continue;
      }
      if (node.type === 'end' || node.type === 'script' || node.type === 'code' || node.type === 'foreach' || node.type === 'text') continue;
      const responses = node.name === 'Plan Reviewer' ? planVerdicts
        : node.name === 'All tasks done?' ? completionVerdicts
        : node.name === 'Task Reviewer' ? reviewVerdicts
        : node.type === 'review' ? ['GOOD', 'GOOD'] : [];
      const replies = responses.map(v => homemade && node.name !== 'Plan Reviewer' ? planReply(v as 'GOOD' | 'BAD') : `VERDICT: ${v}`);
      const args = replies.length
        ? [path.join(import.meta.dirname, 'fixtures/fake-cli.mjs'), 'seq', path.join(dir, node.id), ...replies]
        : [path.join(import.meta.dirname, 'fixtures/fake-cli.mjs'), 'echo', homemade && node.name === 'Planner' ? planBody : node.name];
      node.config = { ...node.config, provider: 'custom', command: process.execPath, args, permissionMode: undefined } as typeof node.config;
    }
    // Exercise the exact budget boundary: one task advance and one fix are allowed.
    for (const edge of doc.edges) if (edge.loop) edge.loop.maxCycles = 1;
    const events: RunEvent[] = [];
    const result = await runWorkflow(doc, { runId: 'plan-build', onEvent: e => events.push(e), onApproval: async () => ({ approved: true }) });
    const ran = events.filter((e): e is Extract<RunEvent, { type: 'node' }> => e.type === 'node' && e.status === 'running').map(e => doc.nodes.find(n => n.id === e.nodeId)?.name);
    return { result, ran };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('Plan & build advances two tasks, fixes one, and can finish at the task-loop budget', async () => {
  const { result, ran } = await simulate(template(), ['BAD', 'GOOD', 'GOOD'], [], ['GOOD']);
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.deepEqual(ran.filter(name => ['Planner', 'Plan Reviewer', 'Approve', 'Validate approved task list', 'Run tasks in order', 'Task Implementer', 'Task Reviewer', 'Task Fixer', 'Task review summary'].includes(String(name))), [
    'Planner', 'Plan Reviewer', 'Approve', 'Validate approved task list', 'Run tasks in order',
    'Task Implementer', 'Task Reviewer', 'Task Fixer', 'Task Reviewer', 'Run tasks in order',
    'Task Implementer', 'Task Reviewer', 'Run tasks in order', 'Task review summary',
  ]);
  assert.equal(ran.filter(name => name === 'Validate approved task list').length, 1);
  assert.equal(ran.filter(name => name === 'Planner').length, 1);
  assert.ok(result.nodes['review-2'].history?.some(previous => String(previous.inputs?.prompt).includes('Feedback from Task Fixer')));
  assert.doesNotMatch(String(result.nodes['review-2'].inputs?.prompt), /Feedback from Task Fixer/);
  assert.equal(result.nodes.end.status, 'succeeded');
});

test('unfinished tasks fail at the task-loop budget instead of reporting completion', async () => {
  const { result } = await simulate(template(), ['BAD', 'BAD'], [], ['GOOD']);
  assert.equal(result.status, 'failed');
  assert.match(result.error ?? '', /loop back to "review-2" exhausted/);
  assert.equal(result.nodes.end.status, 'skipped');
});

// The live smoke run 2026-12-18_16-46-03: the planner ended with a bare (unfenced) task array and
// the validator rejected it. The trailing-array rule accepts either shape; trailing prose still fails.
// Live smoke run 2026-12-18_17-40-09: the planner emitted a verification-only task with an empty
// paths array, which the validator rejects; the contract must forbid that shape up front.
test('the planner contract requires at least one path per task', () => {
  const doc = template();
  const hints = String((doc.nodes.find(n => n.id === 'step-1')!.config as { promptHints?: string }).promptHints);
  assert.match(hints, /paths \(one or more allowed repository-relative paths/);
  assert.match(hints, /never an empty array/);
});

// Live smoke run 2026-12-23 template-build·terse: the revise directive said to END the plan with
// "## Review decisions" while the planner contract said to END it with the task array. The model
// followed the directive and the task validator rejected the approved plan ("must end with a
// task array"), so the revision contract must put Review decisions BEFORE the final array.
test('the planner revision contract keeps the review decisions before the final task array', () => {
  const planner = template().nodes.find(n => n.id === 'step-1')!;
  const config = planner.config as { promptHints?: string; modeDirectives?: Record<string, string> };
  const revise = String(config.modeDirectives?.revise ?? '');
  const hints = String(config.promptHints ?? '');
  assert.match(revise, /before the final fenced task array/i);
  assert.match(revise, /must still end with the fenced task array/i);
  assert.doesNotMatch(revise, /End the plan with a "## Review decisions" section/i, 'the old directive put the array second');
  assert.match(hints, /immediately before the final fenced task array/i);
  assert.match(hints, /must end with the task array — no heading or prose after it/i);
});

test('the task validator accepts a bare trailing task array and still rejects trailing prose', async () => {
  const ok = await simulate(template(), ['GOOD', 'GOOD', 'GOOD'], [], ['GOOD'], 'Plan body.\n'+JSON.stringify(TASKS));
  assert.equal(ok.result.status, 'succeeded', ok.result.error ?? '');
  assert.match(String(ok.result.nodes.tasks.outputs?.text), /t1/);
  const bad = await simulate(template(), ['GOOD', 'GOOD', 'GOOD'], [], ['GOOD'], 'Plan body.\n```json\n'+JSON.stringify(TASKS)+'\n```\nDone.');
  assert.equal(bad.result.status, 'failed');
  assert.match(bad.result.error ?? '', /must end with a task array/);
});

test('the importable workflow preserves exported provider settings and runs the task cycle', async () => {
  const doc = Workflow.parse(JSON.parse(fs.readFileSync(new URL('../examples/Plan-build.json', import.meta.url), 'utf8')));
  assert.deepEqual(validate(doc).issues, []);
  assert.equal(doc.id, 'wf-3c31a1fa-5760-4a25-bee7-e51ee794211e');
  const reviewer = doc.nodes.find(n => n.id === 'node-b7fbcb63')!;
  assert.ok(reviewer.type === 'review');
  assert.equal(reviewer.config.provider, 'claude');
  assert.match(String((reviewer.config as { routingPrompt?: string }).routingPrompt), /in a task review, only the current item's acceptance criteria, never a requirement owned by another task/, 'the example task reviewer is scoped to the current task');
  assert.match(String((reviewer.config as { routingPrompt?: string }).routingPrompt), /a requirement that belongs to another task is out of scope — mark it `na` if listed, never `unmet`/);
  // The planner publishes "plan" and the plan reviewer reads it by that name instead of the merged input, so the
  // example exercises the port it declares.
  const planReview = doc.nodes.find(n => n.id === 'node-0e97b4a1')!;
  const planPrompt = (planReview.config as { prompt: string }).prompt;
  assert.match(planPrompt, /Material under review:\n\{\{in\.plan\}\}/, 'the plan reviewer reads the labelled plan, not {{input}}');
  assert.doesNotMatch(planPrompt, /\{\{input\}\}/);
  assert.ok(doc.edges.some((e) => e.target === planReview.id && e.targetPort === 'plan'), 'a wire carries the plan into it');
  const { result } = await simulate(doc, ['BAD', 'GOOD', 'GOOD'], ['BAD', 'GOOD']);
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.match(String(result.nodes['node-0e97b4a1'].inputs!.prompt), /Material under review:\nPlanner/, 'the port value reaches the reviewer prompt');
});

test('the plan review loops into the planner, which re-plans in revise mode with the review once', async () => {
  const { result } = await simulate(template(), ['GOOD', 'GOOD'], [], ['BAD', 'GOOD']);
  assert.equal(result.status, 'succeeded', result.error ?? '');
  const planner = result.nodes['step-1'];
  assert.equal(planner.history!.length, 1, 'the plan was planned twice');
  assert.equal(planner.exit, undefined);
  const revise = String(planner.inputs!.prompt);
  assert.equal(revise.split('## Mode: revise').length - 1, 1, 'the revise round is named once');
  assert.equal(revise.split('VERDICT: BAD').length - 1, 1, 'the review arrives once');
  assert.doesNotMatch(revise, /## Feedback from/, 'the prompt places {{loop.feedback}} itself');
  assert.match(revise, /cold re-plan/, 'the mode names the cold re-plan');
  assert.doesNotMatch(String(planner.history![0].inputs!.prompt), /## Mode:|## Feedback from/, 'the first pass carries neither block');
});

test('both example workflows parse, validate and preflight', () => {
  for (const file of ['Plan-build.json', 'plan-implement.json']) {
    const doc = Workflow.parse(JSON.parse(fs.readFileSync(new URL(`../examples/${file}`, import.meta.url), 'utf8')));
    assert.deepEqual(validate(doc).issues, [], file);
  }
});
