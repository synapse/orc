import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { BUILTIN_PROVIDERS } from '../src/core/schema.ts';
import { builtinCopy } from '../src/renderer/components/providers/builtins.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const providerList = read('../src/renderer/components/providers/ProviderList.tsx');
const preferences = read('../src/renderer/Preferences.tsx');

test('the sidebar renders one Add provider button inside a popover, with no separate restore button', () => {
  assert.match(providerList, /<Popover\b/, 'popover is used');
  assert.match(providerList, /<PopoverTrigger\b/, 'popover trigger exists');
  assert.match(providerList, /<PopoverContent\b/, 'popover content exists');
  assert.match(providerList, /\+ Add provider/, 'add provider trigger label');
  assert.doesNotMatch(providerList, /Restore built-in providers/, 'restore-all button is gone');
  assert.doesNotMatch(providerList, /removedBuiltinsCount/, 'count-gated restore button is gone');
  assert.doesNotMatch(providerList, /onRestoreBuiltins\b/, 'restore-all prop is gone');
});

test('the Add provider button is pinned in a footer outside the scrollable list', () => {
  const scrollArea = providerList.match(/<ScrollArea[\s\S]*?<\/ScrollArea>/);
  assert.ok(scrollArea, 'scroll area exists');
  assert.doesNotMatch(scrollArea[0], /Add provider/, 'no add button inside the scroll area');
  assert.match(providerList, /<div[^>]*data-testid="providers-footer"[\s\S]*?Add provider/, 'footer hosts the add button');
});

test('the popover lists every built-in provider as an add-instance item, plus Custom CLI', () => {
  const content = providerList.match(/<PopoverContent[\s\S]*?<\/PopoverContent>/);
  assert.ok(content, 'popover content exists');
  assert.match(content[0], /builtins\.map/, 'every built-in is offered');
  assert.match(content[0], /ProviderIcon/, 'built-ins render with provider icons');
  assert.doesNotMatch(content[0], /<Checkbox\b/, 'no checkboxes — each click adds a new instance');
  assert.match(content[0], /<Separator\b/, 'divider separates built-ins from custom');
  assert.match(content[0], /Custom CLI/, 'custom CLI item present');
  assert.doesNotMatch(content[0], /removedBuiltins/, 'removed-builtins checkboxes are replaced by the unified list');
  assert.match(content[0], /aria-label=\{`Add \$\{builtin\.name\}`\}/, 'popover items use the Add aria-label the desktop smoke script clicks');
});

test('the status mark is a checkmark for active providers and a dash for disabled ones', () => {
  const statusMark = providerList.match(/function statusMark[\s\S]*?\n}/);
  assert.ok(statusMark, 'statusMark exists');
  assert.match(statusMark[0], /enabled === false/, 'disabled providers are marked first');
  assert.match(statusMark[0], /status\?\.error/, 'a probe error renders ✕');
  assert.match(statusMark[0], /mark: '\u2713'/, 'active providers render a checkmark');
});

test('list rows show the provider icon on the left and the status mark on the right', () => {
  const row = providerList.match(/<li[\s\S]*?<\/li>/);
  assert.ok(row, 'a provider row exists');
  const icon = row[0].indexOf('<ProviderIcon');
  const name = row[0].indexOf('data-testid="pname"');
  const mark = row[0].indexOf('{mark}');
  assert.ok(icon >= 0, 'row renders a provider icon');
  assert.ok(name > icon, 'the icon sits left of the name');
  assert.ok(mark > name, 'the status mark sits right of the name');
  assert.match(row[0], /ml-auto/, 'the mark is pushed to the right edge');
});

test('drag-and-drop reorder stays on the scrollable list container', () => {
  const list = providerList.match(/<div[^>]*onDragOver[\s\S]*?<\/div>/);
  assert.ok(list, 'drag container exists');
  assert.match(list[0], /onDrop/, 'drop handler on the list container');
  assert.match(list[0], /providers\.map/, 'drag container holds the provider rows');
  assert.doesNotMatch(list[0], /Add provider/, 'add button is not droppable');
});

test('Preferences passes every built-in and a per-item add handler to the list', () => {
  assert.match(preferences, /BUILTIN_PROVIDERS/, 'built-in definitions are used');
  assert.match(preferences, /builtin\.id !== 'custom'/, 'custom template entry is never offered');
  assert.match(preferences, /builtins=/, 'built-in list is passed down');
  assert.match(preferences, /onAddBuiltin=/, 'per-item add handler is passed down');
  assert.match(preferences, /onAdd=/, 'custom CLI add handler is passed down');
  assert.doesNotMatch(preferences, /removedBuiltins/, 'removed-builtins filtering is gone');
  assert.doesNotMatch(preferences, /restoreBuiltin/, 'restore flow is gone');
});

test('builtinCopy clones a built-in with a unique id and name, keeping the instance editable', () => {
  const claude = BUILTIN_PROVIDERS.find((p) => p.id === 'claude')!;
  const copy = builtinCopy('claude', [])!;
  assert.equal(copy.id, 'claude-2');
  assert.equal(copy.name, 'Claude Code (copy)');
  assert.equal(copy.builtin, false, 'a new instance of a built-in is not a built-in');
  assert.equal(copy.kind, 'claude');
  assert.notEqual(copy, claude, 'the clone is not the shared definition');
  assert.deepEqual(copy.models, claude.models, 'the clone keeps the built-in model list');
});

test('builtinCopy skips taken ids and names so repeated adds never collide', () => {
  const claude = BUILTIN_PROVIDERS.find((p) => p.id === 'claude')!;
  const first = builtinCopy('claude', [])!;
  const second = builtinCopy('claude', [claude, first])!;
  assert.equal(second.id, 'claude-3');
  assert.notEqual(second.name, first.name, 'names are unique too');
  const ghostId = builtinCopy('claude', [first, { ...first, id: 'claude-3', name: 'Claude Code (copy 2)' }])!;
  assert.equal(ghostId.id, 'claude-4');
});

test('builtinCopy resolves unknown ids to undefined', () => {
  assert.equal(builtinCopy('ghost', []), undefined);
});

test('the + Add provider trigger is a small primary button centered in its footer', () => {
  assert.match(providerList, /<PopoverTrigger render=\{<Button size="sm" \/>\}>\s*\+ Add provider/, 'the trigger is the smaller primary button with no extra sizing');
  assert.doesNotMatch(providerList, /<Button[^>]*variant=[^>]*>\s*\+ Add provider/, 'no variant override on the add trigger');
  assert.match(providerList, /data-testid="providers-footer" className="shrink-0 border-t p-1.5 text-center"/, 'the footer centers the trigger');
});
