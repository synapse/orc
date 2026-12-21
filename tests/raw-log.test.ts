import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RunEvent } from '../src/core/schema.ts';
import { extendRawText, rawAnchorIndex, rawEventLogScope, rawRecordAnchor, rawWindow, serializeRawEventLog } from '../src/renderer/utils/raw-log.ts';

let seq = 0;
const ev = (partial: Partial<RunEvent> & { type: RunEvent['type'] }): RunEvent =>
  ({ runId: 'run-1', seq: seq++, ts: '2026-11-19T10:00:00Z', ...partial }) as RunEvent;

test('raw serialization preserves every record exactly, in storage order', () => {
  const events: RunEvent[] = [
    ev({ type: 'run', status: 'running' }),
    ev({ type: 'stdout', nodeId: 'a', text: 'hello' }),
    ev({ type: 'stderr', nodeId: 'a', text: 'warn' }),
    ev({ type: 'text', nodeId: 'a', text: 'stream' }),
    ev({ type: 'acp', nodeId: 'a', update: { kind: 'message', role: 'assistant', text: 'hi', messageId: 'm1' } }),
    ev({ type: 'loop', nodeId: 'a', target: 'a', cycle: 2, maxCycles: 5 }),
    ev({ type: 'node', nodeId: 'a', status: 'succeeded', attempt: 1 }),
  ];
  const lines = serializeRawEventLog(events).split('\n');
  assert.equal(lines.length, events.length);
  assert.deepEqual(lines.map((line) => JSON.parse(line)), events);
});

test('extendRawText appends by reference and rebuilds only when the head is evicted', () => {
  const first = [{ id: 'a' }, { id: 'b' }] as never[];
  let cache = extendRawText(null, first);
  assert.equal(cache.text, '{"id":"a"}\n{"id":"b"}');
  const appended = [...first, { id: 'c' }] as never[];
  cache = extendRawText(cache, appended);
  assert.equal(cache.text, '{"id":"a"}\n{"id":"b"}\n{"id":"c"}');
  // Cap eviction drops the head: the prefix no longer matches, so the text is rebuilt.
  const evicted = appended.slice(1) as never[];
  cache = extendRawText(cache, evicted);
  assert.equal(cache.text, '{"id":"b"}\n{"id":"c"}');
});

test('rawWindow renders a bounded latest slice while following and slides around a paused anchor', () => {
  assert.deepEqual(rawWindow(5000, null), { start: 4700, end: 5000, hasEarlier: true, hasAfter: false });
  assert.deepEqual(rawWindow(60, null), { start: 0, end: 60, hasEarlier: false, hasAfter: false });
  const mid = rawWindow(5000, 1000);
  assert.equal(mid.start, 850);
  assert.equal(mid.end, 1150);
  assert.equal(mid.hasEarlier, true);
  assert.equal(mid.hasAfter, true);
  // New records arriving while paused do not make the window roll past the anchor.
  const afterGrowth = rawWindow(5200, 1000);
  assert.equal(afterGrowth.start, mid.start);
  assert.equal(afterGrowth.end, mid.end);
  assert.equal(afterGrowth.hasAfter, true);
});

test('rawAnchorIndex resolves the nearest retained successor when the cap evicts the anchor', () => {
  const events = [101, 102, 103].map((seq) => ev({ type: 'stdout', nodeId: 'a', text: String(seq), seq } as never));
  assert.equal(rawAnchorIndex(events, 'raw:102'), 1);
  assert.equal(rawAnchorIndex(events, 'raw:100'), 0);
  assert.equal(rawAnchorIndex(events, 'raw:999'), -1);
  assert.equal(rawAnchorIndex(events, null), -1);
});

test('rawRecordAnchor is stable for the same record regardless of position', () => {
  const event = { seq: 42 } as never;
  assert.equal(rawRecordAnchor(event, 0), 'raw:42');
  assert.equal(rawRecordAnchor(event, 17), 'raw:42');
});

test('raw scope wording states the retention limit', () => {
  assert.match(rawEventLogScope(12, 5000), /Newest 12 of at most 5,000/);
  assert.match(rawEventLogScope(12, 5000), /not necessarily the complete history/);
});
