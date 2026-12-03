import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followDelay, isAtBottom, livePlaceholder } from '../src/renderer/utils/activity.ts';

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

test('followDelay scrolls immediately once the throttle window has elapsed', () => {
  // More than 250ms since the last scroll: no trailing timer needed.
  assert.equal(followDelay(250), 0);
  assert.equal(followDelay(900), 0);
});

test('followDelay waits out the remainder of the throttle window', () => {
  assert.equal(followDelay(0), 250);
  assert.equal(followDelay(100), 150);
});

test('followDelay never counts backwards under a continuous fast stream', () => {
  // A batch arriving inside the window still schedules a positive delay; it can never starve.
  assert.equal(followDelay(249), 1);
  assert.ok(followDelay(-5) > 0);
});

test('livePlaceholder stays pending before a starting or running run streams a message', () => {
  // The reported flash: the empty copy must never stand in for "the first message is on its way".
  assert.equal(livePlaceholder(0, true), 'pending');
});

test('livePlaceholder shows the empty copy only for a settled or absent run', () => {
  assert.equal(livePlaceholder(0, false), 'empty');
});

test('livePlaceholder renders messages whenever groups exist, whatever the run state', () => {
  assert.equal(livePlaceholder(1, false), 'messages');
  assert.equal(livePlaceholder(3, true), 'messages');
});
