import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchAppShortcut, MODE_HOTKEY_KEYS } from '../src/renderer/utils/app-shortcuts.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const idle = { canRun: false, canStop: false };
const key = (key: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean }> = {}) => ({
  key, metaKey: false, ctrlKey: false, ...mods,
});

test('Meta/Ctrl + comma opens preferences', () => {
  assert.equal(matchAppShortcut(key(',', { metaKey: true }), idle), 'preferences');
  assert.equal(matchAppShortcut(key(',', { ctrlKey: true }), idle), 'preferences');
});

test('Meta/Ctrl + b toggles the sidebar, in either case', () => {
  assert.equal(matchAppShortcut(key('b', { metaKey: true }), idle), 'toggleSidebar');
  assert.equal(matchAppShortcut(key('B', { ctrlKey: true }), idle), 'toggleSidebar');
});

test('Meta/Ctrl + digits activate the sidebar modes', () => {
  const expected: Record<string, string> = {
    '1': 'workflows', '2': 'automations', '3': 'nodes', '4': 'skills', '5': 'projects',
  };
  for (const [digit, mode] of Object.entries(expected)) {
    assert.deepEqual(matchAppShortcut(key(digit, { metaKey: true }), idle), { mode }, `Meta+${digit}`);
    assert.deepEqual(matchAppShortcut(key(digit, { ctrlKey: true }), idle), { mode }, `Ctrl+${digit}`);
    assert.equal(MODE_HOTKEY_KEYS[digit], mode);
  }
});

test('Meta/Ctrl + f focuses the sidebar search field', () => {
  assert.equal(matchAppShortcut(key('f', { metaKey: true }), idle), 'focusSearch');
  assert.equal(matchAppShortcut(key('f', { ctrlKey: true }), idle), 'focusSearch');
  assert.equal(matchAppShortcut(key('F', { metaKey: true }), idle), 'focusSearch', 'case-insensitive like the b shortcut');
  assert.equal(matchAppShortcut(key('f'), idle), null, 'plain f is plain typing');
});

test('save and run/stop shortcuts keep working', () => {
  assert.equal(matchAppShortcut(key('s', { metaKey: true }), idle), 'save');
  assert.equal(matchAppShortcut(key('Enter', { metaKey: true }), { canRun: true, canStop: false }), 'run');
  assert.equal(matchAppShortcut(key('Enter', { metaKey: true }), { canRun: true, canStop: true }), 'stop');
  assert.equal(matchAppShortcut(key('Enter', { ctrlKey: true }), idle), null, 'Enter is inert when nothing can run or stop');
});

test('unmodified keys and unknown combos are ignored', () => {
  assert.equal(matchAppShortcut(key('b'), idle), null, 'b without a modifier is plain typing');
  assert.equal(matchAppShortcut(key(','), idle), null);
  assert.equal(matchAppShortcut(key('1'), idle), null);
  assert.equal(matchAppShortcut(key('6', { metaKey: true }), idle), null, 'no digit beyond 5');
  assert.equal(matchAppShortcut(key('x', { metaKey: true }), idle), null);
  assert.equal(matchAppShortcut(key('Shift', { metaKey: true }), idle), null);
});

test('the hook dispatches every matched shortcut and prevents default', () => {
  const hook = read('../src/renderer/hooks/useAppShortcuts.ts');
  assert.match(hook, /matchAppShortcut\(event, \{ canRun, canStop \}\)/);
  assert.match(hook, /event\.preventDefault\(\)/, 'handled shortcuts are prevented');
  for (const call of ['onSave()', 'onRun()', 'onStop()', 'onOpenPreferences()', 'onToggleSidebar()', 'onFocusSearch()', 'onSelectMode(shortcut.mode)']) {
    assert.ok(hook.includes(call), `${call} is dispatched`);
  }
  assert.match(hook, /isDialogOpen\(\)/, 'the dialog-open guard remains');
});

test('App wires the new handlers', () => {
  const app = read('../src/renderer/App.tsx');
  assert.match(app, /onOpenPreferences: \(\) => setShowPreferences\(true\)/);
  assert.match(app, /onToggleSidebar: \(\) => panels\.setLibraryCollapsed\(!panels\.libraryHidden\)/);
  assert.match(app, /onFocusSearch: \(\) => \{[\s\S]*?panels\.libraryHidden[\s\S]*?focusSidebarSearch\(\)/, 'the search shortcut is wired through the shared focus helper');
  assert.match(app, /onSelectMode: \(mode\) => \{\s*setMode\(mode\);\s*panels\.setLibraryCollapsed\(false\);\s*\}/);
});

test('the search helper focuses the active sidebar search field', () => {
  const util = read('../src/renderer/utils/sidebar-search.ts');
  assert.match(util, /export const SIDEBAR_SEARCH_SELECTOR = '\.library-pane input\[type="search"\]'/, 'the selector targets only the sidebar search field');
  assert.match(util, /document\.querySelector[\s\S]*?\.focus\(\)/, 'it focuses the field it finds');
});