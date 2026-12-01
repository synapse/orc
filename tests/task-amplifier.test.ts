import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BUILTIN_LIBRARY } from '../src/core/library.ts';
import { BUILTIN_SKILLS } from '../src/core/catalogs.ts';

test('task-amplifier node is registered and valid', () => {
  const node = BUILTIN_LIBRARY.find(n => n.id === 'task-amplifier');
  assert.ok(node, 'task-amplifier is in the built-in node library');
  assert.equal(node.type, 'agent');
  assert.equal(node.icon, 'wand-sparkles');
  assert.deepEqual(node.skillIds, ['skill-task-amplification']);
  assert.ok(node.description.includes('task specifications'));
});

test('task-amplification skill is bundled with non-empty instructions', () => {
  const skill = BUILTIN_SKILLS.find(s => s.id === 'skill-task-amplification');
  assert.ok(skill, 'skill is in the built-in skills library');
  assert.ok(skill.instructions.includes('Task Amplification'));
  assert.ok(skill.instructions.includes('[ASSUMPTION]'));
  assert.ok(skill.instructions.includes('ready_for_execution'));
});

test('amplified workflow template validates and wires the amplifier', () => {
  const templates = JSON.parse(fs.readFileSync(new URL('../src/core/data/workflows.json', import.meta.url), 'utf8'));
  const tpl = templates.find((w: { id: string }) => w.id === 'template-amplified');
  assert.ok(tpl, 'template-amplified exists');
  assert.equal(tpl.nodes[1].templateId, 'task-amplifier');
  const sources = new Set(tpl.edges.map((e: { source: string }) => e.source));
  assert.ok(sources.has('amplifier'));
});

test('evaluation dataset is complete and well-formed', () => {
  const evals = JSON.parse(fs.readFileSync(new URL('./fixtures/task-amplification-evals.json', import.meta.url), 'utf8'));
  assert.ok(evals.cases.length >= 8);
  for (const c of evals.cases) {
    for (const key of ['id', 'input', 'expected_classification', 'expected_requirements', 'expected_assumptions', 'expected_open_questions', 'expected_acceptance_criteria', 'failure_conditions']) {
      assert.ok(c[key] !== undefined && c[key] !== '', `${c.id} missing ${key}`);
    }
  }
  assert.ok(evals.cases.some((c: { expected_classification: string }) => c.expected_classification === 'Bug Fix'));
  assert.ok(evals.cases.some((c: { expected_classification: string }) => c.expected_classification === 'General'));
});
