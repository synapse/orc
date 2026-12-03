import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const appearance = read('../src/renderer/components/AppearancePreferences.tsx');
const preview = read('../src/renderer/components/ThemePreview.tsx');
const icon = read('../src/renderer/components/Icon.tsx');

test('appearance renders both theme lists from the core registry', () => {
  assert.match(appearance, /LIGHT_THEMES/);
  assert.match(appearance, /DARK_THEMES/);
  assert.match(appearance, /light: value as LightThemeName/);
  assert.match(appearance, /dark: value as DarkThemeName/);
  assert.match(appearance, /setThemePreference/);
  assert.match(appearance, /const id = `\$\{mode\}-theme-\$\{option\.id\}`/);
  assert.match(appearance, /data-testid=\{id\}/);
  assert.match(appearance, /ThemePreview/);
});

test('the preview carries its own palette and mode', () => {
  assert.match(preview, /data-theme=\{theme\}/);
  assert.match(preview, /mode === 'dark' && 'dark'/);
  assert.match(preview, /theme-preview/);
  assert.match(preview, /bg-canvas/);
  assert.match(preview, /bg-sidebar/);
  assert.match(preview, /bg-card/);
});

test('the appearance mode switch uses icon buttons with tooltips', () => {
  assert.match(appearance, /TooltipTrigger/);
  assert.match(appearance, /option\.tooltip/);
  assert.match(appearance, /option\.value === 'auto'/);
  assert.match(appearance, /data-testid=\{`mode-\$\{option\.value\}`\}/);
});

test('the Appearance tab has an icon in the icon registry', () => {
  assert.match(icon, /Palette/);
  assert.match(icon, /'palette': Palette/);
});
