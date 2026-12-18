import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/core/store.ts';
import { BUILTIN_PROVIDERS, ProviderDef, Workflow } from '../src/core/schema.ts';
import { demoteDisabledProvider, moveProvider, resolveProvider } from '../src/core/adapters.ts';
import { validate } from '../src/core/graph.ts';
import { runWorkflow } from '../src/core/engine.ts';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';

const config = { provider: 'claude', prompt: 'Task', args: [], retries: 0 };
const workflow = Workflow.parse({ schemaVersion: 1, id: 'disabled-provider', name: 'Disabled provider', nodes: [
  { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: { provider: 'claude' } },
  { id: 'agent', type: 'agent', position: { x: 300, y: 0 }, config: { prompt: 'Task' } },
  { id: 'end', type: 'end', position: { x: 600, y: 0 } },
], edges: [{ id: 'a', source: 'start', target: 'agent' }, { id: 'b', source: 'agent', target: 'end' }] });

test('disabled providers are rejected by resolution and inherited workflow preflight', async () => {
  const providers = BUILTIN_PROVIDERS.map(p => p.id === 'claude' ? ProviderDef.parse({ ...p, enabled: false }) : p);
  assert.throws(() => resolveProvider(config, providers), /disabled.*enable.*Providers/i);
  assert.ok(validate(workflow, providers).issues.some(issue => issue.nodeId === 'agent' && /disabled/i.test(issue.message)));
  await assert.rejects(runWorkflow(workflow, { runId: 'disabled', providers }), /disabled/i);
  assert.ok(resolveProvider(config, providers.map(p => ({ ...p, enabled: true }))));
});

const inherited = Workflow.parse({ schemaVersion: 1, id: 'inherited-provider', name: 'Inherited provider', nodes: [
  { id: 'start', type: 'start', position: { x: 0, y: 0 } },
  { id: 'agent', type: 'agent', position: { x: 300, y: 0 }, config: { prompt: 'Task' } },
  { id: 'end', type: 'end', position: { x: 600, y: 0 } },
], edges: [{ id: 'a', source: 'start', target: 'agent' }, { id: 'b', source: 'agent', target: 'end' }] });

test('without a Start provider, the first enabled provider is the default', () => {
  const withDisabled = (...ids: string[]) => BUILTIN_PROVIDERS.map(p => ids.includes(p.id) ? ProviderDef.parse({ ...p, enabled: false }) : p);
  const nodeConfig = { prompt: 'Task', args: [], retries: 0 };
  assert.equal(resolveProvider(nodeConfig, withDisabled()).def.id, 'claude', 'first entry when all are enabled');
  assert.equal(resolveProvider(nodeConfig, withDisabled('claude')).def.id, 'codex', 'skips the disabled entry');
  assert.equal(resolveProvider(nodeConfig, withDisabled('claude', 'codex')).def.id, 'pi');
  assert.deepEqual(validate(inherited, withDisabled('claude')).issues.filter(issue => /disabled|unknown provider|no provider/i.test(issue.message)), []);
  for (const none of [withDisabled('claude', 'codex', 'pi', 'omp', 'hermes', 'opencode', 'freehand', 'custom'), []]) {
    assert.throws(() => resolveProvider(nodeConfig, none), /no provider available/i);
  }
});

test('built-in workflows inherit the enabled provider when Claude Code is disabled', () => {
  const providers = BUILTIN_PROVIDERS.map(p => p.id === 'claude' ? ProviderDef.parse({ ...p, enabled: false }) : p);
  for (const template of WORKFLOW_TEMPLATES) {
    const issues = validate(template, providers).issues.filter(issue => /disabled|unknown provider/i.test(issue.message));
    assert.deepEqual(issues, [], `${template.id} should not name a disabled provider`);
  }
});

test('disable, remove, empty list and restoring built-ins persist across store restarts', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-provider-management-'));
  try {
    let store = createStore(dir);
    const providers = store.getProviders();
    providers[0] = ProviderDef.parse({ ...providers[0], enabled: false, args: ['--retained'] });
    const custom = ProviderDef.parse({ id: 'extra', name: 'Extra', kind: 'custom', command: 'cat', enabled: false });
    store.saveProviders([...providers.filter(p => p.id !== 'pi'), custom]);
    store = createStore(dir);
    assert.ok(!store.getProviders().some(p => p.id === 'pi'));
    assert.equal(store.getProviders()[0].enabled, false);
    assert.deepEqual(store.getProviders()[0].args, ['--retained']);
    assert.equal(store.getProviders().find(p => p.id === 'extra')!.enabled, false);
    assert.throws(() => resolveProvider({ ...config, provider: 'pi' }, store.getProviders()), /unknown provider/);
    store.saveProviders([]);
    assert.deepEqual(createStore(dir).getProviders(), []);
    store.saveProviders(BUILTIN_PROVIDERS);
    assert.deepEqual(createStore(dir).getProviders(), BUILTIN_PROVIDERS);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'providers.json'), 'utf8')), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('user provider order persists and drives the default', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-provider-order-'));
  try {
    const nodeConfig = { prompt: 'Task', args: [], retries: 0 };
    let store = createStore(dir);
    const providers = store.getProviders();
    store.saveProviders([providers[2], ...providers.slice(3), ...providers.slice(0, 2)]);
    store = createStore(dir);
    assert.equal(store.getProviders()[0].id, 'pi', 'the saved order survives a store restart');
    assert.equal(resolveProvider(nodeConfig, store.getProviders()).def.id, 'pi', 'the first enabled provider in the saved order is the default');
    const list = store.getProviders();
    const custom = list.find((p) => p.id === 'custom')!;
    store.saveProviders([custom, ...list.filter((p) => p.id !== 'custom')]);
    assert.equal(createStore(dir).getProviders()[0].id, 'custom', 'a later save replaces the previous order');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('disabling the first enabled provider moves it under the last enabled one', () => {
  const disable = (id: string) => BUILTIN_PROVIDERS.map((p) => (p.id === id ? ProviderDef.parse({ ...p, enabled: false }) : p));
  const demoted = demoteDisabledProvider(disable('claude'), 'claude');
  assert.deepEqual(demoted.map((p) => p.id), ['codex', 'pi', 'omp', 'hermes', 'opencode', 'freehand', 'custom', 'claude'], 'the disabled default lands under the last enabled provider');
  assert.equal(demoted.find((p) => p.id === 'claude')!.enabled, false, 'the demoted entry keeps its disabled state');
  assert.deepEqual(demoteDisabledProvider(disable('pi'), 'pi'), disable('pi'), 'disabling a non-first provider does not reorder');
  const allDisabled = BUILTIN_PROVIDERS.map((p) => ProviderDef.parse({ ...p, enabled: false }));
  assert.deepEqual(demoteDisabledProvider(allDisabled, 'claude').map((p) => p.id), ['codex', 'pi', 'omp', 'hermes', 'opencode', 'freehand', 'custom', 'claude'], 'with nothing else enabled it appends at the end');
  const single = [ProviderDef.parse({ id: 'solo', name: 'Solo', kind: 'custom', command: 'cat', enabled: false })];
  assert.deepEqual(demoteDisabledProvider(single, 'solo'), single, 'a single provider list is unchanged');
  assert.deepEqual(demoteDisabledProvider(BUILTIN_PROVIDERS, 'ghost'), BUILTIN_PROVIDERS, 'an unknown id is a no-op');
});

test('order file is optional: missing or corrupt falls back to catalog order', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-provider-order-optional-'));
  const orderFile = path.join(dir, 'provider-order.json');
  const catalogOrder = BUILTIN_PROVIDERS.map((p) => p.id);
  try {
    let store = createStore(dir);
    const providers = store.getProviders();
    store.saveProviders([providers[1], ...providers.slice(2), providers[0]]);
    store = createStore(dir);
    assert.equal(store.getProviders()[0].id, 'codex', 'sanity: the order file is written on save');
    fs.rmSync(orderFile);
    assert.deepEqual(createStore(dir).getProviders().map((p) => p.id), catalogOrder, 'a missing order file falls back to catalog order');
    fs.writeFileSync(orderFile, 'not json');
    assert.deepEqual(createStore(dir).getProviders().map((p) => p.id), catalogOrder, 'a corrupt order file falls back to catalog order');
    fs.writeFileSync(orderFile, JSON.stringify(['only', 'a', 'string']));
    assert.deepEqual(createStore(dir).getProviders().map((p) => p.id), catalogOrder, 'a non-list order file falls back to catalog order');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('order file with unknown or stale ids is ignored', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-provider-order-stale-'));
  try {
    createStore(dir).saveProviders(BUILTIN_PROVIDERS);
    fs.writeFileSync(path.join(dir, 'provider-order.json'), JSON.stringify(['ghost', 'claude', 'ghost2', 'custom']));
    assert.deepEqual(createStore(dir).getProviders().map((p) => p.id), ['claude', 'custom', 'codex', 'pi', 'omp', 'hermes', 'opencode', 'freehand'], 'unknown ids are skipped and unordered providers keep their relative order after the known ones');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('legacy provider overrides stay enabled and retain the remaining built-ins', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-provider-legacy-'));
  try {
    fs.writeFileSync(path.join(dir, 'providers.json'), JSON.stringify([{ id: 'claude', name: 'My Claude', kind: 'claude', command: '/opt/my-claude' }]));
    const providers = createStore(dir).getProviders();
    assert.deepEqual(providers.map(p => p.id), BUILTIN_PROVIDERS.map(p => p.id));
    assert.notEqual(providers[0].enabled, false);
    assert.equal(resolveProvider(config, providers).command, '/opt/my-claude');
    assert.equal(ProviderDef.parse({ id: 'old', name: 'Old', kind: 'custom' }).enabled === false, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('moveProvider reorders to the indicated absolute index, matching the drop mapping', () => {
  const list = [
    ProviderDef.parse({ id: 'a', name: 'A', kind: 'custom', command: 'cat' }),
    ProviderDef.parse({ id: 'b', name: 'B', kind: 'custom', command: 'cat' }),
    ProviderDef.parse({ id: 'c', name: 'C', kind: 'custom', command: 'cat' }),
  ];
  const ids = (providers: ProviderDef[]) => providers.map((p) => p.id);
  assert.deepEqual(ids(moveProvider(list, 'a', 2)), ['b', 'a', 'c'], 'drag a below row 1 (the drop mapping passes toIndex=2)');
  assert.deepEqual(ids(moveProvider(list, 'c', 0)), ['c', 'a', 'b'], 'drop above the first row');
  assert.deepEqual(ids(moveProvider(list, 'a', 3)), ['b', 'c', 'a'], 'append past the end lands at the end');
  assert.deepEqual(ids(moveProvider(list, 'b', 3)), ['a', 'c', 'b'], 'mid-list drop below the last row');
});

test('moveProvider is a no-op for the self slot, unknown id and clamps out-of-range indexes', () => {
  const list = [
    ProviderDef.parse({ id: 'a', name: 'A', kind: 'custom', command: 'cat' }),
    ProviderDef.parse({ id: 'b', name: 'B', kind: 'custom', command: 'cat' }),
    ProviderDef.parse({ id: 'c', name: 'C', kind: 'custom', command: 'cat' }),
  ];
  const ids = (providers: ProviderDef[]) => providers.map((p) => p.id);
  assert.deepEqual(ids(moveProvider(list, 'b', 1)), ['a', 'b', 'c'], 'dropping above the item’s own row leaves the order unchanged');
  assert.deepEqual(ids(moveProvider(list, 'b', 2)), ['a', 'b', 'c'], 'dropping below the item’s own row leaves the order unchanged');
  assert.equal(moveProvider(list, 'ghost', 0), list, 'an unknown id returns the same list');
  assert.deepEqual(ids(moveProvider(list, 'c', -1)), ['c', 'a', 'b'], 'a negative index clamps to the top');
  assert.deepEqual(ids(moveProvider(list, 'a', 99)), ['b', 'c', 'a'], 'an index past the end clamps to the last slot');
});

test('moveProvider does not mutate its input', () => {
  const list = [
    ProviderDef.parse({ id: 'a', name: 'A', kind: 'custom', command: 'cat' }),
    ProviderDef.parse({ id: 'b', name: 'B', kind: 'custom', command: 'cat' }),
    ProviderDef.parse({ id: 'c', name: 'C', kind: 'custom', command: 'cat' }),
  ];
  const snapshot = structuredClone(list);
  moveProvider(list, 'a', 2);
  assert.deepEqual(list, snapshot);
});
