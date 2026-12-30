import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const sidebarSource = read('../src/renderer/components/ui/sidebar.tsx');
const preferencesSource = read('../src/renderer/Preferences.tsx');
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

test('preferences dialog renders tabs with General, Providers, Appearance, Interface, Companion and Support sections', () => {
  assert.doesNotMatch(preferencesSource, /ui\/sidebar/, 'sidebar imports are gone');
  assert.match(preferencesSource, /from '@\/components\/ui\/tabs'/, 'imports shadcn tabs');
  assert.match(preferencesSource, /<TabsList/, 'tab list is rendered');
  assert.match(preferencesSource, /<TabsTrigger/, 'tab triggers are rendered');
  const tabOrder = ['general', 'providers', 'appearance', 'interface', 'companion', 'support'];
  for (const section of tabOrder) {
    assert.match(preferencesSource, new RegExp(`preferences-${section}-tab`), `${section} trigger exists`);
    assert.match(preferencesSource, new RegExp(`id="preferences-${section}"`), `${section} section exists`);
    assert.match(preferencesSource, new RegExp(`aria-labelledby="preferences-${section}-tab"`), `${section} panel labelled by its tab`);
  }
  const sectionList = preferencesSource.slice(preferencesSource.indexOf('const SECTIONS'), preferencesSource.indexOf('];', preferencesSource.indexOf('const SECTIONS')));
  const listedOrder = [...sectionList.matchAll(/id: '([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(listedOrder, tabOrder, 'Providers is the second tab right after General');
  const panelIds = [...preferencesSource.matchAll(/<section[^>]*id="preferences-([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(panelIds, tabOrder, 'preferences panels follow the tab order');
  assert.match(preferencesSource, /role="tabpanel"/, 'panels carry tabpanel role');
  assert.match(preferencesSource, /hidden=\{tab !== /, 'panels hide inactive sections');
  assert.match(preferencesSource, /initialFocus=\{\(\) => document\.getElementById\('preferences-general-tab'\)/, 'first tab is the initial focus target');
  assert.match(preferencesSource, /<AppearancePreferences/, 'appearance panel is rendered');
  assert.match(preferencesSource, /<CompanionPreferences/, 'companion panel is rendered');
  assert.match(preferencesSource, /<SupportPreferences/, 'support panel is rendered');
  assert.doesNotMatch(preferencesSource, /preferences-nav-/, 'sidebar nav ids are gone');
  assert.doesNotMatch(preferencesSource, /aria-current=/, 'aria-current nav pattern is gone');
});

test('preferences header is separated from the content with a bottom border', () => {
  const headerTags = preferencesSource.match(/<header\b[^>]*>/g) ?? [];
  const header = headerTags.find((tag) => tag.includes('border-b'));
  assert.ok(header, 'preferences header exists');
  assert.match(header, /className="[^"]*\bborder-b\b/, 'header carries a bottom border');
});

test('preferences tabs live in the dialog header between the title and close button', () => {
  const start = preferencesSource.indexOf('<header');
  const end = preferencesSource.indexOf('</header>', start);
  assert.ok(start >= 0 && end > start, 'preferences header exists');
  const header = preferencesSource.slice(start, end);
  const center = header.indexOf('<div data-testid="preferences-tabs"');
  assert.ok(center >= 0, 'header hosts the preferences-tabs region');
  assert.match(header.slice(center), /<TabsList/, 'tab list renders inside the header');
  const afterHeader = preferencesSource.slice(end);
  assert.doesNotMatch(afterHeader.slice(0, afterHeader.indexOf('id="preferences-general"')), /<TabsList/, 'no tab strip outside the header');
});

test('preferences tab strip is centered', () => {
  const tabList = preferencesSource.match(/<TabsList\b[^>]*>/)?.[0];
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

test('support section ends with an invite to contribute to the community repo', () => {
  const communityLink = supportSource.indexOf('https://github.com/synapse/orc-community');
  assert.ok(communityLink >= 0, 'the community repo link exists');
  assert.ok(communityLink > supportSource.indexOf('https://github.com/synapse/orc"'), 'the invite sits below the existing support links');
  assert.match(supportSource, /Contribute to the community library/, 'the section carries its own label');
  assert.match(supportSource, /workflow, node or skill/, 'the copy names the submittable kinds');
  assert.match(supportSource, /className="[^"]*\bborder-t\b[^"]*"/, 'the section is separated by a divider');
});

test('support panel is centered and shows the Orc logo above the title', () => {
  assert.match(supportSource, /import logoUrl from '.*orc-1024\.png\?url'/, 'the app logo is used');
  assert.match(supportSource, /className="[^"]*\bm-auto\b[^"]*"/, 'the support content is centered in the panel');
  assert.match(supportSource, /className="[^"]*\btext-center\b[^"]*"/, 'the support copy is centered');
  assert.match(supportSource, /width=\{100\}[\s\S]{0,80}height=\{100\}/, 'the logo is 100 by 100 pixels');
  const logo = supportSource.indexOf('<img');
  const title = supportSource.indexOf('Support Orc');
  assert.ok(logo >= 0 && logo < title, 'the logo appears above the title');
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
