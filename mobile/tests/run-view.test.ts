import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RunEvent } from '../src/contract.ts';
import {
  formatEventLine,
  formatLogText,
  formatRecordEntries,
  formatRecordText,
  formatStructuredValue,
  isApprovalWaiting,
  isStoppedWaiting,
  nodeLogEvents,
  snapshotNodeTitle,
  timelineNodes,
} from '../src/lib/run-view.ts';
import { runRecord } from './fixtures.ts';

const event = (value: unknown) => RunEvent.parse(value);

test('timelineNodes follows the server order and defensively appends omitted nodes', () => {
  const run = runRecord();
  const rows = timelineNodes(run, ['start', 'approval', 'end']);
  assert.deepEqual(rows.map((row) => row.id), ['start', 'approval', 'end']);
  assert.equal(rows[0].name, 'Start');
  assert.equal(rows[0].status, 'succeeded');
  assert.equal(rows[2].status, 'pending');

  const partial = timelineNodes(run, ['approval', 'ghost']);
  assert.deepEqual(partial.map((row) => row.id), ['approval', 'start', 'end']);
});

test('waiting helpers treat approval and legacy missing kind as waiting, stopped as not approvable', () => {
  assert.equal(isApprovalWaiting(undefined), false);
  assert.equal(isApprovalWaiting({ status: 'running' }), false);
  assert.equal(isApprovalWaiting({ status: 'running', waiting: { message: 'm', text: 't', kind: 'approval' } }), true);
  assert.equal(isApprovalWaiting({ status: 'running', waiting: { message: 'm', text: 't' } }), true);
  assert.equal(isApprovalWaiting({ status: 'running', waiting: { message: 'm', text: 't', kind: 'stopped' } }), false);
  assert.equal(isStoppedWaiting({ status: 'running', waiting: { message: 'm', text: 't', kind: 'stopped' } }), true);
});

test('nodeLogEvents filters by nodeId and formatEventLine renders each event kind', () => {
  const events = [
    event({ runId: 'run-1', seq: 1, ts: '2026-12-25T12:00:00.000Z', type: 'run', status: 'running' }),
    event({ runId: 'run-1', seq: 2, ts: '2026-12-25T12:00:00.000Z', type: 'node', nodeId: 'start', status: 'running', attempt: 1 }),
    event({ runId: 'run-1', seq: 3, ts: '2026-12-25T12:00:00.000Z', type: 'stdout', nodeId: 'start', text: 'hello\n' }),
    event({ runId: 'run-1', seq: 4, ts: '2026-12-25T12:00:00.000Z', type: 'stderr', nodeId: 'start', text: 'oops\n' }),
    event({ runId: 'run-1', seq: 5, ts: '2026-12-25T12:00:00.000Z', type: 'text', nodeId: 'approval', text: 'message' }),
    event({ runId: 'run-1', seq: 6, ts: '2026-12-25T12:00:00.000Z', type: 'acp', nodeId: 'start', update: { kind: 'tool_call' } }),
    event({ runId: 'run-1', seq: 7, ts: '2026-12-25T12:00:00.000Z', type: 'loop', nodeId: 'start', target: 'approval', cycle: 2, maxCycles: 3, exhausted: true }),
    event({ runId: 'run-1', seq: 8, ts: '2026-12-25T12:00:00.000Z', type: 'node', nodeId: 'start', status: 'failed', attempt: 1, error: 'exit 1' }),
  ];
  const startEvents = nodeLogEvents(events, 'start');
  assert.deepEqual(startEvents.map((item) => item.seq), [2, 3, 4, 6, 7, 8]);
  assert.deepEqual(startEvents.map(formatEventLine), [
    '[running]',
    'hello',
    '[stderr] oops',
    '[acp] tool_call',
    '[loop → approval (exhausted)]',
    '[failed: exit 1]',
  ]);
  assert.equal(formatEventLine(events[0]), '[run running]');
  assert.equal(formatEventLine(events[4]), 'message');
  assert.equal(formatLogText(startEvents.slice(1, 3)), 'hello\n[stderr] oops');
});

test('record formatting handles strings, objects, and undefined values', () => {
  assert.equal(formatStructuredValue('plain'), 'plain');
  assert.equal(formatStructuredValue(undefined), '');
  assert.equal(formatStructuredValue({ a: 1 }), '{\n  "a": 1\n}');
  assert.deepEqual(formatRecordEntries(undefined), []);
  assert.deepEqual(formatRecordEntries({ text: 'hi', meta: { n: 1 } }), [
    { key: 'text', text: 'hi' },
    { key: 'meta', text: '{\n  "n": 1\n}' },
  ]);
});

test('formatRecordText builds a plain-text clipboard block', () => {
  assert.equal(formatRecordText([]), '');
  assert.equal(
    formatRecordText([{ key: 'text', text: 'hello' }, { key: 'meta', text: '{\n  "n": 1\n}' }]),
    'text: hello\n\nmeta: {\n  "n": 1\n}',
  );
});

test('snapshotNodeTitle prefers name, then type, then id', () => {
  const run = runRecord();
  assert.equal(snapshotNodeTitle(run, 'start'), 'Start');
  assert.equal(snapshotNodeTitle(run, 'missing'), 'missing');
});
