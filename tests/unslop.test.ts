import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_LIBRARY, OUTPUT_RULES_HINT } from '../src/core/library.ts';

test('unslop node is registered as a write agent limited to the changed code', () => {
  const node = BUILTIN_LIBRARY.find(n => n.id === 'unslop');
  assert.ok(node, 'unslop is in the built-in node library');
  assert.equal(node.type, 'agent');
  assert.equal(node.config.permissionMode, 'acceptEdits');
  const text = node.config.prompt;
  assert.ok(/currently changed code/.test(text), 'scopes the work to the current change');
  assert.ok(/never refactor code outside the current change/.test(text), 'forbids refactoring outside the diff');
  assert.doesNotMatch(text, /Do not create, edit, or delete files/, 'it may edit');
  assert.ok(text.endsWith(OUTPUT_RULES_HINT), 'carries the shared output rule');
});
