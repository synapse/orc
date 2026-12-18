import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUILTIN_PROVIDERS, loadBuiltinProviders, providerPermissions } from '../src/core/schema.ts';
import { adapters, resolveProvider } from '../src/core/adapters.ts';
import { createStore } from '../src/core/store.ts';

const read = () => JSON.parse(fs.readFileSync(new URL('../src/core/data/providers.json', import.meta.url), 'utf8'));
const config = { prompt: '', args: [], retries: 0 };

test('JSON defines provider defaults and complete invocation templates, and supports new providers', () => {
  const source = read();
  const codex = source.find((p: { id: string }) => p.id === 'codex');
  codex.invocation.args.unshift('--from-edited-json');
  const added = { id: 'another-agent', name: 'Another agent', kind: 'custom', command: 'another', args: ['--extra'], invocation: { args: ['run', '{{args}}', { when: 'model', args: ['--model', '{{model}}'] }, '--message', '{{prompt}}'] } };
  const providers = loadBuiltinProviders([...source, added]);
  assert.ok(providers.every(p => p.builtin));
  const built = adapters.codex.build(resolveProvider({ ...config, provider: 'codex' }, providers), 'Task');
  assert.equal(built.args[0], '--from-edited-json');
  const custom = adapters.custom.build(resolveProvider({ ...config, provider: added.id, model: 'm' }, providers), 'Task {{model}}');
  assert.deepEqual(custom.args, ['run', '--extra', '--model', 'm', '--message', 'Task {{model}}']);
  assert.equal(custom.stdin, undefined);
  assert.equal(custom.cmd, 'another');
});

test('invalid JSON provider definitions fail explicitly', () => {
  const source = read();
  assert.throws(() => loadBuiltinProviders([...source, source[0]]), /unique/i);
  assert.throws(() => loadBuiltinProviders([{ ...source[0], kind: 'unknown' }]));
  assert.throws(() => loadBuiltinProviders([{ ...source[0], invocation: { args: [{ when: 'typo', args: [] }] } }]));
});

test('provider persistence retains templates, upgrades legacy overrides and saves only intentional overrides', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-provider-catalog-'));
  try {
    const store = createStore(dir);
    store.saveProviders(store.getProviders());
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'providers.json'), 'utf8')), []);
    fs.writeFileSync(path.join(dir, 'providers.json'), JSON.stringify([{ id: 'codex', name: 'My Codex', kind: 'codex', args: ['--extra'] }]));
    const legacy = store.getProviders().find(p => p.id === 'codex')!;
    assert.deepEqual(legacy.invocation, BUILTIN_PROVIDERS.find(p => p.id === 'codex')!.invocation);
    assert.equal(legacy.name, 'My Codex');
    const providers = store.getProviders();
    const edited = providers.find(p => p.id === 'pi')!;
    edited.invocation = { args: ['--task', '{{prompt}}'] };
    store.saveProviders(providers);
    assert.deepEqual(store.getProviders().find(p => p.id === 'pi')!.invocation, edited.invocation);
    assert.deepEqual(adapters.pi.build(resolveProvider({ ...config, provider: 'pi' }, store.getProviders()), 'Task').args, ['--task', 'Task']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('catalog invocations preserve complete CLI argument order and optional settings', () => {
  const build = (provider: string) => {
    const resolved = resolveProvider({ ...config, provider, model: 'chosen model', effort: 'high', permissionMode: provider === 'codex' ? 'workspace-write' : 'plan', args: ['--extra', 'one argument'] }, BUILTIN_PROVIDERS);
    return adapters[resolved.kind].build(resolved, 'Full task');
  };
  assert.deepEqual(build('claude').args, ['-p', 'Full task', '--output-format', 'stream-json', '--verbose', '--settings', '{"disableAllHooks":true}', '--disable-slash-commands', '--model', 'chosen model', '--effort', 'high', '--permission-mode', 'plan', '--extra', 'one argument']);
  assert.deepEqual(build('codex').args, ['exec', '--json', '--skip-git-repo-check', '-c', 'skills.include_instructions=false', '-c', 'skills.bundled.enabled=false', '-m', 'chosen model', '-c', 'model_reasoning_effort="high"', '--sandbox', 'workspace-write', '--extra', 'one argument', 'Full task']);
  assert.deepEqual(build('pi').args, ['--tools', 'read,grep,find,ls', '-p', '-a', '--mode', 'json', '--no-session', '--no-skills', '--model', 'chosen model', '--thinking', 'high', '--extra', 'one argument', 'Full task']);
  assert.deepEqual(build('omp').args, ['-p', '--auto-approve', '--mode', 'json', '--no-session', '--no-skills', '--model', 'chosen model', '--thinking', 'high', '--extra', 'one argument', 'Full task']);
  assert.deepEqual(build('hermes').args, ['chat', '-q', 'Full task', '--format', 'stream-json', '--yolo', '--ignore-rules', '-m', 'chosen model', '--reasoning', 'high', '--extra', 'one argument']);
  assert.deepEqual(build('opencode').args, ['run', '--format', 'json', '--model', 'chosen model', '--auto', '--extra', 'one argument', 'Full task']);
  assert.deepEqual(build('freehand').args, ['-p', 'Full task', '--json', '--model', 'chosen model', '--effort', 'high', '--extra', 'one argument']);
  for (const kind of ['claude', 'codex', 'pi', 'omp', 'hermes', 'opencode', 'freehand'] as const) assert.equal(build(kind).stdin, undefined);
  const custom = resolveProvider({ ...config, provider: 'custom' }, BUILTIN_PROVIDERS);
  assert.deepEqual(adapters.custom.build(custom, 'Task'), { cmd: '', args: [], stdin: 'Task' });
});

test('OMP session template starts unnamed and resumes by id, and parses the Pi JSON events', () => {
  const omp = resolveProvider({ ...config, provider: 'omp' }, BUILTIN_PROVIDERS);
  assert.deepEqual(adapters.omp.build(omp, 'Go').args, ['-p', '--auto-approve', '--mode', 'json', '--no-session', '--no-skills', 'Go'], 'reuse off stays ephemeral');
  assert.deepEqual(adapters.omp.build({ ...omp, session: { id: 'session-a', resume: false } }, 'Go').args, ['-p', '--auto-approve', '--mode', 'json', '--no-skills', 'Go'], 'a fresh OMP round names no conversation');
  assert.deepEqual(adapters.omp.build({ ...omp, session: { id: 'session-a', resume: true } }, 'Go').args, ['-p', '--auto-approve', '--mode', 'json', '--resume', 'session-a', '--no-skills', 'Go'], 'a resumed OMP round passes the conversation id');
  assert.deepEqual(adapters.omp.parseLine('{"type":"session","version":3,"id":"session-a"}'), { sessionId: 'session-a' });
  assert.deepEqual(adapters.omp.parseLine('{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"hi"}],"usage":{"input":5,"output":6,"cacheRead":1,"cacheWrite":0,"totalTokens":12,"cost":{"total":0.02}}}}'), { text: 'hi', final: 'hi', usage: { input: 5, output: 6, cacheRead: 1, cacheWrite: 0, costUsd: 0.02 } });
});

test('Hermes session template resumes by id and parses the stream-json events', () => {
  const hermes = resolveProvider({ ...config, provider: 'hermes' }, BUILTIN_PROVIDERS);
  assert.deepEqual(adapters.hermes.build(hermes, 'Go').args, ['chat', '-q', 'Go', '--format', 'stream-json', '--yolo', '--ignore-rules'], 'reuse off stays ephemeral');
  assert.deepEqual(adapters.hermes.build({ ...hermes, session: { id: 'session-a', resume: false } }, 'Go').args, ['chat', '-q', 'Go', '--format', 'stream-json', '--yolo', '--ignore-rules'], 'a fresh Hermes round names no conversation');
  assert.deepEqual(adapters.hermes.build({ ...hermes, session: { id: 'session-a', resume: true } }, 'Go').args, ['chat', '-q', 'Go', '--format', 'stream-json', '--yolo', '--ignore-rules', '--resume', 'session-a'], 'a resumed Hermes round passes the conversation id');
  assert.deepEqual(adapters.hermes.parseLine('{"type":"system","subtype":"init","model":"","session_id":""}'), {}, 'an empty pre-binding init names no session');
  assert.deepEqual(adapters.hermes.parseLine('{"type":"system","subtype":"init","model":"m","session_id":"session-a"}'), { sessionId: 'session-a' });
  assert.deepEqual(adapters.hermes.parseLine('{"type":"text","text":"hi"}'), { text: 'hi' });
  assert.deepEqual(adapters.hermes.parseLine('{"type":"result","session_id":"session-b","exit_code":0,"text":"","tokens":{"input":5,"output":6,"total":11,"cache_read":1,"cache_write":2}}'), { sessionId: 'session-b', usage: { input: 5, output: 6, cacheRead: 1, cacheWrite: 2 } }, 'an empty final is omitted but the bound id and tokens still report');
  assert.deepEqual(adapters.hermes.parseLine('{"type":"result","session_id":"session-c","exit_code":0,"text":"done","tokens":{"input":5,"output":6,"total":11,"cache_read":0,"cache_write":0}}'), { final: 'done', sessionId: 'session-c', usage: { input: 5, output: 6, cacheRead: 0, cacheWrite: 0 } });
});

test('permission choices and labels load from JSON and saved legacy providers inherit them', () => {
  const source = read();
  const claude = source.find((p: { id: string }) => p.id === 'claude');
  assert.deepEqual(claude.permissions, ['plan', 'acceptEdits', 'auto', 'bypassPermissions']);
  claude.permissions = ['plan', 'edited-permission'];
  claude.permissionLabel = 'Edited permissions';
  const edited = loadBuiltinProviders(source).find(p => p.id === 'claude')!;
  assert.deepEqual(edited.permissions, ['plan', 'edited-permission']);
  assert.equal(edited.permissionLabel, 'Edited permissions');
  assert.deepEqual(providerPermissions(edited), { label: 'Edited permissions', options: [['plan', 'plan (read-only)'], ['edited-permission', 'edited-permission']] });
  assert.deepEqual(providerPermissions({ ...edited, permissions: [] }).options, []);
  assert.deepEqual(providerPermissions({ ...edited, permissions: undefined }).options.map(([mode]) => mode), ['plan', 'acceptEdits', 'auto', 'bypassPermissions']);
  assert.throws(() => loadBuiltinProviders([{ ...claude, permissions: 'invalid' }]));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-permissions-'));
  try {
    fs.writeFileSync(path.join(dir, 'providers.json'), JSON.stringify([{ id: 'claude', kind: 'claude', name: 'Legacy Claude' }]));
    const store = createStore(dir);
    const providers = store.getProviders();
    assert.deepEqual(providers[0].permissions, ['plan', 'acceptEdits', 'auto', 'bypassPermissions']);
    providers[0].permissions = ['plan'];
    store.saveProviders(providers);
    assert.deepEqual(store.getProviders()[0].permissions, ['plan']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('claude and codex built-ins ship with a non-empty model list, first is the default', () => {
  const claude = BUILTIN_PROVIDERS.find(p => p.id === 'claude')!;
  const codex = BUILTIN_PROVIDERS.find(p => p.id === 'codex')!;
  assert.ok(claude.models.length > 0, 'claude offers models');
  assert.ok(codex.models.length > 0, 'codex offers models');
  assert.equal(claude.models[0], 'opus', 'claude default stays first');
  for (const p of BUILTIN_PROVIDERS) {
    if (p.id === 'claude' || p.id === 'codex') continue;
    assert.deepEqual(p.models, [], `${p.id} stays without a default model list`);
  }
});
