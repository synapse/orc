import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const activityPanel = read('../src/renderer/components/ActivityPanel.tsx');
const icon = read('../src/renderer/components/Icon.tsx');

test('toggle uses chevron-down when the panel is open', () => {
  assert.match(activityPanel, /name=\{collapsed \? 'chevron-up' : 'chevron-down'\}/);
});

test('toggle uses chevron-up when the panel is collapsed', () => {
  const match = activityPanel.match(/<Icon name=\{collapsed \? '([^']+)' : '([^']+)'\}/);
  assert.ok(match, 'toggle icon expression not found');
  assert.equal(match[1], 'chevron-up');
  assert.equal(match[2], 'chevron-down');
});

test('toggle expression has no panel-bottom icon', () => {
  assert.doesNotMatch(activityPanel, /<Icon name=\{collapsed \? 'panel-bottom'/);
});

test('Icon registry provides chevron-up mapped to lucide ChevronUp', () => {
  assert.match(icon, /ChevronUp/);
  assert.match(icon, /'chevron-up':\s*ChevronUp/);
});

test('aria-label expression remains', () => {
  assert.match(activityPanel, /aria-label=\{collapsed \? 'Expand activity panel' : 'Collapse activity panel'\}/);
});
