import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blockingIssues, coveredIds, modeDirective, normalizeSeverity, parseVerdict, requirementIds, runWorkflow, uncoveredIds } from '../src/core/engine.ts';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import { validate, render } from '../src/core/graph.ts';
import { adapters, resolveProvider, usesSessions } from '../src/core/adapters.ts';
import { createStore } from '../src/core/store.ts';
import { importWiresFormat, isWiresFormat } from '../src/core/import.ts';
import { assertAnswerKinds, fillAsks, findAskDefinitions, findAsks, keptAnswersForKinds } from '../src/core/asks.ts';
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

test('validation accepts a chained loop whose back-edges are themselves loops', () => {
  // tests fail ↺ fixer ↺ tests: neither loop target is a forward-DAG ancestor of its source,
  // but each target reaches its source through the other loop, so both are genuine back-edges.
  const doc = chain([
    { id: 'tests', type: 'code', position: at, config: { language: 'bash', code: 'exit 0', branch: true } },
    script('fixer', ['echo', 'fixed']),
    { id: 'review', type: 'review', position: at, config: { ...ECHO, prompt: 'review' } },
  ]);
  doc.edges = [
    { id: 'e0', source: 'start', target: 'tests' },
    { id: 'e1', source: 'tests', target: 'review', sourceHandle: 'pass' },
    { id: 'e2', source: 'tests', target: 'fixer', sourceHandle: 'fail', loop: { maxCycles: 3, onExhausted: 'fail' } },
    { id: 'e3', source: 'fixer', target: 'tests', loop: { maxCycles: 3, onExhausted: 'fail' } },
    { id: 'e4', source: 'review', target: 'end', sourceHandle: 'good' },
    { id: 'e5', source: 'review', target: 'fixer', sourceHandle: 'bad' },
  ];
  assert.deepEqual(validate(doc).issues, []);
});

// Live smoke run 2026-12-23 template-refactor·alternate: the test guard looped back to fix-test,
// but its only forward incoming edge (tests:fail) was stale after tests passed, so the scheduler
// branch-skipped the loop target; checks/test-guard re-ran until the loop exhausted.
test('a loop rewind runs its target even when only a stale forward fail edge enters it', async () => {
  const dir = tmp();
  const doc: any = {
    schemaVersion: 1, id: 'rewind-target', name: 'rewind-target', cwd: dir,
    nodes: [
      { id: 'start', type: 'start', position: at, config: {} },
      { id: 'tests', type: 'code', position: at, config: { language: 'bash', branch: true, code: 'exit 0' } },
      script('fix', ['echo', 'fixed']),
      { id: 'check', type: 'code', position: at, config: { language: 'bash', branch: true, code: 'n=$(cat .count 2>/dev/null || echo 0); echo $((n+1)) > .count; [ "$n" -ge 1 ]' } },
      { id: 'end', type: 'end', position: at, config: {} },
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'tests' },
      { id: 'e1', source: 'tests', sourceHandle: 'fail', target: 'fix' },
      { id: 'e2', source: 'tests', sourceHandle: 'pass', target: 'check' },
      { id: 'e3', source: 'fix', target: 'check' },
      { id: 'e4', source: 'check', sourceHandle: 'fail', target: 'fix', loop: { maxCycles: 3, onExhausted: 'fail' } },
      { id: 'e5', source: 'check', sourceHandle: 'pass', target: 'end' },
    ],
  };
  const run = await runWorkflow(doc, { runId: 'loop-target' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.fix.attempt, 1, 'the loop target ran after the rewind');
  assert.equal(fs.readFileSync(path.join(dir, '.count'), 'utf8').trim(), '2', 'the checker ran again after the fixer');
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
    (doc.nodes[2] as any).name = 'Second review';
    const messages = validate(doc).issues.map((i) => i.message).join();
    assert.match(messages, /must reference an existing node/, ref);
    assert.match(messages, /"Second review" uses \{\{nodes\./, ref);
  }
  // Unnamed nodes fall back to the id the canvas shows for them.
  const unnamed = chain([script('a', ['echo', 'x']), script('b', ['echo', '{{nodes.missing.output}}'])]);
  assert.match(validate(unnamed).issues.map((i) => i.message).join(), /"b" uses \{\{nodes\.missing\.output\}\}/);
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
  assert.deepEqual(adapters.opencode.parseLine('{"type":"step_start","sessionID":"ses_1","part":{"id":"prt_1","type":"step-start"}}'), { sessionId: 'ses_1' }, 'opencode: the first step binds the session');
  assert.deepEqual(adapters.opencode.parseLine('{"type":"text","sessionID":"ses_1","part":{"id":"prt_2","type":"text","text":"hi"}}'), { sessionId: 'ses_1', text: 'hi', final: 'hi' });
  assert.deepEqual(adapters.opencode.parseLine('{"type":"step_finish","sessionID":"ses_1","part":{"type":"step-finish","cost":0.02,"tokens":{"input":5,"output":6,"reasoning":1,"cache":{"read":2,"write":3}}}}'), { sessionId: 'ses_1', usage: { input: 5, output: 7, cacheRead: 2, cacheWrite: 3, costUsd: 0.02 } }, 'opencode: reasoning tokens count as output');
  assert.deepEqual(adapters.freehand.parseLine('{"type":"session","schema":1,"id":"ses-a","resumed":false}'), { sessionId: 'ses-a' }, 'freehand: the session event binds the conversation');
  assert.deepEqual(adapters.freehand.parseLine('{"type":"text","delta":"hi"}'), { text: 'hi' }, 'freehand: text deltas stream');
  assert.deepEqual(adapters.freehand.parseLine('{"type":"result","status":"done","summary":"done","session":"/s/ses-a","usage":{"input_tokens":5,"output_tokens":6,"cached_tokens":2,"cache_write_tokens":3,"cost_usd":0.02}}'), { final: 'done', usage: { input: 5, output: 6, cacheRead: 2, cacheWrite: 3, costUsd: 0.02 } }, 'freehand: the result carries the summary and totals');
  for (const a of Object.values(adapters)) a.parseLine('{"type":"result", broken'); // must not throw
  const inv = adapters.custom.build({ def: {} as any, kind: 'custom', command: 'x', args: ['--q', '{{prompt}}'], env: {}, execution: 'cli' }, 'hello');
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

test('a Hermes-style "no session found" resume error also falls back to a fresh session', async () => {
  const dir = tmp();
  try {
    const counter = path.join(dir, 'calls');
    const { doc, provider } = sessionFlow(counter);
    // The exact stderr Hermes v0.22.5 prints when --resume names a cleaned-up conversation.
    const run = await withEnv({ ORC_FAKE_VERDICTS: 'BAD,GOOD', ORC_FAKE_NEVER_RESUME: '1', ORC_FAKE_RESUME_ERROR: "Error: No session found matching 'abc'. Use 'hermes sessions list' to see available sessions." }, () =>
      runWorkflow(doc, { runId: 'sess3', providers: [...BUILTIN_PROVIDERS, provider] }));
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(fs.readFileSync(counter, 'utf8'), '3', 'fresh round, failed resume, fresh fallback');
    assert.match(commandOf(run.nodes.review), /--session-id/, 'the fallback starts a new conversation');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('session reuse needs a provider whose invocation carries {{sessionId}}', () => {
  const doc = chain([{ id: 'a', type: 'agent', position: at, config: { provider: 'custom', command: process.execPath, args: [FAKE, 'echo', 'x'], prompt: 'p', reuseSession: true } }]);
  assert.match(validate(doc).issues.map((issue) => issue.message).join(' '), /has no \{\{sessionId\}\}/);
});

test('every built-in agent provider can carry a session id', () => {
  for (const kind of ['claude', 'codex', 'pi', 'omp', 'hermes', 'opencode', 'freehand'] as const) {
    const def = BUILTIN_PROVIDERS.find((provider) => provider.kind === kind)!;
    assert.ok(usesSessions({ def, kind, command: def.command ?? '', args: def.args, env: {}, execution: 'cli' }), `${kind} declares {{sessionId}}`);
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
  // A crash can kill the app while a node is mid-wait (an approval, or a "Start again" pause) — recovery must clear it.
  const stale = { ...run, id: 'r9', status: 'running' as const, startedAt: new Date(Date.now() + 1000).toISOString(), nodes: Object.fromEntries(Object.entries(run.nodes).map(([id, n]) => [id, { ...n }])) };
  for (const n of Object.values(stale.nodes)) { n.status = 'running'; n.waiting = { message: 'waiting on a person', text: '', kind: 'approval' }; }
  s.saveRun(stale);
  s.recoverStaleRuns();
  assert.equal(s.getRun('r9').status, 'failed');
  for (const n of Object.values(s.getRun('r9').nodes)) {
    assert.equal(n.status, 'cancelled', 'a stale running node ends cancelled');
    assert.equal(n.waiting, undefined, 'a stale run keeps no waiting state');
  }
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
  assert.match(String(run.nodes.review.inputs!.prompt), /JSON block/, 'the routing prompt asks for the issue list');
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

test('reviewer missing-material reply is a blocking verdict, not a parse failure', async () => {
  // The reviewer missing-material gate forbids a verdict/JSON shape; the engine must still treat
  // that explicit stop as a structured blocking outcome instead of failing the node opaquely.
  const reply = 'There is no repository, no diff, and no material to review.';
  // Engaged but malformed replies are NOT missing material: negated findings must still fail parsing.
  for (const engaged of ['No diff issues found. The change looks correct.', 'no repository problems; tests pass', 'I found no diff-related defects in the change.']) {
    assert.equal(parseVerdict(engaged), undefined, engaged);
  }
  // "Missing" governing something the reply found wanting is a finding about the material, not
  // its absence: it must stay a parse failure, not become a synthetic missing-material verdict.
  for (const engaged of ['The diff is missing a test for the empty case.', 'The repository is missing documentation for the new flag.', 'Missing: the diff does not handle the empty case.', 'The material is missing a signature line.']) {
    assert.equal(parseVerdict(engaged), undefined, engaged);
  }
  assert.equal(parseVerdict('The diff was not provided, so there is nothing to review.')?.verdict, 'bad', 'other absence phrasings still count as missing material');
  assert.equal(parseVerdict('Diff missing.')?.verdict, 'bad', 'a bare "<material> missing." clause still counts as missing material');
  const v = parseVerdict(reply)!;
  assert.equal(v.verdict, 'bad');
  assert.equal(v.review!.issues[0].title, 'Missing review material');
  const run = await runWorkflow(reviewFlow(reply), { runId: 'rv3b' });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.review.outputs!.verdict, 'bad');
  assert.match(run.nodes.review.outputs!.review!, /Missing review material/);
  assert.equal(run.nodes.ship.status, 'skipped');
  assert.equal(run.nodes.fix.status, 'succeeded');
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
  assert.equal(parseVerdict('say "VERDICT: GOOD" or "VERDICT: BAD"\n...\nVERDICT: bad')?.verdict, 'bad');
  assert.equal(parseVerdict('**VERDICT:** GOOD')?.verdict, 'good');
  assert.equal(parseVerdict('verdict pending'), undefined);
  // Legacy charter ending: a bold prose verdict with no JSON/VERDICT line still routes (last one wins).
  assert.equal(parseVerdict('Findings reviewed.\n\n**Approve**\nMost important fix: none needed.')?.verdict, 'good');
  assert.equal(parseVerdict('Minor nits only.\n\n**Approve with changes**\nFix the naming nit.')?.verdict, 'good');
  assert.equal(parseVerdict('Blocking race found.\n\n**Request changes**\nFix the TOCTOU in store.ts.')?.verdict, 'bad');
  assert.equal(parseVerdict('**Request changes**\n...\n**Approve**')?.verdict, 'good');
  assert.equal(parseVerdict('Looks fine. Approve.'), undefined);
  // A bold phrase merely quoted or mentioned mid-sentence is not a verdict: the node must still fail loudly.
  assert.equal(parseVerdict('The spec says **Approve** if tests pass. No verdict given.'), undefined);
  assert.equal(parseVerdict('Input: please send **Request changes** if broken. My review: no issues found.'), undefined);
  assert.equal(parseVerdict('- **Request changes** if any critical issue exists\n- **Approve** otherwise\nFindings: none.'), undefined);
  // A genuine bold ending after a sentence still routes when a quoted mention precedes it.
  assert.equal(parseVerdict('The criteria say **Approve** when clean.\n\n**Request changes**\nFix the race.')?.verdict, 'bad');
  assert.equal(parseVerdict('All clean. **Approve**.')?.verdict, 'good');
  // A JSON issue list wins over a stray VERDICT line, and only critical/major issues block.
  const v = parseVerdict(`${reviewJson([{ severity: 'minor', title: 'nit' }])}\nVERDICT: BAD`)!;
  assert.deepEqual([v.verdict, blockingIssues(v.review!).length, v.review!.issues.length], ['good', 0, 1]);
  assert.equal(parseVerdict(reviewJson([{ severity: 'blocker', title: 'broken' }]))?.verdict, 'bad');
});

test('severity aliases normalize, and a missing or unknown severity blocks as major', () => {
  assert.equal(normalizeSeverity('HIGH'), 'major');
  assert.equal(normalizeSeverity('blocker'), 'critical');
  assert.equal(normalizeSeverity('p0'), 'critical');
  assert.equal(normalizeSeverity('nitpick'), 'minor');
  assert.equal(normalizeSeverity('optional'), 'suggestion');
  assert.equal(normalizeSeverity(undefined), 'major');
  assert.equal(normalizeSeverity('weird'), 'major');
});

/** A reviewer reply that ends with the contract's JSON block. */
function reviewJson(issues: unknown[], extra: Record<string, unknown> = {}): string {
  return `Review body.\n\n\`\`\`json\n${JSON.stringify({ issues, summary: 'checked', ...extra }, null, 2)}\n\`\`\``;
}

test('a critical JSON issue takes the bad exit and publishes the issue list', async () => {
  const run = await runWorkflow(reviewFlow(reviewJson([{ severity: 'critical', title: 'Missing tests', detail: 'no coverage', location: 'src/a.ts:3' }])), { runId: 'jv1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.review.outputs!.verdict, 'bad');
  assert.equal(JSON.parse(run.nodes.review.outputs!.review).issues[0].title, 'Missing tests');
  assert.match(run.nodes.review.outputs!.issues!, /^- \*\*critical\*\* Missing tests — no coverage \(src\/a.ts:3\)$/m);
  assert.deepEqual([run.nodes.ship.status, run.nodes.fix.status], ['skipped', 'succeeded']);
  assert.match(String(run.nodes.review.inputs!.prompt), /JSON block/, 'the routing prompt asks for the issue list');
});

test('minor and suggestion issues alone take the good exit and the run reaches End', async () => {
  const run = await runWorkflow(reviewFlow(reviewJson([{ severity: 'minor', title: 'naming' }, { severity: 'suggestion', title: 'docs' }, { severity: 'low', title: 'nit' }])), { runId: 'jv2' });
  assert.deepEqual([run.nodes.review.outputs!.verdict, run.nodes.ship.status, run.nodes.fix.status, run.nodes.end.status], ['good', 'succeeded', 'skipped', 'succeeded']);
  assert.equal(run.nodes.review.outputs!.issues, '', 'no blocking issues to hand downstream');
});

test('aliased and malformed severities block as major', async () => {
  for (const issue of [{ severity: 'HIGH', title: 'a' }, { severity: 'weird', title: 'b' }, { title: 'c' }]) {
    const run = await runWorkflow(reviewFlow(reviewJson([issue])), { runId: 'jv3' });
    assert.deepEqual([run.nodes.review.outputs!.verdict, run.nodes.fix.status], ['bad', 'succeeded'], JSON.stringify(issue));
  }
});

test('a VERDICT-only reply still routes and publishes no review JSON', async () => {
  const run = await runWorkflow(reviewFlow('Old reviewer.\nVERDICT: BAD'), { runId: 'jv4' });
  assert.deepEqual([run.nodes.review.outputs!.verdict, run.nodes.review.outputs!.review, run.nodes.review.outputs!.issues], ['bad', undefined, undefined]);
});

test('the last JSON block wins when the reply quotes the contract first', async () => {
  const quoted = '```json\n{ "issues": [] }\n```';
  const run = await runWorkflow(reviewFlow(`${quoted}\nThen the real review:\n${reviewJson([{ severity: 'major', title: 'Real issue' }])}`), { runId: 'jv5' });
  assert.deepEqual([run.nodes.review.outputs!.verdict, JSON.parse(run.nodes.review.outputs!.review).issues[0].title], ['bad', 'Real issue']);
});

test('a bad JSON review hands the fixer the issue list and the loop reaches End', async () => {
  const counter = path.join(tmp(), 'n');
  const doc: any = {
    schemaVersion: 1, id: 'jsonloop', name: 'jsonloop',
    nodes: [
      { id: 'start', type: 'start', position: at, config: {} },
      script('impl', ['echo', 'implemented']),
      { id: 'review', type: 'review', position: at, config: { provider: 'custom', command: process.execPath, args: [FAKE, 'seq', counter, reviewJson([{ severity: 'critical', title: 'Missing tests' }]), reviewJson([])], prompt: 'review {{input}}' } },
      { id: 'fixer', type: 'agent', position: at, config: { ...ECHO, prompt: 'Fix every critical and major issue.\n\nIssues:\n{{nodes.review.outputs.issues}}' } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'impl' },
      { id: 'e1', source: 'impl', target: 'review' },
      { id: 'e2', source: 'review', sourceHandle: 'bad', target: 'fixer' },
      { id: 'e3', source: 'fixer', target: 'review', loop: { maxCycles: 3, onExhausted: 'fail' } },
      { id: 'e4', source: 'review', sourceHandle: 'good', target: 'end' },
    ],
  };
  const run = await runWorkflow(doc, { runId: 'jsonloop' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual([run.nodes.review.history!.length, run.nodes.review.exit, run.nodes.end.status], [1, 'good', 'succeeded']);
  assert.match(String(run.nodes.fixer.history![0].inputs!.prompt), /- \*\*critical\*\* Missing tests/, 'the fixer read the bullets, not the raw JSON');
});

/** start → review (one or more roles) → (good: ship) / (bad: fix) → end. The fake CLI answers every role. */
function roleFlow(roles: unknown[], providerId = 'rolefake') {
  return {
    schemaVersion: 1, id: 'roles', name: 'roles',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'do the work' } },
      { id: 'review', type: 'review', position: at, config: { provider: providerId, prompt: 'review {{input}}', roles } },
      script('ship', ['echo', 'shipped']),
      script('fix', ['echo', 'fixing']),
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'a', source: 'start', target: 'review' },
      { id: 'g', source: 'review', sourceHandle: 'good', target: 'ship' },
      { id: 'b', source: 'review', sourceHandle: 'bad', target: 'fix' },
      { id: 'c', source: 'ship', target: 'end' },
      { id: 'd', source: 'fix', target: 'end' },
    ],
  } as any;
}
/** A custom provider whose reply is the same template for every role; {{model}} carries the role's model. */
const roleProvider = (reply: string) => [{ id: 'rolefake', name: 'Role fake', kind: 'custom' as const, command: process.execPath, args: [FAKE, 'echo', reply], models: [], efforts: [], env: {}, builtin: false }];

test('role review runs one reviewer per role and merges their findings with a role label', async () => {
  const doc = roleFlow([{ key: 'correctness', label: 'Correctness', model: 'corr' }, { key: 'security', label: 'Security', model: 'sec' }]);
  const providers = roleProvider('{"issues":[{"severity":"major","title":"{{model}} finding"}]}');
  assert.deepEqual(validate(doc, providers).issues, []);
  const run = await runWorkflow(doc, { runId: 'rr1', providers });
  assert.equal(run.status, 'succeeded', run.error ?? run.nodes.review?.error ?? '');
  assert.deepEqual([run.nodes.review.outputs!.verdict, run.nodes.fix.status, run.nodes.ship.status], ['bad', 'succeeded', 'skipped']);
  const issues = JSON.parse(run.nodes.review.outputs!.review).issues;
  assert.deepEqual(issues.map((i: any) => [i.role, i.title]), [['Correctness', 'corr finding'], ['Security', 'sec finding']]);
  assert.match(run.nodes.review.outputs!.issues!, /^- \*\*major\*\* \[Correctness\] corr finding$/m);
  assert.match(String(run.nodes.review.inputs!.prompt), /## Your role: Correctness[\s\S]*## Your role: Security/);
  assert.match(String(run.nodes.review.inputs!.prompt), /any other role heading, any other role's verdict, or any additional JSON block is a contract failure/, 'the single-role rule sits beside the role line, next to the output contract (smoke run 2026-12-18_18-14-56: each role agent emitted all three role reviews)');
  assert.match(run.nodes.review.outputs!.text, /^## Correctness[\s\S]*## Security/);
});

test('one blocking role blocks the node; all clean roles pass it', async () => {
  const mixed = await runWorkflow(roleFlow([{ key: 'a', label: 'A', model: 'BAD' }, { key: 'b', label: 'B', model: 'GOOD' }]), { runId: 'rr2', providers: roleProvider('VERDICT: {{model}}') });
  assert.deepEqual([mixed.nodes.review.outputs!.verdict, mixed.nodes.fix.status], ['bad', 'succeeded']);
  assert.match(mixed.nodes.review.outputs!.issues!, /\[A\] reported blocking problems/);

  const clean = await runWorkflow(roleFlow([{ key: 'a', label: 'A', model: 'GOOD' }, { key: 'b', label: 'B', model: 'GOOD' }]), { runId: 'rr3', providers: roleProvider('VERDICT: {{model}}') });
  assert.deepEqual([clean.nodes.review.outputs!.verdict, clean.nodes.ship.status, clean.nodes.fix.status], ['good', 'succeeded', 'skipped']);
});

test('a prompt that places {{loop.feedback}} still gets its mode line, exactly once with the feedback', async () => {
  const doc = directiveFlow({ revise: 'Resolve every blocking problem.' });
  doc.nodes[1].config.prompt = 'plan {{input}}\n\nFeedback:\n{{loop.feedback}}';
  const run = await runWorkflow(doc, { runId: 'md3' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  const revise = String(run.nodes.planner.inputs!.prompt);
  assert.equal(revise.split('## Mode: revise').length - 1, 1, 'the mode line is not tied to the automatic feedback block');
  assert.equal(revise.split('VERDICT: BAD').length - 1, 1, 'the review payload arrives once, through {{loop.feedback}}');
  assert.doesNotMatch(revise, /## Feedback from review/);
});

/** start → planner → review → (bad: back to planner) / (good: end). */
function directiveFlow(directives?: Record<string, string>) {
  return {
    schemaVersion: 1, id: 'md', name: 'md',
    nodes: [
      { id: 'start', type: 'start', position: at, config: {} },
      { id: 'planner', type: 'agent', position: at, config: { ...ECHO, prompt: 'plan {{input}}', ...(directives ? { modeDirectives: directives } : {}) } },
      { id: 'review', type: 'review', position: at, config: { provider: 'custom', command: process.execPath, args: [FAKE, 'seq', path.join(tmp(), `n${Math.random()}`), 'VERDICT: BAD', 'VERDICT: GOOD'], prompt: 'review {{input}}' } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'planner' },
      { id: 'e1', source: 'planner', target: 'review' },
      { id: 'e2', source: 'review', sourceHandle: 'bad', target: 'planner', loop: { maxCycles: 3, onExhausted: 'fail' } },
      { id: 'e3', source: 'review', sourceHandle: 'good', target: 'end' },
    ],
  } as any;
}

test('a mode directive names the revise round once; without directives the feedback block is unchanged', async () => {
  const withDirective = await runWorkflow(directiveFlow({ revise: 'Resolve every blocking problem.' }), { runId: 'md1' });
  assert.equal(withDirective.status, 'succeeded', withDirective.error ?? '');
  const rounds = withDirective.nodes.planner.history!;
  assert.doesNotMatch(String(rounds[0].inputs!.prompt), /Mode:/, 'the first pass carries no mode line');
  const revise = String(withDirective.nodes.planner.inputs!.prompt);
  assert.equal(revise.split('## Mode: revise').length - 1, 1, 'the directive arrives exactly once');
  assert.match(revise, /## Mode: revise\nResolve every blocking problem\./);
  assert.match(revise, /## Feedback from review \(round 1\)/, 'the feedback payload is still there');

  const plain = await runWorkflow(directiveFlow(), { runId: 'md2' });
  assert.doesNotMatch(String(plain.nodes.planner.inputs!.prompt), /Mode:/);
  assert.match(String(plain.nodes.planner.inputs!.prompt), /## Feedback from review \(round 1\)/);
});

test('modeDirective prefers the port the loop edge labelled, then revise, then the only entry', () => {
  const round = { from: 'review', text: 't', cycle: 1 };
  assert.deepEqual(modeDirective({ revise: 'R' }, round), { mode: 'revise', text: 'R' });
  assert.deepEqual(modeDirective({ 'plan-review': 'P', revise: 'R' }, { ...round, port: 'plan-review' }), { mode: 'plan-review', text: 'P' });
  assert.deepEqual(modeDirective({ only: 'O' }, round), { mode: 'only', text: 'O' });
  assert.equal(modeDirective(undefined, round), undefined);
  assert.equal(modeDirective({}, round), undefined);
  assert.equal(modeDirective({ revise: 'R' }, undefined), undefined, 'the first pass has no directive');
});

/** start → plan / review (two labelled wires) → target → end. */
function portFlow(targetArgs: string[]) {
  const agent = (id: string, reply: string, port: string) =>
    ({ id, type: 'agent', position: at, config: { ...ECHO, prompt: 'p', args: [FAKE, 'echo', reply], outputPorts: { [port]: '' } } });
  return {
    schemaVersion: 1, id: 'ports', name: 'ports',
    nodes: [{ id: 'start', type: 'start', position: at, config: {} }, agent('plan', 'the plan', 'plan'), agent('review', 'the review', 'review'), script('target', targetArgs), { id: 'end', type: 'end', position: at }],
    edges: [
      { id: 's0', source: 'start', target: 'plan' },
      { id: 's0b', source: 'start', target: 'review' },
      { id: 's1', source: 'plan', target: 'target', targetPort: 'plan' },
      { id: 's2', source: 'review', target: 'target', targetPort: 'review' },
      { id: 's3', source: 'target', target: 'end' },
    ],
  } as any;
}

test('mode directives without an incoming loop produce a validation warning', () => {
  const doc = chain([{ id: 'planner', type: 'agent', position: at, config: { ...ECHO, prompt: 'plan', modeDirectives: { revise: 'Revise it.' } } }]);
  const issue = validate(doc).issues.find((item) => item.code === 'V50');
  assert.equal(issue?.severity, 'warning');
  assert.match(issue?.message ?? '', /no incoming loop/);
});

test('typed wires: {{in.<port>}} reads its own labelled value while {{input}} still sees both', async () => {
  const doc = portFlow(['echo', 'plan=[{{in.plan}}] review=[{{in.review}}] all=[{{input}}]']);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'tp1' });
  assert.equal(run.status, 'succeeded', run.error ?? run.nodes.target?.error ?? '');
  assert.equal(run.nodes.plan.outputs!.plan, 'the plan', 'the published port lands on the node outputs');
  assert.equal(run.nodes.target.outputs!.text, 'plan=[the plan] review=[the review] all=[## From plan\n\nthe plan\n\n## From review\n\nthe review]');
});

test('typed wire validation: unknown port, duplicate port, unread port and an unwired {{in.…}}', () => {
  const codes = (d: any) => validate(d).issues.map((i) => i.code);
  const wire = (d: any, id: string) => d.edges.find((e: any) => e.id === id);
  const unknown = portFlow(['echo', 'x']);
  wire(unknown, 's1').targetPort = 'nope';
  assert.deepEqual(codes(unknown), ['V46', 'V48'], 'the mis-wire leaves the real port unread');

  const twice = portFlow(['echo', 'x']);
  wire(twice, 's2').targetPort = 'plan'; // review publishes "review", so this also mis-wires it
  const clash = codes(twice);
  assert.equal(clash.filter((code) => code === 'V47').length, 2, 'both wires carry the same port');
  assert.ok(clash.includes('V46'), 'review publishes no "plan"');

  const unread = portFlow(['echo', 'x']);
  unread.nodes.find((n: any) => n.id === 'plan').config.outputPorts.extra = '';
  assert.deepEqual(codes(unread), ['V48']);
  assert.equal(validate(unread).issues[0].severity, 'warning', 'an unread port does not block the run');

  const unwired = portFlow(['echo', '{{in.handoff}}']);
  assert.deepEqual(codes(unwired), ['V49']);
});

test('a node records the named values it read, and only those', async () => {
  const run = await runWorkflow(portFlow(['echo', 'x']), { runId: 'tp-ports' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual(run.nodes.target.ports, { plan: 'the plan', review: 'the review' });
  assert.equal(run.nodes.plan.ports, undefined, 'an unlabelled wire hands its value over as {{input}}, not as a port');
});

test('a resumed prompt still receives its mode directive and feedback', async () => {
  const dir = tmp();
  const counter = path.join(dir, 'count');
  const fake = path.join(dir, 'cli.mjs');
  fs.writeFileSync(fake, `import fs from 'node:fs'; let body=''; for await (const chunk of process.stdin) body += chunk; const n = Number(fs.existsSync(${JSON.stringify(counter)}) ? fs.readFileSync(${JSON.stringify(counter)}, 'utf8') : 0) + 1; fs.writeFileSync(${JSON.stringify(counter)}, String(n)); console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'session-1' })); console.log(JSON.stringify({ type: 'result', result: n === 1 ? 'first' : body }));`);
  const doc: any = { schemaVersion: 1, id: 'w', name: 'w', cwd: '.', nodes: [
    { id: 's', type: 'start', position: at, config: { text: 'go' } },
    { id: 'p', type: 'agent', position: at, config: { provider: 'custom', command: process.execPath, args: [], prompt: 'Plan {{input}}', resumePrompt: 'Continue the plan', reuseSession: true, modeDirectives: { revise: 'Apply the review.' } } },
    { id: 'r', type: 'review', position: at, config: { provider: 'reviewer', command: process.execPath, args: [], prompt: 'review' } },
    { id: 'e', type: 'end', position: at, config: {} },
  ], edges: [
    { id: 'a', source: 's', target: 'p' }, { id: 'b', source: 'p', target: 'r' },
    { id: 'c', source: 'r', target: 'p', sourceHandle: 'bad', loop: { maxCycles: 2, onExhausted: 'fail' } },
    { id: 'd', source: 'r', target: 'e', sourceHandle: 'good' },
  ] };
  const run = await runWorkflow(doc, { runId: 'resume-directive', providers: [
    { id: 'custom', name: 'Fake', kind: 'claude', builtin: false, command: process.execPath, args: [], models: [], efforts: [], env: {}, invocation: { args: [fake, '{{sessionId}}'] } },
    { id: 'reviewer', name: 'Reviewer', kind: 'custom', builtin: false, command: process.execPath, args: [], models: [], efforts: [], env: {}, invocation: { args: [FAKE, 'seq', path.join(tmp(), 'review.json'), 'VERDICT: BAD', 'VERDICT: GOOD'] } },
  ] });
  assert.equal(run.status, 'succeeded', JSON.stringify(run.nodes));
  const revised = run.nodes.p;
  assert.ok(revised, 'the revised round is recorded');
  assert.equal(revised.inputs?.sessionResumed, true, JSON.stringify(revised.inputs));
  assert.match(String(revised.inputs?.prompt), /Continue the plan/);
  assert.match(String(revised.inputs?.prompt), /## Mode: revise\nApply the review\./);
  assert.match(String(revised.inputs?.prompt), /## Feedback from r/);
});

test('a wired output that was not produced fails instead of passing the whole reply', async () => {
  const doc: any = { schemaVersion: 1, id: 'w', name: 'w', cwd: '.', nodes: [
    { id: 's', type: 'start', position: at, config: { text: 'go' } },
    script('producer', ['echo', 'wrong=value'], { outputs: ['plan'] }),
    { id: 'consumer', type: 'agent', position: at, config: { ...ECHO, prompt: '{{in.plan}}' } },
    { id: 'e', type: 'end', position: at, config: {} },
  ], edges: [
    { id: 'a', source: 's', target: 'producer' },
    { id: 'b', source: 'producer', target: 'consumer', targetPort: 'plan' },
    { id: 'c', source: 'consumer', target: 'e' },
  ] };
  const run = await runWorkflow(doc, { runId: 'missing-port' });
  assert.equal(run.status, 'failed', JSON.stringify(run.nodes));
  assert.equal(run.nodes.producer.status, 'succeeded', JSON.stringify(run.nodes));
  assert.equal(run.nodes.consumer.status, 'failed', JSON.stringify(run.nodes));
  assert.match(run.nodes.consumer.error ?? '', /producer.*did not publish.*plan/i);
});

test('each loop round keeps the named value that round saw', async () => {
  const dir = tmp();
  try {
    const replies = path.join(dir, 'replies');
    const verdicts = path.join(dir, 'verdicts');
    const doc: any = {
      schemaVersion: 1, id: 'port-rounds', name: 'port rounds',
      nodes: [
        { id: 'start', type: 'start', position: at, config: { text: 'task' } },
        // A different reply per call, published as the port "plan".
        { id: 'writer', type: 'agent', position: at, config: { ...ECHO, prompt: 'write', args: [FAKE, 'seq', replies, 'first plan', 'second plan'], outputPorts: { plan: '' } } },
        { id: 'reader', type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'echo', 'read: {{in.plan}}'] } },
        { id: 'review', type: 'review', position: at, config: { ...ECHO, prompt: 'review', args: [FAKE, 'seq', verdicts, 'VERDICT: BAD', 'VERDICT: GOOD'] } },
        { id: 'end', type: 'end', position: at, config: {} },
      ],
      edges: [
        { id: 'a', source: 'start', target: 'writer' },
        { id: 'b', source: 'writer', target: 'reader', targetPort: 'plan' },
        { id: 'c', source: 'reader', target: 'review' },
        { id: 'loop', source: 'review', sourceHandle: 'bad', target: 'writer', loop: { maxCycles: 2, onExhausted: 'fail' } },
        { id: 'good', source: 'review', sourceHandle: 'good', target: 'end' },
      ],
    };
    const run = await runWorkflow(doc, { runId: 'port-rounds' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(run.nodes.writer.ports, undefined, 'a node no wire labels records nothing');
    assert.match(String(run.nodes.reader.history?.[0].ports?.plan), /first plan$/, 'the first round keeps what it read');
    assert.match(String(run.nodes.reader.ports?.plan), /second plan$/, 'the re-run records the revised plan');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const PLAN = '## Requirements\n- R-arch-1: typed ports\n- R-arch-2: conditional outputs\n\n## Steps\n1. do the work\nCovers: R-arch-1, R-arch-2';

/** reviewFlow whose Start task text is the reviewed material, so the review sees the plan's requirement ids. */
function checklistFlow(reply: string) {
  const doc: any = reviewFlow(reply);
  doc.nodes[0].config.text = PLAN;
  return doc;
}
const checklist = (list: unknown[]) => reviewJson([], { checklist: list });

test('requirement ids come from their own list items and Covers: lines, never from headings', () => {
  assert.deepEqual(requirementIds(PLAN), ['R-arch-1', 'R-arch-2']);
  assert.deepEqual(coveredIds(PLAN), ['R-arch-1', 'R-arch-2']);
  assert.deepEqual(uncoveredIds(PLAN), []);
  assert.deepEqual(uncoveredIds(PLAN.replace('Covers: R-arch-1, R-arch-2', 'Covers: R-arch-1')), ['R-arch-2'], 'the unclaimed id is reported');
  assert.deepEqual(coveredIds('# Covers: R-arch-1'), [], 'a heading is not a claim');
  assert.deepEqual(requirementIds('- R-IDs were not supplied in the review JSON\n- R-1 fixed'), ['R-1'], 'prose like R-IDs is not a requirement id');
  assert.deepEqual(coveredIds('Covers: R-IDs, R-arch-1'), ['R-arch-1']);
});

test('a checklist must account for every requirement id the reviewed plan numbers', async () => {
  const allMet = await runWorkflow(checklistFlow(checklist([{ id: 'R-arch-1', status: 'met' }, { id: 'R-arch-2', status: 'met', evidence: 'tests' }])), { runId: 'ck1' });
  assert.deepEqual([allMet.nodes.review.outputs!.verdict, allMet.nodes.ship.status], ['good', 'succeeded'], 'every id met exits good');

  const omitted = await runWorkflow(checklistFlow(checklist([{ id: 'R-arch-1', status: 'met' }])), { runId: 'ck2' });
  assert.deepEqual([omitted.nodes.review.outputs!.verdict, omitted.nodes.fix.status], ['bad', 'succeeded'], 'an id left out counts as unmet');
  assert.match(omitted.nodes.review.outputs!.issues!, /Requirement R-arch-2 is unmet/);

  const unmet = await runWorkflow(checklistFlow(checklist([{ id: 'R-arch-1', status: 'unmet' }, { id: 'R-arch-2', status: 'na' }])), { runId: 'ck3' });
  assert.deepEqual([unmet.nodes.review.outputs!.verdict, unmet.nodes.fix.status], ['bad', 'succeeded']);

  const na = await runWorkflow(checklistFlow(checklist([{ id: 'R-arch-1', status: 'na' }, { id: 'R-arch-2', status: 'met' }])), { runId: 'ck4' });
  assert.equal(na.nodes.review.outputs!.verdict, 'good', 'not-applicable ids do not block');
});

test('prompt hints merge after the prompt; fan-out is opt-in', async () => {
  const doc = chain([{ id: 'a', type: 'agent', position: at, config: { ...ECHO, prompt: 'P', promptHints: 'HINT for {{start}}' } }]);
  (doc.nodes[0].config as any).text = 'the task';
  const hints = await runWorkflow(doc, { runId: 'hint1' });
  assert.equal(hints.nodes.a.inputs!.prompt, 'P\n\nHINT for the task');

  // The fan-out block only appears when the node asks for it.
  const plain = await runWorkflow(chain([{ id: 'a', type: 'agent', position: at, config: { ...ECHO, prompt: 'P' } }]), { runId: 'hint2' });
  assert.doesNotMatch(String(plain.nodes.a.inputs!.prompt), /Fan-out ENABLED/);
  const fanned = await runWorkflow(chain([{ id: 'a', type: 'agent', position: at, config: { ...ECHO, prompt: 'P', fanOut: true } }]), { runId: 'hint3' });
  assert.match(String(fanned.nodes.a.inputs!.prompt), /## Fan-out ENABLED[\s\S]*ONE message[\s\S]*Never wait/);

  const bad = chain([{ id: 'a', type: 'agent', position: at, config: { ...ECHO, prompt: 'P', promptHints: '{{nodes.missing.output}}' } }]);
  assert.deepEqual(validate(bad).issues.map((i) => i.code), ['V42'], 'hint references are validated');
});

test('a script publishes the outputs it declares from KEY=value lines on stdout', async () => {
  const doc = chain([
    script('gen', ['echo', 'plan=step one\nplan=step one, revised\nother=ignored'], { outputs: ['plan'] }),
    script('use', ['echo', '[{{nodes.gen.outputs.plan}}]']),
  ]);
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'so1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.gen.outputs!.plan, 'step one, revised', 'the last line for a name wins');
  assert.equal(run.nodes.gen.outputs!.other, undefined, 'undeclared names stay in the text only');
  assert.equal(run.nodes.use.outputs!.text, '[step one, revised]');

  // A declared output is a port: a wire can label it, and an unread one is only a warning.
  const wired: any = chain([script('gen', ['echo', 'plan=s'], { outputs: ['plan'] }), script('use', ['echo', '{{in.plan}}'])]);
  wired.edges = wired.edges.filter((e: any) => e.target !== 'use');
  wired.edges.push({ id: 'w1', source: 'gen', target: 'use', targetPort: 'plan' });
  wired.edges.push({ id: 'w2', source: 'start', target: 'use' });
  assert.deepEqual(validate(wired).issues, []);
  assert.equal((await runWorkflow(wired, { runId: 'so2' })).nodes.use.outputs!.text, 's');
});

/** start → approval (with a form) → end. */
function formFlow(form: any) {
  return {
    schemaVersion: 1, id: 'af', name: 'approval form',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: '1.2.3' } },
      { id: 'signoff', type: 'approval', position: at, config: { message: 'release notes', form } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'a', source: 'start', target: 'signoff' },
      { id: 'b', source: 'signoff', sourceHandle: 'approve', target: 'end' },
      { id: 'c', source: 'signoff', sourceHandle: 'reject', target: 'end' },
    ],
  } as any;
}
const RELEASE_FORM = {
  title: 'Release sign-off',
  fields: [
    { key: 'version', label: 'Version', type: 'string', required: true, defaultFrom: '{{input}}' },
    { key: 'channel', label: 'Channel', type: 'enum', options: ['stable', 'beta'], required: true },
    { key: 'notes', label: 'Notes', type: 'string' },
  ],
};

test('an approval form checks required and enum answers before the run continues', async () => {
  const asked: any[] = [];
  const ok = await runWorkflow(formFlow(RELEASE_FORM), { runId: 'af1', onApproval: async (req) => { asked.push(req.form); return { approved: true, form: { version: '1.2.3', channel: 'stable' } }; } });
  assert.equal(ok.status, 'succeeded', ok.error ?? '');
  assert.equal(asked[0].values.version, '1.2.3', 'defaultFrom prefills the field from the node input');
  assert.deepEqual(JSON.parse(ok.nodes.signoff.outputs!.form), { version: '1.2.3', channel: 'stable' });
  assert.equal(ok.nodes.signoff.exit, 'approve');

  const missing = await runWorkflow(formFlow(RELEASE_FORM), { runId: 'af2', onApproval: async () => ({ approved: true, form: { version: '1.2.3' } }) });
  assert.equal(missing.status, 'failed');
  assert.match(missing.nodes.signoff.error!, /Channel is required/);

  const wrongChannel = await runWorkflow(formFlow(RELEASE_FORM), { runId: 'af3', onApproval: async () => ({ approved: true, form: { version: '1.2.3', channel: 'nightly' } }) });
  assert.match(wrongChannel.nodes.signoff.error!, /Channel must be one of stable, beta/);
});

test('an approval form prefills defaultFrom and exposes the answers downstream', async () => {
  const doc: any = {
    schemaVersion: 1, id: 'af2', name: 'approval form downstream',
    nodes: [
      { id: 'start', type: 'start', position: at, config: {} },
      script('notes', ['echo', 'the notes']),
      { id: 'signoff', type: 'approval', position: at, config: { message: 'check', form: { title: '', fields: [{ key: 'notes', label: 'Notes', type: 'string', required: true, defaultFrom: '{{input}}' }] } } },
      script('next', ['echo', 'v={{nodes.signoff.outputs.form}}']),
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'a', source: 'start', target: 'notes' },
      { id: 'b', source: 'notes', target: 'signoff' },
      { id: 'c', source: 'signoff', sourceHandle: 'approve', target: 'next' },
      { id: 'd', source: 'signoff', sourceHandle: 'reject', target: 'end' },
      { id: 'e', source: 'next', target: 'end' },
    ],
  };
  const run = await runWorkflow(doc, { runId: 'af4', onApproval: async (req) => ({ approved: true, form: req.form!.values }) });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.deepEqual(JSON.parse(run.nodes.signoff.outputs!.form), { notes: 'the notes' }, 'defaultFrom prefilled the answer');
  assert.match(run.nodes.next.outputs!.text, /^v=\{"notes":"the notes"\}$/);
});

const RICH_FORM = {
  title: 'Rich sign-off',
  fields: [
    { key: 'notify', label: 'Notify', type: 'boolean' },
    { key: 'channel', label: 'Channel', type: 'enum', options: ['stable', 'beta'], required: true, showWhen: { key: 'notify', equals: true } },
    { key: 'platforms', label: 'Platforms', type: 'multiselect', options: ['ios', 'android'], required: true },
    { key: 'confidence', label: 'Confidence', type: 'slider', min: 1, max: 5, required: true },
    { key: 'ship', label: 'Ship date', type: 'date', required: true },
    { key: 'hint', label: 'Hint', type: 'note', description: 'No answer needed' },
  ],
};

test('an approval form supports multiselect, slider, date, note and showWhen', async () => {
  const answers = { notify: false, platforms: ['ios'], confidence: 3, ship: '2026-03-01' };
  const ok = await runWorkflow(formFlow(RICH_FORM), { runId: 'af-rich', onApproval: async () => ({ approved: true, form: answers }) });
  assert.equal(ok.status, 'succeeded', ok.error ?? '');
  assert.deepEqual(JSON.parse(ok.nodes.signoff.outputs!.form), answers, 'a hidden field is skipped and a note is not an answer');

  const visible = await runWorkflow(formFlow(RICH_FORM), { runId: 'af-rich-visible', onApproval: async () => ({ approved: true, form: { ...answers, notify: true } }) });
  assert.match(visible.nodes.signoff.error!, /Channel is required/);

  const bad = await runWorkflow(formFlow(RICH_FORM), { runId: 'af-rich-bad', onApproval: async () => ({ approved: true, form: { ...answers, platforms: ['windows'], confidence: 9, ship: 'soon' } }) });
  assert.match(bad.nodes.signoff.error!, /Platforms must only use ios, android/);
  assert.match(bad.nodes.signoff.error!, /Confidence must be at most 5/);
  assert.match(bad.nodes.signoff.error!, /Ship date must be a date/);
});

test('a run writes node artifacts and a manifest when an artifact directory is set', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-artifacts-'));
  try {
    const run = await runWorkflow(chain([script('plan', ['echo', 'plan=s'], { outputs: ['plan'] })]), { runId: 'artifacts', artifactDir: dir });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.runId, 'artifacts');
    assert.equal(manifest.workflow.name, 'test');
    assert.equal(manifest.nodes.find((node: any) => node.id === 'plan').status, 'succeeded');
    assert.equal(manifest.nodes.find((node: any) => node.id === 'end').status, 'succeeded');
    const plan = fs.readFileSync(path.join(dir, 'plan.md'), 'utf8');
    assert.match(plan, /## Output/);
    assert.match(plan, /plan=s/);
    assert.match(plan, /## plan[\s\S]*s/);
    assert.ok(fs.existsSync(path.join(dir, 'start.md')), 'the task text is an artifact');
    assert.ok(!fs.existsSync(path.join(dir, 'end.md')), 'control-only nodes are not artifacts');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a rejected form approval takes the reject exit without requiring answers', async () => {
  const run = await runWorkflow(formFlow(RELEASE_FORM), { runId: 'af5', onApproval: async () => ({ approved: false, note: 'hold the release', form: { version: '', channel: '' } }) });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.signoff.exit, 'reject');
  assert.equal(run.nodes.signoff.outputs!.decision, 'rejected');
  assert.equal(run.nodes.signoff.outputs!.note, 'hold the release');
  assert.equal(run.nodes.signoff.outputs!.form, undefined, 'a rejection publishes no answers');
});

test('an approval form inside a sub-workflow reaches the dialog and its answers', async () => {
  const child = {
    schemaVersion: 1, id: 'child-approval', name: 'child approval',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'child task' } },
      { id: 'signoff', type: 'approval', position: at, config: { message: 'sign off', form: { title: 'Sign off', fields: [{ key: 'notes', label: 'Notes', type: 'string', required: true }] } } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'c1', source: 'start', target: 'signoff' },
      { id: 'c2', source: 'signoff', sourceHandle: 'approve', target: 'end' },
      { id: 'c3', source: 'signoff', sourceHandle: 'reject', target: 'end' },
    ],
  };
  const doc: any = {
    schemaVersion: 1, id: 'outer-form', name: 'outer form',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'outer task' } },
      { id: 'sub', type: 'subworkflow', position: at, config: { workflowId: 'child-approval', input: '{{start}}' } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'sub' }, { id: 'e2', source: 'sub', target: 'end' }],
  };
  // What the approval window reads while the child waits on its own approval node.
  let waiting: NodeRun['waiting'];
  const run = await runWorkflow(doc, {
    runId: 'sub-form', loadWorkflow: () => child,
    onUpdate: (record) => { waiting = record.nodes.sub.waiting ?? waiting; },
    onApproval: async () => ({ approved: true, form: { notes: 'looks right' } }),
  });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(waiting?.form?.fields[0].key, 'notes', 'the dialog is handed the form fields');
  assert.equal(waiting?.form?.values.notes, '', 'the required field starts empty');
});

test('a sub-workflow input feeds the child ask as text, filePath as the path, and fileRead by reading the file it names', async () => {
  const dir = tmp();
  const specPath = path.join(dir, 'spec.md');
  fs.writeFileSync(specPath, 'CHILD SPEC CONTENTS');
  const child: any = {
    schemaVersion: 1, id: 'child-file', name: 'child file',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'child task' } },
      script('capture', ['echo', 'ask={{ask:Q}}|read={{fileRead:R}}|path={{filePath:P}}']),
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'capture' }, { id: 'e2', source: 'capture', target: 'end' }],
  };
  const parent: any = {
    schemaVersion: 1, id: 'outer-file', name: 'outer file',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'outer task' } },
      { id: 'sub', type: 'subworkflow', position: at, config: { workflowId: 'child-file', input: specPath } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'sub' }, { id: 'e2', source: 'sub', target: 'end' }],
  };
  const run = await runWorkflow(parent, { runId: 'sub-file', loadWorkflow: () => child });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  const out = run.nodes.sub.outputs!.text;
  assert.ok(out.includes('read=CHILD SPEC CONTENTS'), `{{fileRead}} gets the file contents: ${out}`);
  assert.ok(out.includes(`path=${specPath}`), `{{filePath}} gets the input path: ${out}`);
  assert.ok(out.includes(`ask=${specPath}`), `{{ask}} gets the input as text: ${out}`);
});

test('a sub-workflow child {{fileRead}} fails clearly when the parent input is not a readable Markdown/text file', async () => {
  const child: any = {
    schemaVersion: 1, id: 'child-read', name: 'child read',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'child task' } },
      script('capture', ['echo', 'read={{fileRead:R}}']),
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'capture' }, { id: 'e2', source: 'capture', target: 'end' }],
  };
  const parent: any = {
    schemaVersion: 1, id: 'outer-read', name: 'outer read',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'outer task' } },
      { id: 'sub', type: 'subworkflow', position: at, config: { workflowId: 'child-read', input: 'diagram.png' } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'sub' }, { id: 'e2', source: 'sub', target: 'end' }],
  };
  const run = await runWorkflow(parent, { runId: 'sub-read-fail', loadWorkflow: () => child });
  assert.equal(run.status, 'failed');
  assert.match(run.error ?? '', /could not read its input as a Markdown\/text file/);
  assert.equal(run.nodes.sub.status, 'failed');
});

test('a sub-workflow child {{filePath}} fails clearly when the parent input names no existing file', async () => {
  const child: any = {
    schemaVersion: 1, id: 'child-path', name: 'child path',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'child task' } },
      script('capture', ['echo', 'path={{filePath:P}}']),
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'capture' }, { id: 'e2', source: 'capture', target: 'end' }],
  };
  const parent: any = {
    schemaVersion: 1, id: 'outer-path', name: 'outer path',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'outer task' } },
      { id: 'sub', type: 'subworkflow', position: at, config: { workflowId: 'child-path', input: 'missing-note.md' } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'sub' }, { id: 'e2', source: 'sub', target: 'end' }],
  };
  const run = await runWorkflow(parent, { runId: 'sub-path-fail', loadWorkflow: () => child });
  assert.equal(run.status, 'failed');
  assert.match(run.error ?? '', /could not use its input as a file path/);
  assert.equal(run.nodes.sub.status, 'failed');
});

test('a whitespace-only sub-workflow input answers every child question with an empty string, not raw whitespace', async () => {
  const child: any = {
    schemaVersion: 1, id: 'child-blank', name: 'child blank',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'child task' } },
      script('capture', ['echo', 'path=[{{filePath:P}}]|read=[{{fileRead:R}}]']),
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'capture' }, { id: 'e2', source: 'capture', target: 'end' }],
  };
  const parent: any = {
    schemaVersion: 1, id: 'outer-blank', name: 'outer blank',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'outer task' } },
      { id: 'sub', type: 'subworkflow', position: at, config: { workflowId: 'child-blank', input: '   ' } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'sub' }, { id: 'e2', source: 'sub', target: 'end' }],
  };
  const run = await runWorkflow(parent, { runId: 'sub-blank', loadWorkflow: () => child });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  const out = run.nodes.sub.outputs!.text;
  assert.ok(out.includes('path=[]|read=[]'), `a whitespace-only input answers both kinds with '': ${out}`);
});

test('a relative sub-workflow path answer resolves against the folder the child runs in when the parent has none', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'notes.md'), 'child note');
  const child: any = {
    schemaVersion: 1, id: 'child-anchor', name: 'child anchor', cwd: dir,
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'child task' } },
      script('capture', ['echo', 'path={{filePath:P}}']),
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'capture' }, { id: 'e2', source: 'capture', target: 'end' }],
  };
  const parent: any = {
    schemaVersion: 1, id: 'outer-anchor', name: 'outer anchor',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'outer task' } },
      { id: 'sub', type: 'subworkflow', position: at, config: { workflowId: 'child-anchor', input: 'notes.md' } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'sub' }, { id: 'e2', source: 'sub', target: 'end' }],
  };
  const run = await runWorkflow(parent, { runId: 'sub-anchor', loadWorkflow: () => child });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  const out = run.nodes.sub.outputs!.text;
  assert.ok(out.includes(`path=${path.join(dir, 'notes.md')}`), `the answer resolves against the child's own folder: ${out}`);
});

test('a warning is reported but never blocks the run', async () => {
  const doc = chain([script('gen', ['echo', 'x'], { outputs: ['unused'] })]);
  const result = validate(doc);
  assert.deepEqual(result.issues.map((i) => [i.code, i.severity]), [['V48', 'warning']]);
  assert.deepEqual(result.order, ['start', 'gen', 'end'], 'a warning still yields an execution order');
  const run = await runWorkflow(doc, { runId: 'warn1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
});

test('every starter template loads, validates and preflights unchanged', () => {
  assert.ok(WORKFLOW_TEMPLATES.length >= 10);
  for (const t of WORKFLOW_TEMPLATES) assert.deepEqual(validate(t, BUILTIN_PROVIDERS).issues, [], t.id);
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
  assert.deepEqual(s.getProviders().map((p) => p.id), ['claude', 'codex', 'pi', 'omp', 'hermes', 'opencode', 'freehand', 'custom']);
  s.saveProviders([...s.getProviders().filter(p => p.id !== 'claude'), { id: 'claude', name: 'Claude', kind: 'codex', command: '/opt/claude', args: [], env: {} }, { id: 'aider', name: 'Aider', kind: 'custom', command: 'aider', args: ['--message', '{{prompt}}'], env: {} }]);
  const ps = s.getProviders();
  assert.deepEqual(ps.map((p) => p.id), ['codex', 'pi', 'omp', 'hermes', 'opencode', 'freehand', 'custom', 'claude', 'aider'], 'the saved order is kept');
  const edited = ps.find((p) => p.id === 'claude')!;
  assert.equal(edited.kind, 'claude', 'built-in kind cannot be changed');
  assert.equal(edited.command, '/opt/claude');
  assert.equal(ps[ps.length - 1].builtin, false);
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
  assert.match(validate(doc, providers).issues.map((i) => i.message).join(), /Workflow settings: unknown provider "gone"/);
});

test('legacy prefix and suffix prompts fold into the prompt when a document loads', async () => {
  const doc = chain([{ id: 'a', type: 'agent', position: at, config: { ...ECHO, promptPrefix: 'RULES for {{start}}', prompt: 'MAIN', promptSuffix: 'END' } }]);
  (doc.nodes[0].config as any).text = 'the task';
  const r = await runWorkflow(doc, { runId: 'px1' });
  assert.equal(r.nodes.a.inputs!.prompt, 'RULES for the task\n\nMAIN\n\nEND');
  assert.equal('promptPrefix' in r.snapshot.nodes[1].config, false, 'the old keys are gone');
});

test('legacy start prefix and suffix fold into the task text', async () => {
  const doc: any = chain([script('a', ['echo', '[{{start}}]'])]);
  doc.nodes[0].config = { ...doc.nodes[0].config, promptPrefix: 'Context: repo X', text: 'add login', promptSuffix: 'Keep it small' };
  const r = await runWorkflow(doc, { runId: 'sx1' });
  assert.equal(r.nodes.a.outputs!.text, '[Context: repo X\n\nadd login\n\nKeep it small]');
  assert.equal(r.nodes.start.outputs!.text, 'Context: repo X\n\nadd login\n\nKeep it small');
});

test('workflow settings provide agent model and thinking defaults, and node choices win', async () => {
  const settings = { defaultTimeoutMs: 30 * 60_000, provider: 'custom', model: 'workflow-model', effort: 'high' };
  const inherited = await runWorkflow(chain([{ id: 'a', type: 'agent', position: at, config: { ...ECHO, prompt: 'inherit' } }], { settings }), { runId: 'workflow-defaults' });
  assert.equal(inherited.nodes.a.inputs?.model, 'workflow-model');
  assert.equal(inherited.nodes.a.inputs?.effort, 'high');
  const overridden = await runWorkflow(chain([{ id: 'a', type: 'agent', position: at, config: { ...ECHO, model: 'node-model', effort: 'low', prompt: 'override' } }], { settings }), { runId: 'workflow-overrides' });
  assert.equal(overridden.nodes.a.inputs?.model, 'node-model');
  assert.equal(overridden.nodes.a.inputs?.effort, 'low');
});

test('F2: a not-yet-run node picks up a live workflow settings edit', async () => {
  // `a` has its own timeout so it always succeeds; `b` relies on settings.defaultTimeoutMs, which
  // starts too short for b's sleep. Raising it mid-run (after a starts, before b starts) lets b finish —
  // proving the live document reached a node that had not run yet.
  const doc = chain([
    script('a', ['sleep', '800'], { timeoutMs: 2000 }),
    script('b', ['sleep', '1000']),
  ], { settings: { defaultTimeoutMs: 400 } });
  let live = JSON.parse(JSON.stringify(doc));
  const run = runWorkflow(doc, { runId: 'f2-settings', liveDoc: () => live, killGraceMs: 200 });
  setTimeout(() => { live = { ...live, settings: { defaultTimeoutMs: 5000 } }; }, 400);
  const r = await run;
  assert.equal(r.status, 'succeeded', `raised timeout should reach node b; got ${r.status} (${r.nodes.b.error ?? ''})`);
  assert.equal(r.nodes.b.outputs!.text, 'slept');
});

test('F2: a not-yet-run node picks up a live node config edit', async () => {
  const doc = chain([
    script('a', ['sleep', '800'], { timeoutMs: 2000 }),
    script('b', ['echo', 'original']),
  ]);
  let live = JSON.parse(JSON.stringify(doc));
  const run = runWorkflow(doc, { runId: 'f2-node', liveDoc: () => live });
  setTimeout(() => {
    live = { ...live, nodes: live.nodes.map((n: any) => n.id === 'b' ? { ...n, config: { ...n.config, args: [FAKE, 'echo', 'LIVE EDITED'] } } : n) };
  }, 400);
  const r = await run;
  assert.equal(r.status, 'succeeded');
  assert.equal(r.nodes.b.outputs!.text, 'LIVE EDITED', 'the edited config should run, not the start-of-run one');
});

test('F2: an invalid live doc skips all merges and the run keeps the start-of-run config', async () => {
  const doc = chain([
    script('a', ['sleep', '800'], { timeoutMs: 2000 }),
    script('b', ['echo', 'original']),
  ]);
  let live = JSON.parse(JSON.stringify(doc));
  const run = runWorkflow(doc, { runId: 'f2-invalid', liveDoc: () => live });
  setTimeout(() => {
    const broken = { ...live, nodes: live.nodes.map((n: any) => n.id === 'b' ? { ...n, config: { ...n.config, args: [FAKE, 'echo', 'SHOULD NOT APPLY'] } } : n) };
    // A second edit breaks the document (unknown node ref) so validation fails and every merge is skipped.
    (broken.nodes as any[]).forEach((n) => { if (n.id === 'a') n.config.args = [FAKE, 'echo', '{{nodes.missing.outputs.text}}']; });
    live = broken;
  }, 400);
  const r = await run;
  assert.equal(r.status, 'succeeded');
  assert.equal(r.nodes.b.outputs!.text, 'original', 'a broken live doc must not half-apply the edit');
});

// ---- F1: per-node Stop + "Start again" (driven directly through RunOptions) ----

/** Poll until `cond()` is true or the timeout elapses. */
async function waitUntil(cond: () => boolean, timeoutMs = 5000, stepMs = 10): Promise<void> {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil timed out');
    await new Promise((r) => setTimeout(r, stepMs));
  }
}

test('F1: stop a running node pauses it; "Start again" re-runs it and the run succeeds', async () => {
  const doc = chain([
    script('a', ['sleep', '2000']),
    script('b', ['echo', 'after']),
  ]);
  let stopA: AbortController | undefined;
  let restart: (() => void) | undefined;
  let aSpawned = false;
  let paused: { status?: string; kind?: string; runStatus?: string } | undefined;
  const p = runWorkflow(doc, {
    runId: 'f1-stop-restart',
    killGraceMs: 100,
    onNodeAbort: (nodeId, abort) => { if (nodeId === 'a' && abort) stopA = abort; },
    onNodeStopped: (nodeId) => {
      assert.equal(nodeId, 'a');
      return new Promise<void>((resolve) => { restart = resolve; });
    },
    onUpdate: (r) => {
      if (r.nodes['a']?.pid) aSpawned = true;
      if (r.nodes['a']?.waiting?.kind === 'stopped') paused = { status: r.nodes['a']!.status, kind: r.nodes['a']!.waiting!.kind, runStatus: r.status };
    },
  });
  // Wait for the process to actually spawn (abort listener attached), then stop it mid-run.
  await waitUntil(() => aSpawned);
  stopA!.abort();
  await waitUntil(() => restart !== undefined);
  // While paused: the node is stopped-and-waiting, and the run is still in flight.
  assert.equal(paused?.status, 'cancelled', 'the stopped attempt is recorded as cancelled');
  assert.equal(paused?.kind, 'stopped', 'the waiting marker says "stopped"');
  assert.equal(paused?.runStatus, 'running', 'the run is paused, not ended, while the node waits');
  // The person picks "Start again".
  restart!();
  const r = await p;
  assert.equal(r.status, 'succeeded');
  assert.equal(r.nodes.a.attempt, 2, 'the restarted node gets a fresh attempt');
  assert.equal(r.nodes.a.outputs!.text, 'slept', 'the restarted attempt produced its own output');
  assert.equal(r.nodes.b.outputs!.text, 'after', 'downstream nodes ran after the restart');
  assert.equal(r.nodes.a.waiting, undefined, 'the stopped marker is cleared once the node moves on');
});

test('F1: stop a node, then Stop the run ends it cancelled with the node cancelled', async () => {
  const doc = chain([
    script('a', ['sleep', '2000']),
    script('b', ['echo', 'after']),
  ]);
  const ac = new AbortController();
  let stopA: AbortController | undefined;
  let restart: (() => void) | undefined;
  const p = runWorkflow(doc, {
    runId: 'f1-stop-run',
    signal: ac.signal,
    killGraceMs: 100,
    onNodeAbort: (nodeId, abort) => { if (nodeId === 'a' && abort) stopA = abort; },
    onNodeStopped: (nodeId) => {
      assert.equal(nodeId, 'a');
      return new Promise<void>((resolve) => { restart = resolve; });
    },
  });
  await waitUntil(() => stopA !== undefined);
  // Give the spawn a moment so the abort lands on a live process, then stop the node.
  await new Promise((r) => setTimeout(r, 150));
  stopA!.abort();
  // The node is now paused; instead of restarting, the person Stops the whole run.
  await waitUntil(() => restart !== undefined);
  ac.abort();
  const r = await p;
  assert.equal(r.status, 'cancelled');
  assert.equal(r.nodes.a.status, 'cancelled');
  assert.equal(r.nodes.a.waiting, undefined, 'the stopped marker is cleared when the run ends');
  assert.equal(r.nodes.b.status, 'cancelled', 'a node not yet run is cancelled, not skipped');
});

test('F1: the node stop handle is registered when an attempt starts and cleared when it settles', async () => {
  const doc = chain([script('a', ['echo', 'x'])]);
  const calls: Array<{ nodeId: string; has: boolean }> = [];
  const r = await runWorkflow(doc, {
    runId: 'f1-handle-lifecycle',
    onNodeAbort: (nodeId, abort) => { calls.push({ nodeId, has: !!abort }); },
  });
  assert.equal(r.status, 'succeeded');
  assert.deepEqual(
    calls.filter((c) => c.nodeId === 'a'),
    [
      { nodeId: 'a', has: true },  // attempt starts → main stores a Stop handle
      { nodeId: 'a', has: false }, // attempt settles → the handle no longer applies ("not running")
    ],
  );
});

test('F1: stopping an approval-wait node pauses it; "Start again" asks the approval again', async () => {
  const doc = {
    schemaVersion: 1, id: 'wf', name: 'test',
    nodes: [
      { id: 'start', type: 'start', position: at, config: { inputs: { topic: 'auth' } } },
      { id: 'ask', type: 'approval', position: at, config: { message: 'OK to proceed?' } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'ask' },
      { id: 'e2', source: 'ask', sourceHandle: 'approve', target: 'end' },
      { id: 'e3', source: 'ask', sourceHandle: 'reject', target: 'end' },
    ],
  };
  let approvalCalls = 0;
  let answerApproval: ((a: { approved: boolean }) => void) | undefined;
  let stopAsk: AbortController | undefined;
  let restart: (() => void) | undefined;
  const p = runWorkflow(doc, {
    runId: 'f1-approval-stop',
    onApproval: () => {
      approvalCalls++;
      return new Promise((resolve) => { answerApproval = resolve; });
    },
    onNodeAbort: (nodeId, abort) => { if (nodeId === 'ask' && abort) stopAsk = abort; },
    onNodeStopped: (nodeId) => {
      assert.equal(nodeId, 'ask');
      return new Promise<void>((resolve) => { restart = resolve; });
    },
  });
  // The first attempt reaches its approval wait.
  await waitUntil(() => approvalCalls >= 1);
  // Stop the node while it is waiting on a person.
  stopAsk!.abort();
  await waitUntil(() => restart !== undefined);
  // "Start again" re-runs the node → it asks the approval a second time.
  restart!();
  await waitUntil(() => approvalCalls >= 2);
  // This time the person approves.
  answerApproval!({ approved: true });
  const r = await p;
  assert.equal(r.status, 'succeeded');
  assert.equal(approvalCalls, 2, 'the approval is asked once per attempt, not once per run');
  assert.equal(r.nodes.ask.attempt, 2);
  assert.equal(r.nodes.ask.outputs!.decision, 'approved');
});

// ---- F3: retrying a failed node resumes its provider conversation ----

/** A single reuseSession agent whose CLI names the conversation it runs in, then fails its first call. */
function sessionFailFlow(counter: string) {
  const provider = ProviderDef.parse({
    id: 'fake-session', name: 'Fake session', kind: 'claude', command: process.execPath,
    invocation: { args: ['{{args}}', { when: 'sessionStart', args: ['--session-id', '{{sessionId}}'] }, { when: 'sessionResume', args: ['--resume', '{{sessionId}}'] }, '{{prompt}}'] },
  });
  const doc = chain([{
    id: 'agent', type: 'agent', position: at, config: {
      provider: 'fake-session', args: [FAKE, 'session-fail', counter],
      prompt: 'Do the work.', reuseSession: true,
    },
  }]);
  return { doc, provider };
}

test('F3: retrying a failed session node resumes the conversation it ran in', async () => {
  const dir = tmp();
  try {
    const { doc, provider } = sessionFailFlow(path.join(dir, 'calls'));
    // First run: the agent names its session, then fails.
    const first = await runWorkflow(doc, { runId: 'f3-first', providers: [...BUILTIN_PROVIDERS, provider] });
    assert.equal(first.status, 'failed', first.error ?? '');
    assert.equal(first.nodes.agent.status, 'failed');
    const sessionId = first.nodes.agent.sessionId;
    assert.ok(sessionId, 'the failed attempt recorded the conversation it ran in');
    assert.equal(fs.readFileSync(path.join(dir, 'calls'), 'utf8'), '1', 'one (failed) call in the first run');
    // Retry the failed node: it must resume that same conversation.
    const second = await runWorkflow(doc, { runId: 'f3-second', providers: [...BUILTIN_PROVIDERS, provider], retry: { run: first, nodeId: 'agent' } });
    assert.equal(second.status, 'succeeded', second.error ?? '');
    assert.equal(second.nodes.agent.status, 'succeeded');
    const cmd = (second.nodes.agent.inputs!.command as string[]).join(' ');
    assert.match(cmd, /--resume/, 'the retry resumes a conversation, not a fresh one');
    assert.match(cmd, new RegExp(`--resume ${sessionId}\\b`), `the retry resumes the recorded session: ${cmd}`);
    assert.doesNotMatch(cmd, /--session-id/, 'a resume must not also start a new conversation');
    assert.equal(second.nodes.agent.inputs!.sessionResumed, true);
    assert.equal(second.nodes.agent.sessionId, sessionId);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('F3: a retry whose resume fails falls back to a fresh session and still succeeds', async () => {
  const dir = tmp();
  try {
    const counter = path.join(dir, 'calls');
    const { doc, provider } = sessionFailFlow(counter);
    const first = await runWorkflow(doc, { runId: 'f3-fb-first', providers: [...BUILTIN_PROVIDERS, provider] });
    assert.equal(first.status, 'failed', first.error ?? '');
    const sessionId = first.nodes.agent.sessionId;
    assert.ok(sessionId, 'the failed attempt recorded the conversation it ran in');
    // The provider dropped the conversation before the retry.
    const second = await withEnv({ ORC_FAKE_NEVER_RESUME: '1' }, () =>
      runWorkflow(doc, { runId: 'f3-fb-second', providers: [...BUILTIN_PROVIDERS, provider], retry: { run: first, nodeId: 'agent' } }));
    assert.equal(second.status, 'succeeded', second.error ?? '');
    assert.equal(fs.readFileSync(counter, 'utf8'), '3', 'failed fresh call, failed resume, fresh fallback');
    const finalId = second.nodes.agent.sessionId;
    assert.ok(finalId, 'the fallback named a new conversation');
    assert.notEqual(finalId, sessionId, 'the fallback starts a new conversation');
    assert.match((second.nodes.agent.inputs!.command as string[]).join(' '), /--session-id/, 'the fallback starts a session');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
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
    { type: 'start', config: { text: 'Story: {{ ask : Story }} and {{ask}}' } },
    { type: 'agent', config: { prompt: 'Check {{ask:Story}} and $& {{ask:Repo}}' } },
    { type: 'agent', config: { prompt: 'do', output: '{{ask:Note}}' } },
  ] };
  assert.deepEqual(findAsks(doc), ['Story', 'Input', 'Story (2)', 'Repo', 'Note']);
  const filled = fillAsks(doc, { Story: 'AC-1 $1', Input: 'x', 'Story (2)': 'AC-2 $2' });
  assert.equal(filled.nodes[0].config.text, 'Story: AC-1 $1 and x');
  assert.equal(filled.nodes[1].config.prompt, 'Check AC-2 $2 and $& ', 'no $-pattern surprises; missing answer = empty');
  assert.equal(doc.nodes[0].config.text, 'Story: {{ ask : Story }} and {{ask}}', 'original untouched');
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

test('{{fileRead}} / {{filePath}}: file inputs are scanned like asks and filled with their answers', () => {
  const doc: any = { nodes: [
    { type: 'start', config: { text: '{{fileRead}} picks {{fileRead:Spec}}; task {{ask:Task}}; path {{filePath:Notes}}' } },
    { type: 'agent', config: { prompt: 'read {{fileRead:Spec}}', output: '{{fileRead[contents]:Contents}} {{filePath[notes]:Notes}}' } },
    { type: 'script', config: { args: ['{{fileRead:ScriptArg}}'] } },
  ] };
  // Repeated titles are numbered just like {{ask}}: the agent's {{fileRead:Spec}} is its own input.
  // Script args are scanned too — a run-input tag is fillable anywhere a {{reference}} is recognised.
  assert.deepEqual(findAskDefinitions(doc).map((ask) => [ask.key, ask.kind]),
    [['Input', 'fileRead'], ['Spec', 'fileRead'], ['Task', 'text'], ['Notes', 'filePath'], ['Spec (2)', 'fileRead'], ['Contents', 'fileRead'], ['Notes (2)', 'filePath'], ['ScriptArg', 'fileRead']]);
  const filled = fillAsks(doc, { Input: 'file contents', Spec: 'more contents', Task: 'go', Notes: '/tmp/n.md', 'Spec (2)': 'agent contents', Contents: 'output contents', 'Notes (2)': '/tmp/n2.md', ScriptArg: 'script contents' });
  assert.equal(filled.nodes[0].config.text, 'file contents picks more contents; task go; path /tmp/n.md');
  assert.equal(filled.nodes[1].config.prompt, 'read agent contents');
  assert.equal(filled.nodes[1].config.output, 'output contents /tmp/n2.md');
  assert.deepEqual(filled.nodes[2].config.args, ['script contents']);
  assert.deepEqual(filled.runVars, { contents: 'output contents', notes: '/tmp/n2.md' });
  assert.equal(doc.nodes[0].config.text, '{{fileRead}} picks {{fileRead:Spec}}; task {{ask:Task}}; path {{filePath:Notes}}', 'original untouched');
});

test('answers containing {{references}} are spliced as literal data and survive rendering', () => {
  const doc: any = { nodes: [{ type: 'start', config: { text: '{{fileRead:Spec}}' } }] };
  const literal = 'literal {{project.cwd}} and {{bogusRef}} and ${{ github.sha }} end';
  const filled = fillAsks(doc, { Spec: literal });
  // A lookup that fails on any reference: if the brace guard leaked, render would throw 'unresolved reference'.
  const rendered = render(filled.nodes[0].config.text, () => { throw new Error('unresolved reference'); });
  assert.equal(rendered, literal);
});

test('run-input tags fill in every template field refsOf validates, not just prompts', () => {
  const doc: any = { nodes: [
    { type: 'start', config: { text: 'go' } },
    { type: 'condition', config: { value: '{{ask:Threshold}}' } },
    { type: 'notify', config: { title: '{{filePath:Path}}', message: 'done' } },
    { type: 'script', config: { command: 'echo', args: ['{{ask:Arg}}'], env: { SPEC: '{{fileRead:Spec}}' } } },
  ] };
  assert.deepEqual(findAskDefinitions(doc).map((ask) => [ask.key, ask.kind]),
    [['Threshold', 'text'], ['Path', 'filePath'], ['Arg', 'text'], ['Spec', 'fileRead']]);
  const filled = fillAsks(doc, { Threshold: '5', Path: '/tmp/p.md', Arg: 'a', Spec: 'contents' });
  assert.equal(filled.nodes[1].config.value, '5');
  assert.equal(filled.nodes[2].config.title, '/tmp/p.md');
  assert.deepEqual(filled.nodes[3].config.args, ['a']);
  assert.deepEqual(filled.nodes[3].config.env, { SPEC: 'contents' });
});

test('filled docs record the kind each answer was collected for, and refills refuse a kind swap', () => {
  const doc: any = { nodes: [{ type: 'start', config: { text: '{{ask:Spec}} {{filePath:Notes}}' } }] };
  const filled = fillAsks(doc, { Spec: 'typed text', Notes: '/tmp/notes.md' });
  assert.deepEqual(filled.runInputKinds, { Spec: 'text', Notes: 'filePath' });
  // Same kinds: a plain refill passes.
  assert.doesNotThrow(() => assertAnswerKinds(findAskDefinitions(doc), filled.runInputKinds));
  // A kind swap under one title is refused loudly.
  const swapped: any = { nodes: [{ type: 'start', config: { text: '{{filePath:Spec}} {{filePath:Notes}}' } }] };
  assert.throws(
    () => assertAnswerKinds(findAskDefinitions(swapped), filled.runInputKinds),
    /"Spec" was answered as \{\{ask\}\} but the workflow now asks for \{\{filePath\}\}/,
  );
  // Records saved before kinds were tracked carry no kinds and stay permissive.
  assert.doesNotThrow(() => assertAnswerKinds(findAskDefinitions(swapped), undefined));
  // The editor-side filter drops only the swapped kind's answer, so a re-save cannot re-label it.
  assert.deepEqual(
    keptAnswersForKinds({ Spec: 'typed text', Notes: '/tmp/notes.md' }, filled.runInputKinds, findAskDefinitions(swapped)),
    { answers: { Notes: '/tmp/notes.md' }, dropped: ['Spec'] },
  );
  assert.deepEqual(
    keptAnswersForKinds({ Spec: 'typed text' }, undefined, findAskDefinitions(swapped)),
    { answers: { Spec: 'typed text' }, dropped: [] },
    'legacy records without kinds stay permissive',
  );
});

test('a run-input tag with the wrong case is a validation error (V55), the right case is not', () => {
  const wrong: any = chain([script('a', ['echo', 'ok'])]);
  wrong.nodes[0].config = { text: '{{FileRead:Spec}}' };
  const wrongIssues = validate(wrong).issues.filter((i) => i.code === 'V55');
  assert.equal(wrongIssues.length, 1, `expected one V55 for {{FileRead:Spec}}, got ${JSON.stringify(validate(wrong).issues.map((i) => i.code))}`);
  assert.match(wrongIssues[0].message, /fileRead/);

  const right: any = chain([script('a', ['echo', 'ok'])]);
  right.nodes[0].config = { text: '{{fileRead:Spec}}' };
  assert.equal(validate(right).issues.filter((i) => i.code === 'V55').length, 0);
  // A GitHub-style ${{…}} example is documentation, not a tag: the `$` guard keeps V55 off it.
  const example: any = chain([script('a', ['echo', 'ok'])]);
  example.nodes[0].config = { text: 'the syntax is ${{FileRead:Spec}}' };
  assert.equal(validate(example).issues.filter((i) => i.code === 'V55').length, 0);
  // render() is loud too, so a direct engine run that skips validation cannot leak the tag literally.
  assert.throws(() => render('{{FileRead:Spec}}', () => undefined), /case-sensitive/);
  assert.equal(render('${{FileRead:Spec}}', () => undefined), '${{FileRead:Spec}}');
});

test('a file tag and an ask tag cannot declare the same run variable', () => {
  const doc: any = { nodes: [
    { type: 'start', config: { text: '{{fileRead[brief]:A}}' } },
    { type: 'agent', config: { prompt: '{{ask[brief]:B}}' } },
  ] };
  assert.throws(() => fillAsks(doc, { A: '1', B: '2' }), /Ask variable "brief"/);
});

test('{{fileRead}} answers (file contents) flow through the engine like {{ask}} answers', async () => {
  const doc: any = chain([script('a', ['echo', 'spec={{start}}'])]);
  doc.nodes[0].config = { text: 'read {{fileRead:Spec}}' };
  const run = await runWorkflow(fillAsks(doc, { Spec: 'file contents here' }), { runId: 'file-ask' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.a.outputs!.text, 'spec=read file contents here');
});

test('{{fileRead}} contents are data: {{...}} inside them survives a run literally, never re-rendered', async () => {
  const doc: any = chain([script('a', ['echo', 'spec={{start}}'])]);
  doc.nodes[0].config = { text: '{{fileRead:Spec}}' };
  // A picked spec file plausibly contains template-looking text (GitHub-style examples, code fences, snippets).
  const contents = 'cwd={{project.cwd}} node={{nodes.a.output}} unknown={{nope.dangerous}}';
  const run = await runWorkflow(fillAsks(doc, { Spec: contents }), { runId: 'file-data' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.a.outputs!.text, `spec=${contents}`);
});

test('bare {{ask}}, {{fileRead}} and {{filePath}} tags validate as run inputs, not unknown references', () => {
  const doc: any = chain([script('a', ['echo', 'ok'])]);
  doc.nodes[0].config = { text: '{{ask}} {{fileRead}} {{filePath}} {{ask:T}} {{fileRead:F}} {{filePath:P}}' };
  assert.equal(validate(doc).issues.length, 0);
});

test('the retired {{file}} tag is no longer a run input', () => {
  const doc: any = chain([script('a', ['echo', 'ok'])]);
  doc.nodes[0].config = { text: '{{file}}' };
  assert.ok(validate(doc).issues.some((issue) => issue.code === 'V45'), 'bare {{file}} now fails as an unknown reference');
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
