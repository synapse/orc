import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** The source between two markers, so an assertion stays inside the block it describes. */
function section(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  assert.ok(from !== -1, `missing marker: ${start}`);
  const to = source.indexOf(end, from + start.length);
  assert.ok(to !== -1, `missing marker: ${end}`);
  return source.slice(from, to);
}

const activityPanel = read('../src/renderer/components/ActivityPanel.tsx');
const runMonitorSource = read('../src/renderer/hooks/useRunMonitor.ts');
const runCommandsSource = read('../src/renderer/hooks/useRunCommands.ts');
const icon = read('../src/renderer/components/Icon.tsx');

test('toggle uses chevron-down when the panel is open', () => {
  assert.match(activityPanel, /name=\{collapsed \? 'chevron-up' : 'chevron-down'\}/);
});

test('toggle uses chevron-up when the panel is collapsed', () => {
  const match = activityPanel.match(/<Icon name=\{collapsed \? '([^']+)' : '([^']+)'\}/);
  assert.ok(match, 'toggle icon expression not found');
  assert.equal(match[1], 'chevron-up');
  assert.equal(match[2], 'chevron-down');
});

test('toggle expression has no panel-bottom icon', () => {
  assert.doesNotMatch(activityPanel, /<Icon name=\{collapsed \? 'panel-bottom'/);
});

test('Icon registry provides chevron-up mapped to lucide ChevronUp', () => {
  assert.match(icon, /ChevronUp/);
  assert.match(icon, /'chevron-up':\s*ChevronUp/);
});

test('aria-label expression remains', () => {
  assert.match(activityPanel, /aria-label=\{collapsed \? 'Expand activity panel' : 'Collapse activity panel'\}/);
});

test('tail-follow lives in TranscriptViewport, not the panel', () => {
  const viewport = read('../src/renderer/components/activity/TranscriptViewport.tsx');
  // The scrollable element is resolved by data-slot, never by nearest-ancestor scrollIntoView.
  assert.doesNotMatch(activityPanel, /\.scrollIntoView\(/);
  assert.doesNotMatch(activityPanel, /followTimer|stickRef|isAtBottom|followDelay/);
  assert.match(viewport, /\[data-slot="scroll-area-viewport"\]/);
  assert.match(viewport, /element\.scrollTop = clamped/);
  assert.match(viewport, /scrollHeight - element\.clientHeight/);
  assert.match(viewport, /requestAnimationFrame/);
  assert.match(viewport, /ResizeObserver/);
  assert.match(viewport, /aria-label="Jump to latest, resumes auto-scroll"/);
  // Icon-only, bottom-right; the label lives in the hover tooltip, not the button body.
  assert.match(viewport, /size="icon-sm"/);
  assert.match(viewport, /variant="outline"/);
  assert.match(viewport, /absolute bottom-3 right-3 z-10 rounded-full shadow-md/);
  assert.match(viewport, /<Icon name="arrow-down" size=\{16\} \/>/);
  assert.match(viewport, /<TooltipContent side="top" align="end" sideOffset=\{6\}>Jump to latest<\/TooltipContent>/);
  assert.doesNotMatch(viewport, /> Jump to latest</);
  assert.doesNotMatch(viewport, /left-1\/2/);
  assert.match(activityPanel, /useTailFollowState\(run\?\.id \?\? null\)/);
  assert.match(activityPanel, /follow\.getState\('output'\)/);
  assert.match(activityPanel, /follow\.getState\('live'\)/);
  assert.match(activityPanel, /follow\.getState\('raw'\)/);
});

test('anchor lookup matches dataset.anchor directly, never a selector built from the key', () => {
  // Live group keys contain NUL separators, which CSS.escape cannot round-trip.
  const viewport = read('../src/renderer/components/activity/TranscriptViewport.tsx');
  assert.doesNotMatch(viewport, /CSS\.escape/);
  assert.match(viewport, /row\.dataset\.anchor === key/);
  assert.match(viewport, /rect\.bottom > viewTop && rect\.top < viewBottom/);
});

test('scrollbar gestures are detected on the root, which contains both viewport and scrollbar', () => {
  const viewport = read('../src/renderer/components/activity/TranscriptViewport.tsx');
  assert.match(viewport, /root\.addEventListener\('pointerdown', handlePointerDown\)/);
  assert.match(viewport, /root\.addEventListener\('wheel', handleWheel/);
  assert.match(viewport, /SCROLLBAR_SELECTOR/);
});

test('a paused viewport restores its reading anchor instead of snapping', () => {
  const viewport = read('../src/renderer/components/activity/TranscriptViewport.tsx');
  assert.match(viewport, /state\.anchor/);
  assert.match(viewport, /data-anchor/);
  assert.match(viewport, /captureAnchor/);
  assert.match(viewport, /programmaticRef/);
});

test('the armed-run update clears the pending flag', () => {
  // Triggering the first run:update means the run is on screen, so the Live pending state must not
  // outlive it even if openRun never resolves.
  const branch = section(runMonitorSource, 'pendingWorkflow.current === record.workflowId', '}');
  assert.match(branch, /setRunPending\(false\)/);
});

test('arming a new run releases an in-flight run fetch', () => {
  // A past run clicked just before Run is still loading when beginRun arms the new run. If the
  // focus ref kept pointing at that old id, the stale openRun would pass its guard, set the old
  // run on screen and clear the new run's pending flag, re-flashing "No live messages yet".
  const begin = section(runMonitorSource, 'const beginRun', 'const abandonRun');
  assert.match(begin, /focusRun\.current = null/, 'beginRun must invalidate the focused run');
});

test('a node retry raises the pending state before the retry request', () => {
  // Otherwise the previous (empty, settled) run keeps the Live tab on the empty copy until the new
  // run record arrives, which is the same flash at a different entry point.
  const retry = section(runCommandsSource, 'const retryNode', 'const stopNode');
  assert.ok(retry.includes('monitor.beginRun(workflow.id)'), 'retry does not raise the pending state');
  assert.ok(
    retry.indexOf('monitor.beginRun(workflow.id)') < retry.indexOf('orc.retryRun'),
    'the pending state must be raised before the retry request',
  );
  assert.match(retry, /catch \(error\) \{\s*monitor\.abandonRun\(\);/);
});

test('collapsed activity panel reports no active tab value', () => {
  assert.match(activityPanel, /<Tabs value=\{collapsed \? '' : tab\}/);
});

test('selected tab state is not reset when the panel collapses', () => {
  // setTab fires from the tab strip and from selecting a digest card (→ Node details); never
  // from collapsing, and never back to 'output'.
  const setTabUses = activityPanel.match(/setTab\(/g) ?? [];
  assert.equal(setTabUses.length, 2);
  assert.doesNotMatch(activityPanel, /setTab\('output'\)/);
});

test('tab click while collapsed activates the tab and expands the panel', () => {
  assert.match(activityPanel, /onValueChange=\{\(value\) => \{ setTab\(value as ActivityTab\); if \(collapsed\) onToggle\(\); \}\}/);
});
