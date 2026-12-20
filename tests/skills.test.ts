import { BUILTIN_SKILLS } from '../src/core/catalogs.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SkillDefinition, Workflow } from '../src/core/schema.ts';
import { bundleSkills, importSkills } from '../src/core/skills.ts';
import { BUILTIN_LIBRARY } from '../src/core/library.ts';
import { createStore } from '../src/core/store.ts';
import { validate } from '../src/core/graph.ts';
import { runWorkflow } from '../src/core/engine.ts';

const skill = (id = 's', instructions = 'Follow the skill literally: {{ask:Example}} {{start}} ${{ example }}') => SkillDefinition.parse({ id, name: id, instructions, icon: 'book-open', color: 'teal' });
const echo = { provider: 'custom', command: process.execPath, args: [path.join(import.meta.dirname, 'fixtures/fake-cli.mjs'), 'stdin'] };
const workflow = () => Workflow.parse({ schemaVersion: 1, id: 'wf', name: 'Skills', nodes: [
  { id: 'start', type: 'start', position: { x: 0, y: 0 } },
  { id: 'agent', type: 'agent', position: { x: 300, y: 0 }, config: { ...echo, prompt: 'Task: {{input}}' }, skillIds: ['s', 't'] },
  { id: 'end', type: 'end', position: { x: 600, y: 0 }, skillIds: ['missing-reference'] },
], edges: [{ id: 'a', source: 'start', target: 'agent' }, { id: 'b', source: 'agent', target: 'end' }], skills: [skill(), skill('t', 'Second skill')] });

test('skills are independent of executable nodes; attachments reject duplicates', () => {
  assert.equal(BUILTIN_SKILLS.length, 33);
  assert.ok(!BUILTIN_LIBRARY.some(n => n.id.startsWith('skill-')));
  const doc = workflow();
  assert.deepEqual(doc.nodes[1].skillIds, ['s', 't']);
  assert.throws(() => Workflow.parse({ ...doc, nodes: [{ ...doc.nodes[1], skillIds: ['s', 's'] }] }));
  assert.throws(() => SkillDefinition.parse({ ...skill(), instructions: ' ' }));
});

test('skill library persists edits, deletion and reset independently of nodes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-skills-'));
  try {
    const store = createStore(dir);
    const builtins = store.getSkills();
    store.saveSkills([...builtins.map((s, i) => i === 0 ? { ...s, instructions: 'Edited' } : s), skill()]);
    const reopened = createStore(dir);
    assert.equal(reopened.getSkills()[0].instructions, 'Edited');
    assert.ok(reopened.getSkills().some(s => s.id === 's'));
    reopened.saveSkills(builtins);
    assert.deepEqual(reopened.getSkills(), builtins);
    assert.throws(() => store.saveSkills([skill(), skill()]));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('agent applies all skills in order literally in one call; annotations do not execute', async () => {
  const doc = workflow();
  assert.deepEqual(validate(doc).issues, []);
  const run = await runWorkflow(doc, { runId: 'skills' });
  assert.equal(run.status, 'succeeded');
  const prompt = String(run.nodes.agent.inputs?.prompt);
  assert.ok(prompt.startsWith('Task: '));
  assert.ok(prompt.includes(`ADDITIONAL INSTRUCTIONS:\n\n--- SKILL: s ---\n${skill().instructions}\n--- END SKILL ---\n\n--- SKILL: t ---\nSecond skill\n--- END SKILL ---`));
  assert.ok(prompt.includes(skill().instructions));
  assert.ok(prompt.indexOf(skill().instructions) < prompt.indexOf('Second skill'));
  assert.equal(run.nodes.agent.attempt, 1);
  assert.match(run.nodes.end.outputs!.text!, /Token usage\s+by\s+provider/);
});

test('missing active skill prevents execution; missing reference-only skill does not', () => {
  const doc = workflow();
  doc.skills = [];
  assert.ok(validate(doc).issues.some(i => i.nodeId === 'agent' && /skill/i.test(i.message)));
  doc.nodes[1].skillIds = [];
  assert.deepEqual(validate(doc).issues, []);
});

test('Start runs no AI, so a skill-only Start passes empty text; captured definitions survive live library edits', async () => {
  const doc = workflow();
  doc.nodes[0] = { ...doc.nodes[0], type: 'start', config: { ...echo, text: '', inputs: {}, retries: 0 }, skillIds: ['s'] };
  const live = [skill('s', 'Original skill'), skill('t', 'Second skill')];
  const input = bundleSkills(doc, live);
  const run = await runWorkflow(input, { runId: 'snapshot', onUpdate: () => { live[0].instructions = 'Changed'; } });
  assert.equal(run.status, 'succeeded');
  assert.equal(run.nodes.start.outputs?.text, '', 'no agent call on Start, so the skill prompt is not generated here');
  assert.equal(run.snapshot.skills.find(s => s.id === 's')?.instructions, 'Original skill');
  assert.equal(bundleSkills(doc, live).skills[0].instructions, 'Changed');
});

test('portable skill imports preserve conflicts and remap all attachments', () => {
  const doc = workflow();
  doc.nodes[0].skillIds = ['s'];
  const imported = importSkills(doc, [skill('s', 'Local definition')]);
  const newId = imported.document.nodes[1].skillIds[0];
  assert.notEqual(newId, 's');
  assert.equal(imported.document.nodes[0].skillIds[0], newId);
  assert.equal(imported.skills.find(s => s.id === 's')?.instructions, 'Local definition');
  assert.equal(imported.skills.find(s => s.id === newId)?.instructions, skill().instructions);
  const second = importSkills(imported.document, imported.skills);
  assert.equal(second.skills.length, imported.skills.length);
});

test('retry refreshes skills only for executable nodes and retains upstream skill provenance', async () => {
  const doc = workflow();
  doc.nodes[0] = { ...doc.nodes[0], type: 'start', config: { ...echo, text: 'Original brief', inputs: {}, retries: 0 }, skillIds: ['s'] };
  if (doc.nodes[1].type !== 'agent') throw new Error('Expected agent');
  doc.nodes[1].config.args = [path.join(import.meta.dirname, 'fixtures/fake-cli.mjs'), 'fail', '1'];
  const source = await runWorkflow(doc, { runId: 'skill-retry-source' });
  assert.equal(source.status, 'failed');
  const old = structuredClone(source);
  const current = bundleSkills(source.snapshot, [skill('s', 'Updated skill'), skill('t', 'Updated second skill')]);
  if (current.nodes[1].type !== 'agent') throw new Error('Expected agent');
  current.nodes[1].config.args = echo.args;
  const result = await runWorkflow(current, { runId: 'skill-retry', retry: { run: source, nodeId: 'agent' } });
  assert.equal(result.status, 'succeeded');
  assert.ok(String(result.nodes.agent.inputs?.prompt).includes('Updated skill'));
  assert.ok(!String(result.nodes.start.inputs?.prompt).includes('Updated skill'));
  assert.equal(result.snapshot.nodes[0].resolvedSkills?.[0].instructions, skill().instructions);
  assert.equal(result.snapshot.nodes[1].resolvedSkills?.[0].instructions, 'Updated skill');
  assert.deepEqual(source, old);
  const deleted = bundleSkills(current, [skill('t')]);
  await assert.rejects(runWorkflow(deleted, { runId: 'missing-retry-skill', retry: { run: source, nodeId: 'agent' } }), /Missing skill/);
});

test('annotation-only skills never create run questions or unresolved template references', async () => {
  const doc = workflow();
  doc.nodes[1] = { id: 'agent', name: 'Script', position: { x: 0, y: 0 }, skillIds: ['s', 't'], type: 'script', config: { command: process.execPath, args: [path.join(import.meta.dirname, 'fixtures/fake-cli.mjs'), 'echo', 'script result'], retries: 0, branch: false, env: {}, inheritEnv: true } };
  const { findAsks } = await import('../src/core/asks.ts');
  assert.deepEqual(findAsks(doc), []);
  assert.deepEqual(validate(doc).issues, []);
  const result = await runWorkflow(doc, { runId: 'annotation' });
  assert.equal(result.nodes.agent.outputs?.text, 'script result');
  assert.equal(result.nodes.agent.inputs?.prompt, undefined);
});

test('exported workflow runs headlessly using embedded definitions without the desktop library', async () => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-skills-cli-'));
  try {
    const doc = bundleSkills(workflow(), [skill(), skill('t', 'Headless skill')]);
    // Give the exported doc its own cwd: with no cwd the CLI falls back to
    // process.cwd(), which a live desktop Orc run may already claim, and the
    // workspace-claim guard then rejects the child before it runs anything.
    doc.cwd = fs.realpathSync(dir);
    const file = path.join(dir, 'workflow.json');
    fs.writeFileSync(file, JSON.stringify(doc));
    const launch = (await import('./ts-child.ts')).tsChildLaunch(path.join(import.meta.dirname, '../src/cli.ts'), [file]);
    const output = execFileSync(launch.cmd, launch.args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd: dir });
    assert.ok(output.includes(skill().instructions));
    assert.ok(output.includes('Headless skill'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('shared nodes preserve attachment defaults and import conflicting skills independently', async () => {
  const { exportNodeDocument, importNodeDocument } = await import('../src/core/sharing.ts');
  const entry = { ...BUILTIN_LIBRARY.find(n => n.id === 'agent')!, skillIds: ['s', 't'] };
  const portable = exportNodeDocument(entry, [skill(), skill('t', 'Second skill'), skill('unused')]);
  assert.equal(portable.skills.length, 2);
  const result = importNodeDocument(JSON.parse(JSON.stringify(portable)), [skill('s', 'Local instructions')]);
  assert.equal(result.node.builtin, false);
  assert.notEqual(result.node.skillIds![0], 's');
  assert.equal(result.node.skillIds![1], 't');
  assert.deepEqual(result.node.config, entry.config);
  assert.equal(result.skills.find(s => s.id === result.node.skillIds![0])?.instructions, skill().instructions);
  assert.throws(() => importNodeDocument({ ...portable, version: 99 }, []));
  assert.throws(() => importNodeDocument({ ...portable, skills: [skill(), skill()] }, []));
});

test('Markdown skill sharing preserves instructions and metadata and imports an independent copy', async () => {
  const { exportSkillMarkdown, importSkillMarkdown, skillFilename } = await import('../src/core/sharing.ts');
  const original = { ...skill(), name: 'Review / code', description: 'Quotes " and newlines\nare allowed', instructions: '---\nname: original\n---\n\n# Instructions\n\n```ts\nconst x = "{{input}}";\n```\n' };
  const markdown = exportSkillMarkdown(original);
  assert.ok(markdown.includes(original.instructions));
  assert.equal(skillFilename(original.name), 'review-code.md');
  const imported = importSkillMarkdown(markdown, 'review-code.md');
  assert.notEqual(imported.id, original.id);
  assert.equal(imported.builtin, false);
  for (const key of ['name', 'description', 'instructions', 'icon', 'color'] as const) assert.equal(imported[key], original[key]);
  assert.throws(() => importSkillMarkdown('   ', 'empty.md'));
  assert.throws(() => importSkillMarkdown('---\norc: broken\n---\nText', 'invalid.md'));
});

test('plain Markdown imports literally and derives its name from the filename', async () => {
  const { importSkillMarkdown } = await import('../src/core/sharing.ts');
  const markdown = '---\nname: external\n---\n\n# External skill\nKeep {{input}} literal.\n';
  const imported = importSkillMarkdown(markdown, 'external-skill.md');
  assert.equal(imported.name, 'external-skill');
  assert.equal(imported.instructions, markdown);
});

test('saved skill text lives in editable Markdown files rather than JSON metadata', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-skill-markdown-'));
  try {
    const store = createStore(dir);
    store.saveSkills([...store.getSkills(), { ...skill(), name: 'My custom skill' }]);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'skills.json'), 'utf8'));
    assert.equal(saved[0].instructions, undefined);
    assert.equal(path.basename(saved[0].instructionsFile), 'my-custom-skill.md');
    const file = path.join(dir, 'skills', saved[0].instructionsFile);
    assert.equal(fs.readFileSync(file, 'utf8'), skill().instructions);
    fs.writeFileSync(file, '# Edited externally\nNew instructions');
    assert.equal(createStore(dir).getSkills().find(s => s.id === 's')!.instructions, '# Edited externally\nNew instructions');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the import skill button uses an upward arrow icon', () => {
  const source = fs.readFileSync(new URL('../src/renderer/components/skills/SkillsLibrary.tsx', import.meta.url), 'utf8');
  const line = source.split('\n').find((l) => l.includes('aria-label="Import skill"'));
  assert.ok(line, 'import skill button exists');
  assert.match(line, /<Icon name="upload"/, 'upward arrow icon (upload)');
  assert.doesNotMatch(line, /arrow-down-to-line|download|arrow-down/, 'no down arrow / download glyph');
});
