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
  for (const none of [withDisabled('claude', 'codex', 'pi', 'omp', 'hermes', 'custom'), []]) {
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
