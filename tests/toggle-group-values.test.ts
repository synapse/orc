import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toggleGroupValueToArray,
  toggleGroupArrayToValue,
} from '../src/renderer/components/ui/toggle-group-values.ts';

test('single mode: a string value becomes a one-element array', () => {
  assert.deepEqual(toggleGroupValueToArray('icon', 'single'), ['icon']);
});

test('single mode: an empty string becomes an empty array (nothing selected)', () => {
  assert.deepEqual(toggleGroupValueToArray('', 'single'), []);
});

test('single mode: a one-element array passes through', () => {
  assert.deepEqual(toggleGroupValueToArray(['icon'], 'single'), ['icon']);
});

test('single mode: undefined stays uncontrolled', () => {
  assert.equal(toggleGroupValueToArray(undefined, 'single'), undefined);
});

test('multiple mode: a string becomes a one-element array', () => {
  assert.deepEqual(toggleGroupValueToArray('a', 'multiple'), ['a']);
});

test('multiple mode: an array is copied, not aliased', () => {
  const input = ['a', 'b'];
  const out = toggleGroupValueToArray(input, 'multiple');
  assert.deepEqual(out, ['a', 'b']);
  assert.notEqual(out, input);
});

test('single mode: an array collapses to its first value', () => {
  assert.equal(toggleGroupArrayToValue(['icon', 'other'], 'single'), 'icon');
});

test('single mode: an empty array becomes an empty string', () => {
  assert.equal(toggleGroupArrayToValue([], 'single'), '');
});

test('multiple mode: an array passes through as a copy', () => {
  const input = ['a', 'b'];
  const out = toggleGroupArrayToValue(input, 'multiple');
  assert.deepEqual(out, ['a', 'b']);
  assert.notEqual(out, input);
});

test('round-trip: single mode value survives toArray then toValue', () => {
  assert.equal(toggleGroupArrayToValue(toggleGroupValueToArray('icon', 'single')!, 'single'), 'icon');
});
