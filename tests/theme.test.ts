import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_THEME,
  THEME_NAMES,
  normalizeTheme,
  serializeTheme,
  resolveTheme,
  type ThemePreference,
} from '../src/core/theme.ts';

test('appearance defaults to neutral with auto mode and ignores invalid stored values', () => {
  assert.deepEqual(normalizeTheme(null), DEFAULT_THEME);
  assert.deepEqual(normalizeTheme('invalid'), DEFAULT_THEME);
  assert.deepEqual(normalizeTheme('{"theme":"nope","mode":"nope"}'), DEFAULT_THEME);
  assert.deepEqual(normalizeTheme({ theme: 'nope', mode: 'nope' }), DEFAULT_THEME);
});

test('legacy light/dark/auto values map onto the neutral theme', () => {
  assert.deepEqual(normalizeTheme('light'), { theme: 'neutral', mode: 'light' });
  assert.deepEqual(normalizeTheme('dark'), { theme: 'neutral', mode: 'dark' });
  assert.deepEqual(normalizeTheme('auto'), { theme: 'neutral', mode: 'auto' });
});

test('stored JSON preferences round-trip through normalize and serialize', () => {
  const stored: ThemePreference = { theme: 'oled', mode: 'dark' };
  const raw = serializeTheme(stored);
  assert.equal(typeof raw, 'string');
  assert.deepEqual(normalizeTheme(raw), stored);
  assert.deepEqual(normalizeTheme(stored), stored);
});

test('a malformed JSON preference falls back to the default', () => {
  assert.deepEqual(normalizeTheme('{"theme":'), DEFAULT_THEME);
  assert.deepEqual(normalizeTheme('not json'), DEFAULT_THEME);
});

test('unknown theme or mode components fall back independently', () => {
  assert.deepEqual(normalizeTheme({ theme: 'ocean', mode: 'nope' }), { theme: 'ocean', mode: 'auto' });
  assert.deepEqual(normalizeTheme({ theme: 'nope', mode: 'light' }), { theme: 'neutral', mode: 'light' });
});

test('auto tracks the system while explicit light and dark override it', () => {
  const autoTheme = (theme: ThemePreference['theme']) => ({ theme, mode: 'auto' as const });
  assert.equal(resolveTheme(autoTheme('neutral'), true), 'dark');
  assert.equal(resolveTheme(autoTheme('oled'), false), 'light');
  assert.equal(resolveTheme({ theme: 'ocean', mode: 'dark' }, false), 'dark');
  assert.equal(resolveTheme({ theme: 'neutral', mode: 'light' }, true), 'light');
});

test('every declared theme has a light and dark variant reachable', () => {
  for (const name of THEME_NAMES) {
    assert.equal(resolveTheme({ theme: name, mode: 'light' }, true), 'light');
    assert.equal(resolveTheme({ theme: name, mode: 'dark' }, false), 'dark');
  }
});
