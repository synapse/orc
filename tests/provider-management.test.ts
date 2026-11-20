import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/core/store.ts';
import { BUILTIN_PROVIDERS, ProviderDef, Workflow } from '../src/core/schema.ts';
import { resolveProvider } from '../src/core/adapters.ts';
import { validate } from '../src/core/graph.ts';
import { runWorkflow } from '../src/core/engine.ts';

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
