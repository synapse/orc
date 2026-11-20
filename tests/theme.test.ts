import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTheme, resolveTheme } from '../src/core/theme.ts';

test('appearance defaults to auto and ignores invalid stored values', () => {
  assert.equal(normalizeTheme(null), 'auto');
  assert.equal(normalizeTheme('invalid'), 'auto');
  for (const value of ['light', 'dark', 'auto']) assert.equal(normalizeTheme(value), value);
});

test('auto tracks the system while explicit light and dark override it', () => {
  assert.equal(resolveTheme('auto', true), 'dark');
  assert.equal(resolveTheme('auto', false), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', true), 'light');
});
