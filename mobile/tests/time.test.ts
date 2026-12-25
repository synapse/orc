import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatClock,
  formatDurationMs,
  formatElapsed,
  formatNodeDuration,
  nodeStatusLabel,
  runStatusLabel,
} from '../src/lib/time.ts';

test('formatDurationMs renders compact seconds/minutes/hours/days', () => {
  assert.equal(formatDurationMs(0), '0s');
  assert.equal(formatDurationMs(59_999), '59s');
  assert.equal(formatDurationMs(65_000), '1m 5s');
  assert.equal(formatDurationMs(3_720_000), '1h 2m');
  assert.equal(formatDurationMs(90_000_000), '1d 1h');
  assert.equal(formatDurationMs(-5_000), '0s');
});

test('formatElapsed uses finishedAt or the supplied clock and guards invalid timestamps', () => {
  assert.equal(formatElapsed('2026-12-25T12:00:00.000Z', '2026-12-25T12:01:10.000Z'), '1m 10s');
  assert.equal(formatElapsed('2026-12-25T12:00:00.000Z', undefined, Date.parse('2026-12-25T12:00:45.000Z')), '45s');
  assert.equal(formatElapsed('not-a-date'), '—');
});

test('formatNodeDuration shows nothing for unstarted nodes and elapsed for running nodes', () => {
  const now = Date.parse('2026-12-25T12:00:30.000Z');
  assert.equal(formatNodeDuration(undefined, now), '');
  assert.equal(formatNodeDuration({ status: 'pending' }, now), '');
  assert.equal(formatNodeDuration({ status: 'succeeded', startedAt: '2026-12-25T12:00:00.000Z', finishedAt: '2026-12-25T12:00:12.000Z' }, now), '12s');
  assert.equal(formatNodeDuration({ status: 'running', startedAt: '2026-12-25T12:00:00.000Z' }, now), '30s');
});

test('formatClock returns a placeholder for invalid timestamps', () => {
  assert.equal(formatClock(undefined), '—');
  assert.equal(formatClock('bad'), '—');
  assert.notEqual(formatClock('2026-12-25T12:00:00.000Z'), '—');
});

test('status labels match the phone UI copy', () => {
  assert.equal(runStatusLabel('succeeded'), 'Succeeded');
  assert.equal(runStatusLabel('running'), 'Running');
  assert.equal(runStatusLabel('cancelled'), 'Canceled');
  assert.equal(nodeStatusLabel('skipped'), 'Skipped');
  assert.equal(nodeStatusLabel('pending'), 'Pending');
});
