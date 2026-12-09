import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path: string) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

test('the workflows import button uses an upward arrow icon', () => {
  const source = read('../src/renderer/components/WorkflowLibrary.tsx');
  const line = source.split('\n').find((l) => l.includes('aria-label="Import workflow"'));
  assert.ok(line, 'workflows import button exists');
  assert.match(line, /<Icon name="upload" size=\{15\}/, 'upward arrow icon (upload), size 15');
  assert.doesNotMatch(line, /arrow-down-to-line|download|arrow-down/, 'no down arrow / download glyph');
});

test('the workflows import button follows the shared icon-only import pattern', () => {
  // Same shape as the nodes and skills import buttons: icon-only button, trailing, upload glyph.
  const line = (path: string, label: string) => {
    const found = read(path).split('\n').find((l) => l.includes(`aria-label="${label}"`));
    assert.ok(found, `${label} exists`);
    return found;
  };
  const workflows = line('../src/renderer/components/WorkflowLibrary.tsx', 'Import workflow');
  const nodes = line('../src/renderer/components/Library.tsx', 'Import node');
  const skills = line('../src/renderer/components/skills/SkillsLibrary.tsx', 'Import skill');

  assert.match(workflows, /size="icon-sm"/, 'icon-only button');
  assert.match(workflows, /className="icon-button"/, 'icon-button class');
  assert.match(workflows, /title="Import workflow"/, 'title carries the same label');

  // The button shape is identical across the three libraries, so the three cannot drift apart.
  const shape = (l: string) => [
    l.match(/variant="[^"]*"/)?.[0],
    l.match(/size="[^"]*"/)?.[0],
    l.match(/className="[^"]*"/)?.[0],
    l.match(/<Icon name="[^"]*" size=\{[^}]*\}/)?.[0],
    l.match(/title="[^"]*"/)?.[0].replace(/^title="Import [^"]*"$/, 'title="Import"'),
  ].join('|');
  assert.equal(shape(workflows), shape(nodes), 'workflows and nodes share the import button shape');
  assert.equal(shape(workflows), shape(skills), 'workflows and skills share the import button shape');
});

test('the nodes import button uses an upward arrow icon', () => {
  const source = read('../src/renderer/components/Library.tsx');
  const line = source.split('\n').find((l) => l.includes('aria-label="Import node"'));
  assert.ok(line, 'nodes import button exists');
  assert.match(line, /<Icon name="upload" size=\{15\}/, 'upward arrow icon (upload), size 15');
  assert.doesNotMatch(line, /arrow-down-to-line|download|arrow-down/, 'no down arrow / download glyph');
});
