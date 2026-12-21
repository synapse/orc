import { test } from 'node:test';
import assert from 'node:assert/strict';
import { livePlaceholder } from '../src/renderer/utils/activity.ts';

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
