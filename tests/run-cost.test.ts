import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { formatRunCost } from '../src/renderer/utils/activity.ts';

const runsTab = readFileSync(new URL('../src/renderer/components/activity/RunsTab.tsx', import.meta.url), 'utf8');

test('formatRunCost shows whole cents at two decimals', () => {
  assert.equal(formatRunCost(1.2), '$1.20');
  assert.equal(formatRunCost(0.01), '$0.01');
});

test('formatRunCost shows sub-cent costs at four decimals', () => {
  assert.equal(formatRunCost(0.0049), '$0.0049');
  assert.equal(formatRunCost(0), '$0.0000');
});

test('formatRunCost decides precision on the rounded value', () => {
  // Rounds to a cent at 2dp: show the cent, not a 4dp string that reads as one.
  assert.equal(formatRunCost(0.0099), '$0.01');
  assert.equal(formatRunCost(0.009999), '$0.01');
});

test('RunsTab renders the run cost only when a number was reported', () => {
  const guard = /typeof item\.costUsd === 'number' && \(/;
  const costSpan = /<span[^>]*data-testid="run-cost">\s*\{formatRunCost\(item\.costUsd\)\}\s*<\/span>/;
  assert.match(runsTab, guard);
  assert.match(runsTab, costSpan);
});
