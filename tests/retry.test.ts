import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runWorkflow } from '../src/core/engine.ts';
import { Workflow } from '../src/core/schema.ts';
import { createStore } from '../src/core/store.ts';
import { fillAsks } from '../src/core/asks.ts';

const fake = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
const at = { x: 0, y: 0 };
function fixture() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-retry-'));
  const counter = path.join(cwd, 'calls');
  const workflow = Workflow.parse({ schemaVersion: 1, id: 'retry-workflow', name: 'Retry workflow', cwd, nodes: [
    { id: 'start', type: 'start', position: at, config: { provider: 'custom', command: process.execPath, args: [fake, 'stdin'], text: 'Original brief', inputs: { topic: 'auth' } } },
    { id: 'collect', type: 'script', position: at, config: { command: process.execPath, args: [fake, 'seq', counter, 'saved research'] } },
    { id: 'failed', name: 'Failed agent', type: 'agent', skillIds: [], position: at, config: { provider: 'custom', command: 'orc-no-such-agent', prompt: '{{start}}|{{input}}|{{nodes.collect.outputs.text}}|{{inputs.topic}}' } },
    { id: 'after', type: 'script', position: at, config: { command: process.execPath, args: [fake, 'echo', 'continued: {{input}}'] } },
    { id: 'end', type: 'end', position: at },
  ], edges: ['start', 'collect', 'failed', 'after'].map((id, i, all) => ({ id: `e${i}`, source: id, target: all[i + 1] ?? 'end' })) });
  return { workflow, counter, cwd };
}
function fix(workflow: Workflow) {
  const current = structuredClone(workflow);
  const node = current.nodes.find((n) => n.id === 'failed')!;
  if (node.type !== 'agent') throw new Error('expected agent');
  node.config.command = process.execPath;
  node.config.args = [fake, 'stdin'];
  return current;
}

test('retry ignores legacy provider settings on reused nodes and applies repairs to downstream nodes', async () => {
  const { workflow, counter } = fixture();
  workflow.nodes[1] = { id: 'collect', name: 'Devil verification', type: 'agent', skillIds: [], position: at, config: { provider: 'custom', command: process.execPath, args: [fake, 'seq', counter, 'saved research'], prompt: 'Collect context', retries: 0 } };
  workflow.nodes[3] = { id: 'after', name: 'PR comments (COMMENTS.html)', type: 'agent', skillIds: [], position: at, config: { provider: 'custom', command: process.execPath, args: [fake, 'stdin'], prompt: '{{input}}', retries: 0 } };
  const source = await runWorkflow(workflow, { runId: 'legacy-codex' });
  // Reproduce snapshots written before Claude/Codex compatibility checks existed.
  for (const id of ['collect', 'after']) Object.assign(source.snapshot.nodes.find((node) => node.id === id)!.config, { provider: 'codex', args: ['--allowedTools', 'Read Grep'], permissionMode: 'acceptEdits' });
  const before = structuredClone(source);
  const current = fix(source.snapshot);
  Object.assign(current.nodes[3].config, { provider: 'custom', command: process.execPath, args: [fake, 'stdin'], permissionMode: undefined, prompt: 'Repaired comments: {{input}}' });
  const result = await runWorkflow(current, { runId: 'legacy-fixed', retry: { run: source, nodeId: 'failed' } });
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.match(result.nodes.after.outputs!.text, /^Repaired comments: Original brief/);
  assert.equal(fs.readFileSync(counter, 'utf8'), '1');
  assert.equal(result.nodes.collect.reusedFromRunId, source.id);
  assert.deepEqual(source, before);
});

test('retry still validates current downstream settings before starting any process', async () => {
  const { workflow } = fixture();
  workflow.nodes[3] = { id: 'after', name: 'PR comments', type: 'agent', skillIds: [], position: at, config: { provider: 'custom', command: process.execPath, args: [fake, 'stdin'], prompt: 'Comments', retries: 0 } };
  const source = await runWorkflow(workflow, { runId: 'downstream-source' });
  const current = fix(workflow);
  current.nodes[3] = { id: 'after', name: 'PR comments', type: 'agent', skillIds: [], position: at, config: { provider: 'codex', prompt: 'Comments', args: ['--allowedTools', 'Read'], permissionMode: 'acceptEdits', retries: 0 } };
  let updates = 0;
  await assert.rejects(runWorkflow(current, { runId: 'invalid-downstream', retry: { run: source, nodeId: 'failed' }, onUpdate: () => updates++ }), /PR comments.*--allowedTools/);
  assert.equal(updates, 0);
});

test('retry validates earlier nodes that a later loop can execute again', async () => {
  const { workflow } = fixture();
  workflow.nodes.splice(1, 3,
    { id: 'impl', type: 'agent', skillIds: [], name: 'Implementation', position: at, config: { provider: 'custom', command: process.execPath, args: [fake, 'stdin'], prompt: 'Implement', retries: 0 } },
    { id: 'review', type: 'review', skillIds: [], name: 'Review', position: at, config: { provider: 'custom', command: process.execPath, args: [fake, 'fail', '2'], prompt: '{{input}}', retries: 0 } });
  workflow.edges = [{ id: 'a', source: 'start', target: 'impl' }, { id: 'b', source: 'impl', target: 'review' }, { id: 'back', source: 'review', sourceHandle: 'bad', target: 'impl', loop: { maxCycles: 2, onExhausted: 'fail' } }, { id: 'c', source: 'review', sourceHandle: 'good', target: 'end' }];
  const source = await runWorkflow(workflow, { runId: 'loop-review-failed' });
  assert.equal(source.nodes.review.status, 'failed');
  const current = structuredClone(workflow);
  Object.assign(current.nodes[1].config, { provider: 'codex', args: ['--allowedTools', 'Read'], permissionMode: 'acceptEdits' });
  Object.assign(current.nodes[2].config, { args: [fake, 'echo', 'VERDICT: GOOD'] });
  await assert.rejects(runWorkflow(current, { runId: 'invalid-loop-prefix', retry: { run: source, nodeId: 'review' } }), /Implementation.*--allowedTools/);
});

test('retry fills edited prompts with persisted original run answers', async () => {
  const { workflow } = fixture();
  (workflow.nodes[2].config as any).prompt = '{{ask:Topic}}|{{start}}';
  const source = await runWorkflow(fillAsks(workflow, { Topic: 'original answer' }), { runId: 'asked' });
  const store = createStore(fs.mkdtempSync(path.join(os.tmpdir(),'orc-answers-store-')));
  store.saveRun(source);
  const current = fix(workflow);
  (current.nodes[2].config as any).prompt = 'Edited: {{ask:Topic}}|{{start}}';
  const result = await runWorkflow(current, { runId: 'asked-retry', retry: { run: store.getRun(source.id), nodeId: 'failed' } });
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.equal(result.nodes.failed.outputs?.text, 'Edited: original answer|Original brief');
});

test('retry refuses saved answers whose kind changed under the same title', async () => {
  const { workflow, cwd } = fixture();
  (workflow.nodes[2].config as any).prompt = '{{ask:Topic}}|{{start}}';
  const source = await runWorkflow(fillAsks(workflow, { Topic: 'original answer' }), { runId: 'kind-source' });
  assert.deepEqual(source.snapshot.runInputKinds, { Topic: 'text' });
  const store = createStore(path.join(cwd, 'kind-store'));
  store.saveRun(source);
  const current = fix(workflow);
  (current.nodes[2].config as any).prompt = '{{filePath:Topic}}|{{start}}';
  await assert.rejects(
    runWorkflow(current, { runId: 'kind-swap', retry: { run: store.getRun(source.id), nodeId: 'failed' } }),
    /"Topic" was answered as \{\{ask\}\} but the workflow now asks for \{\{filePath\}\}/,
  );
});

test('retry keeps named ask variables usable in downstream nodes', async () => {
  const { workflow, counter } = fixture();
  (workflow.nodes[0].config as any).text = '{{ask[brief]:Topic}}';
  (workflow.nodes[2].config as any).prompt = '{{vars.brief}}|{{start}}';
  const source = await runWorkflow(fillAsks(workflow, { Topic: 'original answer' }), { runId: 'vars-source' });
  assert.equal(source.status, 'failed');
  assert.deepEqual(source.snapshot.runVars, { brief: 'original answer' });
  const current = fix(workflow);
  (current.nodes[3].config as any).args = [fake, 'echo', 'after: {{vars.brief}}'];
  const result = await runWorkflow(current, { runId: 'vars-retry', retry: { run: source, nodeId: 'failed' } });
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.equal(result.nodes.failed.outputs?.text, 'original answer|original answer');
  assert.equal(result.nodes.after.outputs?.text, 'after: original answer');
  assert.equal(fs.readFileSync(counter, 'utf8'), '1');
});

test('retry refuses unresolved new or legacy run questions instead of sending literal placeholders', async () => {
  const { workflow } = fixture();
  const source = await runWorkflow(workflow, { runId: 'legacy-answers' });
  const current = fix(workflow);
  (current.nodes[2].config as any).prompt = '{{ask:New question}}';
  await assert.rejects(runWorkflow(current, { runId: 'missing-answer', retry: { run: source, nodeId: 'failed' } }), /saved answer.*New question/i);
});

test('retry reuses persisted upstream outputs, uses corrected failed-node config, and continues downstream', async () => {
  const { workflow, counter } = fixture();
  const source = await runWorkflow(workflow, { runId: 'original' });
  assert.equal(source.status, 'failed');
  const storePath = fs.mkdtempSync(path.join(os.tmpdir(),'orc-retry-store-'));
  createStore(storePath).saveRun(source);
  const restored = createStore(storePath).getRun(source.id);
  const before = structuredClone(restored);
  const current = fix(workflow);
  (current.nodes[0].config as any).text = 'New brief that must not replace cached context';
  const result = await runWorkflow(current, { runId: 'retried', retry: { run: restored, nodeId: 'failed' } });
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.equal(fs.readFileSync(counter, 'utf8'), '1', 'collector is not executed again');
  assert.equal(result.nodes.failed.outputs?.text, 'Original brief|call 1\nsaved research|call 1\nsaved research|auth');
  assert.match(result.nodes.after.outputs!.text, /^continued: Original brief/);
  assert.equal(result.nodes.collect.reusedFromRunId, source.id);
  assert.deepEqual(result.retryOf, { runId: source.id, nodeId: 'failed' });
  assert.equal(result.nodes.failed.attempt, 1, 'retry has its own attempt count');
  assert.equal(source.nodes.failed.status, 'failed', 'previous failure remains in its own run');
  assert.deepEqual(restored, before, 'source run stays immutable');
  createStore(storePath).saveRun(result);
  assert.equal(createStore(storePath).getRun('retried').retryOf?.runId, source.id);
});

test('retry rejects graph changes, missing outputs, wrong workflows, and active or successful sources', async () => {
  const { workflow, counter } = fixture();
  const source = await runWorkflow(workflow, { runId: 'original' });
  const current = fix(workflow);
  const retry = { run: source, nodeId: 'failed' };
  for (const mutate of [
    (w: Workflow) => { w.id = 'other'; },
    (w: Workflow) => { w.cwd = '/tmp/other'; },
    (w: Workflow) => { w.edges[0].target = 'failed'; },
    (w: Workflow) => { w.nodes[1].id = 'renamed'; },
  ]) {
    const changed = structuredClone(current); mutate(changed);
    await assert.rejects(runWorkflow(changed, { runId: 'bad', retry }), /workflow|structure|folder/i);
  }
  const missing = structuredClone(source); delete missing.nodes.collect.outputs;
  await assert.rejects(runWorkflow(current, { runId: 'bad', retry: { run: missing, nodeId: 'failed' } }), /saved output/i);
  for (const status of ['running', 'succeeded'] as const) {
    await assert.rejects(runWorkflow(current, { runId: 'bad', retry: { run: { ...source, status }, nodeId: 'failed' } }), /failed|cancelled/i);
  }
  await assert.rejects(runWorkflow(current, { runId: 'bad', retry: { run: source, nodeId: 'collect' } }), /failed|cancelled/i);
  assert.equal(fs.readFileSync(counter, 'utf8'), '1', 'rejected retries do not spawn processes');
});

test('retry preserves review branch decisions and does not run an untaken branch', async () => {
  const { workflow, counter } = fixture();
  const current = fix(workflow);
  current.nodes.splice(2, 0,
    { id: 'review', type: 'review', skillIds: [], name: 'Review', position: at, config: { provider: 'custom', command: process.execPath, args: [fake, 'echo', 'VERDICT: GOOD'], prompt: 'Review' } } as any,
    { id: 'untaken', type: 'script', position: at, config: { command: 'orc-must-not-run', args: [] } } as any);
  current.edges = [{ id: 'a', source: 'start', target: 'collect' }, { id: 'b', source: 'collect', target: 'review' },
    { id: 'good', source: 'review', sourceHandle: 'good', target: 'failed' }, { id: 'bad', source: 'review', sourceHandle: 'bad', target: 'untaken' },
    { id: 'join', source: 'untaken', target: 'failed' }, { id: 'c', source: 'failed', target: 'after' }, { id: 'd', source: 'after', target: 'end' }];
  (current.nodes.find((n) => n.id === 'failed')!.config as any).command = 'orc-no-such-agent';
  const source = await runWorkflow(current, { runId: 'branch-failed' });
  assert.equal(source.nodes.untaken.status, 'skipped');
  const result = await runWorkflow(fix(current), { runId: 'branch-retried', retry: { run: source, nodeId: 'failed' } });
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.equal(result.nodes.untaken.status, 'skipped');
  assert.equal(result.nodes.review.outputs?.verdict, 'good');
  assert.equal(fs.readFileSync(counter, 'utf8'), '1');
});

test('retry restores loop feedback and round budgets after a failure inside a loop', async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-retry-loop-'));
  const implCount = path.join(cwd, 'impl');
  const reviewCount = path.join(cwd, 'review');
  const script = `const fs=require('node:fs');const p=${JSON.stringify(implCount)};const n=(fs.existsSync(p)?+fs.readFileSync(p):0)+1;fs.writeFileSync(p,String(n));if(n===2)process.exit(2);console.log(process.argv[1]);`;
  const workflow = Workflow.parse({ schemaVersion: 1, id: 'loop-retry', name: 'Loop retry', cwd, nodes: [
    { id: 'start', type: 'start', position: at },
    { id: 'impl', type: 'agent', skillIds: [], position: at, config: { provider: 'custom', command: process.execPath, args: ['-e', script, '{{prompt}}'], prompt: 'round {{loop.iteration}}: {{loop.feedback}}' } },
    { id: 'review', type: 'review', skillIds: [], position: at, config: { provider: 'custom', command: process.execPath, args: [fake, 'seq', reviewCount, 'VERDICT: BAD', 'VERDICT: GOOD'], prompt: '{{input}}' } },
    { id: 'end', type: 'end', position: at },
  ], edges: [{ id: 'a', source: 'start', target: 'impl' }, { id: 'b', source: 'impl', target: 'review' },
    { id: 'fix', source: 'review', sourceHandle: 'bad', target: 'impl', loop: { maxCycles: 2 } }, { id: 'ok', source: 'review', sourceHandle: 'good', target: 'end' }] });
  const source = await runWorkflow(workflow, { runId: 'loop-failed' });
  assert.equal(source.nodes.impl.status, 'failed');
  assert.equal(source.loopState?.cycles.fix, 1);
  const original = structuredClone(source);
  const result = await runWorkflow(workflow, { runId: 'loop-retried', retry: { run: source, nodeId: 'impl' } });
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.match(result.nodes.impl.outputs!.text, /round 1:.*\nVERDICT: BAD/);
  assert.equal(result.loopState?.cycles.fix, 1);
  assert.equal(result.edgeCounts?.fix, 1);
  assert.deepEqual(source, original);
  const legacy = structuredClone(source); delete legacy.loopState;
  await assert.rejects(runWorkflow(workflow, { runId: 'legacy', retry: { run: legacy, nodeId: 'impl' } }), /loop checkpoint/);
});

test('retry supports older non-loop runs and keeps each failed retry as separate history', async () => {
  const { workflow } = fixture();
  const source = await runWorkflow(workflow, { runId: 'original' });
  delete source.loopState;
  const failedAgain = await runWorkflow(workflow, { runId: 'still-failed', retry: { run: source, nodeId: 'failed' } });
  assert.equal(failedAgain.status, 'failed');
  const result = await runWorkflow(fix(workflow), { runId: 'finally-fixed', retry: { run: failedAgain, nodeId: 'failed' } });
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(result.retryOf, { runId: failedAgain.id, nodeId: 'failed' });
  assert.deepEqual(failedAgain.retryOf, { runId: source.id, nodeId: 'failed' });
  assert.equal(source.nodes.failed.status, 'failed');
  assert.equal(failedAgain.nodes.failed.status, 'failed');
  await assert.rejects(runWorkflow(workflow, { runId: 'original', retry: { run: source, nodeId: 'failed' } }), /new run ID/);
});

test('retry uses the failed node’s current inherited provider without replacing saved Start context', async () => {
  const { workflow } = fixture();
  const failed = workflow.nodes.find((n) => n.id === 'failed')!;
  if (failed.type !== 'agent') throw new Error('expected agent');
  delete failed.config.provider;
  const source = await runWorkflow(workflow, { runId: 'provider-failed' });
  const current = structuredClone(workflow);
  (current.nodes[0].config as any).provider = 'corrected';
  (current.nodes[0].config as any).text = 'Do not recollect the task';
  (current.nodes.find((n) => n.id === 'failed')!.config as any).command = '';
  const providers = createStore(fs.mkdtempSync(path.join(os.tmpdir(), 'orc-provider-'))).getProviders();
  providers.push({ id: 'corrected', kind: 'custom', name: 'Corrected provider', command: process.execPath, args: [fake, 'stdin'], models: [], efforts: [], env: {}, builtin: false, useHooks: false });
  const result = await runWorkflow(current, { runId: 'provider-fixed', providers, retry: { run: source, nodeId: 'failed' } });
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.match(result.nodes.failed.outputs!.text, /^Original brief/);
  assert.equal(result.nodes.failed.inputs?.provider, 'Corrected provider (custom)');
});

test('cancelled nodes can restart from saved outputs with a fresh process', async () => {
  const { workflow, counter } = fixture();
  const failed = workflow.nodes.find((node) => node.id === 'failed')!;
  if (failed.type !== 'agent') throw new Error('expected agent');
  failed.config.command = process.execPath;
  failed.config.args = [fake, 'sleep', '10000'];
  const abort = new AbortController();
  const source = await runWorkflow(workflow, { runId: 'cancelled', signal: abort.signal, killGraceMs: 30,
    onUpdate: (record) => { if (record.nodes.failed.status === 'running') abort.abort(); },
  });
  assert.equal(source.status, 'cancelled');
  assert.equal(source.nodes.failed.status, 'cancelled');
  const result = await runWorkflow(fix(workflow), { runId: 'after-cancel', retry: { run: source, nodeId: 'failed' } });
  assert.equal(result.status, 'succeeded', result.error ?? '');
  assert.match(result.nodes.failed.outputs!.text, /^Original brief/);
  assert.equal(fs.readFileSync(counter, 'utf8'), '1');
});
