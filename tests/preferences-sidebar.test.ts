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

test('preferences dialog renders tabs with General, Appearance, Providers and Support sections', () => {
  assert.doesNotMatch(providersSource, /ui\/sidebar/, 'sidebar imports are gone');
  assert.match(providersSource, /from '@\/components\/ui\/tabs'/, 'imports shadcn tabs');
  assert.match(providersSource, /<TabsList/, 'tab list is rendered');
  assert.match(providersSource, /<TabsTrigger/, 'tab triggers are rendered');
  for (const section of ['general', 'appearance', 'providers', 'support']) {
    assert.match(providersSource, new RegExp(`preferences-${section}-tab`), `${section} trigger exists`);
    assert.match(providersSource, new RegExp(`id="preferences-${section}"`), `${section} section exists`);
    assert.match(providersSource, new RegExp(`aria-labelledby="preferences-${section}-tab"`), `${section} panel labelled by its tab`);
  }
  assert.match(providersSource, /role="tabpanel"/, 'panels carry tabpanel role');
  assert.match(providersSource, /hidden=\{tab !== /, 'panels hide inactive sections');
  assert.match(providersSource, /querySelector<HTMLElement>\('#preferences-general-tab'\)/, 'first tab is the autofocus target');
  assert.match(providersSource, /<AppearancePreferences/, 'appearance panel is rendered');
  assert.match(providersSource, /<SupportPreferences/, 'support panel is rendered');
  assert.doesNotMatch(providersSource, /preferences-nav-/, 'sidebar nav ids are gone');
  assert.doesNotMatch(providersSource, /aria-current=/, 'aria-current nav pattern is gone');
});

test('preferences header is separated from the content with a bottom border', () => {
  const headerTags = providersSource.match(/<header\b[^>]*>/g) ?? [];
  const header = headerTags.find((tag) => tag.includes('border-b'));
  assert.ok(header, 'preferences header exists');
  assert.match(header, /className="[^"]*\bborder-b\b/, 'header carries a bottom border');
});

test('preferences tabs live in the dialog header between the title and close button', () => {
  const start = providersSource.indexOf('<header');
  const end = providersSource.indexOf('</header>', start);
  assert.ok(start >= 0 && end > start, 'preferences header exists');
  const header = providersSource.slice(start, end);
  const center = header.indexOf('<div data-testid="preferences-tabs"');
  assert.ok(center >= 0, 'header hosts the preferences-tabs region');
  assert.match(header.slice(center), /<TabsList/, 'tab list renders inside the header');
  const afterHeader = providersSource.slice(end);
  assert.doesNotMatch(afterHeader.slice(0, afterHeader.indexOf('id="preferences-general"')), /<TabsList/, 'no tab strip outside the header');
});

test('preferences tab strip is centered', () => {
  const tabList = providersSource.match(/<TabsList\b[^>]*>/)?.[0];
  assert.ok(tabList, 'tab list tag exists');
  assert.match(tabList, /\bmx-auto\b|\bself-center\b/, 'tab list is centered');
});

test('support section carries the exact copy and safe external links', () => {
  assert.match(supportSource, /Financial support is never expected\. A star on GitHub helps more people discover Orc and makes a real difference to its development\./);
  assert.match(supportSource, /href="https:\/\/buymeacoffee\.com\/orcapp"/, 'links to buymeacoffee');
  assert.match(supportSource, /href="https:\/\/github\.com\/synapse\/orc"/, 'links to the GitHub repo');
  const links = supportSource.match(/<a\b[^>]*>/g) ?? [];
  assert.ok(links.length >= 2, 'both links present');
  for (const link of links) {
    assert.match(link, /target="_blank"/, 'link opens in a new tab');
    assert.match(link, /rel="noopener"/, 'link is noopener');
  }
});

test('styles.css defines a subtree-scoped palette for every light and dark theme', () => {
  // The neutral light palette must also match a preview element, not only :root.
  assert.match(stylesSource, /:root,\s*\[data-theme="neutral"\] \{/);
  assert.doesNotMatch(stylesSource, /:root\[data-theme=/, 'named light palettes must work inside a preview subtree');
  for (const name of ['oled', 'ocean', 'sage', 'rose', 'sand', 'lavender', 'mint', 'sky', 'clay']) {
    assert.match(stylesSource, new RegExp(`\\n\\[data-theme="${name}"\\] \\{[^}]*--background:`), `${name} light palette`);
  }
  for (const name of ['oled', 'ocean', 'forest', 'plum', 'ember', 'slate', 'wine', 'teal', 'rust']) {
    assert.match(stylesSource, new RegExp(`\\.dark\\[data-theme="${name}"\\] \\{[^}]*--background:`), `${name} dark palette`);
  }
  assert.match(stylesSource, /:root[^{]*\{[^}]*--background:/, 'base light palette defines a background');
  assert.match(stylesSource, /\.dark \{[^}]*--background:/, 'base dark palette defines a background');
});

test('General keeps update controls while Appearance owns theme choices', () => {
  const appearanceSource = read('../src/renderer/components/AppearancePreferences.tsx');
  assert.match(generalSource, /<UpdatePreferences/);
  assert.doesNotMatch(generalSource, /setThemePreference/);
  assert.match(appearanceSource, /LIGHT_THEMES/);
  assert.match(appearanceSource, /DARK_THEMES/);
  assert.match(appearanceSource, /setThemePreference/);
});
