import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventText, outputLines } from '../src/renderer/utils/activity.ts';
import type { RunEvent } from '../src/core/schema.ts';

let seq = 0;
const base = () => ({ runId: 'run', seq: seq++, ts: '2026-11-19T10:00:00Z' });
const textEvent = (text: string, nodeId = 'agent'): RunEvent => ({ ...base(), type: 'text', nodeId, text });
const stdoutEvent = (text: string, nodeId = 'agent'): RunEvent => ({ ...base(), type: 'stdout', nodeId, text });
const nodeEvent = (nodeId: string): RunEvent => ({ ...base(), type: 'node', nodeId, status: 'succeeded', attempt: 1 });

test('consecutive Hermes text deltas become one output row, verbatim', () => {
  const rows = outputLines([
    textEvent('\n\nReviewed'),
    textEvent(' the working'),
    textEvent('-tree diff'),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(eventText(rows[0]), 'agent · \n\nReviewed the working-tree diff');
});

test('a non-text event or another node keeps text runs apart', () => {
  const rows = outputLines([
    textEvent('first'),
    nodeEvent('agent'),
    textEvent('second'),
    textEvent('third', 'other'),
  ]);
  assert.deepEqual(rows.map((row) => row.type), ['text', 'node', 'text', 'text']);
  assert.equal(rows[2].type === 'text' && rows[2].text, 'second');
  assert.equal(rows[3].type === 'text' && rows[3].text, 'third');
});

test('non-text rows are passed through untouched', () => {
  const raw = '{"type":"tool_use","name":"search_files","timestamp":1796307793389}';
  const rows = outputLines([stdoutEvent(raw)]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type === 'stdout' && rows[0].text, raw);
});
