import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveProvider, repairCodexSettings, adapters } from '../src/core/adapters.ts';
import { validate } from '../src/core/graph.ts';
import { BUILTIN_PROVIDERS, Workflow } from '../src/core/schema.ts';

const config = { provider: 'codex', prompt: 'Review the code', args: [], retries: 0 };

test('explicit Codex repair removes Claude tool lists and uses the selected sandbox', () => {
  const original = { ...config, args: ['--allowedTools', 'Read', 'Grep', '--add-dir', '/tmp', '--disallowed-tools=Bash', '--ephemeral'], permissionMode: 'acceptEdits' };
  const repaired = repairCodexSettings(original, 'workspace-write');
  assert.deepEqual(repaired.args, ['--add-dir', '/tmp', '--ephemeral']);
  const invocation = adapters.codex.build(resolveProvider(repaired, BUILTIN_PROVIDERS), 'Review');
  assert.ok(invocation.args.includes('workspace-write'));
  assert.ok(!invocation.args.some((arg) => /allowedTools|acceptEdits|^Read$|^Grep$|Bash/.test(arg)));
  assert.equal(original.permissionMode, 'acceptEdits');
  assert.equal(original.args[0], '--allowedTools');
});

test('Codex repair preserves unrelated options and literal arguments after the terminator', () => {
  for (const flag of ['--allowedTools', '--allowed-tools', '--disallowedTools', '--disallowed-tools']) {
    for (const args of [[flag, 'Read Grep', '--ephemeral'], [`${flag}=Read`, '--ephemeral'], [flag, '--ephemeral']]) {
      assert.deepEqual(repairCodexSettings({ ...config, args }, 'read-only').args, ['--ephemeral']);
    }
  }
  assert.deepEqual(repairCodexSettings({ ...config, args: ['--', '--allowedTools', 'literal'] }, 'read-only').args, ['--', '--allowedTools', 'literal']);
});

test('Codex rejects Claude tool restrictions and permission modes with actionable errors', () => {
  assert.throws(() => resolveProvider({ ...config, args: ['--allowedTools', 'Read Grep', '--add-dir', '/tmp'], permissionMode: 'acceptEdits' }, BUILTIN_PROVIDERS), (error: Error) => {
    assert.match(error.message, /--allowedTools.*Claude/);
    assert.match(error.message, /acceptEdits/);
    assert.match(error.message, /read-only.*workspace-write.*danger-full-access/);
    return true;
  });
  assert.throws(() => resolveProvider({ ...config, args: ['--allowedTools=Read'] }, BUILTIN_PROVIDERS), /--allowedTools/);
  assert.throws(() => resolveProvider(config, BUILTIN_PROVIDERS.map((p) => p.id === 'codex' ? { ...p, args: ['--disallowedTools', 'Bash'] } : p)), /Preferences.*Providers/);
});

test('preflight catches inherited Codex incompatibilities on the affected node', () => {
  const workflow = Workflow.parse({ schemaVersion: 1, id: 'compatibility', name: 'Compatibility', nodes: [
    { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: { provider: 'codex' } },
    { id: 'devil', name: 'Devil verification', type: 'agent', position: { x: 300, y: 0 }, config: { prompt: 'Review', args: ['--allowedTools', 'Read'], permissionMode: 'acceptEdits' } },
    { id: 'end', type: 'end', position: { x: 600, y: 0 } },
  ], edges: [{ id: 'a', source: 'start', target: 'devil' }, { id: 'b', source: 'devil', target: 'end' }] });
  assert.ok(validate(workflow).issues.some((issue) => issue.nodeId === 'devil' && issue.message.includes('--allowedTools')));
});

test('valid Codex arguments and Claude restrictions remain unchanged', () => {
  const args = ['--add-dir', '/tmp', '--ephemeral'];
  assert.deepEqual(resolveProvider({ ...config, args, permissionMode: 'workspace-write' }, BUILTIN_PROVIDERS).args, args);
  const claude = { ...config, provider: 'claude', args: ['--allowedTools', 'Read Grep'], permissionMode: 'acceptEdits' };
  assert.deepEqual(resolveProvider(claude, BUILTIN_PROVIDERS).args, claude.args);
  assert.deepEqual(resolveProvider({ ...claude, provider: 'custom', command: 'my-cli' }, BUILTIN_PROVIDERS).args, claude.args);
});
