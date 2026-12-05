import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const source = read('../src/renderer/components/automations/AutomationsPane.tsx');

const emptyBranch = source.match(/\{!loading && !filtered\.length[\s\S]*?\n\s*\)\}/);

test('empty state lives in a full-height flex region so it centers in the pane body', () => {
  assert.ok(emptyBranch, 'empty branch not found');
  assert.match(emptyBranch[0], /flex-1/, 'empty branch fills the pane body height');
  assert.match(emptyBranch[0], /flex-col/, 'empty branch is a flex column');
  assert.match(emptyBranch[0], /<Empty className="[^"]*flex-1/, 'empty block grows to fill the region (Empty base classes center its content)');
});

test('non-empty rows keep the top-aligned space-y-2 list inside the ScrollArea', () => {
  const area = source.match(/<ScrollArea[\s\S]*?<\/ScrollArea>/);
  assert.ok(area, 'ScrollArea branch not found');
  assert.match(area[0], /space-y-2/, 'rows path keeps the vertical spacing rhythm');
  assert.doesNotMatch(area[0], /<Empty/, 'rows path renders no empty state');
});
