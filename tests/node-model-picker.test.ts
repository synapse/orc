import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const nodeFields = read('../src/renderer/components/NodeFields.tsx');
// The smoke suite is split per section: read the entry point plus every section file.
const e2eDir = new URL('../e2e/', import.meta.url);
const smoke = ['../src/main/smoke.ts', ...readdirSync(e2eDir).filter((f) => f.endsWith('.e2e.ts')).sort().map((f) => `../e2e/${f}`)]
  .map(read)
  .join('\n');

// The Execution tab's Model field is an AppSelect dropdown (like Provider/Thinking),
// not a free-text Input with a datalist: the user picks a model from Preferences → Providers.

test('the Model field is an AppSelect, not a free-text input', () => {
  assert.doesNotMatch(nodeFields, /aria-label="Model"[^>]*list=/);
  assert.doesNotMatch(nodeFields, /<datalist[^>]*>[\s\S]{0,200}\{provider\?\.models/);
  assert.match(nodeFields, /<Field label="Model">[\s\S]*?<AppSelect\s+ariaLabel="Model"/);
});

test('the Model dropdown lists the selected provider\'s models', () => {
  const modelBlock = nodeFields.match(/<Field label="Model">[\s\S]*?<\/Field>/);
  assert.ok(modelBlock, 'Model field not found');
  assert.match(modelBlock[0], /provider\?\.models/);
  assert.match(modelBlock[0], /value: m, label: m/);
});

test('the Model dropdown offers a default option that clears the stored model', () => {
  const modelBlock = nodeFields.match(/<Field label="Model">[\s\S]*?<\/Field>/);
  assert.ok(modelBlock, 'Model field not found');
  // Empty option mirrors the Thinking field: labelled with the workflow default when set.
  assert.match(modelBlock[0], /value: '', label: defaultModel \? `Workflow default \(\$\{defaultModel\}\)` : 'Provider default'/);
  assert.match(modelBlock[0], /model: \w+ \|\| undefined/);
  // The default option is the selected value when nothing is stored.
  assert.match(modelBlock[0], /value=\{draft\.config\.model \?\? ''\}/);
});

test('a stored model missing from the provider list is preserved as a labeled option', () => {
  const modelBlock = nodeFields.match(/<Field label="Model">[\s\S]*?<\/Field>/);
  assert.ok(modelBlock, 'Model field not found');
  // Stale stored model kept visible (labeled "(not listed)"), not dropped.
  assert.match(modelBlock[0], /not listed/);
  assert.match(modelBlock[0], /draft\.config\.model/);
});

test('the datalist helper is gone from NodeFields', () => {
  assert.doesNotMatch(nodeFields, /modelsId/);
});

test('the smoke drives the Model select instead of typing a model name', () => {
  assert.doesNotMatch(smoke, /input\[aria-label="Model"\]/);
  assert.match(smoke, /selectField\('\[data-testid="node-inspector"\]', 'Model', '/);
});
