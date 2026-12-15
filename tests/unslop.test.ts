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
  assert.match(text, /Your scope is the current changes/, 'scope is the current changes only');
  assert.match(text, /never the whole project or repository/, 'forbids whole-project scope');
  assert.match(text, /never scan or clean up the project as a whole/, 'forbids a repository-wide sweep');
  assert.match(text, /do not fall back to unslopping the whole project or repository/, 'no whole-repo fallback when there is no change');
  assert.match(text, /Never extract from unchanged portions of a touched file/, 'splits stay inside the changed code');
  assert.doesNotMatch(text, /\{\{ask:/, 'does not ask the user to pick the scope');
  assert.doesNotMatch(text, /Do not create, edit, or delete files/, 'it may edit');
  assert.ok(text.endsWith(OUTPUT_RULES_HINT), 'carries the shared output rule');
});
