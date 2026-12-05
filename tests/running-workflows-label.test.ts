import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const source = readFileSync(new URL('../src/renderer/components/RunningWorkflows.tsx', import.meta.url), 'utf8');

test('the trigger renders at the xs button size', () => {
  assert.match(source, /size="xs"/);
  assert.doesNotMatch(source, /running-workflows-trigger[^"]*h-8/);
  assert.match(source, /chevron-down" size=\{10\} className="ml-1"/);
});

test('the activity and chevron icons are smaller than the previous 15/13', () => {
  assert.match(source, /name="activity" size=\{12\}/);
});

test('the count shows when at least one workflow is running', () => {
  assert.match(source, /items\.length >= 1/);
  assert.match(source, /data-testid="running-workflows-count"/);
  assert.match(source, /aria-hidden="true"[\s\S]*?data-testid="running-workflows-count"/);
});

test('the trigger cancels the base flex gap so a hidden label leaves no gap', () => {
  assert.match(source, /group running-workflows-trigger gap-0/);
});

test('the count collapses on hover, focus, or open so it never duplicates the label', () => {
  assert.match(source, /running-workflows-count/);
  assert.match(source, /group-hover:max-w-0/);
  assert.match(source, /group-focus-within:max-w-0/);
});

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
