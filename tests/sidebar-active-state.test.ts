import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const navRail = read('../src/renderer/components/NavRail.tsx');
const appShell = read('../src/renderer/components/AppShell.tsx');
const workspaceSurface = read('../src/renderer/components/WorkspaceSurface.tsx');
const useWorkspacePanels = read('../src/renderer/hooks/useWorkspacePanels.ts');

test('closed sidebar keeps the active item visible in the nav rail', () => {
  // The active state must NOT be gated on sidebar visibility: with the sidebar
  // closed you can still see which workspace is active.
  const active = navRail.match(/const active = mode === item\.id;/);
  assert.ok(active, 'active state is gated on the sidebar being open');
  assert.doesNotMatch(navRail, /libraryHidden|!libraryHidden/);
  assert.match(navRail, /aria-pressed=\{active\}/);
  assert.match(navRail, /aria-current=\{active \? 'true' : undefined\}/);
});

test('the rail no longer receives the hidden state', () => {
  const block = appShell.match(/<NavRail[\s\S]*?\/>/);
  assert.ok(block, 'NavRail usage not found');
  assert.doesNotMatch(block[0], /libraryHidden/);
});

test('nav clicks reopen the sidebar through the imperative collapse control', () => {
  // The old path (setLibraryHidden(false)) only changed React state and left the
  // collapsed panel at 0px — the sidebar stayed closed.
  assert.match(workspaceSurface, /setLibraryCollapsed\(false\)/);
  assert.doesNotMatch(workspaceSurface, /setLibraryHidden\(false\)/);
});

test('setLibraryCollapsed flips the ref before the imperative call and restores via resize', () => {
  // The ref must flip synchronously so the panel's synchronous onLayout gate sees the right value.
  assert.match(useWorkspacePanels, /setLibraryHidden\(next\)[\s\S]*libraryHandle\.current\?\.resize\(/);
  assert.match(useWorkspacePanels, /libraryHandle\.current\?\.collapse\(\)/);
});
