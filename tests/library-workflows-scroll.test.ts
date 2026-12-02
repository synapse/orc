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
