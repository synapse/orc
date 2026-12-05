import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

test('the workflows import button uses an upward arrow icon', () => {
  const source = read('../src/renderer/components/WorkflowLibrary.tsx');
  const line = source.split('\n').find((l) => l.includes('Import</Button>'));
  assert.ok(line, 'workflows import button exists');
  assert.match(line, /<Icon name="upload" size=\{14\}/, 'upward arrow icon (upload), size 14');
  assert.doesNotMatch(line, /arrow-down-to-line|download|arrow-down/, 'no down arrow / download glyph');
});

test('the nodes import button uses an upward arrow icon', () => {
  const source = read('../src/renderer/components/Library.tsx');
  const line = source.split('\n').find((l) => l.includes('aria-label="Import node"'));
  assert.ok(line, 'nodes import button exists');
  assert.match(line, /<Icon name="upload" size=\{15\}/, 'upward arrow icon (upload), size 15');
  assert.doesNotMatch(line, /arrow-down-to-line|download|arrow-down/, 'no down arrow / download glyph');
});
