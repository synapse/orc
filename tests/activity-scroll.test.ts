import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAtBottom } from '../src/renderer/utils/activity.ts';

test('isAtBottom is true exactly at the bottom edge', () => {
  // scrollTop + clientHeight === scrollHeight: distance 0.
  assert.equal(isAtBottom(80, 160, 80), true);
});

test('isAtBottom is true just inside the threshold', () => {
  assert.equal(isAtBottom(79, 160, 80), true);
});

test('isAtBottom is true exactly at the threshold', () => {
  // Default threshold is 24px: distance 24 still counts as at the bottom.
  assert.equal(isAtBottom(56, 160, 80), true);
});

test('isAtBottom is false just past the threshold', () => {
  assert.equal(isAtBottom(55, 160, 80), false);
});

test('isAtBottom is false when scrolled up with overflow', () => {
  // The live tab scrolled away from the bottom must not be treated as following.
  assert.equal(isAtBottom(0, 160, 80), false);
  assert.equal(isAtBottom(0, 105, 80), false);
});

test('isAtBottom is true when content fits with no overflow', () => {
  assert.equal(isAtBottom(0, 80, 80), true);
});
