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

test('Plan & build separates planning, task acceptance, and completion decisions', () => {
  const doc = template();
  assert.deepEqual(validate(doc).issues, []);
  const named = (name: string) => {
    const node = doc.nodes.find(n => n.name === name);
    assert.ok(node, `Missing ${name}`);
    return node;
  };
  const planner = named('Planner');
  const planReview = named('Plan Reviewer');
  const init = named('Initialize task checklist');
  const implementer = named('Task Implementer');
  const reviewer = named('Task Reviewer');
  const fixer = named('Task Fixer');
  const mark = named('Mark current task complete');
  const done = named('All tasks done?');
  const edge = (source: string, handle?: string) => doc.edges.find(e => e.source === source && e.sourceHandle === handle)!;
  assert.equal(edge(reviewer.id, 'bad').target, fixer.id);
  assert.equal(edge(fixer.id).target, reviewer.id);
  assert.ok(edge(fixer.id).loop);
  assert.equal(edge(reviewer.id, 'good').target, mark.id);
  assert.equal(edge(mark.id).target, done.id);
  assert.equal(edge(done.id, 'bad').target, implementer.id);
  assert.ok(edge(done.id, 'bad').loop);
  assert.equal(edge(done.id, 'good').target, 'end');
  // The plan review loops straight back to the planner, which revises in a directive-named mode: no plan fixer node.
  assert.equal(edge(planReview.id, 'bad').target, planner.id);
  assert.ok(edge(planReview.id, 'bad').loop);
  assert.ok(!doc.nodes.some(n => /Plan Fixer/.test(n.name)));
  assert.match((planner.config as { modeDirectives: Record<string, string> }).modeDirectives.revise, /cold re-plan/);
  assert.match((planner.config as { prompt: string }).prompt, /Acceptance mapping/, 'the planner inherits the catalog contract instead of copying it');
  assert.ok(!doc.edges.some(e => e.loop && e.target === init.id));
  for (const node of [init, implementer, reviewer, fixer, mark, done]) {
    assert.ok(node.type === 'agent' || node.type === 'review');
    // The checklist file is named by the catalog prompt or by this template's placement hint.
    assert.match([node.config.prompt, node.config.promptHints].filter(Boolean).join('\n'), /tasks\/workflow-tasks\.md/);
  }
});

async function simulate(doc: Workflow, reviewVerdicts: string[], completionVerdicts: string[], planVerdicts = ['GOOD', 'GOOD']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-plan-build-'));
  try {
    doc.cwd = dir;
    for (const node of doc.nodes) {
      if (node.type === 'end' || node.type === 'script') continue;
      const responses = node.name === 'All tasks done?' ? completionVerdicts : node.name === 'Task Reviewer' ? reviewVerdicts : node.name === 'Plan Reviewer' ? planVerdicts : node.type === 'review' ? ['GOOD', 'GOOD'] : [];
      const args = responses.length ? [path.join(import.meta.dirname, 'fixtures/fake-cli.mjs'), 'seq', path.join(dir, node.id), ...responses.map(v => `VERDICT: ${v}`)] : [path.join(import.meta.dirname, 'fixtures/fake-cli.mjs'), 'echo', node.name];
      node.config = { ...node.config, provider: 'custom', command: process.execPath, args, permissionMode: undefined } as typeof node.config;
      if (node.type === 'start') node.config.text = 'Example task';
    }
    // Exercise the exact budget boundary: one task advance and one fix are allowed.
    for (const edge of doc.edges) if (edge.loop) edge.loop.maxCycles = 1;
    const events: RunEvent[] = [];
    const result = await runWorkflow(doc, { runId: 'plan-build', onEvent: e => events.push(e) });
    const ran = events.filter(e => e.type === 'node' && e.status === 'running').map(e => e.type === 'node' && doc.nodes.find(n => n.id === e.nodeId)!.name);
    return { result, ran };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('Plan & build advances two tasks, fixes one, and can finish at the task-loop budget', async () => {
  const { result, ran } = await simulate(template(), ['BAD', 'GOOD', 'GOOD'], ['BAD', 'GOOD']);
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.deepEqual(ran.filter(name => ['Task Implementer', 'Task Reviewer', 'Task Fixer', 'Mark current task complete', 'All tasks done?'].includes(String(name))), [
    'Task Implementer', 'Task Reviewer', 'Task Fixer', 'Task Reviewer', 'Mark current task complete', 'All tasks done?',
    'Task Implementer', 'Task Reviewer', 'Mark current task complete', 'All tasks done?',
  ]);
  assert.equal(ran.filter(name => name === 'Initialize task checklist').length, 1);
  assert.equal(ran.filter(name => name === 'Planner').length, 1);
  assert.ok(result.nodes['review-2'].history?.some(previous => String(previous.inputs?.prompt).includes('Feedback from Task Fixer')));
  assert.doesNotMatch(String(result.nodes['review-2'].inputs?.prompt), /Feedback from Task Fixer/);
  assert.equal(result.nodes.end.status, 'succeeded');
});

test('unfinished tasks fail at the task-loop budget instead of reporting completion', async () => {
  const { result } = await simulate(template(), ['GOOD', 'GOOD'], ['BAD', 'BAD']);
  assert.equal(result.status, 'failed');
  assert.match(result.error ?? '', /All tasks done\?.*exhausted/);
  assert.equal(result.nodes.end.status, 'skipped');
});

test('the importable workflow preserves exported provider settings and runs the task cycle', async () => {
  const doc = Workflow.parse(JSON.parse(fs.readFileSync(new URL('../examples/Plan-build.json', import.meta.url), 'utf8')));
  assert.deepEqual(validate(doc).issues, []);
  assert.equal(doc.id, 'wf-3c31a1fa-5760-4a25-bee7-e51ee794211e');
  const reviewer = doc.nodes.find(n => n.id === 'node-b7fbcb63')!;
  assert.ok(reviewer.type === 'review');
  assert.equal(reviewer.config.provider, 'claude');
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
  const { result } = await simulate(template(), ['GOOD', 'GOOD'], ['GOOD'], ['BAD', 'GOOD']);
  assert.equal(result.status, 'succeeded', result.error ?? '');
  const planner = result.nodes['step-1'];
  assert.equal(planner.history!.length, 1, 'the plan was planned twice');
  assert.equal(planner.exit, undefined);
  const revise = String(planner.inputs!.prompt);
  assert.equal(revise.split('## Mode: revise').length - 1, 1, 'the revise round is named once');
  assert.equal(revise.split('VERDICT: BAD').length - 1, 1, 'the review arrives once');
  assert.doesNotMatch(revise, /## Feedback from/, 'the prompt places {{loop.feedback}} itself');
  assert.match(revise, /tasks\/workflow-tasks\.md/, 'the placement hint still applies');
  assert.doesNotMatch(String(result.nodes['step-1'].history![0].inputs!.prompt), /## Mode:|## Feedback from/, 'the first pass carries neither block');
});

test('both example workflows parse, validate and preflight', () => {
  for (const file of ['Plan-build.json', 'plan-implement.json']) {
    const doc = Workflow.parse(JSON.parse(fs.readFileSync(new URL(`../examples/${file}`, import.meta.url), 'utf8')));
    assert.deepEqual(validate(doc).issues, [], file);
  }
});
