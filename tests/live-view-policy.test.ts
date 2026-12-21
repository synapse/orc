import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveWindow, normalizeToolStatus, shouldAutoOpenError } from '../src/renderer/utils/live-view-policy.ts';

test('normalizeToolStatus maps provider wording to the badge set', () => {
  assert.equal(normalizeToolStatus('in_progress'), 'running');
  assert.equal(normalizeToolStatus('completed'), 'completed');
  assert.equal(normalizeToolStatus('failed'), 'failed');
  assert.equal(normalizeToolStatus('cancelled'), 'cancelled');
  assert.equal(normalizeToolStatus('weird'), undefined);
  assert.equal(normalizeToolStatus(undefined), undefined);
});

test('normalizeToolStatus falls back to the exit code only when no usable status was given', () => {
  assert.equal(normalizeToolStatus(undefined, 0), 'completed');
  assert.equal(normalizeToolStatus(undefined, 2), 'failed');
  assert.equal(normalizeToolStatus('in_progress', 1), 'running');
});

test('shouldAutoOpenError opens on failure but never overrides a deliberate user toggle', () => {
  assert.equal(shouldAutoOpenError(false, false), false);
  assert.equal(shouldAutoOpenError(true, false), true);
  assert.equal(shouldAutoOpenError(true, true), false);
});

test('liveWindow bounds the rendered slice independent of total groups', () => {
  const many = Array.from({ length: 5000 }, (_, i) => i);
  const window = liveWindow(many, 40);
  assert.equal(window.groups.length, 40);
  assert.equal(window.groups[0], 4960);
  assert.equal(window.hasEarlier, true);
  assert.equal(window.hasAfter, false);
  assert.equal(window.hiddenCount, 4960);
  const few = liveWindow([1, 2, 3], 40);
  assert.deepEqual(few, { groups: [1, 2, 3], hasEarlier: false, hiddenCount: 0, hasAfter: false });
});

test('liveWindow stays centred on a paused anchor and does not roll past it as groups arrive', () => {
  const before = Array.from({ length: 100 }, (_, i) => i);
  const window = liveWindow(before, 40, 60);
  assert.equal(window.groups[0], 40);
  assert.equal(window.groups.length, 40);
  assert.equal(window.hasAfter, true);
  // The anchor is still in the window after more groups append.
  const after = liveWindow([...before, ...Array.from({ length: 20 }, (_, i) => 100 + i)], 40, 60);
  assert.equal(after.groups[0], window.groups[0]);
  assert.equal(after.groups.includes(60), true);
});
