import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DARK_THEMES,
  DEFAULT_THEME,
  LIGHT_THEMES,
  activeThemeName,
  normalizeTheme,
  resolveTheme,
  serializeTheme,
  type ThemePreference,
} from '../src/core/theme.ts';

test('ten light and ten dark themes are declared with unique ids', () => {
  assert.equal(LIGHT_THEMES.length, 10);
  assert.equal(DARK_THEMES.length, 10);
  assert.equal(new Set(LIGHT_THEMES.map((theme) => theme.id)).size, 10);
  assert.equal(new Set(DARK_THEMES.map((theme) => theme.id)).size, 10);
  assert.deepEqual(LIGHT_THEMES.map((theme) => theme.id), ['neutral', 'oled', 'ocean', 'sage', 'rose', 'sand', 'lavender', 'mint', 'sky', 'clay']);
  assert.deepEqual(DARK_THEMES.map((theme) => theme.id), ['neutral', 'oled', 'ocean', 'forest', 'plum', 'ember', 'slate', 'wine', 'teal', 'rust']);
});

test('appearance defaults to neutral light and dark with auto mode', () => {
  assert.deepEqual(DEFAULT_THEME, { light: 'neutral', dark: 'neutral', mode: 'auto' });
  assert.deepEqual(normalizeTheme(null), DEFAULT_THEME);
  assert.deepEqual(normalizeTheme('invalid'), DEFAULT_THEME);
  assert.deepEqual(normalizeTheme({ light: 'nope', dark: 'nope', mode: 'nope' }), DEFAULT_THEME);
});

test('legacy theme/mode preferences migrate into both mode selections', () => {
  assert.deepEqual(normalizeTheme('light'), { light: 'neutral', dark: 'neutral', mode: 'light' });
  assert.deepEqual(normalizeTheme('dark'), { light: 'neutral', dark: 'neutral', mode: 'dark' });
  assert.deepEqual(normalizeTheme('auto'), { light: 'neutral', dark: 'neutral', mode: 'auto' });
  assert.deepEqual(normalizeTheme({ theme: 'ocean', mode: 'auto' }), { light: 'ocean', dark: 'ocean', mode: 'auto' });
  assert.deepEqual(normalizeTheme({ theme: 'oled', mode: 'dark' }), { light: 'oled', dark: 'oled', mode: 'dark' });
});

test('light and dark selections fall back independently', () => {
  assert.deepEqual(normalizeTheme({ light: 'sage', dark: 'nope', mode: 'auto' }), { light: 'sage', dark: 'neutral', mode: 'auto' });
  assert.deepEqual(normalizeTheme({ light: 'forest', dark: 'plum', mode: 'auto' }), { light: 'neutral', dark: 'plum', mode: 'auto' });
  assert.deepEqual(normalizeTheme({ light: 'rose', dark: 'ember', mode: 'light' }), { light: 'rose', dark: 'ember', mode: 'light' });
});

test('the preference round-trips through serialize and normalize', () => {
  const stored: ThemePreference = { light: 'sand', dark: 'forest', mode: 'auto' };
  const raw = serializeTheme(stored);
  assert.equal(typeof raw, 'string');
  assert.deepEqual(normalizeTheme(raw), stored);
  assert.deepEqual(normalizeTheme(stored), stored);
  assert.deepEqual(normalizeTheme('{"light":'), DEFAULT_THEME);
});

test('auto resolves to the chosen dark or light theme while explicit modes override', () => {
  const preference: ThemePreference = { light: 'sage', dark: 'forest', mode: 'auto' };
  assert.equal(resolveTheme(preference, true), 'dark');
  assert.equal(resolveTheme(preference, false), 'light');
  assert.equal(activeThemeName(preference, true), 'forest');
  assert.equal(activeThemeName(preference, false), 'sage');
  assert.equal(activeThemeName({ ...preference, mode: 'dark' }, false), 'forest');
  assert.equal(activeThemeName({ ...preference, mode: 'light' }, true), 'sage');
});
