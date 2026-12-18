import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BUILTIN_PROVIDERS, ProviderDef, SkillDefinition, Workflow } from '../src/core/schema.ts';
import { runWorkflow } from '../src/core/engine.ts';

// The fake CLI is a POSIX executable (shebang), so these tests only run where it can be spawned directly.
const posixOnly = process.platform === 'win32' ? { skip: 'the argv-capture fixture is a POSIX executable' } : {};

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-provider-argv-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const SKILL = SkillDefinition.parse({
  id: 'skill-test',
  name: 'Test skill',
  description: 'A skill used by the argv tests.',
  icon: 'book-open',
  color: 'teal',
  instructions: 'Follow these steps.\nSecond line keeps ${{ braces }} literal.',
});
const SECOND = SkillDefinition.parse({
  id: 'skill-second',
  name: 'Second skill',
  description: 'Proves multiple skills reach the CLI.',
  icon: 'book-open',
  color: 'teal',
  instructions: 'Use the second skill as well.',
});
const TASK = 'Do the task';
const SKILL_TEXT = `--- SKILL: ${SKILL.name} ---\n${SKILL.instructions}\n--- END SKILL ---`;
const SECOND_TEXT = `--- SKILL: ${SECOND.name} ---\n${SECOND.instructions}\n--- END SKILL ---`;
/** What every provider receives: task plus both skills in attachment order. */
const PROMPT = `${TASK}\n\nADDITIONAL INSTRUCTIONS:\n\n${SKILL_TEXT}\n\n${SECOND_TEXT}`;

type ProviderId = 'claude' | 'codex' | 'pi' | 'omp' | 'hermes' | 'opencode' | 'freehand' | 'custom';
const builtin = (id: ProviderId) => BUILTIN_PROVIDERS.find((p) => p.id === id)!;
const provider = (id: ProviderId, patch: Partial<ProviderDef> = {}) => ProviderDef.parse({ ...builtin(id), ...patch });

interface Captured {
  argv: string[];
  run: Awaited<ReturnType<typeof runWorkflow>>;
}

/** Run one agent node with two dropped skills through the real engine and the fake CLI. */
async function capture(runId: string, providerDef: ProviderDef, config: Record<string, unknown> = {}): Promise<Captured> {
  const file = path.join(dir, `${runId}.json`);
  const def = ProviderDef.parse({ ...providerDef, env: { ...providerDef.env, ORC_CAPTURE_ARGV: file } });
  const doc = Workflow.parse({
    schemaVersion: 1,
    id: 'argv',
    name: 'Provider argv',
    skills: [SKILL, SECOND],
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 } },
      { id: 'agent', type: 'agent', position: { x: 1, y: 0 }, skillIds: [SKILL.id, SECOND.id], config: { provider: def.id, command: FAKE, prompt: TASK, ...config } },
      { id: 'end', type: 'end', position: { x: 2, y: 0 } },
    ],
    edges: [{ id: 'a', source: 'start', target: 'agent' }, { id: 'b', source: 'agent', target: 'end' }],
  });
  const run = await runWorkflow(doc, { runId, providers: [def] });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  const { argv } = JSON.parse(fs.readFileSync(file, 'utf8')) as { argv: string[] };
  assert.deepEqual(run.nodes.agent.inputs?.command, [FAKE, ...argv], 'the engine recorded the argv the CLI actually received');
  return { argv, run };
}

test('default argv for every provider carries both skills in the prompt', posixOnly, async () => {
  const claude = await capture('claude-default', provider('claude'));
  assert.deepEqual(claude.argv, ['-p', PROMPT, '--output-format', 'stream-json', '--verbose', '--settings', '{"disableAllHooks":true}', '--disable-slash-commands', '--model', 'opus']);
  assert.equal(claude.argv.filter((arg) => arg === PROMPT).length, 1, 'claude: the whole prompt is one argument');

  const codex = await capture('codex-default', provider('codex'));
  assert.deepEqual(codex.argv, ['exec', '--json', '--skip-git-repo-check', '-c', 'skills.include_instructions=false', '-c', 'skills.bundled.enabled=false', '-m', 'deepseek-v4.1-flash:cloud', PROMPT]);
  assert.equal(codex.argv.filter((arg) => arg === PROMPT).length, 1, 'codex: the whole prompt is one argument');

  const pi = await capture('pi-default', provider('pi'));
  assert.deepEqual(pi.argv, ['-p', '-a', '--mode', 'json', '--no-session', '--no-skills', PROMPT], 'pi: skills stay in the prompt');
  assert.equal(pi.run.nodes.agent.inputs?.prompt, PROMPT);

  const omp = await capture('omp-default', provider('omp'));
  assert.deepEqual(omp.argv, ['-p', '--auto-approve', '--mode', 'json', '--no-session', '--no-skills', PROMPT], 'omp: skills stay in the prompt');
  assert.equal(omp.argv.filter((arg) => arg === PROMPT).length, 1, 'omp: the whole prompt is one argument');

  const hermes = await capture('hermes-default', provider('hermes'));
  assert.deepEqual(hermes.argv, ['chat', '-q', PROMPT, '--format', 'stream-json', '--yolo', '--ignore-rules'], 'hermes: skills stay in the prompt');
  assert.equal(hermes.argv.filter((arg) => arg === PROMPT).length, 1, 'hermes: the whole prompt is one argument');

  const opencode = await capture('opencode-default', provider('opencode'));
  assert.deepEqual(opencode.argv, ['run', '--format', 'json', PROMPT], 'opencode: the prompt is the final argument');
  assert.equal(opencode.run.nodes.agent.inputs?.prompt, PROMPT);

  const freehand = await capture('freehand-default', provider('freehand'));
  assert.deepEqual(freehand.argv, ['-p', PROMPT, '--json'], 'freehand: the headless task rides -p and the events ride --json');
  assert.equal(freehand.argv.filter((arg) => arg === PROMPT).length, 1, 'freehand: the whole prompt is one argument');
});

test('configured argv keeps model, effort, permissions and extra args around the prompt', posixOnly, async () => {
  const claude = await capture('claude-configured', provider('claude', { useHooks: true, useCliSkills: true }), { model: 'test-model', effort: 'high', permissionMode: 'acceptEdits', args: ['--extra', 'value'] });
  assert.deepEqual(claude.argv, ['-p', PROMPT, '--output-format', 'stream-json', '--verbose', '--model', 'test-model', '--effort', 'high', '--permission-mode', 'acceptEdits', '--extra', 'value']);

  const codex = await capture('codex-configured', provider('codex', { useHooks: true, useCliSkills: true }), { model: 'test-model', effort: 'high', permissionMode: 'workspace-write', args: ['--extra', 'value'] });
  assert.deepEqual(codex.argv, ['exec', '--json', '--skip-git-repo-check', '-m', 'test-model', '-c', 'model_reasoning_effort="high"', '--sandbox', 'workspace-write', '--extra', 'value', PROMPT]);

  const pi = await capture('pi-configured', provider('pi', { useHooks: true, useCliSkills: true }), { model: 'test-model', effort: 'high', permissionMode: '', args: ['--extra', 'value'] });
  assert.deepEqual(pi.argv, ['-p', '-a', '--mode', 'json', '--no-session', '--model', 'test-model', '--thinking', 'high', '--extra', 'value', PROMPT]);

  const omp = await capture('omp-configured', provider('omp', { useHooks: true, useCliSkills: true }), { model: 'test-model', effort: 'high', permissionMode: '', args: ['--extra', 'value'] });
  assert.deepEqual(omp.argv, ['-p', '--auto-approve', '--mode', 'json', '--no-session', '--model', 'test-model', '--thinking', 'high', '--extra', 'value', PROMPT]);

  const hermes = await capture('hermes-configured', provider('hermes', { useHooks: true, useCliSkills: true }), { model: 'test-model', effort: 'high', permissionMode: '', args: ['--extra', 'value'] });
  assert.deepEqual(hermes.argv, ['chat', '-q', PROMPT, '--format', 'stream-json', '--yolo', '-m', 'test-model', '--reasoning', 'high', '--extra', 'value']);

  const opencode = await capture('opencode-configured', provider('opencode', { useHooks: true, useCliSkills: true }), { model: 'test-model', effort: 'high', permissionMode: 'auto', args: ['--extra', 'value'] });
  assert.deepEqual(opencode.argv, ['run', '--format', 'json', '--model', 'test-model', '--auto', '--extra', 'value', PROMPT], 'opencode: effort has no flag; auto opts into approvals');

  const freehand = await capture('freehand-configured', provider('freehand'), { model: 'test-model', effort: 'high', args: ['--extra', 'value'] });
  assert.deepEqual(freehand.argv, ['-p', PROMPT, '--json', '--model', 'test-model', '--effort', 'high', '--extra', 'value'], 'freehand: model, effort and extra args sit between the flags and the task');
});

test('custom CLI argv can inline the prompt or stream it over stdin', posixOnly, async () => {
  const templated = await capture('custom-prompt', provider('custom', { command: FAKE, args: ['--profile', '{{model}}', '{{prompt}}'] }), { model: 'test-model' });
  assert.deepEqual(templated.argv, ['--profile', 'test-model', PROMPT]);
  assert.equal(templated.argv.filter((arg) => arg === PROMPT).length, 1);

  const stdin = await capture('custom-stdin', provider('custom', { command: FAKE, args: ['--flag'] }));
  assert.deepEqual(stdin.argv, ['--flag'], 'no prompt placeholder means no prompt on the command line');
  assert.equal(stdin.run.nodes.agent.inputs?.prompt, PROMPT, 'the prompt, skills included, is handed to stdin instead');
});

test('Pi restricts read-only tasks and missing assignments at invocation time',posixOnly,async()=>{
  for(const mode of ['plan','read-only']) {
    const r=await capture('pi-read-'+mode,provider('pi'),{permissionMode:mode});
    assert.deepEqual(r.argv.slice(0,2),['--tools','read,grep,find,ls']);
  }
  const blocked=await capture('pi-missing',provider('pi'),{permissionMode:'acceptEdits',requireTaskItem:true});
  assert.deepEqual(blocked.argv.slice(0,2),['--tools','read,grep,find,ls']);
  assert.match(blocked.argv.at(-1)!,/Report this blocker only/);
  await assert.rejects(capture('pi-conflict',provider('pi'),{permissionMode:'plan',args:['--tools','bash']}),/conflicting Pi tool list/);
});
