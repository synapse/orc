import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const library = read('../src/renderer/components/Library.tsx');

test('workflows pane passes scrollList to WorkflowLibrary', () => {
  // The sidebar must let WorkflowLibrary own its internal scrolling so the
  // filter, heading and Blank workflow / Import buttons stay pinned.
  const usage = library.match(/<WorkflowLibrary[\s\S]*?\/>/);
  assert.ok(usage, 'WorkflowLibrary usage not found');
  assert.match(usage[0], /scrollList/);
});

test('workflows pane delegates horizontal padding to WorkflowLibrary', () => {
  // The sidebar wrapper must not pad: with scrollPadding, WorkflowLibrary owns the pane's
  // px-3/pb-3.5 on its root and re-insets the cards inside its ScrollArea, so the ScrollArea
  // itself spans the full pane width. The picker modal must not double-pad.
  const wrapper = library.match(/<div className="(flex min-h-0 flex-1 flex-col[^"]*)">\s*<WorkflowLibrary/);
  assert.ok(wrapper, 'workflows wrapper not found');
  assert.equal(wrapper[1], 'flex min-h-0 flex-1 flex-col', 'workflows wrapper must not carry padding');
  const usage = library.match(/<WorkflowLibrary[\s\S]*?\/>/);
  assert.ok(usage, 'WorkflowLibrary usage not found');
  assert.match(usage[0], /scrollPadding/, 'sidebar host must pass scrollPadding');
  const dialog = read('../src/renderer/components/WorkflowPickerDialog.tsx');
  const pickerUsage = dialog.match(/<WorkflowLibrary[\s\S]*?\/>/);
  assert.ok(pickerUsage, 'picker WorkflowLibrary usage not found');
  assert.doesNotMatch(pickerUsage[0], /scrollPadding/, 'the picker modal must not double-pad');
  const component = read('../src/renderer/components/WorkflowLibrary.tsx');
  assert.match(component, /scrollPadding && 'px-3 pb-3\.5'/, 'root padding must be gated by scrollPadding');
  assert.match(component, /scrollPadding && '-mx-3'/, 'the ScrollFade escape must be gated by scrollPadding');
  assert.match(component, /scrollPadding \? <div className="px-3">/, 'cards must be re-inset inside the ScrollArea');
});

test('workflows pane is not wrapped in the outer library ScrollArea', () => {
  // The outer scroll region must own only the nodes list; the workflows list
  // scrolls internally via WorkflowLibrary's own ScrollArea.
  const outerScroll = library.match(/<ScrollArea className="library-scroll[\s\S]*?<\/ScrollArea>/);
  assert.ok(outerScroll, 'outer library ScrollArea not found');
  assert.doesNotMatch(outerScroll[0], /WorkflowLibrary/);
  assert.match(outerScroll[0], /library-nodes/);
});

test('workflows pane keeps the workflows branch out of the nodes-only footer', () => {
  assert.match(library, /\{mode === 'nodes' && \([\s\S]*?library-footer/);
});
