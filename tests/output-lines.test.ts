import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventText, outputLines } from '../src/renderer/utils/activity.ts';
import type { RunEvent } from '../src/core/schema.ts';

let seq = 0;
const base = () => ({ runId: 'run', seq: seq++, ts: '2026-11-19T10:00:00Z' });
const textEvent = (text: string, nodeId = 'agent'): RunEvent => ({ ...base(), type: 'text', nodeId, text });
const stdoutEvent = (text: string, nodeId = 'agent'): RunEvent => ({ ...base(), type: 'stdout', nodeId, text });
const nodeEvent = (nodeId: string): RunEvent => ({ ...base(), type: 'node', nodeId, status: 'succeeded', attempt: 1 });
const acpEvent = (update: Extract<RunEvent, { type: 'acp' }>['update'], nodeId = 'agent'): RunEvent => ({ ...base(), type: 'acp', nodeId, update });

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

test('consecutive ACP message chunks from the same node fold into one row', () => {
  const rows = outputLines([
    acpEvent({ kind: 'message', role: 'assistant', text: 'No blocking', messageId: 'm1' }),
    acpEvent({ kind: 'message', role: 'assistant', text: ' issues found.', messageId: 'm1' }),
  ]);
  assert.equal(rows.length, 1);
  assert.equal(eventText(rows[0]), 'agent · No blocking issues found.');
});

test('ACP thought chunks fold, but a different message id or kind starts a new row', () => {
  const rows = outputLines([
    acpEvent({ kind: 'thought', text: 'Let me', messageId: 't1' }),
    acpEvent({ kind: 'thought', text: ' check.', messageId: 't1' }),
    acpEvent({ kind: 'message', role: 'assistant', text: 'answer', messageId: 't1' }),
    acpEvent({ kind: 'thought', text: 'more thinking', messageId: 't2' }),
  ]);
  assert.deepEqual(rows.map((row) => row.type), ['acp', 'acp', 'acp']);
  assert.equal(eventText(rows[0]), 'agent · thinking: Let me check.');
  assert.equal(eventText(rows[1]), 'agent · answer');
  assert.equal(eventText(rows[2]), 'agent · thinking: more thinking');
});

test('an interleaved tool event breaks the ACP chunk fold', () => {
  const rows = outputLines([
    acpEvent({ kind: 'message', role: 'assistant', text: 'before ' }),
    acpEvent({ kind: 'tool', toolCallId: 't1', title: 'bash', status: 'completed' }),
    acpEvent({ kind: 'message', role: 'assistant', text: 'after' }),
  ]);
  assert.equal(rows.length, 3);
});

test('non-text rows are passed through untouched', () => {
  const raw = '{"type":"tool_use","name":"search_files","timestamp":1796307793389}';
  const rows = outputLines([stdoutEvent(raw)]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].type === 'stdout' && rows[0].text, raw);
});
