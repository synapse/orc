import { BUILTIN_SKILLS } from '../src/core/catalogs.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadBuiltinNodes } from '../src/core/library.ts';
import { loadBuiltinWorkflows } from '../src/core/projects.ts';
import { validate } from '../src/core/graph.ts';

const read = (file: string) => JSON.parse(fs.readFileSync(new URL(`../src/core/data/${file}`, import.meta.url), 'utf8'));

test('JSON node defaults are applied when built-in workflows load', () => {
  const source = read('nodes.json');
  source.find((node: { id: string }) => node.id === 'planner').config.model = 'edited-json-model';
  const nodes = loadBuiltinNodes(source);
  const workflows = loadBuiltinWorkflows(read('workflows.json'), nodes, BUILTIN_SKILLS);
  const planner = workflows.find(w => w.id === 'template-build')!.nodes.find(n => n.id === 'step-1')!;
  assert.ok(planner.type === 'agent');
  assert.equal(planner.config.model, 'edited-json-model');
  assert.ok(nodes.every(n => n.builtin));
});

test('workflow JSON owns topology, per-node overrides and skill attachments', () => {
  const source = read('workflows.json');
  const blank = source.find((workflow: { id: string }) => workflow.id === 'template-blank');
  blank.name = 'Edited workflow';
  blank.nodes.splice(1, 0, { templateId: 'agent', id: 'custom-step', name: 'JSON step', position: { x: 300, y: 160 }, config: { prompt: 'Specific task from JSON' }, skillIds: [BUILTIN_SKILLS[0].id] });
  blank.edges = [{ id: 'a', source: 'start', target: 'custom-step' }, { id: 'b', source: 'custom-step', target: 'end' }];
  const workflow = loadBuiltinWorkflows([blank], loadBuiltinNodes(read('nodes.json')), BUILTIN_SKILLS)[0];
  assert.equal(workflow.name, 'Edited workflow');
  assert.equal(workflow.nodes[1].name, 'JSON step');
  assert.deepEqual(workflow.nodes[1].skillIds, [BUILTIN_SKILLS[0].id]);
  assert.deepEqual(validate(workflow).issues, []);
  assert.equal(workflow.skills[0].instructions, BUILTIN_SKILLS[0].instructions);
});

test('invalid built-in edits fail explicitly instead of silently dropping catalog entries', () => {
  const nodes = read('nodes.json');
  assert.throws(() => loadBuiltinNodes([...nodes, nodes[0]]), /unique/i);
  const workflows = read('workflows.json');
  workflows[0].nodes[0].templateId = 'missing-template';
  assert.throws(() => loadBuiltinWorkflows(workflows, loadBuiltinNodes(nodes), BUILTIN_SKILLS), /missing-template/);
  nodes[0].config.args = 'invalid arguments';
  assert.throws(() => loadBuiltinNodes(nodes));
});

test('saving libraries stores only custom entries and intentional built-in overrides', async () => {
  const { createStore } = await import('../src/core/store.ts');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-catalogs-'));
  try {
    const store = createStore(dir);
    store.saveLibrary(store.getLibrary());
    store.saveSkills(store.getSkills());
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'library.json'), 'utf8')), []);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'skills.json'), 'utf8')), []);
    const skills = store.getSkills();
    skills[0] = { ...skills[0], instructions: 'Intentional user override' };
    store.saveSkills(skills);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'skills.json'), 'utf8')).length, 1);
    assert.equal(store.getSkills()[0].instructions, 'Intentional user override');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('built-in skill catalog references Markdown files and preserves their literal text', async () => {
  const { loadBuiltinSkills } = await import('../src/core/skills.ts');
  const source = read('skills.json');
  for (const entry of source) {
    assert.equal(entry.instructions, undefined);
    assert.match(entry.instructionsFile, /^[a-z0-9-]+\.md$/);
    assert.equal(BUILTIN_SKILLS.find(s => s.id === entry.id)!.instructions, fs.readFileSync(new URL(`../src/core/data/skills/${entry.instructionsFile}`, import.meta.url), 'utf8'));
  }
  const edited = loadBuiltinSkills([source[0]], () => '# Edited Markdown\nLiteral {{input}}');
  assert.equal(edited[0].instructions, '# Edited Markdown\nLiteral {{input}}');
  assert.throws(() => loadBuiltinSkills([{ ...source[0], instructionsFile: '../outside.md' }], () => 'Unsafe'));
  assert.throws(() => loadBuiltinSkills([source[0]], () => ''));
});
