import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseVerdict, runWorkflow } from '../src/core/engine.ts';
import { validate } from '../src/core/graph.ts';
import { adapters, resolveProvider, usesSessions } from '../src/core/adapters.ts';
import { createStore } from '../src/core/store.ts';
import { importWiresFormat, isWiresFormat } from '../src/core/import.ts';
import { fillAsks, findAsks } from '../src/core/asks.ts';
import { BUILTIN_LIBRARY, LibraryEntry } from '../src/core/library.ts';
import { BUILTIN_PROVIDERS, ProviderDef, type NodeRun, type RunEvent } from '../src/core/schema.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-test-'));
const at = { x: 0, y: 0 };

/** Build a linear workflow start → ...middle → end. */
function chain(middle: any[], extra: any = {}) {
  const nodes = [{ id: 'start', type: 'start', position: at, config: { inputs: { topic: 'auth' } } }, ...middle, { id: 'end', type: 'end', position: at }];
  const edges = nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i].id, target: n.id }));
  return { schemaVersion: 1, id: 'wf', name: 'test', nodes, edges, ...extra };
}
const script = (id: string, args: string[], config: any = {}) =>
  ({ id, type: 'script', position: at, config: { command: process.execPath, args: [FAKE, ...args], ...config } });
/** Start config whose agent just echoes its prompt (custom CLI reading stdin). */
const ECHO = { provider: 'custom', command: process.execPath, args: [FAKE, 'stdin'] };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('validation catches structural problems with node ids', () => {
  const doc = chain([script('a', ['echo', 'x'])]);
  doc.nodes.push({ id: 'orphan', type: 'script', position: at, config: { command: 'x', args: [] } } as any);
  doc.edges.push({ id: 'e9', source: 'orphan', target: 'end' });
  (doc.nodes[1] as any).config.args.push('{{nodes.missing.outputs.text}}');
  const ids = validate(doc).issues.map((i) => i.nodeId);
  assert.ok(ids.includes('orphan'), 'unreachable node flagged');
  assert.ok(ids.includes('a'), 'unknown node reference flagged');

  const cyc = chain([script('a', ['echo']), script('b', ['echo'])]);
  cyc.edges.push({ id: 'back', source: 'b', target: 'a' });
  assert.match(validate(cyc).issues.map((i) => i.message).join(), /cycle/);
  assert.equal(validate({ nope: 1 }).issues.length > 0, true);
  assert.deepEqual(validate(chain([script('a', ['echo', 'x'])])).order, ['start', 'a', 'end']);
});

test('runs nodes in order and passes named outputs downstream', async () => {
  const events: RunEvent[] = [];
  const run = await runWorkflow(
    chain([
      script('plan', ['echo', 'plan for {{inputs.topic}}']),
      { id: 'impl', type: 'agent', position: at, config: { provider: 'custom', command: process.execPath, args: [FAKE, 'stdin'], prompt: 'implement: {{nodes.plan.outputs.text}}' } },
    ]),
    { runId: 'r1', onEvent: (e) => events.push(e) },
  );
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.plan.outputs!.text, 'plan for auth');
  assert.equal(run.nodes.impl.outputs!.text, 'implement: plan for auth');
  assert.equal(run.nodes.impl.inputs!.prompt, 'implement: plan for auth');
  const order = events.filter((e) => e.type === 'node' && e.status === 'running').map((e) => 'nodeId' in e && e.nodeId);
  assert.deepEqual(order, ['start', 'plan', 'impl', 'end']);
  assert.deepEqual(events.map((e) => e.seq), events.map((_, i) => i));
});

test('shorthand refs {{nodes.<id>.output}} and {{nodes.<id>.input}} resolve like outputs.text and {{input}}', async () => {
  const doc = chain([
    script('plan', ['echo', 'plan text']),
    script('impl', ['echo', 'impl of: {{nodes.plan.output}}']),
    script('next', ['echo', 'impl got: {{nodes.impl.input}}; start: {{nodes.start.output}}']),
  ]);
  (doc.nodes[0].config as any).text = 'the task';
  const run = await runWorkflow(doc, { runId: 's1' });
  assert.equal(run.status, 'succeeded', run.error ?? run.nodes.next?.error ?? '');
  assert.equal(run.nodes.plan.outputs!.text, 'plan text');
  assert.equal(run.nodes.impl.outputs!.text, 'impl of: plan text');
  assert.equal(run.nodes.next.outputs!.text, 'impl got: plan text; start: the task');
});

test('validation accepts shorthand node refs', () => {
  const ok = chain([script('a', ['echo', 'x']), script('b', ['echo', '{{nodes.a.output}}|{{nodes.a.input}}'])]);
  assert.deepEqual(validate(ok).issues, []);
  for (const ref of ['{{nodes.a.outputs}}', '{{nodes.a.output.text}}', '{{nodes.a.input.text}}', '{{nodes.missing.output}}']) {
    const doc = chain([script('a', ['echo', 'x']), script('b', ['echo', ref])]);
    assert.match(validate(doc).issues.map((i) => i.message).join(), /must reference an existing node/, ref);
  }
});

test('validation accepts references to nodes that run later', () => {
  const doc = chain([script('a', ['echo', '{{nodes.b.output}}|{{nodes.b.input}}|{{nodes.b.outputs.text}}']), script('b', ['echo', 'x'])]);
  assert.deepEqual(validate(doc).issues, []);
});

test('references to nodes that have not run yet resolve to empty text', async () => {
  const doc = chain([
    script('early', ['echo', 'early sees [{{nodes.late.output}}|{{nodes.late.input}}|{{nodes.late.outputs.note}}]']),
    script('late', ['echo', 'late sees [{{nodes.early.output}}]']),
  ]);
  const run = await runWorkflow(doc, { runId: 'down1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.early.outputs!.text, 'early sees [||]');
  assert.equal(run.nodes.late.outputs!.text, 'late sees [early sees [||]]');
});

test('validation accepts a node referencing itself for output refs', () => {
  const doc = reviewFlow('x');
  (doc.nodes[1].config as any).prompt = 'prev pass: [{{nodes.review.output}}] {{nodes.review.outputs.text}}';
  assert.deepEqual(validate(doc).issues, []);
  for (const ref of ['{{nodes.review.outputs}}', '{{nodes.review.output.text}}', '{{nodes.review.input.text}}']) {
    const bad = reviewFlow('x');
    (bad.nodes[1].config as any).prompt = ref;
    assert.match(validate(bad).issues.map((i) => i.message).join(), /must reference an existing node/, ref);
  }
});

test('failure is fail-fast and downstream nodes are skipped', async () => {
  const run = await runWorkflow(chain([script('a', ['fail', '3']), script('b', ['echo', 'never'])]), { runId: 'r2' });
  assert.equal(run.status, 'failed');
  assert.equal(run.nodes.a.exitCode, 3);
  assert.match(run.nodes.a.error!, /code 3: boom/);
  assert.equal(run.nodes.b.status, 'skipped');
  assert.equal(run.nodes.end.status, 'skipped');
});

test('missing executable gives a useful error', async () => {
  const run = await runWorkflow(chain([{ id: 'a', type: 'script', position: at, config: { command: 'definitely-not-a-cli-xyz' } }]), { runId: 'r3' });
  assert.match(run.nodes.a.error!, /executable not found/);
});

test('retries are bounded and succeed on a later attempt', async () => {
  const counter = path.join(tmp(), 'n');
  const run = await runWorkflow(chain([script('a', ['flaky', counter], { retries: 2 })]), { runId: 'r4' });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.a.attempt, 2);
});

test('timeout kills a process that ignores SIGTERM', async () => {
  const t0 = Date.now();
  const run = await runWorkflow(chain([script('a', ['ignore-term'], { timeoutMs: 300 })]), { runId: 'r5', killGraceMs: 200 });
  assert.equal(run.nodes.a.status, 'failed');
  assert.match(run.nodes.a.error!, /timed out/);
  assert.ok(Date.now() - t0 < 3000);
});

test('cancel kills the whole process tree, including grandchildren', { skip: process.platform === 'win32' }, async () => {
  const pidFile = path.join(tmp(), 'pid');
  const ac = new AbortController();
  const done = runWorkflow(chain([script('a', ['spawn-child', pidFile]), script('b', ['echo', 'x'])]), { runId: 'r6', signal: ac.signal, killGraceMs: 200 });
  while (!fs.existsSync(pidFile) || !fs.readFileSync(pidFile, 'utf8')) await new Promise((r) => setTimeout(r, 20));
  const grandchild = Number(fs.readFileSync(pidFile, 'utf8'));
  ac.abort();
  const run = await done;
  assert.equal(run.status, 'cancelled');
  assert.equal(run.nodes.a.status, 'cancelled');
  assert.equal(run.nodes.b.status, 'cancelled');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(alive(grandchild), false, 'grandchild survived cancel');
});

test('unresolved reference fails the node, args are never shell-interpreted', async () => {
  const run = await runWorkflow(chain([script('a', ['echo', '$(touch /tmp/orc-pwned); `id`'])]), { runId: 'r7' });
  assert.equal(run.nodes.a.outputs!.text, '$(touch /tmp/orc-pwned); `id`');
  const bad = chain([script('a', ['echo', '{{inputs.missing}}'])]);
  const r2 = await runWorkflow(bad, { runId: 'r7b' });
  assert.match(r2.nodes.a.error!, /unresolved reference \{\{inputs.missing\}\}/);
});

test('adapters parse the verified CLI event formats and survive malformed lines', () => {
  assert.deepEqual(adapters.claude.parseLine('{"type":"result","subtype":"success","result":"hi"}'), { final: 'hi' });
  assert.deepEqual(adapters.claude.parseLine('{"type":"assistant","message":{"content":[{"type":"text","text":"hi"}]}}'), { text: 'hi' });
  assert.deepEqual(adapters.claude.parseLine('{"type":"result","result":"hi","usage":{"input_tokens":3,"output_tokens":4,"cache_read_input_tokens":1,"cache_creation_input_tokens":2},"total_cost_usd":0.5}'), { final: 'hi', usage: { input: 3, output: 4, cacheRead: 1, cacheWrite: 2, costUsd: 0.5 } });
  assert.deepEqual(adapters.codex.parseLine('{"type":"item.completed","item":{"id":"i","type":"agent_message","text":"hi"}}'), { text: 'hi', final: 'hi' });
  assert.deepEqual(adapters.codex.parseLine('{"type":"turn.completed","usage":{"input_tokens":7,"cached_input_tokens":2,"output_tokens":3,"reasoning_output_tokens":1}}'), { usage: { input: 7, output: 3, cacheRead: 2, cacheWrite: 0 } });
  assert.deepEqual(adapters.pi.parseLine('{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"hi"}]}}'), { text: 'hi', final: 'hi' });
  assert.deepEqual(adapters.pi.parseLine('{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"hi"}],"usage":{"input":5,"output":6,"cacheRead":1,"cacheWrite":0,"totalTokens":12,"cost":{"total":0.02}}}}'), { text: 'hi', final: 'hi', usage: { input: 5, output: 6, cacheRead: 1, cacheWrite: 0, costUsd: 0.02 } });
  for (const a of Object.values(adapters)) a.parseLine('{"type":"result", broken'); // must not throw
  const inv = adapters.custom.build({ def: {} as any, kind: 'custom', command: 'x', args: ['--q', '{{prompt}}'], env: {} }, 'hello');
  assert.deepEqual([inv.args, inv.stdin], [['--q', 'hello'], undefined]);
});

test('agent nodes record provider token usage and estimate it when the CLI reports none', async () => {
  const provider = ProviderDef.parse({ id: 'fake', name: 'Fake', kind: 'claude', command: process.execPath, invocation: { args: ['{{args}}'] } });
  const event = JSON.stringify({ type: 'result', subtype: 'success', result: 'hi', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2, cache_creation_input_tokens: 1 }, total_cost_usd: 0.01 });
  const run = await runWorkflow(chain([
    { id: 'measured', type: 'agent', position: at, config: { provider: 'fake', args: [FAKE, 'json', event], prompt: 'work' } },
    { id: 'estimated', type: 'agent', position: at, config: { ...ECHO, prompt: 'echo this' } },
  ]), { runId: 'usage', providers: [provider, ...BUILTIN_PROVIDERS] });
  assert.equal(run.status, 'succeeded');
  assert.deepEqual(run.nodes.measured.usage, { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, costUsd: 0.01 });
  assert.deepEqual(run.nodes.estimated.usage, { input: 3, output: 3, cacheRead: 0, cacheWrite: 0, estimated: true });
});

test('End node totals the tokens each provider consumed', async () => {
  const provider = (id: string, name: string) => ProviderDef.parse({ id, name, kind: 'claude', command: process.execPath, invocation: { args: ['{{args}}'] } });
  const event = (input: number, output: number, cost?: number) => JSON.stringify({
    type: 'result', subtype: 'success', result: 'done',
    usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    ...(cost === undefined ? {} : { total_cost_usd: cost }),
  });
  const run = await runWorkflow(chain([
    { id: 'first', type: 'agent', position: at, config: { provider: 'alpha', args: [FAKE, 'json', event(10, 5, 0.02)], prompt: 'one' } },
    { id: 'second', type: 'agent', position: at, config: { provider: 'beta', args: [FAKE, 'json', event(2, 3)], prompt: 'two' } },
  ]), { runId: 'provider-usage', providers: [provider('alpha', 'Alpha'), provider('beta', 'Beta'), ...BUILTIN_PROVIDERS] });
  assert.equal(run.status, 'succeeded');
  const text = run.nodes.end.outputs!.text;
  assert.match(text, /Alpha \(alpha\): 15 tokens/);
  assert.match(text, /Beta \(beta\): 5 tokens/);
  assert.match(text, /Total: 20 tokens/);
  assert.deepEqual(JSON.parse(run.nodes.end.outputs!.providerUsage), {
    alpha: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 0.02 },
    beta: { input: 2, output: 3, cacheRead: 0, cacheWrite: 0 },
  });
});

/** A review node that loops back to itself; its fake CLI names the conversation it runs in. */
function sessionFlow(counter: string) {
  const provider = ProviderDef.parse({
    id: 'fake-session', name: 'Fake session', kind: 'claude', command: process.execPath,
    invocation: { args: ['{{args}}', { when: 'sessionStart', args: ['--session-id', '{{sessionId}}'] }, { when: 'sessionResume', args: ['--resume', '{{sessionId}}'] }, '{{prompt}}'] },
  });
  const doc = {
    schemaVersion: 1, id: 'sess', name: 'session',
    skills: [{ id: 'review-skill', name: 'Review skill', instructions: 'SKILL INSTRUCTIONS', icon: 'book-open', color: 'teal', builtin: false }],
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'Review the work.' } },
      { id: 'review', type: 'review', position: at, skillIds: ['review-skill'], config: {
        provider: 'fake-session', args: [FAKE, 'session', counter],
        prompt: 'First-round instructions for {{start}}', resumePrompt: 'Continue the review.\n\n{{input}}',
        reuseSession: true, maxSessionRounds: 2,
      } },
      { id: 'end', type: 'end', position: at, config: {} },
    ],
    edges: [
      { id: 'a', source: 'start', target: 'review' },
      { id: 'bad', source: 'review', sourceHandle: 'bad', target: 'review', loop: { maxCycles: 3, onExhausted: 'fail' } },
      { id: 'good', source: 'review', sourceHandle: 'good', target: 'end' },
    ],
  };
  return { doc, provider };
}

const commandOf = (n: NodeRun) => (n.inputs!.command as string[]).join(' ');
const promptOf = (n: NodeRun) => String(n.inputs!.prompt);

async function withEnv<T>(values: Record<string, string>, fn: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  try { return await fn(); } finally {
    for (const [key, value] of Object.entries(saved)) value === undefined ? delete process.env[key] : process.env[key] = value;
  }
}

test('a node continues one provider session across loop rounds and starts fresh at the round cap', async () => {
  const dir = tmp();
  try {
    const { doc, provider } = sessionFlow(path.join(dir, 'calls'));
    const run = await withEnv({ ORC_FAKE_VERDICTS: 'BAD,BAD,GOOD' }, () =>
      runWorkflow(doc, { runId: 'sess1', providers: [...BUILTIN_PROVIDERS, provider] }));
    assert.equal(run.status, 'succeeded', run.error ?? '');
    const [first, second] = run.nodes.review.history!;
    const third = run.nodes.review;
    const firstId = /--session-id ([\w-]+)/.exec(commandOf(first))?.[1];
    const secondId = /--resume ([\w-]+)/.exec(commandOf(second))?.[1];
    const thirdId = /--session-id ([\w-]+)/.exec(commandOf(third))?.[1];
    assert.ok(firstId, `first round starts a session: ${commandOf(first)}`);
    assert.doesNotMatch(commandOf(first), /--resume/);
    assert.equal(secondId, firstId, 'the second round continues the same conversation');
    assert.equal(second.inputs!.sessionResumed, true);
    assert.equal(first.sessionId, firstId);
    assert.equal(second.sessionId, firstId);
    assert.match(promptOf(first), /First-round instructions for Review the work\./);
    assert.match(promptOf(first), /SKILL INSTRUCTIONS/);
    assert.match(promptOf(second), /Continue the review\./);
    assert.doesNotMatch(promptOf(second), /SKILL INSTRUCTIONS/, 'a resumed round does not resend attached skills');
    assert.doesNotMatch(promptOf(second), /First-round instructions/, 'a resumed round sends only the continuation prompt');
    assert.ok(thirdId, 'the round cap starts a new conversation');
    assert.notEqual(thirdId, firstId);
    assert.match(promptOf(third), /SKILL INSTRUCTIONS/);
    assert.equal(run.nodes.end.status, 'succeeded');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a missing provider conversation falls back to a fresh session for that round', async () => {
  const dir = tmp();
  try {
    const counter = path.join(dir, 'calls');
    const { doc, provider } = sessionFlow(counter);
    const run = await withEnv({ ORC_FAKE_VERDICTS: 'BAD,GOOD', ORC_FAKE_NEVER_RESUME: '1' }, () =>
      runWorkflow(doc, { runId: 'sess2', providers: [...BUILTIN_PROVIDERS, provider] }));
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(fs.readFileSync(counter, 'utf8'), '3', 'fresh round, failed resume, fresh fallback');
    assert.match(commandOf(run.nodes.review), /--session-id/, 'the fallback starts a new conversation');
    assert.notEqual(run.nodes.review.inputs!.sessionId, run.nodes.review.history![0].inputs!.sessionId);
    assert.match(promptOf(run.nodes.review), /First-round instructions/, 'the fallback sends the full prompt again');
    assert.equal(run.nodes.review.outputs!.verdict, 'good');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('session reuse needs a provider whose invocation carries {{sessionId}}', () => {
  const doc = chain([{ id: 'a', type: 'agent', position: at, config: { provider: 'custom', command: process.execPath, args: [FAKE, 'echo', 'x'], prompt: 'p', reuseSession: true } }]);
  assert.match(validate(doc).issues.map((issue) => issue.message).join(' '), /has no \{\{sessionId\}\}/);
});

test('every built-in agent provider can carry a session id', () => {
  for (const kind of ['claude', 'codex', 'pi', 'omp'] as const) {
    const def = BUILTIN_PROVIDERS.find((provider) => provider.kind === kind)!;
    assert.ok(usesSessions({ def, kind, command: def.command ?? '', args: def.args, env: {} }), `${kind} declares {{sessionId}}`);
  }
});

test('store round-trips workflows and recovers stale runs', async () => {
  const s = createStore(tmp());
  const w = s.saveWorkflow(chain([script('a', ['echo', 'x'])]));
  assert.deepEqual(s.getWorkflow('wf'), w);
  assert.throws(() => s.getWorkflow('../etc/passwd'), /invalid id/);
  const run = await runWorkflow(w, { runId: 'r8', onUpdate: s.saveRun, onEvent: s.appendEvent });
  assert.equal(s.getRun('r8').status, 'succeeded');
  assert.ok(s.getEvents('r8').length > 4);
  s.saveRun({ ...run, id: 'r9', status: 'running', startedAt: new Date(Date.now() + 1000).toISOString() });
  s.recoverStaleRuns();
  assert.equal(s.getRun('r9').status, 'failed');
  const [summary] = s.listWorkflows();
  assert.deepEqual([summary.id, summary.nodeCount, summary.lastRun?.status], ['wf', 3, 'failed'], 'library shows latest run');
});

/** start → review → (good: ship) / (bad: fix) → end. The fake reviewer prints the given text. */
function reviewFlow(reviewerSays: string) {
  const n = (id: string, type: string, config: any = {}) => ({ id, type, position: at, config });
  return {
    schemaVersion: 1, id: 'rv', name: 'review',
    nodes: [
      n('start', 'start'),
      n('review', 'review', { provider: 'custom', command: process.execPath, args: [FAKE, 'echo', reviewerSays], prompt: 'review it' }),
      script('ship', ['echo', 'shipped']),
      script('fix', ['echo', 'fixing: {{nodes.review.outputs.text}}']),
      n('end', 'end'),
    ],
    edges: [
      { id: 'a', source: 'start', target: 'review' },
      { id: 'g', source: 'review', target: 'ship', sourceHandle: 'good' },
      { id: 'b', source: 'review', target: 'fix', sourceHandle: 'bad' },
      { id: 'c', source: 'ship', target: 'end' },
      { id: 'd', source: 'fix', target: 'end' },
    ],
  };
}

test('review node follows the bad exit and skips the good branch', async () => {
  const run = await runWorkflow(reviewFlow('Missing tests.\nVERDICT: BAD'), { runId: 'rv1' });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.review.outputs!.verdict, 'bad');
  assert.equal(run.nodes.ship.status, 'skipped');
  assert.equal(run.nodes.fix.status, 'succeeded');
  assert.match(run.nodes.fix.outputs!.text, /fixing: Missing tests/);
  assert.equal(run.nodes.end.status, 'succeeded', 'join runs when any branch reaches it');
  assert.match(String(run.nodes.review.inputs!.prompt), /VERDICT: GOOD/, 'verdict instruction appended');
});

test('review node follows the good exit', async () => {
  const run = await runWorkflow(reviewFlow('Looks right. **VERDICT: GOOD**'), { runId: 'rv2' });
  assert.deepEqual([run.nodes.ship.status, run.nodes.fix.status], ['succeeded', 'skipped']);
});

test('review without a verdict fails the run', async () => {
  const run = await runWorkflow(reviewFlow('no opinion'), { runId: 'rv3' });
  assert.equal(run.status, 'failed');
  assert.match(run.nodes.review.error!, /did not end with/);
});

test('review validation: both exits required, handles only on review edges', () => {
  const doc = reviewFlow('x');
  doc.edges = doc.edges.filter((e) => e.id !== 'b');
  doc.edges.push({ id: 'z', source: 'start', target: 'fix', sourceHandle: 'good' });
  const msgs = validate(doc).issues.map((i) => i.message).join('\n');
  assert.match(msgs, /no bad exit connected/);
  assert.match(msgs, /"start" has no "good" exit/);
  assert.deepEqual(validate(reviewFlow('x')).issues, []);
});

/** review loops back to itself on bad; its prompt reads its own previous pass. */
test('a looped node reading itself gets its previous pass, or empty text on the first pass', async () => {
  const doc = {
    schemaVersion: 1, id: 'sv', name: 'self-loop',
    nodes: [
      { id: 'start', type: 'start', position: at, config: {} },
      { id: 'review', type: 'review', position: at, config: { provider: 'custom', command: process.execPath, args: [FAKE, 'seq', path.join(tmp(), 'n'), 'VERDICT: BAD', 'VERDICT: GOOD'], prompt: 'PREV:[{{nodes.review.output}}]' } },
      script('ship', ['echo', 'done']),
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'a', source: 'start', target: 'review' },
      { id: 'back', source: 'review', target: 'review', sourceHandle: 'bad', loop: { maxCycles: 3, onExhausted: 'fail' } },
      { id: 'g', source: 'review', target: 'ship', sourceHandle: 'good' },
      { id: 'z', source: 'ship', target: 'end' },
    ],
  };
  const run = await runWorkflow(doc, { runId: 'selfloop' });
  assert.equal(run.status, 'succeeded', run.error ?? run.nodes.review?.error ?? '');
  assert.equal(run.nodes.review.exit, 'good');
  const [round1] = run.nodes.review.history!;
  assert.equal(round1.status, 'succeeded');
  assert.match(String(round1.inputs!.prompt), /^PREV:\[\]/m, 'first pass has no previous output to read');
  assert.match(String(run.nodes.review.inputs!.prompt), /^PREV:\[call 1\nVERDICT: BAD\]/, 'second pass reads the first pass output');
  assert.equal(run.nodes.ship.outputs!.text, 'done');
});

test('parseVerdict takes the last verdict and tolerates formatting', () => {
  assert.equal(parseVerdict('say "VERDICT: GOOD" or "VERDICT: BAD"\n...\nVERDICT: bad'), 'bad');
  assert.equal(parseVerdict('**VERDICT:** GOOD'), 'good');
  assert.equal(parseVerdict('verdict pending'), undefined);
});

test('output template shapes the reply the next step receives', async () => {
  const doc = chain([
    { id: 'a', type: 'agent', position: at, config: { ...ECHO, prompt: 'hi', output: 'WRAPPED: {{output}}\nTask: {{start}}' } },
    script('next', ['echo', 'got: {{nodes.a.outputs.text}}']),
  ]);
  (doc.nodes[0].config as any).text = 'write docs';
  const run = await runWorkflow(doc, { runId: 'out1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.a.outputs!.text, 'WRAPPED: hi\nTask: write docs');
  assert.equal(run.nodes.next.outputs!.text, 'got: WRAPPED: hi\nTask: write docs');
});

test('output template keeps review routing and reaches the branches', async () => {
  const flow = (says: string) => {
    const doc = reviewFlow(says);
    (doc.nodes[1].config as any).output = '## Review\n{{output}}';
    return doc;
  };
  const bad = await runWorkflow(flow('Missing tests.\nVERDICT: BAD'), { runId: 'out2' });
  assert.equal(bad.status, 'succeeded', bad.error ?? '');
  assert.equal(bad.nodes.review.outputs!.verdict, 'bad');
  assert.equal(bad.nodes.review.outputs!.text, '## Review\nMissing tests.\nVERDICT: BAD');
  assert.match(bad.nodes.fix.outputs!.text, /fixing: ## Review\nMissing tests/);
  assert.equal(bad.nodes.ship.status, 'skipped');
  const good = await runWorkflow(flow('Looks right. **VERDICT: GOOD**'), { runId: 'out3' });
  assert.deepEqual([good.nodes.review.outputs!.verdict, good.nodes.ship.status, good.nodes.fix.status], ['good', 'succeeded', 'skipped']);
});

test('output template references validate like prompt references', () => {
  const doc = chain([{ id: 'a', type: 'agent', position: at, config: { ...ECHO, prompt: 'p', output: '{{output}}\nTask: {{start}}' } }]);
  assert.deepEqual(validate(doc).issues, []);
  (doc.nodes[1].config as any).output = '{{nope}}';
  assert.match(validate(doc).issues.map((i) => i.message).join(), /unknown reference/);
});

test('custom provider supplies executable, arg template, model and env; node overrides win', async () => {
  const providers = [{ id: 'fake', name: 'Fake agent', kind: 'custom' as const, command: process.execPath, args: [FAKE, 'echo', 'model={{model}} said {{prompt}}'], models: ['m1'], efforts: [], env: { ORC_X: '1' }, builtin: false }];
  const agent = (config: any) => ({ id: 'a', type: 'agent', position: at, config: { provider: 'fake', prompt: 'hi', ...config } });
  const r1 = await runWorkflow(chain([agent({})]), { runId: 'p1', providers });
  assert.equal(r1.nodes.a.outputs!.text, 'model=m1 said hi');
  assert.deepEqual(r1.nodes.a.inputs!.providerEnv, ['ORC_X']);
  const r2 = await runWorkflow(chain([agent({ model: 'm2' })]), { runId: 'p2', providers });
  assert.equal(r2.nodes.a.outputs!.text, 'model=m2 said hi');
});

test('built-in kinds prepend provider args and use provider defaults', () => {
  const def = { id: 'opus', name: 'Claude Opus', kind: 'claude' as const, models: ['opus'], efforts: [], defaultPermissionMode: 'plan', args: ['--max-turns', '5'], env: {}, builtin: false };
  const r = resolveProvider({ provider: 'opus', prompt: '', args: ['--verbose'], retries: 0, permissionMode: 'acceptEdits' }, [def]);
  assert.deepEqual([r.command, r.model, r.permissionMode, r.args], ['claude', 'opus', 'acceptEdits', ['--max-turns', '5', '--verbose']]);
});

test('unknown provider is a validation error on the node', () => {
  const doc = chain([{ id: 'a', type: 'agent', position: at, config: { provider: 'nope', prompt: 'x' } }]);
  const is = validate(doc).issues;
  assert.equal(is[0].nodeId, 'a');
  assert.match(is[0].message, /unknown provider "nope"/);
});

test('provider store saves built-in edits and custom providers', () => {
  const s = createStore(tmp());
  assert.deepEqual(s.getProviders().map((p) => p.id), ['claude', 'codex', 'pi', 'omp', 'custom']);
  s.saveProviders([...s.getProviders().filter(p => p.id !== 'claude'), { id: 'claude', name: 'Claude', kind: 'codex', command: '/opt/claude', args: [], env: {} }, { id: 'aider', name: 'Aider', kind: 'custom', command: 'aider', args: ['--message', '{{prompt}}'], env: {} }]);
  const ps = s.getProviders();
  assert.deepEqual(ps.map((p) => p.id), ['claude', 'codex', 'pi', 'omp', 'custom', 'aider']);
  assert.equal(ps[0].kind, 'claude', 'built-in kind cannot be changed');
  assert.equal(ps[0].command, '/opt/claude');
  assert.equal(ps[5].builtin, false);
  assert.throws(() => s.saveProviders([{ id: 'x', name: 'a', kind: 'pi' }, { id: 'x', name: 'b', kind: 'pi' }]), /unique/);
});

/** start → impl → review; review.bad loops back to impl; review.good → end. */
function loopFlow(verdicts: string[], loop: any) {
  const counter = path.join(tmp(), 'n');
  const fake = (id: string, type: string, outs: string[]) => ({ id, type, position: at, config: { provider: 'custom', command: process.execPath, args: [FAKE, 'seq', counter, ...outs], prompt: `${id} please` } });
  // calls alternate impl, review, impl, review…: impl prints nothing extra, review prints the scripted verdict
  const outs = verdicts.flatMap((v) => ['', v]);
  return {
    schemaVersion: 1, id: 'lp', name: 'loop',
    nodes: [{ id: 'start', type: 'start', position: at }, fake('impl', 'agent', outs), fake('review', 'review', outs), { id: 'end', type: 'end', position: at }],
    edges: [
      { id: 'a', source: 'start', target: 'impl' },
      { id: 'b', source: 'impl', target: 'review' },
      { id: 'fix', source: 'review', target: 'impl', sourceHandle: 'bad', loop },
      { id: 'ok', source: 'review', target: 'end', sourceHandle: 'good' },
    ],
  };
}

test('loop re-runs the target with feedback until the reviewer passes', async () => {
  const events: RunEvent[] = [];
  const run = await runWorkflow(loopFlow(['VERDICT: BAD', 'VERDICT: BAD', 'VERDICT: GOOD'], { maxCycles: 3 }), { runId: 'l1', onEvent: (e) => events.push(e) });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.impl.history!.length, 2, 'two earlier iterations kept');
  assert.match(String(run.nodes.impl.inputs!.prompt), /Feedback from review \(round 2\)[\s\S]*VERDICT: BAD/);
  assert.doesNotMatch(String(run.nodes.impl.history![0].inputs!.prompt), /Feedback/, 'first pass has no feedback');
  assert.equal(run.nodes.end.status, 'succeeded');
  assert.deepEqual(events.filter((e) => e.type === 'loop').map((e) => e.type === 'loop' && e.cycle), [1, 2]);
});

test('exhausted loop fails the run by default', async () => {
  const run = await runWorkflow(loopFlow(['VERDICT: BAD', 'VERDICT: BAD', 'VERDICT: BAD'], { maxCycles: 2 }), { runId: 'l2' });
  assert.equal(run.status, 'failed');
  assert.match(run.nodes.review.error!, /exhausted after 2/);
  assert.equal(run.nodes.end.status, 'skipped');
});

test('exhausted loop with onExhausted=continue takes the other exit', async () => {
  const run = await runWorkflow(loopFlow(['VERDICT: BAD', 'VERDICT: BAD'], { maxCycles: 1, onExhausted: 'continue' }), { runId: 'l3' });
  assert.equal(run.status, 'succeeded');
  assert.deepEqual([run.nodes.review.outputs!.verdict, run.nodes.review.exit, run.nodes.end.status], ['bad', 'good', 'succeeded']);
});

/** loopFlow plus a Give up node on the reviewer's exhausted exit. */
function exhaustedFlow(verdicts: string[], loop: any) {
  const doc: any = loopFlow(verdicts, loop);
  doc.nodes.push({ id: 'giveup', type: 'text', position: at, config: { template: 'gave up' } });
  doc.edges.push({ id: 'ex', source: 'review', target: 'giveup', sourceHandle: 'exhausted' }, { id: 'gd', source: 'giveup', target: 'end' });
  return doc;
}

test('exhausted loop with onExhausted=exit leaves through the exhausted exit', async () => {
  const run = await runWorkflow(exhaustedFlow(['VERDICT: BAD', 'VERDICT: BAD'], { maxCycles: 1, onExhausted: 'exit' }), { runId: 'l4' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual([run.nodes.review.outputs!.verdict, run.nodes.review.exit, run.nodes.giveup.status, run.nodes.end.status], ['bad', 'exhausted', 'succeeded', 'succeeded']);
  assert.deepEqual(run.edgeCounts, { a: 1, b: 2, fix: 1, ex: 1, gd: 1 });
});

test('after maxCycles loop-backs the next decision takes the exhausted exit', async () => {
  // maxCycles 3: the review decides four times; the fourth BAD hands over instead of failing.
  const run = await runWorkflow(exhaustedFlow(['VERDICT: BAD', 'VERDICT: BAD', 'VERDICT: BAD', 'VERDICT: BAD'], { maxCycles: 3, onExhausted: 'exit' }), { runId: 'l5' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.review.history!.length, 3);
  assert.deepEqual([run.nodes.review.exit, run.nodes.giveup.status, run.nodes.end.status], ['exhausted', 'succeeded', 'succeeded']);
});

test('a running node records its resolved inputs before it finishes', async () => {
  const seen: NodeRun[] = [];
  const run = await runWorkflow(chain([{ id: 'impl', type: 'agent', position: at, config: { ...ECHO, prompt: 'implement the task' } }]),
    { runId: 'live-inputs', onUpdate: (r) => seen.push(structuredClone(r.nodes.impl)) });
  assert.equal(run.status, 'succeeded');
  assert.ok(seen.some((n) => n.status === 'running' && n.inputs?.prompt === 'implement the task'), 'the running state carries the resolved prompt');
});

test('chained loop with onExhausted=exit hands the review over to its exhausted exit', async () => {
  // fixerFlow's loop lives on fixer → review, so only the engine knows the reviewer makes the call.
  const doc: any = fixerFlow(['', 'VERDICT: BAD', '', 'VERDICT: BAD'], { maxCycles: 1, onExhausted: 'exit' });
  doc.nodes.push({ id: 'giveup', type: 'text', position: at, config: { template: 'gave up' } });
  doc.edges.push({ id: 'ex', source: 'review', target: 'giveup', sourceHandle: 'exhausted' }, { id: 'gd', source: 'giveup', target: 'end' });
  const run = await runWorkflow(doc, { runId: 'fx3' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual([run.nodes.review.exit, run.nodes.fixer.history!.length, run.nodes.giveup.status], ['exhausted', 1, 'succeeded']);
});

test('chained loop with onExhausted=exit fails at the reviewer when its exhausted exit is unconnected', async () => {
  const run = await runWorkflow(fixerFlow(['', 'VERDICT: BAD', '', 'VERDICT: BAD'], { maxCycles: 1, onExhausted: 'exit' }), { runId: 'fx4' });
  assert.equal(run.status, 'failed');
  assert.match(run.nodes.review.error!, /exhausted after 1 round\(s\); connect the "exhausted" exit of "review"/);
});

test('validation: the exhausted exit belongs to routing nodes and cannot loop back', () => {
  const noRoute = exhaustedFlow([], { maxCycles: 1, onExhausted: 'exit' });
  noRoute.edges.push({ id: 'bad-ex', source: 'impl', target: 'giveup', sourceHandle: 'exhausted' });
  assert.match(validate(noRoute).issues.map((i) => i.message).join(), /"impl" has no exhausted exit/);
  const loopBack = exhaustedFlow([], { maxCycles: 1, onExhausted: 'exit' });
  loopBack.edges.push({ id: 'loop-ex', source: 'review', target: 'impl', sourceHandle: 'exhausted', loop: { maxCycles: 1 } });
  assert.match(validate(loopBack).issues.map((i) => i.message).join(), /exhausted exit can't loop back/);
  const unconnected = loopFlow([], { maxCycles: 1, onExhausted: 'exit' });
  assert.match(validate(unconnected).issues.map((i) => i.message).join(), /takes its exhausted exit when this loop runs out/);
  assert.deepEqual(validate(exhaustedFlow([], { maxCycles: 1, onExhausted: 'exit' })).issues, []);
  assert.deepEqual(validate(exhaustedFlow([], { maxCycles: 21, onExhausted: 'exit' })).issues, []);
});

test('validation: back edges must be loops from a Review exit going to an earlier node', () => {
  const plain = loopFlow([], { maxCycles: 1 });
  delete (plain.edges[2] as any).loop;
  assert.match(validate(plain).issues.map((i) => i.message).join(), /cycle/);
  const forwardLoop = loopFlow([], { maxCycles: 1 });
  forwardLoop.edges[3] = { ...forwardLoop.edges[3], loop: { maxCycles: 1 } } as any; // good → end as a "loop"
  assert.match(validate(forwardLoop).issues.map((i) => i.message).join(), /earlier node/);
  assert.deepEqual(validate(loopFlow([], { maxCycles: 2 })).issues, []);
});

test('imports the wires-format export and runs it with loops', async () => {
  const src = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/wires-default.json'), 'utf8'));
  assert.equal(isWiresFormat(src), true);
  const doc = importWiresFormat(src, 'imp');
  assert.deepEqual(validate(doc).issues, []);
  const counter = path.join(tmp(), 'n');
  // calls: clarify, plan, refine(GOOD), impl, review(BAD) → impl, review(GOOD) (Start passes its text without a call)
  const providers = [{ id: 'claude', name: 'fake', kind: 'custom' as const, command: process.execPath, args: [FAKE, 'seq', counter, '', '', 'VERDICT: GOOD', '', 'VERDICT: BAD', '', 'VERDICT: GOOD'], models: [], efforts: [], env: {}, builtin: true }];
  const run = await runWorkflow(doc, { runId: 'imp1', providers });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.n_impl.history!.length, 1);
  assert.match(String(run.nodes.n_plan.inputs!.prompt), /## Answers\ncall 1/, 'clarify output wired into planner');
  assert.match(String(run.nodes.n_impl.inputs!.prompt), /Feedback from Reviewer/);
});

/** start → impl → review; review.bad → fixer; fixer ↺ review; review.good → end. Calls alternate per script. */
function fixerFlow(outs: string[], loop: any) {
  const counter = path.join(tmp(), 'n');
  const fake = (id: string, type: string) => ({ id, type, position: at, config: { provider: 'custom', command: process.execPath, args: [FAKE, 'seq', counter, ...outs], prompt: `${id} please` } });
  return {
    schemaVersion: 1, id: 'fx', name: 'fixer',
    nodes: [{ id: 'start', type: 'start', position: at }, fake('impl', 'agent'), fake('review', 'review'), fake('fixer', 'agent'), { id: 'end', type: 'end', position: at }],
    edges: [
      { id: 'a', source: 'start', target: 'impl' },
      { id: 'b', source: 'impl', target: 'review' },
      { id: 'bad', source: 'review', target: 'fixer', sourceHandle: 'bad' },
      { id: 'back', source: 'fixer', target: 'review', loop },
      { id: 'ok', source: 'review', target: 'end', sourceHandle: 'good' },
    ],
  };
}

test('fixer loops back into the reviewer; line counts record each pass', async () => {
  // calls: impl, review BAD, fixer, review BAD, fixer, review GOOD
  const run = await runWorkflow(fixerFlow(['', 'VERDICT: BAD', '', 'VERDICT: BAD', '', 'VERDICT: GOOD'], { maxCycles: 3 }), { runId: 'fx1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.fixer.history!.length, 2, 'fixer ran twice');
  assert.equal(run.nodes.fixer.status, 'skipped', 'not needed on the final pass');
  assert.match(String(run.nodes.review.inputs!.prompt), /Feedback from fixer \(round 2\)/);
  assert.deepEqual(run.edgeCounts, { a: 1, b: 1, bad: 2, back: 2, ok: 1 });
});

test('exhausted fixer loop stops at the reviewer without an extra fixer round', async () => {
  // calls: impl, review BAD, fixer, review BAD (budget of 1 spent)
  const run = await runWorkflow(fixerFlow(['', 'VERDICT: BAD', '', 'VERDICT: BAD'], { maxCycles: 1 }), { runId: 'fx2' });
  assert.equal(run.status, 'failed');
  assert.match(run.nodes.review.error!, /exhausted after 1 round/);
  assert.equal(run.nodes.fixer.history!.length, 1);
  assert.equal(run.nodes.fixer.status, 'skipped', 'fixer did not run a wasted second time');
});

test('validation: a loop needs a Review inside it; a looping node has no other exits', () => {
  assert.deepEqual(validate(fixerFlow([], { maxCycles: 2 })).issues, []);
  const noReview = chain([script('a', ['echo', 'x']), script('b', ['echo', 'y'])]);
  noReview.edges.push({ id: 'back', source: 'b', target: 'a', loop: { maxCycles: 2 } } as any);
  assert.match(validate(noReview).issues.map((i) => i.message).join(), /must pass through a Review/);
  const extra = fixerFlow([], { maxCycles: 2 });
  extra.edges.push({ id: 'x', source: 'fixer', target: 'end' } as any);
  assert.match(validate(extra).issues.map((i) => i.message).join(), /can't have other outgoing/);
});

test('library: built-ins always present, overrides and custom entries saved, invalid configs rejected', () => {
  const s = createStore(tmp());
  const lib = s.getLibrary();
  assert.ok(lib.some((e) => e.id === 'reviewer' && e.type === 'review' && e.builtin));
  const custom = { id: 'docs', name: 'Doc writer', type: 'agent', icon: '📝', color: 'pink', config: { provider: 'claude', prompt: 'Document {{input}}' } };
  const saved = s.saveLibrary([{ ...lib.find((e) => e.id === 'reviewer')!, name: 'Strict reviewer', type: 'agent' }, custom]);
  assert.equal(saved.find((e) => e.id === 'reviewer')!.name, 'Strict reviewer');
  assert.equal(saved.find((e) => e.id === 'reviewer')!.type, 'review', 'built-in type is fixed');
  assert.equal(s.getLibrary().at(-1)!.id, 'docs');
  assert.throws(() => s.saveLibrary([{ ...custom, config: { provider: 'claude' } }]), /prompt/);
  assert.throws(() => s.saveLibrary([{ ...custom, color: 'neon' }]));
});

test('{{start}} and {{input}}: previous output, joins labelled, legacy {{inputs.task}} still works', async () => {
  const doc: any = chain([script('a', ['echo', 'A for {{start}}']), script('b', ['echo', 'got {{input}} / {{inputs.task}}'])]);
  doc.nodes[0].config = { ...ECHO, text: 'the task' };
  const r = await runWorkflow(doc, { runId: 's1' });
  assert.equal(r.nodes.b.outputs!.text, 'got A for the task / the task');
  // join: start → a, start → b2, a → j, b2 → j
  const j: any = chain([script('a', ['echo', 'one']), script('j', ['echo', '{{input}}'])]);
  j.nodes.splice(2, 0, script('b2', ['echo', 'two']));
  j.edges.push({ id: 'x1', source: 'start', target: 'b2' }, { id: 'x2', source: 'b2', target: 'j' });
  const r2 = await runWorkflow(j, { runId: 's2' });
  assert.match(r2.nodes.j.outputs!.text, /## From a\n\none[\s\S]*## From b2\n\ntwo/);
});

test('every built-in library node is valid and the old inputs-only start migrates', () => {
  for (const e of BUILTIN_LIBRARY) assert.ok(LibraryEntry.safeParse(e).success, e.id);
  const legacy: any = chain([script('a', ['echo', '{{start}}'])]);
  legacy.nodes[0].config = { inputs: { task: 'auth' } };
  const old = validate(legacy);
  assert.deepEqual(old.issues, []);
  assert.equal((old.doc!.nodes[0].config as any).text, 'auth', 'inputs.task becomes the start text');
});

test('agents without a provider use the Start node provider; their own choice wins', async () => {
  const providers = [
    { id: 'fakeA', name: 'A', kind: 'custom' as const, command: process.execPath, args: [FAKE, 'echo', 'from A'], models: [], efforts: [], env: {}, builtin: false },
    { id: 'fakeB', name: 'B', kind: 'custom' as const, command: process.execPath, args: [FAKE, 'echo', 'from B'], models: [], efforts: [], env: {}, builtin: false },
  ];
  const doc: any = chain([
    { id: 'x', type: 'agent', position: at, config: { prompt: 'p' } },
    { id: 'y', type: 'agent', position: at, config: { prompt: 'p', provider: 'fakeB' } },
  ]);
  doc.nodes[0].config = { text: 't', provider: 'fakeA' };
  const r = await runWorkflow(doc, { runId: 'sp1', providers });
  assert.deepEqual([r.nodes.x.outputs!.text, r.nodes.y.outputs!.text], ['from A', 'from B']);
  doc.nodes[0].config.provider = 'gone';
  assert.match(validate(doc, providers).issues.map((i) => i.message).join(), /Start: unknown provider "gone"/);
});

test('prefix and suffix prompts wrap the main prompt and support variables', async () => {
  const doc: any = chain([{ id: 'a', type: 'agent', position: at, config: { provider: 'custom', command: process.execPath, args: [FAKE, 'stdin'], promptPrefix: 'RULES for {{start}}', prompt: 'MAIN', promptSuffix: 'END' } }]);
  doc.nodes[0].config = { ...ECHO, text: 'the task' };
  const r = await runWorkflow(doc, { runId: 'px1' });
  assert.equal(r.nodes.a.outputs!.text, 'RULES for the task\n\nMAIN\n\nEND');
  doc.nodes[1].config.prompt = '';
  assert.deepEqual(validate(doc).issues, [], 'a prefix alone is enough');
});

test('start prefix and suffix wrap the task in {{start}} and the start output', async () => {
  const doc: any = chain([script('a', ['echo', '[{{start}}]'])]);
  doc.nodes[0].config = { ...ECHO, promptPrefix: 'Context: repo X', text: 'add login', promptSuffix: 'Keep it small' };
  const r = await runWorkflow(doc, { runId: 'sx1' });
  assert.equal(r.nodes.a.outputs!.text, '[Context: repo X\n\nadd login\n\nKeep it small]');
  assert.equal(r.nodes.start.outputs!.text, 'Context: repo X\n\nadd login\n\nKeep it small');
});

test('providers: models list (first = default), reasoning levels per CLI, legacy defaultModel migrates', () => {
  const p = ProviderDef.parse({ id: 'c', name: 'C', kind: 'codex', defaultModel: 'old' });
  assert.deepEqual([p.models, p.efforts.at(-1)], [['old'], 'ultra']);
  const base = { name: 'x', env: {}, builtin: false, efforts: [] as string[] };
  const r = (kind: any, cfg: any, models: string[] = []) => resolveProvider({ provider: 'p', prompt: '', args: [], retries: 0, ...cfg }, [{ id: 'p', kind, models, args: kind === 'custom' ? ['--m', '{{model}}', '--e', '{{effort}}', '{{prompt}}'] : [], ...base }]);
  assert.equal(r('claude', {}, ['opus', 'sonnet']).model, 'opus');
  assert.equal(r('claude', { model: 'sonnet' }, ['opus', 'sonnet']).model, 'sonnet');
  assert.deepEqual(adapters.claude.build(r('claude', { effort: 'high' }), 'P').args.slice(-2), ['--effort', 'high']);
  assert.ok(adapters.codex.build(r('codex', { effort: 'xhigh' }), 'P').args.includes('model_reasoning_effort="xhigh"'));
  assert.deepEqual(adapters.pi.build(r('pi', { effort: 'low' }), 'P').args.slice(-3), ['--thinking', 'low', 'P']);
  assert.deepEqual(adapters.omp.build(r('omp', { effort: 'low' }), 'P').args.slice(-3), ['--thinking', 'low', 'P']);
  assert.deepEqual(adapters.custom.build(r('custom', { effort: 'max' }, ['m1']), 'P').args, ['--m', 'm1', '--e', 'max', 'P']);
  assert.ok(!adapters.claude.build(r('claude', {}), 'P').args.includes('--effort'), 'no effort = CLI default');
});

test('{{ask}} / {{ask:Title}}: one input per tag, repeated titles are numbered', () => {
  const doc: any = { nodes: [
    { type: 'start', config: { text: 'Story: {{ ask : Story }}', promptSuffix: '{{ask}}' } },
    { type: 'agent', config: { prompt: 'Check {{ask:Story}} and $& {{ask:Repo}}' } },
    { type: 'agent', config: { prompt: 'do', output: '{{ask:Note}}' } },
    { type: 'script', config: { args: ['{{ask:Ignored}}'] } },
  ] };
  assert.deepEqual(findAsks(doc), ['Story', 'Input', 'Story (2)', 'Repo', 'Note']);
  const filled = fillAsks(doc, { Story: 'AC-1 $1', Input: 'x', 'Story (2)': 'AC-2 $2' });
  assert.equal(filled.nodes[0].config.text, 'Story: AC-1 $1');
  assert.equal(filled.nodes[1].config.prompt, 'Check AC-2 $2 and $& ', 'no $-pattern surprises; missing answer = empty');
  assert.equal(doc.nodes[0].config.text, 'Story: {{ ask : Story }}', 'original untouched');
});

test('{{ask[name]:Title}} saves a run variable and keeps as in the title literal', async () => {
  const doc: any = chain([script('a', ['echo', 'title={{vars.brief}}'])]);
  doc.nodes[0].config = { text: '{{ask[brief]:Confirm as before}}' };
  assert.deepEqual(findAsks(doc), ['Confirm as before']);
  const filled = fillAsks(doc, { 'Confirm as before': 'yes' });
  assert.equal(filled.nodes[0].config.text, 'yes');
  assert.deepEqual(filled.runVars, { brief: 'yes' });
  const run = await runWorkflow(filled, { runId: 'ask-vars' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.a.outputs!.text, 'title=yes');
});

test('{{ask[name]}} uses the default title and duplicate variable names are rejected', () => {
  const doc: any = { nodes: [
    { type: 'start', config: { text: '{{ask[first]}}' } },
    { type: 'agent', config: { prompt: '{{ask[first]:Second}}' } },
  ] };
  assert.deepEqual(findAsks(doc), ['Input', 'Second']);
  assert.throws(() => fillAsks(doc, { Input: 'one', Second: 'two' }), /Ask variable "first"/);
});

test('validation rejects an unknown run variable once runVars exists', () => {
  const doc: any = chain([script('a', ['echo', '{{vars.known}}'])]);
  doc.runVars = { known: 'value' };
  assert.equal(validate(doc).issues.length, 0);
  doc.nodes[1].config.args[2] = '{{vars.missing}}';
  assert.match(validate(doc).issues.map((i) => i.message).join(), /unknown variable \{\{vars\.missing\}\}/);
});

test('Start passes its task text on: no AI call, its text is {{start}}; no {{input}} inside Start', async () => {
  const doc: any = chain([script('a', ['echo', 'got {{start}}'])]);
  doc.nodes[0].config = { text: 'rewrite {{ask:Task}}' };
  const r = await runWorkflow(fillAsks(doc, { Task: 'x' }), { runId: 'st1' });
  assert.equal(r.nodes.start.outputs!.text, 'rewrite x');
  assert.equal(r.nodes.a.outputs!.text, 'got rewrite x');
  assert.equal(Object.keys(r.nodes.start.inputs!).length, 0, 'no command ran on Start');
  doc.nodes[0].config = { text: '' };
  const r2 = await runWorkflow(doc, { runId: 'st2' });
  assert.equal(r2.nodes.a.outputs!.text, 'got');
  doc.nodes[0].config = { text: 'use {{input}}' };
  assert.match(validate(doc).issues.map((i) => i.message).join(), /Start has no input/);
});

test('claude runs without the user hooks unless the provider opts in', () => {
  const def = (useHooks?: boolean) => [{ id: 'claude', name: 'C', kind: 'claude' as const, models: [], efforts: [], args: [], env: {}, builtin: true, useHooks }];
  const args = (u?: boolean) => adapters.claude.build(resolveProvider({ provider: 'claude', prompt: '', args: [], retries: 0 }, def(u)), 'P').args;
  assert.ok(args().join(' ').includes('--settings {"disableAllHooks":true}'));
  assert.ok(!args(true).includes('--settings'));
});
