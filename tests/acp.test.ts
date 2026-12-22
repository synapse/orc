import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAcpPrompt } from '../src/core/acp.ts';
import { acpExecutable } from '../src/core/acp.ts';
import { prepareAcpSpawn, windowsShimTarget } from '../src/core/process.ts';
import { adapterCommand } from '../src/main/acp-install.ts';
import { runWorkflow } from '../src/core/engine.ts';
import { validate } from '../src/core/graph.ts';
import { BUILTIN_PROVIDERS, ProviderDef, type RunEvent } from '../src/core/schema.ts';

const ACP = path.join(import.meta.dirname, 'fixtures/fake-acp.mjs');
const CLI = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-acp-'));
const at = { x: 0, y: 0 };

const acp = (mode = 'normal', extra: Record<string, unknown> = {}) => runAcpPrompt({
  cmd: process.execPath,
  args: [ACP, mode],
  prompt: 'implement the task',
  permission: 'reject',
  ...(extra as any),
});

const provider = (mode = 'normal', patch: Record<string, unknown> = {}) => ProviderDef.parse({
  id: 'acp-test',
  name: 'ACP Test',
  kind: 'opencode',
  execution: 'acp',
  acp: { command: process.execPath, args: [ACP, mode] },
  ...patch,
});

function chain(middle: any[]) {
  const nodes = [{ id: 'start', type: 'start', position: at, config: { inputs: {} } }, ...middle, { id: 'end', type: 'end', position: at }];
  return { schemaVersion: 1, id: 'wf', name: 'acp test', nodes, edges: nodes.slice(1).map((node, index) => ({ id: `e${index}`, source: nodes[index].id, target: node.id })) };
}

const agentNode = (config: Record<string, unknown>) => ({ id: 'work', type: 'agent', position: at, config: { provider: 'acp-test', prompt: 'do the work', ...config } });
const records = (file: string) => fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));

test('ACP initializes, streams text, thoughts, tool calls and a plan', async () => {
  const updates: any[] = [];
  const result = await acp('normal', { onUpdate: (update: any) => updates.push(update) });
  assert.equal(result.error, undefined);
  assert.equal(result.cancelled, false);
  assert.equal(result.exitCode, 0);
  assert.equal(result.stopReason, 'end_turn');
  assert.equal(result.sessionId, 'ses_mock');
  assert.equal(result.text, 'Hello from fake ACP.');
  assert.match(result.stderr, /fake-acp: started/);

  assert.deepEqual(updates.filter((update) => update.kind === 'message').map((update) => update.text), ['Hello ', 'from ', 'fake ACP.']);
  assert.equal(updates.find((update) => update.kind === 'thought').text, 'checking the project');
  const finishedTool = updates.filter((update) => update.kind === 'tool').at(-1);
  assert.equal(finishedTool.toolCallId, 'call_1');
  assert.equal(finishedTool.title, 'Read package.json');
  assert.equal(finishedTool.status, 'completed');
  assert.match(finishedTool.content, /"name": "orc"/);
  assert.equal(updates.find((update) => update.kind === 'plan').entries.length, 2);
});

test('an agent recycling a toolCallId gets a fresh id for the second call, and updates follow it', async () => {
  const updates: any[] = [];
  await acp('reuse-tool', { onUpdate: (update: any) => updates.push(update) });
  const tools = updates.filter((update) => update.kind === 'tool');
  assert.deepEqual(tools.map((tool) => tool.toolCallId), ['call_1', 'call_1', 'call_1#1', 'call_1#1']);
  assert.match(tools[1].content, /contents of a/, 'the first call keeps its own result');
  assert.match(tools[3].content, /contents of b/, 'the recycled id update lands on the second call');
});

test('a re-emitted tool_call for the same in-flight call folds instead of minting a phantom', async () => {
  const updates: any[] = [];
  await acp('tool-reemit', { onUpdate: (update: any) => updates.push(update) });
  const tools = updates.filter((update) => update.kind === 'tool');
  assert.deepEqual(tools.map((tool) => tool.toolCallId), ['call_1', 'call_1', 'call_1']);
  assert.equal(tools[2].status, 'completed');
  assert.match(tools[2].content, /contents of a/);
});

test('a recycled id with the same title still mints once the first call finished', async () => {
  const updates: any[] = [];
  await acp('reuse-same-title', { onUpdate: (update: any) => updates.push(update) });
  const tools = updates.filter((update) => update.kind === 'tool');
  assert.deepEqual(tools.map((tool) => tool.toolCallId), ['call_1', 'call_1', 'call_1#1', 'call_1#1']);
  assert.match(tools[1].content, /first result/);
  assert.match(tools[3].content, /second result/);
});

test('a pi-acp startup-info prelude is dropped from the turn output', async () => {
  const updates: any[] = [];
  const result = await acp('startup', { onUpdate: (update: any) => updates.push(update) });
  assert.equal(result.error, undefined);
  assert.equal(result.text, 'Hello from fake ACP.', 'startup prelude does not leak into the node text');
  assert.ok(!updates.some((update) => update.kind === 'message' && /## Skills/.test(update.text ?? '')), 'startup prelude is not emitted as a message');
});

test('the node output is the final assistant message, not the turn progress notes', async () => {
  for (const mode of ['progress', 'progress-id']) {
    const updates: any[] = [];
    const result = await acp(mode, { onUpdate: (update: any) => updates.push(update) });
    assert.equal(result.error, undefined, mode);
    assert.equal(result.text, '**Approve** — the review.', `${mode}: only the last message is the node output`);
    assert.deepEqual(
      updates.filter((update) => update.kind === 'message').map((update) => update.text),
      ['I will inspect the repository. ', 'Tests pass. Writing the review. ', '**Approve** ', '— the review.'],
      `${mode}: progress notes still stream to Live`,
    );
  }
});

test('permission requests reject by default and allow only when configured', async () => {
  for (const [policy, optionId] of [['reject', 'reject-once'], ['allow', 'allow-once']] as const) {
    const file = path.join(tmp(), 'permission.jsonl');
    const updates: any[] = [];
    const result = await acp('permission', {
      permission: policy,
      env: { ...process.env, FAKE_ACP_RECORD: file },
      onUpdate: (update: any) => updates.push(update),
    });
    assert.equal(result.error, undefined, `${policy} turn completes`);
    assert.equal(result.text, `outcome:selected:${optionId}`);
    assert.deepEqual(updates.filter((update) => update.kind === 'message').map((update) => update.text), ['permission ', `outcome:selected:${optionId}`]);
    const notice = updates.find((update) => update.kind === 'notice');
    assert.match(notice.title, policy === 'allow' ? /granted/i : /rejected/i);
    const outcome = records(file).find((entry) => entry.permission).permission;
    assert.deepEqual(outcome, { outcome: 'selected', optionId });
  }
});

test('the resolved model is sent as session/set_model before the prompt', async () => {
  const file = path.join(tmp(), 'models.jsonl');
  const result = await acp('normal', {
    model: 'vendor/cheap',
    env: { ...process.env, FAKE_ACP_RECORD: file },
  });
  assert.equal(result.error, undefined);
  const entries = records(file);
  const setModel = entries.find((entry) => entry.method === 'session/set_model');
  assert.deepEqual(setModel?.params, { sessionId: 'ses_mock', modelId: 'vendor/cheap' }, 'the node model reaches the agent over ACP');
  assert.ok(entries.indexOf(setModel!) < entries.findIndex((entry) => entry.method === 'session/prompt'), 'the model is set before the turn starts');
});

test('a model the agent does not advertise fails instead of silently using its default', async () => {
  const result = await acp('normal', { model: 'vendor/unknown' });
  assert.match(result.error ?? '', /does not offer model "vendor\/unknown"/);
});

test('no model leaves the agent default untouched', async () => {
  const file = path.join(tmp(), 'no-model.jsonl');
  const result = await acp('normal', { env: { ...process.env, FAKE_ACP_RECORD: file } });
  assert.equal(result.error, undefined);
  assert.ok(!records(file).some((entry) => entry.method === 'session/set_model'));
});

test('ACP nodes with different models each get their own session/set_model', async () => {
  const file = path.join(tmp(), 'per-node-models.jsonl');
  const previous = process.env.FAKE_ACP_RECORD;
  process.env.FAKE_ACP_RECORD = file;
  try {
    const run = await runWorkflow(
      chain([
        agentNode({ model: 'vendor/cheap' }),
        { id: 'second', type: 'agent', position: at, config: { provider: 'acp-test', prompt: 'second work', model: 'vendor/strong' } },
      ]),
      { runId: 'acp-models-run', providers: [provider('normal', { models: ['vendor/default', 'vendor/cheap', 'vendor/strong'] }), ...BUILTIN_PROVIDERS] },
    );
    assert.equal(run.status, 'succeeded', run.error ?? run.nodes.work?.error ?? run.nodes.second?.error ?? '');
    assert.deepEqual(
      records(file).filter((entry) => entry.method === 'session/set_model').map((entry) => entry.params.modelId),
      ['vendor/cheap', 'vendor/strong'],
      'each node runs on the model selected for it, not the provider default',
    );
    assert.equal(run.nodes.work.inputs!.model, 'vendor/cheap');
    assert.equal(run.nodes.second.inputs!.model, 'vendor/strong');
  } finally {
    if (previous === undefined) delete process.env.FAKE_ACP_RECORD; else process.env.FAKE_ACP_RECORD = previous;
  }
});

test('a cancelled turn returns the cancelled stop reason and reaps the agent', async () => {
  const ac = new AbortController();
  let pid: number | undefined;
  const started = Date.now();
  const pending = acp('slow', { signal: ac.signal, killGraceMs: 300, onSpawn: (value: number) => { pid = value; } });
  setTimeout(() => ac.abort(), 150);
  const result = await pending;
  assert.equal(result.cancelled, true);
  assert.equal(result.stopReason, 'cancelled');
  assert.ok(Date.now() - started < 5000, 'cancellation settles promptly');
  if (pid) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.throws(() => process.kill(pid!, 0), 'agent process is gone');
  }
});

test('a timed-out turn is reported as timedOut', async () => {
  const result = await acp('slow', { timeoutMs: 150, killGraceMs: 200 });
  assert.equal(result.timedOut, true);
  assert.equal(result.cancelled, false);
});

test('malformed stdout is ignored without losing the turn', async () => {
  const result = await acp('malformed');
  assert.equal(result.error, undefined);
  assert.equal(result.text, 'Hello from fake ACP.');
  assert.match(result.stderr, /malformed stdout line/);
});

test('protocol and startup failures are clear errors', async () => {
  const version = await acp('version');
  assert.match(version.error ?? '', /protocol version 2 is not supported/);

  const auth = await acp('auth');
  assert.match(auth.error ?? '', /Authentication required/);

  const crash = await acp('crash');
  assert.match(crash.error ?? '', /exited before the turn completed/);

  const missing = await runAcpPrompt({ cmd: '/nonexistent/orc-acp-test', args: [], prompt: 'x', permission: 'reject' });
  assert.match(missing.error ?? '', /ACP executable not found/);
});

test('session/load resumes the agent-named conversation, session/resume is used when advertised', async () => {
  for (const [mode, method] of [['load', 'session/load'], ['resume', 'session/resume']] as const) {
    const file = path.join(tmp(), 'resume.jsonl');
    const result = await acp(mode, {
      sessionId: 'ses_existing',
      resume: true,
      env: { ...process.env, FAKE_ACP_RECORD: file },
    });
    assert.equal(result.error, undefined);
    assert.equal(result.sessionId, 'ses_existing');
    assert.equal(result.text, 'resumed reply');
    assert.equal(records(file).find((entry) => entry.method === method)?.params?.sessionId, 'ses_existing');
    assert.ok(!records(file).some((entry) => entry.method === 'session/new'), 'no fresh session when resuming');
  }
});

test('ACP agents run as workflow nodes alongside CLI providers', async () => {
  const events: RunEvent[] = [];
  const run = await runWorkflow(
    chain([
      agentNode({}),
      { id: 'cli', type: 'agent', position: at, config: { provider: 'custom', command: process.execPath, args: [CLI, 'echo', 'cli answer'], prompt: 'cli work' } },
    ]),
    { runId: 'acp-run', providers: [provider(), ...BUILTIN_PROVIDERS], onEvent: (event) => events.push(event) },
  );
  assert.equal(run.status, 'succeeded', run.error ?? run.nodes.work?.error ?? '');
  assert.equal(run.nodes.work.outputs!.text, 'Hello from fake ACP.');
  assert.equal(run.nodes.work.sessionId, 'ses_mock');
  assert.equal(run.nodes.cli.outputs!.text, 'cli answer');
  const acpEvents = events.filter((event) => event.type === 'acp');
  assert.ok(acpEvents.length >= 4, 'ACP progress reached the run event stream');
  assert.ok(acpEvents.some((event) => event.type === 'acp' && event.update.kind === 'tool'));
});

test('providers without ACP keep using their original CLI path', async () => {
  const cliProvider = ProviderDef.parse({
    id: 'plain-cli', name: 'Plain CLI', kind: 'custom', command: process.execPath,
    args: [CLI, 'echo', 'legacy answer'],
  });
  const run = await runWorkflow(chain([agentNode({ provider: 'plain-cli', args: [], prompt: 'legacy' })]), {
    runId: 'legacy-run', providers: [cliProvider, ...BUILTIN_PROVIDERS],
  });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.work.outputs!.text, 'legacy answer');
  assert.equal(run.nodes.work.inputs!.execution, undefined, 'no ACP execution marker on a CLI run');
});

test('explicit ACP with a missing executable fails clearly; AUTO falls back to CLI', async () => {
  const broken = ProviderDef.parse({
    id: 'acp-test', name: 'ACP Test', kind: 'custom', command: process.execPath,
    execution: 'acp', acp: { command: '/nonexistent/orc-acp-test', args: [] },
  });
  // Validation resolves providers up front: an unavailable explicit ACP executable stops the run with a clear error.
  await assert.rejects(
    runWorkflow(chain([agentNode({ args: [CLI, 'echo', 'unused'] })]), { runId: 'missing-run', providers: [broken] }),
    /ACP executable not found/,
  );

  const auto = ProviderDef.parse({
    id: 'acp-test', name: 'ACP Test', kind: 'custom', command: process.execPath,
    args: [CLI, 'echo', 'auto fell back'], execution: 'auto',
    acp: { command: '/nonexistent/orc-acp-test', args: [] },
  });
  const fellBack = await runWorkflow(chain([agentNode({ args: [], prompt: 'auto' })]), {
    runId: 'auto-run', providers: [auto],
  });
  assert.equal(fellBack.status, 'succeeded', fellBack.error ?? '');
  assert.equal(fellBack.nodes.work.outputs!.text, 'auto fell back');

  const autoAcp = ProviderDef.parse({
    id: 'acp-test', name: 'ACP Test', kind: 'opencode', execution: 'auto',
    acp: { command: process.execPath, args: [ACP, 'normal'] },
  });
  const preferred = await runWorkflow(chain([agentNode({})]), { runId: 'auto-acp', providers: [autoAcp] });
  assert.equal(preferred.status, 'succeeded', preferred.error ?? '');
  assert.equal(preferred.nodes.work.outputs!.text, 'Hello from fake ACP.');
  assert.equal(preferred.nodes.work.inputs!.execution, 'acp');
});

test('Windows batch shims resolve to their Node entry, or fail with an actionable error', () => {
  const root = tmp();
  const shimDir = path.join(root, 'bin');
  const entry = path.join(shimDir, 'node_modules', 'fake-acp', 'bin', 'run.js');
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.writeFileSync(entry, 'console.log("fake");\n');
  const shim = path.join(shimDir, 'fake-acp.cmd');
  fs.writeFileSync(shim, '@ECHO off\r\n"%dp0%\\node.exe" "%dp0%\\node_modules\\fake-acp\\bin\\run.js" %*\r\n');

  assert.equal(windowsShimTarget(shim), entry, 'npm shim resolves to its JS entry');

  const bare = path.join(tmp(), 'bare.cmd');
  fs.writeFileSync(bare, '@echo off\n');
  const descriptor = Object.getOwnPropertyDescriptor(process, 'platform')!;
  try {
    Object.defineProperty(process, 'platform', { ...descriptor, value: 'win32' });
    assert.equal(acpExecutable(shim).path, shim, 'a resolvable shim is available');
    const launch = prepareAcpSpawn(shim, ['--acp']);
    assert.deepEqual(launch.args, [entry, '--acp']);
    assert.ok(/node(\.exe)?$/i.test(launch.cmd) || launch.cmd === process.execPath, 'the shim runs under Node'); // Windows resolves node.exe
    assert.match(acpExecutable(bare).error ?? '', /Node entry could not be resolved/);
  } finally {
    Object.defineProperty(process, 'platform', descriptor);
  }
});

test('a locally installed adapter launches through node, not an npx shim', () => {
  const root = tmp();
  const packageDir = path.join(root, 'node_modules', '@agentclientprotocol', 'fake-acp');
  const entry = path.join(packageDir, 'bin', 'run.js');
  fs.mkdirSync(path.dirname(entry), { recursive: true });
  fs.writeFileSync(entry, 'console.log("fake");\n');
  fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name: '@agentclientprotocol/fake-acp', bin: { 'fake-acp': 'bin/run.js' } }));

  const resolved = adapterCommand(root, '@agentclientprotocol/fake-acp');
  assert.ok('command' in resolved);
  assert.deepEqual(resolved.args, [entry]);
  assert.ok(/node(\.exe)?$/i.test(resolved.command) || resolved.command === process.execPath, 'the adapter runs under Node'); // Windows resolves node.exe
  const missing = adapterCommand(root, '@agentclientprotocol/missing');
  assert.ok('error' in missing && /not found/.test(missing.error));
});

test('ACP session reuse is valid without a {{sessionId}} template', () => {
  const { issues } = validate(chain([agentNode({ reuseSession: true })]), [provider()]);
  assert.ok(!issues.some((issue) => issue.code === 'V27'), issues.map((issue) => issue.message).join('; '));
});
