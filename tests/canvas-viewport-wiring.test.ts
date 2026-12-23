import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

const canvasFlow = read('../src/renderer/components/CanvasFlow.tsx');
const hook = read('../src/renderer/hooks/useWorkflowDocument.ts');

test('CanvasFlow does not let the mount-time defaultViewport path decide the viewport', () => {
  assert.doesNotMatch(canvasFlow, /defaultViewport/, 'defaultViewport is ignored once the canvas has laid out');
});

test('CanvasFlow applies the remembered viewport on mount, unconstrained', () => {
  assert.match(canvasFlow, /useEffect/, 'the remembered viewport is applied in a passive effect');
  assert.match(canvasFlow, /rfRef\.current\.setViewport\(initialViewport\)/, "the remembered viewport is applied explicitly");
});

test('the remembered viewport effect is re-run when the workflow changes', () => {
  const match = canvasFlow.match(/useEffect\([\s\S]*?setViewport\(initialViewport\)[\s\S]*?\]\);/);
  assert.ok(match, 'effect not found');
  assert.match(match[0], /\[meta\.id[^\]]*initialViewport/, 'effect depends on the workflow id and the remembered viewport');
  assert.doesNotMatch(match[0], /useLayoutEffect/, 'the restore must not run from a layout effect, which fires before the panZoom exists');
});

test('unvisited workflows still fit fresh on mount', () => {
  assert.match(canvasFlow, /fitView=\{!initialViewport\}/, 'fitView stays enabled for freshly-opened workflows');
});

test('the hook reads the remembered viewport from the viewport memory', () => {
  assert.match(hook, /viewports\.current\.get\(meta\.id\)/, 'the initial viewport comes from the viewport memory');
  assert.match(hook, /\[meta\?\.id\]/, 'the memo re-derives when the workflow id changes');
});

test('every viewport change writes through the memory', () => {
  assert.match(hook, /viewports\.current\.remember\(currentId\.current, viewport\)/, 'rememberViewport writes through the memory');
});

test('leaving a workflow remembers its canvas position', () => {
  assert.match(hook, /viewports\.current\.remember\(leavingId, rf\.getViewport\(\)\)/, 'open() remembers the leaving workflow');
});

test('open() only captures the live viewport when the canvas shows the workflow being left', () => {
  // Project switching opens the new project's first workflow and then the requested one in the
  // same tick; the second capture must not write the outgoing viewport under the pending id.
  assert.match(hook, /shownId\.current === leavingId/, 'capture is guarded by the shown workflow');
  assert.match(hook, /useEffect\(\(\) => \{\s*shownId\.current = meta\?\.id;\s*\}, \[meta\?\.id\]\)/, 'the shown id follows the committed render');
});

test('the workflow hook owns a single shared viewport memory instance', () => {
  assert.match(hook, /viewports\s*=\s*useRef\(createCanvasViewportMemory\(\)\)/, 'viewport memory is one per hook instance');
});
