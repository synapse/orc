import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectionState, formatLastSeen } from '../src/lib/connection.ts';

test('formatLastSeen uses compact relative labels and never goes negative', () => {
  assert.equal(formatLastSeen(null, 10_000), 'never');
  assert.equal(formatLastSeen(10_000, 11_500), 'just now');
  assert.equal(formatLastSeen(10_000, 20_000), '10s ago');
  assert.equal(formatLastSeen(0, 125_000), '2m ago');
  assert.equal(formatLastSeen(0, 3 * 60 * 60 * 1000 + 5_000), '3h ago');
  assert.equal(formatLastSeen(50_000, 10_000), 'just now');
});

test('connectionState reports connecting before the first poll and connected after success', () => {
  assert.deepEqual(connectionState({ error: null, lastUpdatedAt: null, now: 1_000 }), {
    kind: 'connecting',
    lastSeen: null,
  });
  assert.deepEqual(connectionState({ error: null, lastUpdatedAt: 1_000, now: 6_000 }), {
    kind: 'connected',
    lastSeen: '5s ago',
  });
});

test('connectionState prefers disconnected on a poll error and keeps when the desktop last answered', () => {
  assert.deepEqual(connectionState({ error: 'offline', lastUpdatedAt: 1_000, now: 31_000 }), {
    kind: 'disconnected',
    lastSeen: '30s ago',
  });
  assert.deepEqual(connectionState({ error: 'offline', lastUpdatedAt: null, now: 31_000 }), {
    kind: 'disconnected',
    lastSeen: null,
  });
});
