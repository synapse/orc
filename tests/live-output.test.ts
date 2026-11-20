import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveEntries, messageParts } from '../src/renderer/live.ts';
import type { RunEvent } from '../src/core/schema.ts';

let seq = 0;
const stdout = (text: string, nodeId = 'agent'): RunEvent => ({ runId: 'run', seq: seq++, ts: '2026-11-19T10:00:00Z', type: 'stdout', nodeId, text: typeof text === 'string' ? text : JSON.stringify(text) });
const stderr = (text: string, nodeId = 'agent'): RunEvent => ({ runId: 'run', seq: seq++, ts: '2026-11-19T10:00:00Z', type: 'stderr', nodeId, text });
const json = (value: unknown) => JSON.stringify(value);

test('Claude streamed messages update in place and expose thinking and tool code', () => {
  const events = [
    stdout(json({ type: 'system', subtype: 'init', session_id: 's' })),
    stdout(json({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } })),
    stdout(json({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } } })),
    stdout(json({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Let me ' } } })),
    stdout(json({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'think.' } } })),
    stdout(json({ type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } } })),
    stdout(json({ type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Hello ' } } })),
    stdout(json({ type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'world' } } })),
    stdout(json({ type: 'assistant', message: { id: 'm1', content: [{ type: 'thinking', thinking: 'Let me think.' }, { type: 'text', text: 'Hello world' }, { type: 'tool_use', name: 'Read', input: { file_path: 'a.ts' } }] } })),
    stdout(json({ type: 'result', result: 'Hello world' })),
  ];
  const entries = liveEntries(events);
  assert.deepEqual(entries.map((entry) => entry.kind), ['thinking', 'text', 'code']);
  assert.equal(entries[0].text, 'Let me think.');
  assert.equal(entries[1].text, 'Hello world');
  assert.match(entries[2].text, /^Read\n\{/);
});

test('Codex item updates replace the same command block instead of appending snapshots', () => {
  const item = (type: string, extra: Record<string, unknown>) => json({ type, item: { id: 'i1', ...extra } });
  const events = [
    stdout(item('item.started', { type: 'reasoning', text: '' })),
    stdout(item('item.completed', { type: 'reasoning', text: 'Plan the change' })),
    stdout(item('item.started', { type: 'command_execution', command: 'ls', aggregated_output: '', status: 'in_progress' })),
    stdout(item('item.updated', { type: 'command_execution', command: 'ls', aggregated_output: 'a\n', status: 'in_progress' })),
    stdout(item('item.completed', { type: 'command_execution', command: 'ls', aggregated_output: 'a\nb\n', exit_code: 0, status: 'completed' })),
    stdout(json({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } })),
  ];
  const entries = liveEntries(events);
  assert.deepEqual(entries.map((entry) => entry.kind), ['thinking', 'code']);
  assert.equal(entries[0].text, 'Plan the change');
  assert.equal(entries[1].text, '$ ls\na\nb');
});

test('Pi message updates replace cumulative text and plain lines keep their order', () => {
  const message = (type: string, content: unknown[]) => json({ type, message: { id: 'p1', role: 'assistant', content } });
  const events = [
    stdout('starting work'),
    stdout('still working'),
    stdout(message('message_start', [{ type: 'text', text: 'Hel' }])),
    stdout(message('message_update', [{ type: 'text', text: 'Hello' }])),
    stdout(message('message_end', [{ type: 'text', text: 'Hello there' }])),
    stderr('warning one'),
    stderr('warning two'),
  ];
  const entries = liveEntries(events);
  assert.deepEqual(entries.map((entry) => entry.kind), ['log', 'text', 'error']);
  assert.equal(entries[0].text, 'starting work\nstill working');
  assert.equal(entries[1].text, 'Hello there');
  assert.equal(entries[2].text, 'warning one\nwarning two');
});

test('a result-only provider run remains visible while system metadata is hidden', () => {
  const events = [
    stdout('{"type":"system","subtype":"init","session_id":"s"}'),
    stdout('{"type":"result","subtype":"success","result":"call 1\\nVERDICT: GOOD"}'),
  ];
  const entries = liveEntries(events);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, 'text');
  assert.equal(entries[0].text, 'call 1\nVERDICT: GOOD');
});

test('unknown JSON stays visible as raw log text', () => {
  const entries = liveEntries([stdout('{"answer":42}')]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, 'log');
  assert.equal(entries[0].text, '{"answer":42}');
});

test('streaming message splits prose and an unterminated code fence', () => {
  const parts = messageParts('Before\n```ts\nconst x = 1;');
  assert.deepEqual(parts, [
    { code: false, text: 'Before\n' },
    { code: true, text: 'const x = 1;', language: 'ts' },
  ]);
});

test('empty replacement blocks do not blank an existing message', () => {
  const message = (text: string) => json({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
  const empty = json({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: '' }] } });
  const entries = liveEntries([
    stdout(json({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } })),
    stdout(message('kept')),
    stdout(empty),
  ]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].text, 'kept');
});
