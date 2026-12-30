import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RunDetailResponse, RunEvent, RunSummary } from '../src/contract.ts';
import {
  ACTIVE_RUNS_POLL_MS,
  EMPTY_RUN_TAIL,
  MAX_LOCAL_TAIL_EVENTS,
  RECENT_RUNS_POLL_MS,
  RUN_DETAIL_POLL_MS,
  applyRunDetail,
  approvalBanners,
  createRequestGate,
  isEventGap,
  nextSinceSeq,
  recentRuns,
  runDetailPath,
} from '../src/lib/polling.ts';
import { runDetail, runRecord } from './fixtures.ts';

const stdout = (seq: number, text = `line ${seq}`) => RunEvent.parse({
  runId: 'run-1', seq, ts: '2026-12-25T12:00:00.000Z', type: 'stdout', nodeId: 'start', text,
});

const summary = (id: string, overrides: Partial<RunSummary> = {}) => RunSummary.parse({
  id,
  workflowId: 'wf-1',
  workflowName: 'Release check',
  projectId: 'p1',
  projectName: 'Orc demo',
  status: 'running',
  startedAt: '2026-12-25T12:00:00.000Z',
  waitingNodeIds: [],
  ...overrides,
});

test('polling intervals match the plan', () => {
  assert.equal(ACTIVE_RUNS_POLL_MS, 2000);
  assert.equal(RECENT_RUNS_POLL_MS, 10000);
  assert.equal(RUN_DETAIL_POLL_MS, 2000);
});

test('request gate accepts only the newest request and invalidates on session/run changes', () => {
  const gate = createRequestGate();
  const first = gate.next();
  const second = gate.next();
  assert.equal(gate.isCurrent(first), false, 'a slower older request is stale once a newer one starts');
  assert.equal(gate.isCurrent(second), true);
  gate.invalidate();
  assert.equal(gate.isCurrent(second), false, 'switching API/run drops in-flight responses');
  const third = gate.next();
  assert.equal(gate.isCurrent(third), true);
});

test('initial run detail stores events and starts the cursor at the last seq', () => {
  const state = applyRunDetail(EMPTY_RUN_TAIL, runDetail({ events: [stdout(1), stdout(2)] }));
  assert.equal(state.runId, 'run-1');
  assert.deepEqual(state.events.map((event) => event.seq), [1, 2]);
  assert.equal(state.cursor, 2);
  assert.equal(nextSinceSeq(state), 2);
  assert.equal(runDetailPath('run-1', state), '/v1/runs/run-1?sinceSeq=2');
  assert.equal(state.historyTruncated, false);
  assert.equal(isEventGap(EMPTY_RUN_TAIL, runDetail({ events: [stdout(1)] })), false);
});

test('normal polls append events after the cursor and de-duplicate by seq', () => {
  const first = applyRunDetail(EMPTY_RUN_TAIL, runDetail({ events: [stdout(1), stdout(2)] }));
  const second = applyRunDetail(first, runDetail({ events: [stdout(2), stdout(3, 'new')] }));
  assert.deepEqual(second.events.map((event) => event.seq), [1, 2, 3]);
  assert.equal(second.cursor, 3);
  assert.equal(second.truncated, false);
  assert.equal(second.historyTruncated, false);
});

test('an empty poll keeps cursor and events unchanged', () => {
  const first = applyRunDetail(EMPTY_RUN_TAIL, runDetail({ events: [stdout(1)] }));
  const second = applyRunDetail(first, runDetail({ events: [] }));
  assert.deepEqual(second.events, first.events);
  assert.equal(second.cursor, 1);
});

test('an initial truncated tail becomes the local tail and records truncation', () => {
  const state = applyRunDetail(EMPTY_RUN_TAIL, runDetail({
    events: [stdout(5001), stdout(5002)],
    earliestSeq: 5001,
    truncated: true,
  }));
  assert.deepEqual(state.events.map((event) => event.seq), [5001, 5002]);
  assert.equal(state.cursor, 5002);
  assert.equal(state.earliestSeq, 5001);
  assert.equal(state.truncated, true);
  assert.equal(state.historyTruncated, true);
});

test('a poll gap reloads the returned tail and resets the cursor to the new last seq', () => {
  const first = applyRunDetail(EMPTY_RUN_TAIL, runDetail({ events: [stdout(1), stdout(2)] }));
  const detail = runDetail({ events: [stdout(10), stdout(11)], earliestSeq: 10, truncated: true });
  assert.equal(isEventGap(first, detail), true);
  const second = applyRunDetail(first, detail);
  assert.deepEqual(second.events.map((event) => event.seq), [10, 11], 'old local events are replaced by the returned tail');
  assert.equal(second.cursor, 11);
  assert.equal(second.earliestSeq, 10);
  assert.equal(second.truncated, true);
  assert.equal(second.historyTruncated, true);
  assert.equal(runDetailPath('run-1', second), '/v1/runs/run-1?sinceSeq=11');
});

test('a silent seq jump without the truncated flag is still detected as a gap and reloaded', () => {
  const first = applyRunDetail(EMPTY_RUN_TAIL, runDetail({ events: [stdout(1)] }));
  const detail = runDetail({ events: [stdout(5), stdout(6)], truncated: false });
  assert.equal(isEventGap(first, detail), true);
  const second = applyRunDetail(first, detail);
  assert.deepEqual(second.events.map((event) => event.seq), [5, 6]);
  assert.equal(second.cursor, 6);
  assert.equal(second.historyTruncated, true);
});

test('historyTruncated stays sticky after later normal polls', () => {
  const first = applyRunDetail(EMPTY_RUN_TAIL, runDetail({ events: [stdout(1)] }));
  const gapped = applyRunDetail(first, runDetail({ events: [stdout(5)], truncated: true, earliestSeq: 5 }));
  const next = applyRunDetail(gapped, runDetail({ events: [stdout(6)], truncated: false }));
  assert.deepEqual(next.events.map((event) => event.seq), [5, 6]);
  assert.equal(next.truncated, false);
  assert.equal(next.historyTruncated, true);
});

test('switching runs discards the old event tail', () => {
  const first = applyRunDetail(EMPTY_RUN_TAIL, runDetail({ events: [stdout(1)] }));
  const otherRun = runDetail({
    run: runRecord({ id: 'run-2' }),
    events: [RunEvent.parse({ runId: 'run-2', seq: 1, ts: '2026-12-25T12:01:00.000Z', type: 'stdout', nodeId: 'start', text: 'other' })],
  });
  const switched = applyRunDetail(first, otherRun);
  assert.equal(switched.runId, 'run-2');
  assert.deepEqual(switched.events.map((event) => event.text), ['other']);
  assert.equal(switched.cursor, 1);
});

test('the local tail is capped at 5000 events and flags history truncation', () => {
  const events = Array.from({ length: MAX_LOCAL_TAIL_EVENTS + 2 }, (_, index) => stdout(index + 1));
  const state = applyRunDetail(EMPTY_RUN_TAIL, runDetail({ events }));
  assert.equal(state.events.length, MAX_LOCAL_TAIL_EVENTS);
  assert.equal(state.events[0].seq, 3);
  assert.equal(state.cursor, MAX_LOCAL_TAIL_EVENTS + 2);
  assert.equal(state.historyTruncated, true);
});

test('approvalBanners emits one banner per waiting node on active runs and dedupes repeats', () => {
  const banners = approvalBanners([
    summary('run-1', { waitingNodeIds: ['approval'] }),
    summary('run-2', { waitingNodeIds: ['a', 'a', 'b'] }),
    summary('run-3', { status: 'succeeded', waitingNodeIds: ['stale'] }),
    summary('run-4', { waitingNodeIds: [] }),
  ]);
  assert.deepEqual(banners.map((banner) => `${banner.runId}/${banner.nodeId}`), ['run-1/approval', 'run-2/a', 'run-2/b']);
  assert.equal(banners[0].workflowName, 'Release check');
  assert.equal(banners[0].projectName, 'Orc demo');
});

test('recentRuns omits active runs so they do not appear twice', () => {
  const runs = [
    summary('active', { status: 'running' }),
    summary('done', { status: 'succeeded', startedAt: '2026-12-25T11:00:00.000Z' }),
    summary('failed', { status: 'failed', startedAt: '2026-12-25T10:00:00.000Z' }),
  ];
  assert.deepEqual(recentRuns(runs).map((run) => run.id), ['done', 'failed']);
  assert.deepEqual(recentRuns(runs, 1).map((run) => run.id), ['done']);
});

test('RunDetailResponse contract parses the fixture', () => {
  assert.equal(RunDetailResponse.parse(runDetail()).order.length, 3);
});
