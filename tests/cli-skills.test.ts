import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adapters, resolveProvider } from '../src/core/adapters.ts';
import { BUILTIN_PROVIDERS, ProviderDef } from '../src/core/schema.ts';

const config = { prompt: '', args: [], retries: 0 };
const invocation = (kind: 'claude' | 'codex' | 'pi' | 'omp' | 'hermes', useCliSkills?: boolean, useHooks?: boolean) => {
  const provider = ProviderDef.parse({ id: kind, kind, name: kind, useCliSkills, useHooks });
  return adapters[kind].build(resolveProvider({ ...config, provider: kind }, [provider]), 'Attached Orc skill instructions');
};

test('workflow CLIs disable automatic skills by default while retaining the Orc prompt', () => {
  const claude = invocation('claude');
  assert.ok(claude.args.includes('--disable-slash-commands'));
  const codex = invocation('codex');
  assert.ok(codex.args.includes('skills.include_instructions=false'));
  assert.ok(codex.args.includes('skills.bundled.enabled=false'));
  const pi = invocation('pi');
  assert.ok(pi.args.includes('--no-skills'));
  const omp = invocation('omp');
  assert.ok(omp.args.includes('--no-skills'));
  const hermes = invocation('hermes');
  assert.ok(hermes.args.includes('--ignore-rules'));
  for (const built of [claude, codex, pi, omp, hermes]) assert.ok(built.args.includes('Attached Orc skill instructions'));
});

test('CLI skill opt-in is independent of hooks and survives provider persistence parsing', () => {
  assert.ok(!invocation('claude', true).args.includes('--disable-slash-commands'));
  assert.ok(!invocation('codex', true).args.includes('skills.include_instructions=false'));
  assert.ok(!invocation('pi', true).args.includes('--no-skills'));
  assert.ok(!invocation('omp', true).args.includes('--no-skills'));
  assert.ok(!invocation('hermes', true).args.includes('--ignore-rules'));
  assert.ok(invocation('claude', false, true).args.includes('--disable-slash-commands'));
  assert.ok(!invocation('claude', false, true).args.includes('--settings'));
  assert.equal(ProviderDef.parse({ ...BUILTIN_PROVIDERS[0], useCliSkills: true }).useCliSkills, true);
});

test('custom CLI commands and explicit provider arguments remain intact', () => {
  const provider = ProviderDef.parse({ id: 'custom', kind: 'custom', name: 'Custom', command: 'my-agent', args: ['--mine', '{{prompt}}'] });
  const built = adapters.custom.build(resolveProvider({ ...config, provider: 'custom' }, [provider]), 'Task');
  assert.deepEqual(built.args, ['--mine', 'Task']);
});
