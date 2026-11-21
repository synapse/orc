import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickEffort, pickModel, pickPermissionMode, resolveProvider } from '../src/core/adapters.ts';
import { ProviderDef } from '../src/core/schema.ts';

const provider = (overrides: Record<string, unknown>) => ProviderDef.parse({ id: 'p', name: 'P', kind: 'custom', ...overrides });

test('model precedence: node, then the provider list, then its legacy default', () => {
  const table: [string, { model?: string }, Record<string, unknown>, string | undefined][] = [
    ['the node names one', { model: 'node-model' }, { models: ['provider-model'], defaultModel: 'legacy' }, 'node-model'],
    ['the provider list comes next', {}, { models: ['provider-model'], defaultModel: 'legacy' }, 'provider-model'],
    ['the legacy default fills a list-less provider', {}, { defaultModel: 'legacy' }, 'legacy'],
    ['nothing anywhere leaves the CLI default', {}, {}, undefined],
  ];
  for (const [what, config, definition, expected] of table) assert.equal(pickModel(config, provider(definition)), expected, what);
});

test('effort and permission precedence: the node, then the provider default, then the CLI', () => {
  assert.equal(pickEffort({ effort: 'high' }), 'high');
  assert.equal(pickEffort({}), undefined);
  assert.equal(pickPermissionMode({ permissionMode: 'acceptEdits' }, provider({ defaultPermissionMode: 'plan' })), 'acceptEdits');
  assert.equal(pickPermissionMode({}, provider({ defaultPermissionMode: 'plan' })), 'plan');
  assert.equal(pickPermissionMode({}, provider({})), undefined);
});

test('resolveProvider applies the same cascade to a node', () => {
  const providers = [provider({ models: ['provider-model'], efforts: ['low', 'high'], defaultPermissionMode: 'plan' })];
  const plain = resolveProvider({ prompt: '', args: [], retries: 0 }, providers);
  assert.deepEqual([plain.model, plain.effort, plain.permissionMode], ['provider-model', undefined, 'plan']);
  const chosen = resolveProvider({ prompt: '', args: [], retries: 0, model: 'node-model', effort: 'high', permissionMode: 'acceptEdits' }, providers);
  assert.deepEqual([chosen.model, chosen.effort, chosen.permissionMode], ['node-model', 'high', 'acceptEdits']);
});
