import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const hook = read('../src/renderer/hooks/useWorkflowDocument.ts');

test('every recorded edit pushes the canvas onto the undo stack', () => {
  assert.match(hook, /const markDirty = useCallback\(\(value = true, record = true, key\?: string\)/, 'markDirty takes a record flag and a coalescing key');
  assert.match(hook, /historyRef\.current\.push\(capture, key\)/, 'a recorded edit captures the pre-edit state');
  assert.match(hook, /key === 'position' \? pendingDrag\.current \?\? snapshot\(\) : snapshot\(\)/, 'only a drag consumes the pre-drag capture');
});

test('structural edits coalesce as one step and a drag end is its own step', () => {
  assert.match(hook, /markDirty\(true, true, 'structure'\)/, 'node/edge add and remove share a key');
  assert.match(hook, /markDirty\(true, true, 'position'\)/, 'drag end and collision share the position key');
});

test('snapshots are canonical and restore applies them verbatim', () => {
  assert.match(hook, /withoutFlags\(node, \['selected', 'dragging'\]\)/, 'node captures strip transient flags');
  assert.match(hook, /withoutFlags\(edge, \['selected'\]\)/, 'edge captures strip selection');
  assert.match(hook, /setNodes\(canvas\.nodes\)/, 'restore applies nodes verbatim');
  assert.match(hook, /setEdges\(canvas\.edges\)/, 'restore applies edges verbatim');
  assert.doesNotMatch(hook, /setMeta\(canvas\.meta\)/, 'settings edits are outside undo scope');
});

test('restoring an undo step marks dirty without recording it as an edit', () => {
  assert.match(hook, /markDirty\(true, false\)/);
});

test('undo and redo step the history and restore the canvas', () => {
  assert.match(hook, /historyRef\.current\.undo\(snapshot\(\)\)/);
  assert.match(hook, /historyRef\.current\.redo\(snapshot\(\)\)/);
  assert.match(hook, /restoreCanvas\(canvas\)/);
});

test('switching workflows loses the undo history', () => {
  assert.match(hook, /historyRef\.current\.reset\(\)/, 'open() resets the stack');
});

test('a drag records the canvas from before the drag began', () => {
  assert.match(hook, /pendingDrag\.current = snapshot\(\)/, 'the first dragged position change captures the pre-drag state');
  assert.match(hook, /pendingDrag\.current \?\? snapshot\(\)/, 'drag end consumes the captured state');
  assert.match(hook, /pendingDrag\.current = null/, 'the capture never outlives the drag');
});

test('the hook exposes undo availability and actions', () => {
  assert.match(hook, /canUndo: historyRef\.current\.canUndo\(\)/);
  assert.match(hook, /canRedo: historyRef\.current\.canRedo\(\)/);
  assert.match(hook, /undo, redo,/);
});