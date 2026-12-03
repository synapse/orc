import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const sidebarSource = read('../src/renderer/components/ui/sidebar.tsx');
const providersSource = read('../src/renderer/Providers.tsx');
const supportSource = read('../src/renderer/components/SupportPreferences.tsx');
const generalSource = read('../src/renderer/components/GeneralPreferences.tsx');
const stylesSource = read('../src/renderer/styles.css');

test('ui/sidebar.tsx exports Sidebar and SidebarContent alongside the existing primitives', () => {
  for (const name of ['Sidebar', 'SidebarContent', 'SidebarMenu', 'SidebarMenuItem', 'SidebarMenuButton']) {
    const declaration = new RegExp(`export (?:function|const) ${name}\\b`);
    const list = new RegExp(`export \\{[^}]*${name}[^}]*\\}`);
    assert.ok(declaration.test(sidebarSource) || list.test(sidebarSource), `${name} is exported`);
  }
});

test('preferences dialog renders tabs with General, Providers and Support sections', () => {
  assert.doesNotMatch(providersSource, /ui\/sidebar/, 'sidebar imports are gone');
  assert.match(providersSource, /from '@\/components\/ui\/tabs'/, 'imports shadcn tabs');
  assert.match(providersSource, /<TabsList/, 'tab list is rendered');
  assert.match(providersSource, /<TabsTrigger/, 'tab triggers are rendered');
  for (const section of ['general', 'providers', 'support']) {
    assert.match(providersSource, new RegExp(`preferences-${section}-tab`), `${section} trigger exists`);
    assert.match(providersSource, new RegExp(`id="preferences-${section}"`), `${section} section exists`);
    assert.match(providersSource, new RegExp(`aria-labelledby="preferences-${section}-tab"`), `${section} panel labelled by its tab`);
  }
  assert.match(providersSource, /role="tabpanel"/, 'panels carry tabpanel role');
  assert.match(providersSource, /hidden=\{tab !== /, 'panels hide inactive sections');
  assert.match(providersSource, /querySelector<HTMLElement>\('#preferences-general-tab'\)/, 'first tab is the autofocus target');
  assert.match(providersSource, /<SupportPreferences/, 'support panel is rendered');
  assert.doesNotMatch(providersSource, /preferences-nav-/, 'sidebar nav ids are gone');
  assert.doesNotMatch(providersSource, /aria-current=/, 'aria-current nav pattern is gone');
});

test('support section carries the exact copy and safe external links', () => {
  assert.match(supportSource, /Financial support is never expected\. A star on GitHub helps more people discover Vorssaint and makes a real difference to its development\./);
  assert.match(supportSource, /href="https:\/\/buymeacoffee\.com\/orcapp"/, 'links to buymeacoffee');
  assert.match(supportSource, /href="https:\/\/github\.com\/synapse\/orc"/, 'links to the GitHub repo');
  const links = supportSource.match(/<a\b[^>]*>/g) ?? [];
  assert.ok(links.length >= 2, 'both links present');
  for (const link of links) {
    assert.match(link, /target="_blank"/, 'link opens in a new tab');
    assert.match(link, /rel="noopener"/, 'link is noopener');
  }
});

test('styles.css defines light and dark palettes for every named theme', () => {
  for (const name of ['oled', 'ocean']) {
    assert.match(stylesSource, new RegExp(`:root\\[data-theme="${name}"\\]`), `${name} light variant`);
    assert.match(stylesSource, new RegExp(`\\.dark\\[data-theme="${name}"\\]`), `${name} dark variant`);
  }
  for (const block of [':root', '.dark']) {
    assert.match(stylesSource, new RegExp(`${block.replace('.', '\\.')} \\{[^}]*--background:`), `${block} defines a background`);
  }
});

test('general preferences picker offers named themes and a light/dark/auto mode', () => {
  assert.match(generalSource, /THEME_OPTIONS/, 'theme list exists');
  assert.match(generalSource, /\bmode\b/, 'mode selection exists');
  assert.match(generalSource, /setThemePreference/, 'selection persists');
});
