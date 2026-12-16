import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RunEvent, Workflow } from '../src/core/schema.ts';
import { createNodeProgress } from '../scripts/smoke/node-progress.ts';

// paint() resolves color once at import time from the ambient NO_COLOR/FORCE_COLOR (scripts/smoke/lib.ts),
// so strip ANSI here and assert on the printer's content rather than on whatever the surrounding terminal wants.
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');

const at = { x: 0, y: 0 };
const doc = (overrides: Partial<Workflow> = {}): Workflow => ({
  schemaVersion: 1,
  id: 'w',
  name: 'Test workflow',
  cwd: '/tmp',
  nodes: [
    { id: 'a', type: 'agent', name: 'Plan it', position: at, config: {} },
    { id: 'b', type: 'agent', name: 'Review it', position: at, config: {} },
    { id: 'end', type: 'end', position: at, config: {} },
  ],
  edges: [],
  ...overrides,
} as Workflow);

const nodeEvent = (nodeId: string, status: string, attempt = 1, error?: string) =>
  ({ runId: 'r', seq: 1, ts: new Date(0).toISOString(), type: 'node', nodeId, status, attempt, ...(error ? { error } : {}) }) as RunEvent;

const loopEvent = (nodeId: string, target: string, cycle: number, maxCycles: number, exhausted = false) =>
  ({ runId: 'r', seq: 1, ts: new Date(0).toISOString(), type: 'loop', nodeId, target, cycle, maxCycles, ...(exhausted ? { exhausted } : {}) }) as RunEvent;

function harness(docOverrides: Partial<Workflow> = {}) {
  const lines: string[] = [];
  let clock = 1_000_000;
  const progress = createNodeProgress('[1/1] w', doc(docOverrides), ['a', 'b', 'end'], {
    now: () => clock,
    write: (line) => lines.push(stripAnsi(line)),
  });
  return {
    lines,
    progress,
    advance: (ms: number) => { clock += ms; },
  };
}

test('printPlan lists every node in order as pending', () => {
  const { lines, progress } = harness();
  progress.printPlan();
  assert.equal(lines.length, 4); // header + 3 nodes
  assert.match(lines[0], /plan \(3 node\(s\)\)/);
  assert.match(lines[1], /Plan it/);
  assert.match(lines[1], /pending/);
  assert.match(lines[2], /Review it/);
  assert.match(lines[3], /end/);
  assert.match(lines[3], /pending/);
});

test('a node transition reports running then done with elapsed time', () => {
  const { lines, progress, advance } = harness();
  progress.handle(nodeEvent('a', 'running'));
  assert.match(lines[0], /▶ Plan it/);
  advance(2500);
  progress.handle(nodeEvent('a', 'succeeded'));
  assert.match(lines[1], /✓ Plan it/);
  assert.match(lines[1], /2\.5s/);
  assert.deepEqual(progress.timings(), [{ id: 'a', status: 'succeeded', durationMs: 2500 }]);
  assert.deepEqual(progress.pending(), ['b', 'end']);
});

test('failures report the error and the failed status', () => {
  const { lines, progress, advance } = harness();
  progress.handle(nodeEvent('a', 'running', 1));
  advance(1200);
  progress.handle(nodeEvent('a', 'failed', 1, 'boom'));
  assert.match(lines[1], /✗ Plan it/);
  assert.match(lines[1], /boom/);
  assert.deepEqual(progress.timings(), [{ id: 'a', status: 'failed', durationMs: 1200 }]);
});

test('skipped nodes leave no timing record but leave the pending set', () => {
  const { lines, progress } = harness();
  progress.handle(nodeEvent('a', 'skipped'));
  assert.match(lines[0], /○ Plan it/);
  assert.equal(lines[0].includes('skipped'), true);
  assert.deepEqual(progress.timings(), []);
  assert.deepEqual(progress.pending(), ['b', 'end']);
});

test('a node that never started records zero elapsed time', () => {
  const { progress } = harness();
  progress.handle(nodeEvent('a', 'succeeded'));
  assert.deepEqual(progress.timings(), [{ id: 'a', status: 'succeeded', durationMs: 0 }]);
});

test('attempt numbers are shown on re-run nodes', () => {
  const { lines, progress } = harness();
  progress.handle(nodeEvent('a', 'running', 2));
  assert.match(lines[0], /\(attempt 2\)/);
});

test('loop events print the loop-back edge', () => {
  const { lines, progress } = harness();
  progress.handle(loopEvent('a', 'b', 2, 3));
  assert.match(lines[0], /⟳ Plan it loop back → Review it \(cycle 2\/3\)/);
  assert.ok(!lines[0].includes('exhausted'));
  progress.handle(loopEvent('a', 'b', 3, 3, true));
  assert.match(lines[1], /exhausted/);
});

test('printTimingTable prints the rows and the total', () => {
  const { lines, progress, advance } = harness();
  progress.handle(nodeEvent('a', 'running'));
  advance(1000);
  progress.handle(nodeEvent('a', 'succeeded'));
  progress.handle(nodeEvent('b', 'running'));
  advance(500);
  progress.handle(nodeEvent('b', 'failed', 1, 'nope'));
  progress.printTimingTable();
  const text = lines.join('\n');
  assert.match(text, /per-node timing/);
  assert.match(text, /Plan it\s+✓\s+1\.0s/);
  assert.match(text, /Review it\s+✗\s+500ms/);
  assert.match(text, /total\s+=\s+1\.5s/);
  // end never ran — it is called out
  assert.match(text, /never ran: end/);
});

test('printTimingTable with no completed nodes still lists never-run nodes', () => {
  const { lines, progress } = harness();
  progress.printTimingTable();
  assert.match(lines[0], /never ran: Plan it, Review it, end/);
  assert.equal(lines.length, 1);
});

test('unknown node ids fall back to the id as the name', () => {
  const { lines, progress } = harness({ nodes: [] });
  progress.handle(nodeEvent('ghost', 'running'));
  assert.match(lines[0], /▶ ghost/);
});
