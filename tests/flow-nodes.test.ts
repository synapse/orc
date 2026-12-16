import { test } from 'node:test';
import { symlinkSkip } from './symlink-support.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { parseItems, parseRoute, runWorkflow } from '../src/core/engine.ts';
import { validate } from '../src/core/graph.ts';
import { BUILTIN_LIBRARY } from '../src/core/library.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
const at = { x: 0, y: 0 };
const START = { id: 'start', type: 'start', position: at, config: {} };
const END = { id: 'end', type: 'end', position: at };
/** edges: "a>b", "a.exit>b", "a.exit~b" (loop) */
const flow = (nodes: any[], edges: string[], extra: any = {}) => ({
  schemaVersion: 1, id: 'wf', name: 't', nodes: [START, ...nodes, END],
  edges: edges.map((spec, k) => {
    const [from, to] = spec.split(/[>~]/);
    const [source, sourceHandle] = from.split('.');
    return { id: `e${k}`, source, target: to, ...(sourceHandle ? { sourceHandle } : {}), ...(spec.includes('~') ? { loop: { maxCycles: 3 } } : {}) };
  }),
  ...extra,
});
const echo = (id: string, text: string) => ({ id, type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'echo', text] } });
const code = (id: string, language: string, src: string, config: any = {}) => ({ id, type: 'code', position: at, config: { language, code: src, ...config } });
const agent = (type: string, id: string, out: string, config: any = {}) => ({ id, type, position: at, config: { provider: 'custom', command: process.execPath, args: [FAKE, 'echo', out], prompt: 'go', ...config } });

test('code node: node and bash get inputs via env and stdin; gate mode branches on exit code', async () => {
  const doc = flow([
    echo('src', 'hello'),
    code('js', 'node', "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>console.log(process.env.ORC_INPUT.toUpperCase()+'|'+s))"),
    code('sh', 'bash', 'echo "got $ORC_INPUT"; exit 3', { branch: true }),
    echo('ok', 'passed'), echo('bad', 'failed'),
  ], ['start>src', 'src>js', 'js>sh', 'sh.pass>ok', 'sh.fail>bad', 'ok>end', 'bad>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'c1' });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.js.outputs!.text, 'HELLO|hello');
  assert.equal(run.nodes.sh.outputs!.text, 'got HELLO|hello');
  assert.deepEqual([run.nodes.sh.exit, run.nodes.ok.status, run.nodes.bad.status], ['fail', 'skipped', 'succeeded']);
});

test('worktree-inspector library template runs as a code node (ESM): reports revision, status, in-progress ops', async () => {
  // Regression: the template shipped CommonJS `require(...)` while the engine writes node code
  // as script.mjs (ESM), so every run died with "require is not defined in ES module scope".
  const entry = BUILTIN_LIBRARY.find((e) => e.id === 'worktree-inspector')!;
  assert.ok(entry, 'worktree-inspector is in the builtin library');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-inspect-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });
  try {
    git('init', '-q');
    git('config', 'user.email', 'test@orc.local');
    git('config', 'user.name', 'orc test');
    git('commit', '-q', '--allow-empty', '-m', 'baseline');
    fs.writeFileSync(path.join(repo, '.git', 'MERGE_HEAD'), '0000000000000000000000000000000000000000\n');
    const doc = flow(
      [{ id: 'inspect', type: 'code', position: at, config: structuredClone(entry.config) }],
      ['start>inspect', 'inspect>end'],
      { cwd: repo },
    );
    assert.deepEqual(validate(doc).issues.filter((i) => i.severity === 'error'), []);
    const run = await runWorkflow(doc, { runId: 'inspect-1' });
    assert.equal(run.status, 'succeeded', run.error ?? run.nodes.inspect.error ?? '');
    const report = JSON.parse(run.nodes.inspect.outputs!.text);
    assert.equal(report.root, fs.realpathSync(repo));
    assert.equal(report.revision, git('rev-parse', '--verify', 'HEAD').toString().trim());
    assert.match(report.status, /^## /m);
    assert.deepEqual(report.inProgress, ['merge']);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('router follows the named route; condition branches without an agent', async () => {
  const doc = flow([
    agent('router', 'triage', 'it is a bug\nROUTE: bug', { routes: ['bug', 'feature'] }),
    { id: 'cond', type: 'condition', position: at, config: { pattern: 'BUG', match: 'contains' } },
    echo('yes', 'y'), echo('no', 'n'), echo('feat', 'f'),
  ], ['start>triage', 'triage.bug>cond', 'triage.feature>feat', 'cond.true>yes', 'cond.false>no', 'yes>end', 'no>end', 'feat>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'r1' });
  assert.equal(run.status, 'succeeded');
  assert.deepEqual([run.nodes.triage.exit, run.nodes.feat.status, run.nodes.cond.exit, run.nodes.no.status], ['bug', 'skipped', 'true', 'skipped']);
  assert.equal(parseRoute('ROUTE: nope\n**ROUTE:** Feature', ['bug', 'feature']), 'feature');
  const missing = flow([agent('router', 'r', 'x', { routes: ['a', 'b'] })], ['start>r', 'r.a>end']);
  assert.deepEqual(validate(missing).issues.map((i) => i.code), ['V24'], 'the unconnected exit is reported');
  assert.match(validate(missing).issues.map((i) => i.message).join(), /no b exit connected/);
});

test('a loop node runs its body the set number of times, handing each round the last result', async () => {
  const doc = flow([
    echo('seed', 'draft'),
    { id: 'again', type: 'loop', position: at, config: { maxCycles: 3 } },
    { id: 'work', type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'echo', 'better {{input}}'] } },
    echo('after', 'shipped'),
  ], ['start>seed', 'seed>again', 'again.body>work', 'work~again', 'again.done>after', 'after>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'l1' });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.work.history!.length, 2);
  assert.equal(run.nodes.work.outputs!.text, 'better better better draft');
  assert.deepEqual([run.nodes.again.exit, run.nodes.again.outputs!.text], ['done', 'better better better draft']);
  assert.deepEqual([run.nodes.again.outputs!.round, run.nodes.again.outputs!.total], ['4', '3']);
  assert.equal(run.nodes.after.outputs!.text, 'shipped');

  // Round 2 carries round 1's result even when the body produced nothing: an empty pass stays empty.
  const blank = flow([echo('seed', 'draft'), { id: 'again', type: 'loop', position: at, config: { maxCycles: 2 } }, echo('work', '')],
    ['start>seed', 'seed>again', 'again.body>work', 'work~again', 'again.done>end']);
  const empty = await runWorkflow(blank, { runId: 'l2b' });
  assert.deepEqual([...(empty.nodes.again.history ?? []), empty.nodes.again].map((r) => r.outputs!.text), ['draft', '', '']);

  // Without something looping the body back the head never repeats, so the workflow is reported instead of silently
  // running the body once.
  const open = flow([{ id: 'again', type: 'loop', position: at, config: { maxCycles: 3 } }, echo('work', 'once')],
    ['start>again', 'again.body>work', 'again.done>work', 'work>end']);
  assert.deepEqual(validate(open).issues.map((i) => i.code), ['V40'], 'the head never repeats');
});

test('a loop node runs the body until its round budget, whatever the reviewer decides', async () => {
  // Both review exits loop back to the head: the verdict is information, the round budget decides when to stop.
  const counter = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'orc-test-')), 'c');
  const doc = flow([
    { id: 'round', type: 'loop', position: at, config: { maxCycles: 3 } },
    agent('agent', 'work', 'done {{nodes.round.outputs.round}}'),
    agent('review', 'check', '', { args: [FAKE, 'seq', counter, 'n1\nVERDICT: GOOD', 'n2\nVERDICT: BAD', 'n3\nVERDICT: GOOD'] }),
  ], ['start>round', 'round.body>work', 'work>check', 'check.good~round', 'check.bad~round', 'round.done>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'l2' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.work.history!.length, 2, 'three rounds of work, the last one kept');
  assert.equal(run.nodes.check.history!.length, 2, 'the good verdict did not end the run early');
  assert.deepEqual([run.nodes.work.outputs!.text, run.nodes.check.outputs!.verdict], ['done 3', 'good']);
  // The head is not the work node, so no reviewer notes are appended to the work prompt on any round.
  const rounds = [...(run.nodes.work.history ?? []), run.nodes.work];
  assert.equal(rounds.filter((r) => String(r.inputs!.prompt).includes('Feedback from')).length, 0);
});

test('for each runs the body once per item with {{item}}, then done gets every result', async () => {
  const doc = flow([
    echo('plan', '- one\n- two\n- three'),
    { id: 'each', type: 'foreach', position: at, config: {} },
    { id: 'work', type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'echo', 'did {{item}} ({{index}})'] } },
    echo('after', 'all done'),
  ], ['start>plan', 'plan>each', 'each.each>work', 'work~each', 'each.done>after', 'after>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'f1' });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.work.history!.length, 2);
  assert.equal(run.nodes.work.outputs!.text, 'did three (3)');
  assert.equal(run.nodes.each.exit, 'done');
  assert.match(run.nodes.each.outputs!.text, /Item 1: one\n\ndid one \(1\)[\s\S]*did three/);
  assert.deepEqual(parseItems('```json\n["a", {"b":1}]\n```'), ['a', '{"b":1}']);
  assert.deepEqual(parseItems('1. a\n\n2) b'), ['a', 'b']);
  assert.deepEqual(parseItems('a --- b', '---'), ['a', 'b']);
});

test('parallel children overlap; merge joins their labelled outputs', async () => {
  const sleep = (id: string) => ({ id, type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'sleep', '400'] } });
  const doc = flow([{ id: 'fan', type: 'parallel', position: at }, sleep('a'), sleep('b'), { id: 'join', type: 'merge', position: at }],
    ['start>fan', 'fan>a', 'fan>b', 'a>join', 'b>join', 'join>end']);
  const run = await runWorkflow(doc, { runId: 'p1' });
  assert.equal(run.status, 'succeeded');
  assert.ok(Date.parse(run.nodes.b.startedAt!) < Date.parse(run.nodes.a.finishedAt!), 'b started before a finished');
  assert.match(run.nodes.join.outputs!.text, /## From a\n\nslept\n\n## From b\n\nslept/);
});

test('vote runs N answers and returns the one the judge picks', async () => {
  const run = await runWorkflow(flow([agent('vote', 'v', 'BEST: 2', { count: 2 })], ['start>v', 'v>end']), { runId: 'v1' });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.v.outputs!.choice, '2');
  assert.match(run.nodes.v.outputs!.judgePrompt ?? '', /## Answer 1/, 'the rendered judge prompt (candidates included) is recorded for review');
  assert.match(run.nodes.v.outputs!.judgePrompt ?? '', /BEST:/, 'the recorded judge prompt carries the selection contract');
});

test('approval waits for a decision and follows it; headless runs fail clearly', async () => {
  const doc = flow([echo('plan', 'the plan'), { id: 'ok', type: 'approval', position: at }, echo('go', 'building'), echo('stop', 'stopped')],
    ['start>plan', 'plan>ok', 'ok.approve>go', 'ok.reject>stop', 'go>end', 'stop>end']);
  assert.deepEqual(validate(doc).issues, []);
  const seen: { message: string; text: string }[] = [];
  const run = await runWorkflow(doc, { runId: 'a1', onApproval: async (r) => { seen.push({ message: r.message, text: r.text }); return { approved: false, note: 'too risky' }; } });
  assert.deepEqual(seen, [{ message: 'the plan', text: 'the plan' }]);
  assert.deepEqual([run.nodes.ok.exit, run.nodes.ok.outputs!.text, run.nodes.ok.outputs!.note, run.nodes.go.status, run.nodes.stop.status], ['reject', 'the plan', 'too risky', 'skipped', 'succeeded']);
  assert.equal(run.nodes.ok.waiting, undefined);
  const headless = await runWorkflow(doc, { runId: 'a2' });
  assert.match(headless.nodes.ok.error!, /approve/);
});

test('approval passes edited text on, defaults to its input, and honours an emptied field', async () => {
  const doc = flow([echo('plan', 'the plan'), { id: 'ok', type: 'approval', position: at }, echo('go', '{{input}}'), echo('stop', 'stopped')],
    ['start>plan', 'plan>ok', 'ok.approve>go', 'ok.reject>stop', 'go>end', 'stop>end']);
  const edited = await runWorkflow(doc, { runId: 'a3', onApproval: async () => ({ approved: true, text: 'revised plan' }) });
  assert.deepEqual([edited.nodes.ok.outputs!.text, edited.nodes.go.outputs!.text], ['revised plan', 'revised plan']);
  assert.equal(edited.nodes.ok.outputs!.note, '', 'approving does not invent a note');
  const unchanged = await runWorkflow(doc, { runId: 'a4', onApproval: async () => ({ approved: true }) });
  assert.equal(unchanged.nodes.go.outputs!.text, 'the plan', 'no edit keeps the node input');
  const cleared = await runWorkflow(doc, { runId: 'a5', onApproval: async () => ({ approved: true, text: '' }) });
  assert.equal(cleared.nodes.ok.outputs!.text, '', 'a cleared field passes an empty string, not the input');
  const templated = await runWorkflow(doc, { runId: 'a9', onApproval: async () => ({ approved: true, text: 'input={{input}} plan={{nodes.plan.output}} source={{nodes.ok.input}}' }) });
  assert.equal(templated.nodes.go.outputs!.text, 'input=the plan plan=the plan source=the plan', 'the edited response accepts template references');
  const rejected = await runWorkflow(doc, { runId: 'a10', onApproval: async () => ({ approved: false, note: 'note={{nodes.plan.output}}' }) });
  assert.deepEqual([rejected.nodes.ok.outputs!.text, rejected.nodes.ok.outputs!.note], ['the plan', 'note=the plan'], 'the reject note is rendered without changing the passed-on text');
});

test('a waiting approval exposes its message and payload, then clears', async () => {
  const doc = flow([echo('plan', 'the plan'), { id: 'ok', type: 'approval', position: at }, echo('go', '{{input}}'), echo('stop', 'stopped')],
    ['start>plan', 'plan>ok', 'ok.approve>go', 'ok.reject>stop', 'go>end', 'stop>end']);
  let release!: (d: { approved: boolean }) => void;
  const decision = new Promise<{ approved: boolean }>((resolve) => { release = resolve; });
  let waiting: unknown;
  let markWaiting!: () => void;
  const ready = new Promise<void>((resolve) => { markWaiting = resolve; });
  const pending = runWorkflow(doc, {
    runId: 'a6',
    onUpdate: (r) => { if (r.nodes.ok?.waiting) { waiting = structuredClone(r.nodes.ok.waiting); markWaiting(); } },
    onApproval: () => decision,
  });
  await ready;
  assert.deepEqual(waiting, { message: 'the plan', text: 'the plan' });
  release({ approved: true });
  const run = await pending;
  assert.equal(run.nodes.ok.waiting, undefined, 'the wait state clears after deciding');
});

test('a rejected approval loops back with its note as feedback', async () => {
  const doc = flow([echo('draft', '{{loop.feedback}}'), { id: 'gate', type: 'approval', position: at, config: { message: 'Review {{input}}' } }],
    ['start>draft', 'draft>gate', 'gate.approve>end', 'gate.reject~draft']);
  const decisions = [{ approved: false, note: 'needs work' }, { approved: true }];
  const run = await runWorkflow(doc, { runId: 'a7', onApproval: async () => decisions.shift()! });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.gate.history?.[0].outputs?.note, 'needs work', 'the note is kept with the rejected round');
  assert.equal(run.nodes.draft.outputs!.text, 'needs work', 'the loop target receives the note, not the edited payload');
  assert.equal(run.nodes.gate.outputs!.text, 'needs work');
});

test('an approval loop that runs out fails; Approval has no exhausted exit', async () => {
  const doc = flow([echo('draft', 'draft'), { id: 'gate', type: 'approval', position: at }],
    ['start>draft', 'draft>gate', 'gate.approve>end', 'gate.reject~draft']);
  doc.edges.find((e: any) => e.id === 'e3')!.loop = { maxCycles: 1, onExhausted: 'exit' };
  const run = await runWorkflow(doc, { runId: 'a8', onApproval: async () => ({ approved: false, note: 'no' }) });
  assert.equal(run.status, 'failed');
  assert.match(run.nodes.gate.error!, /exhausted after 1 round/);
  assert.doesNotMatch(run.nodes.gate.error!, /connect the "exhausted" exit/, 'an Approval cannot offer that exit');
  doc.nodes.push({ id: 'giveup', type: 'text', position: at, config: { template: 'gave up' } });
  doc.edges.push({ id: 'gx', source: 'gate', target: 'giveup', sourceHandle: 'exhausted' } as any);
  assert.deepEqual(validate(doc).issues.map((i) => i.code), ['V7', 'V20'], 'an Approval cannot offer the exhausted exit, so its edge leaves a dead end');
});

test('plan node waits for a decision and passes the edited plan on', async () => {
  const doc = flow([echo('plan', 'the plan'), { id: 'ok', type: 'plan', position: at }, echo('go', '{{input}}'), echo('stop', 'stopped')],
    ['start>plan', 'plan>ok', 'ok.approve>go', 'ok.reject>stop', 'go>end', 'stop>end']);
  assert.deepEqual(validate(doc).issues, []);
  const seen: { message: string; text: string }[] = [];
  const run = await runWorkflow(doc, { runId: 'p1', onApproval: async (r) => { seen.push({ message: r.message, text: r.text }); return { approved: true, text: 'revised plan' }; } });
  assert.deepEqual(seen, [{ message: 'the plan', text: 'the plan' }]);
  assert.deepEqual([run.nodes.ok.exit, run.nodes.ok.outputs!.text, run.nodes.ok.outputs!.decision, run.nodes.go.status, run.nodes.go.outputs!.text], ['approve', 'revised plan', 'approved', 'succeeded', 'revised plan']);
  assert.equal(run.nodes.ok.waiting, undefined);
});

test('a rejected plan node passes the note back as feedback on a loop', async () => {
  const doc = flow([echo('draft', '{{loop.feedback}}'), { id: 'gate', type: 'plan', position: at, config: { message: 'Review {{input}}' } }],
    ['start>draft', 'draft>gate', 'gate.approve>end', 'gate.reject~draft']);
  const decisions = [{ approved: false, note: 'needs work' }, { approved: true }];
  const run = await runWorkflow(doc, { runId: 'p2', onApproval: async () => decisions.shift()! });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.gate.history?.[0].outputs?.note, 'needs work', 'the note is kept with the rejected round');
  assert.equal(run.nodes.draft.outputs!.text, 'needs work', 'the loop target receives the note, not the edited payload');
  assert.equal(run.nodes.gate.outputs!.text, 'needs work');
});

test('a plan node headless run fails clearly', async () => {
  const doc = flow([echo('plan', 'the plan'), { id: 'ok', type: 'plan', position: at }, echo('go', 'building'), echo('stop', 'stopped')],
    ['start>plan', 'plan>ok', 'ok.approve>go', 'ok.reject>stop', 'go>end', 'stop>end']);
  const headless = await runWorkflow(doc, { runId: 'p3' });
  assert.match(headless.nodes.ok.error!, /approve/);
});

test('a plan loop that runs out fails; Plan has no exhausted exit', async () => {
  const doc = flow([echo('draft', 'draft'), { id: 'gate', type: 'plan', position: at }],
    ['start>draft', 'draft>gate', 'gate.approve>end', 'gate.reject~draft']);
  doc.edges.find((e: any) => e.id === 'e3')!.loop = { maxCycles: 1, onExhausted: 'exit' };
  const run = await runWorkflow(doc, { runId: 'p4', onApproval: async () => ({ approved: false, note: 'no' }) });
  assert.equal(run.status, 'failed');
  assert.match(run.nodes.gate.error!, /exhausted after 1 round/);
  assert.doesNotMatch(run.nodes.gate.error!, /connect the "exhausted" exit/, 'a Plan cannot offer that exit');
  doc.nodes.push({ id: 'giveup', type: 'text', position: at, config: { template: 'gave up' } });
  doc.edges.push({ id: 'gx', source: 'gate', target: 'giveup', sourceHandle: 'exhausted' } as any);
  assert.deepEqual(validate(doc).issues.map((i) => i.code), ['V7', 'V20'], 'a Plan cannot offer the exhausted exit, so its edge leaves a dead end');
});

test('a plan node writes its artifact when an artifact directory is set', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-plan-artifacts-'));
  try {
    const doc = flow([echo('plan', 'the plan'), { id: 'ok', type: 'plan', position: at }, echo('go', 'building'), echo('stop', 'stopped')],
      ['start>plan', 'plan>ok', 'ok.approve>go', 'ok.reject>stop', 'go>end', 'stop>end']);
    const run = await runWorkflow(doc, { runId: 'p5', artifactDir: dir, onApproval: async () => ({ approved: true, text: 'approved plan' }) });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    const md = fs.readFileSync(path.join(dir, 'ok.md'), 'utf8');
    assert.match(md, /## Output/);
    assert.match(md, /approved plan/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sub-workflow answers its asks with the input and returns its last output', async () => {
  const child = {
    schemaVersion: 1, id: 'child', name: 'child',
    nodes: [{ id: 'start', type: 'start', position: at, config: { text: '{{ask:Task}}', provider: 'custom', command: process.execPath, args: [FAKE, 'stdin'] } },
      { id: 'say', type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'echo', 'child got {{start}}'] } }, END],
    edges: [{ id: 'c1', source: 'start', target: 'say' }, { id: 'c2', source: 'say', target: 'end' }],
  };
  const doc = flow([echo('src', 'hello'), { id: 'sub', type: 'subworkflow', position: at, config: { workflowId: 'child' } }], ['start>src', 'src>sub', 'sub>end']);
  const run = await runWorkflow(doc, { runId: 's1', loadWorkflow: () => child });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.sub.outputs!.text, 'child got hello');
  const self = await runWorkflow(doc, { runId: 's2', loadWorkflow: () => ({ ...doc, id: 'child' }), parents: ['child'] });
  assert.match(self.nodes.sub.error!, /would run itself/);
});

test('serial children run one after another; merge joins their labelled outputs', async () => {
  const sleep = (id: string) => ({ id, type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'sleep', '400'] } });
  const doc = flow([{ id: 'fan', type: 'serial', position: at }, sleep('a'), sleep('b'), { id: 'join', type: 'merge', position: at }],
    ['start>fan', 'fan>a', 'fan>b', 'a>join', 'b>join', 'join>end']);
  const run = await runWorkflow(doc, { runId: 's1' });
  assert.equal(run.status, 'succeeded');
  assert.ok(Date.parse(run.nodes.b.startedAt!) >= Date.parse(run.nodes.a.finishedAt!), 'b started after a finished');
  assert.match(run.nodes.join.outputs!.text, /## From a\n\nslept\n\n## From b\n\nslept/);
});

test('a failed serial sibling lets the remaining siblings finish and fails the run', async () => {
  const sleep = (id: string) => ({ id, type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'sleep', '400'] } });
  const doc = flow([{ id: 'fan', type: 'serial', position: at }, { id: 'a', type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'fail', '3'] } }, sleep('b'), { id: 'join', type: 'merge', position: at }],
    ['start>fan', 'fan>a', 'fan>b', 'a>join', 'b>join', 'join>end']);
  const run = await runWorkflow(doc, { runId: 's2' });
  assert.equal(run.status, 'failed');
  assert.equal(run.nodes.a.status, 'failed');
  assert.equal(run.nodes.b.status, 'succeeded', 'the second sibling still ran');
  assert.equal(run.nodes.join.status, 'skipped', 'downstream of the failed batch is skipped');
});

test('aborting a run mid-serial-batch does not start the remaining siblings', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-serial-abort-'));
  try {
    const doc = flow([
      { id: 'fan', type: 'serial', position: at },
      { id: 'a', type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'sleep', '400'] } },
      { id: 'b', type: 'file-write', position: at, config: { path: 'out.txt', value: 'must not be written' } },
      { id: 'join', type: 'merge', position: at },
    ], ['start>fan', 'fan>a', 'fan>b', 'a>join', 'b>join', 'join>end'], { cwd: dir });
    const ac = new AbortController();
    const run = await runWorkflow(doc, {
      runId: 's3', signal: ac.signal,
      onEvent: (e) => { if (e.type === 'node' && e.nodeId === 'a' && e.status === 'running') setTimeout(() => ac.abort(), 100); },
    });
    assert.equal(run.status, 'cancelled');
    assert.equal(run.nodes.a.status, 'cancelled');
    assert.equal(run.nodes.b.status, 'cancelled', 'the unstarted sibling is cancelled, not run');
    assert.equal(run.nodes.b.startedAt, undefined, 'the unstarted sibling never started');
    assert.equal(fs.existsSync(path.join(dir, 'out.txt')), false, 'no sibling side effect after the abort');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('every built-in node in the library is valid', () => {
  assert.ok(['loop', 'code', 'router', 'condition', 'foreach', 'parallel', 'serial', 'merge', 'vote', 'approval', 'plan', 'subworkflow', 'text', 'notify', 'redact', 'validate', 'compare', 'assert', 'discover'].every((t) => BUILTIN_LIBRARY.some((e) => e.type === t)));
});

test('routing prompts come from the node, else from nodes.json', async () => {
  for (const t of ['review', 'router', 'vote']) assert.ok(BUILTIN_LIBRARY.find((e) => e.type === t)?.config.routingPrompt, `${t} default in nodes.json`);
  const stdin = { provider: 'custom', command: process.execPath, args: [FAKE, 'stdin'], prompt: 'pick ROUTE: a' };
  const own = await runWorkflow(flow([{ id: 'r', type: 'router', position: at, config: { ...stdin, routes: ['a', 'b'], routingPrompt: 'Choose from {{routes}}.' } }, echo('x', 'x')],
    ['start>r', 'r.a>x', 'r.b>x', 'x>end']), { runId: 'rp1' });
  assert.match(String(own.nodes.r.inputs!.prompt), /Choose from a, b\.$/);
  const fallback = await runWorkflow(flow([{ id: 'r', type: 'router', position: at, config: { ...stdin, routes: ['a', 'b'] } }, echo('x', 'x')],
    ['start>r', 'r.a>x', 'r.b>x', 'x>end']), { runId: 'rp2' });
  assert.match(String(fallback.nodes.r.inputs!.prompt), /one of: a, b\.$/);
});

test('error exit: a failed node routes on with its error as {{input}}; without it the run still stops', async () => {
  const boom = { id: 'boom', type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'fail', '3'], errorExit: true } };
  const doc = flow([boom, echo('next', 'n'), { id: 'handle', type: 'text', position: at, config: { template: 'handled: {{input}}' } }],
    ['start>boom', 'boom>next', 'boom.error>handle', 'next>end', 'handle>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'x1' });
  assert.equal(run.status, 'succeeded');
  assert.deepEqual([run.nodes.boom.status, run.nodes.boom.exit, run.nodes.next.status], ['failed', 'error', 'skipped']);
  assert.match(run.nodes.handle.outputs!.text, /^handled: boom failed: exited with code 3/);
  const msgs = (d: any) => validate(d).issues.map((i) => i.message).join('\n');
  assert.match(msgs(flow([{ ...boom, config: { ...boom.config, errorExit: false } }, echo('h', 'h')], ['start>boom', 'boom>end', 'boom.error>h', 'h>end'])), /has no error exit \(turn on/);
  assert.match(msgs(flow([boom], ['start>boom', 'boom>end'])), /no error exit connected/);
  assert.match(msgs(flow([boom], ['start>boom', 'boom.error>end'])), /dead end/);
});

test('notify: desktop callback, webhook from an env var, failures are node errors', async () => {
  const bodies: string[] = [];
  const server = http.createServer((req, res) => { let b = ''; req.on('data', (d) => b += d).on('end', () => { bodies.push(b); res.statusCode = req.url === '/bad' ? 500 : 200; res.end(); }); });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  process.env.ORC_TEST_HOOK = `${base}/ok`;
  try {
    const ping = (config: any) => flow([echo('src', 'all good'), { id: 'ping', type: 'notify', position: at, config }], ['start>src', 'src>ping', 'ping>end']);
    const shown: any[] = [];
    const run = await runWorkflow(ping({ title: 'Done', webhook: '$ORC_TEST_HOOK' }), { runId: 'n1', notify: (n) => shown.push(n) });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.deepEqual(shown, [{ title: 'Done', message: 'all good' }]);
    assert.deepEqual(JSON.parse(bodies[0]), { text: '*Done*\nall good' });
    assert.equal(run.nodes.ping.outputs!.text, 'all good');
    assert.ok(!JSON.stringify(run.nodes.ping.inputs).includes(base), 'webhook URL not recorded');
    assert.match((await runWorkflow(ping({ desktop: false, webhook: `${base}/bad` }), { runId: 'n2' })).nodes.ping.error!, /answered 500/);
    assert.match((await runWorkflow(ping({ webhook: '$ORC_TEST_UNSET' }), { runId: 'n3' })).nodes.ping.error!, /not set/);
    assert.deepEqual(validate(ping({ desktop: false })).issues.map((i) => i.code), ['V23']);
  } finally { server.close(); delete process.env.ORC_TEST_HOOK; }
});

test('redact masks matching rules and reports the total; bad patterns fail the run', async () => {
  const doc = flow([
    echo('src', 'key=AKIA1234567890ABCDEF and alice@example.com'),
    { id: 'redact', type: 'redact', position: at, config: { value: '{{input}}', rules: [
      { pattern: 'AKIA[0-9A-Z]{16}', mode: 'regex', replacement: '[REDACTED]' },
      { pattern: 'alice@example.com', mode: 'literal', replacement: '[EMAIL]' },
    ] } },
    echo('out', '{{input}}'),
  ], ['start>src', 'src>redact', 'redact>out', 'out>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'redact1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.out.outputs!.text, 'key=[REDACTED] and [EMAIL]');
  assert.equal(run.nodes.redact.outputs!.replacements, '2');

  const bad = flow([echo('src', 'x'), { id: 'r', type: 'redact', position: at, config: { value: '{{input}}', rules: [{ pattern: '[unclosed', mode: 'regex' }] } }],
    ['start>src', 'src>r', 'r>end']);
  assert.deepEqual(validate(bad).issues.map((i) => i.code), ['V33'], 'an invalid rule is reported before the run');

  // Literal mode matches fixed text (no regex semantics, no escaping needed).
  const literal = flow([echo('src', '100% done, keep the %'),
    { id: 'r', type: 'redact', position: at, config: { value: '{{input}}', rules: [{ pattern: '%', mode: 'literal', replacement: '[P]' }] } }],
    ['start>src', 'src>r', 'r>end']);
  const litRun = await runWorkflow(literal, { runId: 'redact2' });
  assert.equal(litRun.status, 'succeeded', litRun.error ?? '');
  assert.equal(litRun.nodes.r.outputs!.text, '100[P] done, keep the [P]');

  // The replacement is literal text: JS replacement patterns ($&, $1) must not echo the match back out.
  const dollar = flow([echo('src', 'key=AKIA1234567890ABCDEF end'),
    { id: 'r', type: 'redact', position: at, config: { value: '{{input}}', rules: [{ pattern: 'AKIA[0-9A-Z]{16}', mode: 'regex', replacement: '[was $&]' }] } }],
    ['start>src', 'src>r', 'r>end']);
  const dolRun = await runWorkflow(dollar, { runId: 'redact3' });
  assert.equal(dolRun.status, 'succeeded', dolRun.error ?? '');
  assert.equal(dolRun.nodes.r.outputs!.text, 'key=[was $&] end');
  assert.doesNotMatch(dolRun.nodes.r.outputs!.text!, /AKIA[0-9A-Z]{16}/, 'the matched secret stays masked');
});

test('validate exits valid or invalid on JSON parse and required dot-path keys', async () => {
  const doc = flow([
    echo('src', '{"ok": true, "items": [{"name": "x"}]}'),
    { id: 'check', type: 'validate', position: at, config: { value: '{{input}}', requireKeys: ['ok', 'items.0.name'] } },
    echo('valid', 'passed'), echo('invalid', 'rejected'),
  ], ['start>src', 'src>check', 'check.valid>valid', 'check.invalid>invalid', 'valid>end', 'invalid>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'val1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.check.exit, 'valid');
  assert.equal(run.nodes.valid.status, 'succeeded');
  assert.equal(run.nodes.invalid.status, 'skipped');

  // An unparseable value exits invalid with the reason, not a crash.
  const bad = flow([echo('src', 'not json at all'),
    { id: 'check', type: 'validate', position: at, config: { value: '{{input}}' } }],
    ['start>src', 'src>check', 'check.valid>end', 'check.invalid>end']);
  const run2 = await runWorkflow(bad, { runId: 'val2' });
  assert.equal(run2.nodes.check.exit, 'invalid');
  assert.equal(run2.nodes.check.outputs!.reason, 'not valid JSON');

  // A fenced block and a missing dot-path key both exit invalid.
  const fenced = flow([echo('src', '```json\n{"a": 1}\n```'),
    { id: 'check', type: 'validate', position: at, config: { value: '{{input}}', requireKeys: ['b'] } }],
    ['start>src', 'src>check', 'check.valid>end', 'check.invalid>end']);
  const run3 = await runWorkflow(fenced, { runId: 'val3' });
  assert.equal(run3.nodes.check.exit, 'invalid');
  assert.match(run3.nodes.check.outputs!.reason!, /missing keys: b/);

  // An inherited prototype key is not a real key: it must fail the gate, not pass it.
  const inherited = flow([echo('src', '{"ok": true}'),
    { id: 'check', type: 'validate', position: at, config: { value: '{{input}}', requireKeys: ['constructor'] } }],
    ['start>src', 'src>check', 'check.valid>end', 'check.invalid>end']);
  const run4 = await runWorkflow(inherited, { runId: 'val4' });
  assert.equal(run4.nodes.check.exit, 'invalid');
  assert.match(run4.nodes.check.outputs!.reason!, /missing keys: constructor/);
});

test('compare exits match or mismatch; regex mode tests the right side as a pattern', async () => {
  const doc = flow([
    echo('src', 'exactly this'),
    { id: 'cmp', type: 'compare', position: at, config: { left: '{{input}}', right: 'exactly this', mode: 'exact', trim: true } },
    echo('yes', 'match'), echo('no', 'no match'),
  ], ['start>src', 'src>cmp', 'cmp.match>yes', 'cmp.mismatch>no', 'yes>end', 'no>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'cmp1' });
  assert.equal(run.nodes.cmp.exit, 'match');
  assert.equal(run.nodes.cmp.outputs!.text, 'exactly this');

  const regex = flow([
    echo('src', 'the line 42 counts'),
    { id: 'cmp', type: 'compare', position: at, config: { left: '{{input}}', right: '\\d+', mode: 'regex' } },
    echo('yes', 'match'), echo('no', 'no match'),
  ], ['start>src', 'src>cmp', 'cmp.match>yes', 'cmp.mismatch>no', 'yes>end', 'no>end']);
  const run2 = await runWorkflow(regex, { runId: 'cmp2' });
  assert.equal(run2.nodes.cmp.exit, 'match');

  // Mismatch: the output is a line diff of the two values, and the exit is mismatch.
  const mismatch = flow([
    echo('src', 'a\nb'),
    { id: 'cmp', type: 'compare', position: at, config: { left: '{{input}}', right: 'a\nc', mode: 'exact' } },
    echo('no', 'no match'),
  ], ['start>src', 'src>cmp', 'cmp.match>end', 'cmp.mismatch>no', 'no>end']);
  const run3 = await runWorkflow(mismatch, { runId: 'cmp3' });
  assert.equal(run3.nodes.cmp.exit, 'mismatch');
  assert.match(run3.nodes.cmp.outputs!.text!, /--- left[\s\S]*- b/);

  // An invalid regex is reported up front (V33), not at run time.
  const bad = flow([echo('src', 'x'),
    { id: 'cmp', type: 'compare', position: at, config: { left: '{{input}}', right: '[unclosed', mode: 'regex' } }],
    ['start>src', 'src>cmp', 'cmp.match>end', 'cmp.mismatch>end']);
  assert.deepEqual(validate(bad).issues.map((i) => i.code), ['V33']);
});

test('assert passes or fails a named checklist; a bad check fails the gate, not the run', async () => {
  const doc = flow([
    echo('src', 'the report says PASS with 4 checks'),
    { id: 'gate', type: 'assert', position: at, config: { value: '{{input}}', checks: [
      { name: 'mentions PASS', pattern: '\\bPASS\\b', match: 'regex' },
      { name: 'mentions checks', pattern: 'checks', match: 'contains' },
    ] } },
    echo('ok', 'good'), echo('bad', 'bad'),
  ], ['start>src', 'src>gate', 'gate.pass>ok', 'gate.fail>bad', 'ok>end', 'bad>end']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'asm1' });
  assert.equal(run.nodes.gate.exit, 'pass');
  assert.equal(run.nodes.gate.outputs!.passed, '2 of 2');

  const failing = flow([
    echo('src', 'a quiet report'),
    { id: 'gate', type: 'assert', position: at, config: { value: '{{input}}', checks: [
      { name: 'must mention PASS', pattern: '\\bPASS\\b', match: 'regex' },
      { name: 'must mention count', pattern: '\\d+ checks', match: 'regex' },
    ] } },
    echo('ok', 'pass'), echo('bad', 'fail'),
  ], ['start>src', 'src>gate', 'gate.pass>ok', 'gate.fail>bad', 'ok>end', 'bad>end']);
  const run2 = await runWorkflow(failing, { runId: 'asm2' });
  assert.equal(run2.nodes.gate.exit, 'fail');
  assert.equal(run2.nodes.gate.outputs!.passed, '0 of 2');
  assert.deepEqual(JSON.parse(run2.nodes.gate.outputs!.failedChecks!).map((c: any) => c.name), ['must mention PASS', 'must mention count']);

  // A broken pattern is reported up front (V33); it is never allowed into a run.
  const broken = flow([
    echo('src', 'x'),
    { id: 'gate', type: 'assert', position: at, config: { value: '{{input}}', checks: [{ name: 'regex', pattern: '(', match: 'regex' }] } }],
    ['start>src', 'src>gate', 'gate.pass>end', 'gate.fail>end']);
  assert.deepEqual(validate(broken).issues.map((i) => i.code), ['V33']);
});

test('redact: an invalid pattern is rejected at the run entry itself, never discovered mid-run', async () => {
  const doc = flow([echo('src', 'key=AKIA1234567890ABCDEF'),
    { id: 'r', type: 'redact', position: at, config: { value: '{{input}}', rules: [{ pattern: '[unclosed', mode: 'regex' }] } }],
    ['start>src', 'src>r', 'r>end']);
  assert.ok(validate(doc).issues.some((i) => i.code === 'V33'));
  // runWorkflow validates its document before starting: the broken rule can never be reached by a live run.
  await assert.rejects(() => runWorkflow(doc, { runId: 'redact-rt' }), /invalid workflow/);
});

test('discover lists a glob relative to the workflow cwd; over maxFiles fails; absolute patterns fail', { skip: symlinkSkip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-discover-'));
  try {
    fs.mkdirSync(path.join(dir, 'src', 'deep'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'a.ts'), 'export const a = 1;');
    fs.writeFileSync(path.join(dir, 'src', 'deep', 'b.ts'), 'export const b = 2;');
    fs.writeFileSync(path.join(dir, 'src', 'c.md'), '# c');
    fs.symlinkSync(path.join(dir, 'src', 'a.ts'), path.join(dir, 'src', 'link.ts'));

    const doc = flow([{ id: 'disco', type: 'discover', position: at, config: { pattern: 'src/**/*.ts', maxFiles: 10, checksum: true } },
      { id: 'each', type: 'foreach', position: at, config: {} },
      echo('work', 'did {{item}}'), echo('done', 'finished')],
      ['start>disco', 'disco>each', 'each.each>work', 'work~each', 'each.done>done', 'done>end'], { cwd: dir });
    assert.deepEqual(validate(doc).issues, []);
    const run = await runWorkflow(doc, { runId: 'disc1' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.deepEqual(run.nodes.disco.outputs!.text.split('\n'), ['src/a.ts', 'src/deep/b.ts'], 'sorted, symlink skipped');
    assert.equal(run.nodes.disco.outputs!.count, '2');
    const checksums = JSON.parse(run.nodes.disco.outputs!.checksums!);
    assert.equal(Object.keys(checksums).length, 2);
    assert.equal(checksums['src/a.ts'], crypto.createHash('sha256').update('export const a = 1;').digest('hex'));
    assert.equal(run.nodes.each.exit, 'done');

    // Over maxFiles is a hard failure.
    const tooMany = flow([{ id: 'disco', type: 'discover', position: at, config: { pattern: 'src/**', maxFiles: 2 } }],
      ['start>disco', 'disco>end'], { cwd: dir });
    const run2 = await runWorkflow(tooMany, { runId: 'disc2' });
    assert.equal(run2.status, 'failed');
    assert.match(run2.nodes.disco.error!, /more than maxFiles/);

    // An absolute pattern is rejected before any read.
    const absolute = flow([{ id: 'disco', type: 'discover', position: at, config: { pattern: path.join(dir, 'src') } }],
      ['start>disco', 'disco>end'], { cwd: dir });
    const run3 = await runWorkflow(absolute, { runId: 'disc3' });
    assert.equal(run3.status, 'failed');
    assert.match(run3.nodes.disco.error!, /relative glob/);

    // A `..` pattern is rejected.
    const escape = flow([{ id: 'disco', type: 'discover', position: at, config: { pattern: '../**' } }],
      ['start>disco', 'disco>end'], { cwd: dir });
    const run4 = await runWorkflow(escape, { runId: 'disc4' });
    assert.equal(run4.status, 'failed');
    assert.match(run4.nodes.disco.error!, /relative glob/);

    // A missing cwd fails the node cleanly instead of throwing a stack trace.
    const missing = flow([{ id: 'disco', type: 'discover', position: at, config: { pattern: 'src/**' } }],
      ['start>disco', 'disco>end'], { cwd: path.join(dir, 'does-not-exist') });
    const run5 = await runWorkflow(missing, { runId: 'disc5' });
    assert.equal(run5.status, 'failed');
    assert.match(run5.nodes.disco.error!, /could not list/);

    // A pathologically deep tree fails cleanly with a reason, not a stack overflow.
    let deep = dir;
    for (let k = 0; k < 40; k++) deep = path.join(deep, `d${k}`);
    fs.mkdirSync(deep, { recursive: true });
    const deepRun = await runWorkflow(flow([{ id: 'disco', type: 'discover', position: at, config: { pattern: 'd0/**' } }],
      ['start>disco', 'disco>end'], { cwd: dir }), { runId: 'disc6' });
    assert.equal(deepRun.status, 'failed');
    assert.match(deepRun.nodes.disco.error!, /deeper than 32/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('parseItems takes the last fenced JSON array even after earlier code fences', () => {
  const plan = '# Plan\n\n```\nnot json, just a code sample\n```\n\nmore text\n\n```json\n["T1: first", "T2: second"]\n```\n';
  assert.deepEqual(parseItems(plan), ['T1: first', 'T2: second']);
  assert.deepEqual(parseItems('```json\n["a"]\n```\n```\nx\n```\n```json\n["b"]\n```'), ['b'], 'the last parseable array wins');
});
