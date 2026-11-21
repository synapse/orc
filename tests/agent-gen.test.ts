import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftAgent, draftId, freeId } from '../src/core/agent-gen.ts';
import { WorkflowNode } from '../src/core/schema.ts';

test('a drafted agent is a valid library node built from its name and purpose', () => {
  const entry = draftAgent({ name: 'Security reviewer', purpose: 'Look for injection and secret leakage.\nSecond line ignored.' });
  assert.deepEqual([entry.id, entry.type, entry.description], ['security-reviewer', 'agent', 'Look for injection and secret leakage.']);
  assert.match(entry.config.prompt, /^Look for injection and secret leakage\.\n\nTask:\n\{\{start\}\}\n\nPrevious step:\n\{\{input\}\}$/);
  // What a workflow node made from it must accept.
  assert.equal(WorkflowNode.safeParse({ id: 'x', type: entry.type, name: entry.name, position: { x: 0, y: 0 }, config: entry.config }).success, true);
});

test('a review draft exits good or bad and asks for the issue list', () => {
  const entry = draftAgent({ name: 'Plan review', purpose: 'Check the plan for missing work', type: 'review' });
  assert.deepEqual([entry.type, entry.icon, entry.color], ['review', 'scan-eye', 'purple']);
  assert.match(entry.config.prompt, /Check the plan for missing work\./);
  assert.match(entry.config.prompt, /\{\{input\}\}$/);
});

test('a pasted prompt is kept verbatim and only the wiring is drafted', () => {
  const prompt = 'Read the diff.\n\nFind bugs.\n\nTask:\n{{start}}';
  const entry = draftAgent({ name: 'Diff reader', purpose: 'unused', prompt });
  assert.equal(entry.config.prompt, prompt);
  assert.deepEqual([entry.config.args, entry.config.retries], [[], 0]);
});

test('ids stay slug-safe, and an empty draft is still a usable node', () => {
  assert.equal(draftId('  Fix: the  tests!! '), 'fix-the-tests');
  assert.equal(draftId('***'), 'agent');
  const empty = draftAgent({ name: '', purpose: '' });
  assert.equal(empty.name, 'Untitled agent');
  assert.match(empty.config.prompt, /\{\{start\}\}/);
});

test('a draft never reuses an existing library id', () => {
  assert.equal(freeId('planner', []), 'planner');
  assert.equal(freeId('planner', ['planner']), 'planner-2');
  assert.equal(freeId('planner', ['planner', 'planner-2']), 'planner-3');
  const entry = draftAgent({ name: 'Planner', purpose: 'Plan it', taken: ['planner'] });
  assert.equal(entry.id, 'planner-2', 'drafting a node named like a built-in adds a new entry instead of overriding it');
});
