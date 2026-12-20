import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOCS_TREE } from '../src/renderer/docs-navigation.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const slug = (title: string) => title.toLowerCase().replace(/&/g, 'and').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-');

const sidebarSource = read('../src/renderer/components/ui/sidebar.tsx');
const dialogSource = read('../src/renderer/components/HelpDialog.tsx');

test('ui/sidebar.tsx exports the required shadcn sidebar components', () => {
  for (const name of [
    'SidebarGroup', 'SidebarGroupLabel', 'SidebarMenu', 'SidebarMenuItem',
    'SidebarMenuButton', 'SidebarMenuSub', 'SidebarMenuSubItem', 'SidebarMenuSubButton',
  ]) {
    const declaration = new RegExp(`export (?:function|const) ${name}\\b`);
    const list = new RegExp(`export \\{[^}]*${name}[^}]*\\}`);
    assert.ok(declaration.test(sidebarSource) || list.test(sidebarSource), `${name} is exported`);
  }
});

test('the docs tree covers every help section exactly once', () => {
  const source = read('../src/renderer/help.md');
  const sections = source.split(/^## /m).slice(1).map((part) => {
    const title = part.slice(0, part.indexOf('\n')).trim();
    return { id: slug(title), title };
  });
  assert.ok(sections.length >= 10, 'help.md has sections to place');
  const flattened = DOCS_TREE.flatMap((group) => group.entries.flatMap((entry) => [entry.id, ...(entry.children ?? []).map((child) => child.id)]));
  assert.deepEqual([...flattened].sort(), [...sections.map((s) => s.id), 'overview'].sort(), 'every help section appears exactly once in the tree');
});

test('the prompts entry lists the prompt, named-outputs, and data-passing children', () => {
  const entry = DOCS_TREE.flatMap((group) => group.entries).find((e) => e.id === 'prompts-ports-and-modes');
  assert.ok(entry, 'the prompts entry exists');
  assert.deepEqual(entry.children?.map((child) => child.id), ['prompt-and-prompt-hints', 'named-outputs', 'data-passing'], 'the two new sections precede the syntax reference');
});

test('the docs tree groups sections under labeled groups with nested sub-sections', () => {
  assert.ok(DOCS_TREE.length >= 3, 'several topic areas');
  for (const group of DOCS_TREE) {
    assert.ok(group.label.trim(), 'group has a label');
    assert.ok(group.entries.length > 0, 'group has entries');
  }
  const subs = DOCS_TREE.flatMap((group) => group.entries.flatMap((entry) => entry.children ?? []));
  assert.ok(subs.length > 0, 'at least one sub-section exists');
  assert.equal(DOCS_TREE.find((g) => g.id === 'getting-started')?.entries[0]?.id, 'overview', 'the intro becomes the Getting started entry');
});

test('HelpDialog uses the hierarchical sidebar with active-page highlighting', () => {
  for (const component of [
    'SidebarGroup', 'SidebarGroupLabel', 'SidebarMenu', 'SidebarMenuItem',
    'SidebarMenuButton', 'SidebarMenuSub', 'SidebarMenuSubItem', 'SidebarMenuSubButton',
  ]) {
    assert.match(dialogSource, new RegExp(component), `${component} is rendered`);
  }
  assert.match(dialogSource, /from '@\/components\/ui\/sidebar'/, 'imports from the sidebar module');
  assert.match(dialogSource, /aria-current=\{/, 'active page is exposed as aria-current');
  assert.match(dialogSource, /isActive=\{/, 'active page is visually highlighted');
  assert.match(dialogSource, /aria-label="Help sections"|aria-label="Documentation/, 'the nav is labeled');
});

test('HelpDialog keeps the search-and-render behavior with the sidebar', () => {
  assert.match(dialogSource, /SearchInput/, 'the search box remains');
  assert.match(dialogSource, /dangerouslySetInnerHTML/, 'section HTML still renders');
});

test('HelpDialog separates the sidebar from the content with a right border in the two-column layout', () => {
  const aside = dialogSource.match(/<aside[^>]*>/);
  assert.ok(aside, 'the articles aside exists');
  assert.match(aside[0], /min-\[761px\]:border-r/, 'right border applies at the two-column breakpoint');
});
