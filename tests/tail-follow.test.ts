import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasContentBelow,
  initialFollowState,
  isAtTail,
  onJump,
  onUserScroll,
  setViewState,
  showJumpButton,
  stateFor,
  viewKey,
  withAnchor,
} from '../src/renderer/utils/tail-follow.ts';

test('isAtTail tolerates rounding at the true bottom only', () => {
  assert.equal(isAtTail(80, 160, 80), true);
  assert.equal(isAtTail(78, 160, 80), true);
  assert.equal(isAtTail(77, 160, 80), false);
  assert.equal(isAtTail(0, 100, 80), false);
  assert.equal(isAtTail(0, 80, 80), true);
  assert.equal(isAtTail(0, 79, 80), true);
  assert.equal(hasContentBelow(77, 160, 80), true);
  assert.equal(hasContentBelow(78, 160, 80), false);
});

test('user scroll away from the tail pauses; returning to the tail resumes', () => {
  const following = initialFollowState();
  const paused = onUserScroll(following, 0, 300, 80);
  assert.equal(paused.mode, 'paused');
  // Further scrolling while paused keeps it paused.
  assert.equal(onUserScroll(paused, 50, 300, 80).mode, 'paused');
  // Reaching the tail resumes and clears the anchor.
  const resumed = onUserScroll({ mode: 'paused', anchor: { key: 'n1', offset: 10, scrollTop: 5 } }, 220, 300, 80);
  assert.deepEqual(resumed, initialFollowState());
});

test('jump requires paused mode with real content below', () => {
  const paused = { mode: 'paused' as const, anchor: null };
  assert.equal(showJumpButton(paused, 0, 300, 80), true);
  assert.equal(showJumpButton(paused, 220, 300, 80), false);
  assert.equal(showJumpButton(initialFollowState(), 0, 300, 80), false);
  assert.equal(showJumpButton(paused, 0, 80, 80), false);
});

test('a bounded window can request Jump when newer records exist beyond its DOM', () => {
  const paused = { mode: 'paused' as const, anchor: null };
  // The viewport is already at the bottom of the rendered window, but retained records continue
  // beyond it. The button must still be available.
  assert.equal(showJumpButton(paused, 220, 300, 80, true), true);
  assert.equal(showJumpButton(initialFollowState(), 220, 300, 80, true), false);
});

test('onJump resumes following and clears the anchor', () => {
  assert.deepEqual(onJump({ mode: 'paused', anchor: { key: 'n1', offset: 0, scrollTop: 0 } }), initialFollowState());
  assert.deepEqual(onJump(initialFollowState()), initialFollowState());
});

test('anchors are only recorded while paused', () => {
  const anchor = { key: 'n1', offset: 12, scrollTop: 40 };
  assert.deepEqual(withAnchor({ mode: 'paused', anchor: null }, anchor).anchor, anchor);
  assert.equal(withAnchor(initialFollowState(), anchor).anchor, null);
});

test('follow state is keyed per run and per view', () => {
  let states = new Map();
  states = setViewState(states, viewKey('run-1', 'live'), { mode: 'paused', anchor: null });
  assert.equal(stateFor(states, viewKey('run-1', 'live')).mode, 'paused');
  assert.equal(stateFor(states, viewKey('run-1', 'output')).mode, 'following');
  assert.equal(stateFor(states, viewKey('run-2', 'live')).mode, 'following');
  assert.equal(viewKey(null, 'raw'), 'none:raw');
});
