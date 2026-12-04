import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../src/renderer/components/RunningWorkflows.tsx', import.meta.url), 'utf8');

test('the label starts collapsed with a transition (idle state is icon-only)', () => {
  assert.match(source, /running-workflows-label/);
  assert.match(source, /max-w-0/);
  assert.match(source, /opacity-0/);
  assert.match(source, /transition-all/);
});

test('the label reveals on hover, keyboard focus, and while the popover is open', () => {
  assert.match(source, /group-hover:max-w-/);
  assert.match(source, /group-focus-within:max-w-/);
  assert.match(source, /open &&/);
});

test('the label keeps the count text but is hidden from the accessibility tree', () => {
  assert.match(source, /aria-hidden="true"/);
  assert.match(source, /aria-label=\{label\}/);
  assert.match(source, /running workflow/);
});

test('the label hides when the popover closes (transition runs both directions)', () => {
  // The revealed state must be conditional so it collapses on close/un-hover.
  assert.match(source, /open &&/);
});

test('the animation respects reduced motion', () => {
  assert.match(source, /motion-reduce:transition-none/);
});
