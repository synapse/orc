import { test } from 'node:test';
import assert from 'node:assert/strict';
import { skillMatchesQuery, skillCommandFilter } from '../src/renderer/utils/skill-filter.ts';

const skill = (id: string, name: string, description = '') => ({ id, name, description });

test('the combobox query matcher is case-insensitive and matches name or description', () => {
  const review = skill('s1', 'Code Review', 'Checks a diff before merge');
  assert.ok(skillMatchesQuery(review, 'code'));
  assert.ok(skillMatchesQuery(review, 'REVIEW'));
  assert.ok(skillMatchesQuery(review, 'diff'), 'description text is searchable');
  assert.ok(skillMatchesQuery(review, '  review  '), 'the query is trimmed');
  assert.ok(!skillMatchesQuery(review, 'deploy'), 'unrelated queries do not match');
});

test('a missing description never matches the literal query "undefined" and cannot match across the field boundary', () => {
  const bare = { id: 's1', name: 'Deploy', description: undefined as unknown as string };
  assert.ok(!skillMatchesQuery(bare, 'undefined'));
  assert.ok(skillMatchesQuery(bare, 'deploy'), 'name still matches when description is missing');
  assert.ok(!skillMatchesQuery(skill('s2', 'Code Review', 'Checks a diff'), 'review checks'), 'a query spanning name and description does not match');
});

test('an empty or whitespace query matches every skill so the list opens unfiltered', () => {
  assert.ok(skillMatchesQuery(skill('s1', 'Any skill'), ''));
  assert.ok(skillMatchesQuery(skill('s1', 'Any skill'), '   '));
});

test('the cmdk filter scores known skills by the matcher and rejects unknown ids', () => {
  const skills = [skill('s1', 'Code Review', 'Checks a diff'), skill('s2', 'Deploy', 'Ships the app')];
  assert.equal(skillCommandFilter(skills, 's1', 'review'), 1);
  assert.equal(skillCommandFilter(skills, 's2', 'review'), 0);
  assert.equal(skillCommandFilter(skills, 's1', ''), 1, 'an empty query keeps every skill');
  assert.equal(skillCommandFilter(skills, 'missing', 'anything'), 0);
});