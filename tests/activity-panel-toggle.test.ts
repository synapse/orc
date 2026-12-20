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

test('auto-follow scrolls the Radix viewport deterministically', () => {
  // Nearest-ancestor scrollIntoView can resolve to the overflow-hidden .live-output wrapper;
  // the viewport that actually scrolls is the Radix scroll-area viewport.
  assert.doesNotMatch(activityPanel, /\.scrollIntoView\(/);
  assert.match(activityPanel, /closest<HTMLElement>\('\[data-slot="scroll-area-viewport"\]'\)/);
  assert.match(activityPanel, /viewport\.scrollTop = viewport\.scrollHeight/);
});

test('auto-follow keeps one trailing timer instead of restarting it per batch', () => {
  // A fast stream re-runs the effect every ~100ms; clearing the pending timer there starves the
  // follow until the stream pauses. The timer lives in a ref and is only cleared when following stops.
  assert.match(activityPanel, /const followTimer = useRef/);
  assert.match(activityPanel, /if \(followTimer\.current !== null\) return;/);
  assert.match(activityPanel, /followDelay\(Date\.now\(\) - lastScroll\.current\)/);
});

test('auto-follow ignores scrolls from nested scroll containers', () => {
  // Scrolling a code block inside a live message must not pause the follow.
  assert.match(activityPanel, /target\.matches\('\[data-slot="scroll-area-viewport"\]'\)/);
});

test('a trailing follow never re-pins a view the user scrolled away from', () => {
  // The timer can fire before React commits the scroll handler's state update, so it must consult
  // the pin ref and bail instead of yanking the viewport back to the bottom.
  assert.match(activityPanel, /const stickRef = useRef\(true\)/);
  assert.match(activityPanel, /stickRef\.current = true/);
  const timerCallback = section(activityPanel, 'followTimer.current = setTimeout', 'followDelay(');
  assert.match(timerCallback, /if \(!stickRef\.current\) return;/);
});

test('scrolling away clears the pending follow synchronously', () => {
  // Clearing only in the follow effect is too late: this native event must stop the timer now.
  const handler = section(activityPanel, 'const handleScrollCapture', '\n  return (');
  assert.match(handler, /stickRef\.current = pinned;/);
  assert.match(handler, /if \(!pinned\) stopFollow\(\);/);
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
  const setTabUses = activityPanel.match(/setTab\(/g) ?? [];
  assert.equal(setTabUses.length, 1, 'the tab selection is set only from the tab strip, never by collapsing');
  assert.doesNotMatch(activityPanel, /setTab\('output'\)/);
});

test('tab click while collapsed activates the tab and expands the panel', () => {
  assert.match(activityPanel, /onValueChange=\{\(value\) => \{ setTab\(value as ActivityTab\); if \(collapsed\) onToggle\(\); \}\}/);
});
