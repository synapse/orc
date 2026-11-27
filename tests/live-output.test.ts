import { test } from 'node:test';
import { readFileSync } from 'node:fs';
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

// ---- Step 1: grouping + header helpers ----
import { liveGroups, liveGroupHeader } from '../src/renderer/live.ts';

const entry = (kind: string, text: string, extra: Record<string, unknown> = {}) => ({
  key: `${kind}-${text}`, nodeId: 'review', kind: kind as 'text' | 'thinking' | 'code' | 'log' | 'error', text, ts: '2026-11-19T10:00:00Z', ...extra,
});

test('chat stays a standalone block and thinking stays separate from tools', () => {
  const entries = [
    entry('text', 'hi there'),
    entry('thinking', 'hmm'),
    entry('code', '$ ls', { language: 'bash' }),
    entry('code', '$ cat a.ts', { language: 'bash' }),
    entry('thinking', 'let me check'),
    entry('code', '$ npm test', { language: 'bash' }),
    entry('code', '$ npm run build', { language: 'bash' }),
    entry('text', 'done'),
  ];
  const groups = liveGroups(entries);
  assert.deepEqual(groups.map((group) => group.kind), ['chat', 'thinking', 'tools', 'thinking', 'tools', 'chat']);
  assert.deepEqual(groups[2].entries.map((e) => e.text), ['$ ls', '$ cat a.ts']);
  assert.deepEqual(groups[4].entries.map((e) => e.text), ['$ npm test', '$ npm run build']);
  // The thinking blocks stay separate from the tool groups, not merged under their dropdowns.
  assert.equal(groups[1].kind, 'thinking');
  assert.equal(groups[1].entries.length, 1);
  assert.equal(groups[3].kind, 'thinking');
});

test('consecutive tool calls gather under one group; a new thinking or chat splits it', () => {
  const entries = [
    entry('code', '$ ls', { language: 'bash' }),
    entry('code', '$ cat a.ts', { language: 'bash' }),
    entry('code', '$ grep -n foo a.ts', { language: 'bash' }),
  ];
  const groups = liveGroups(entries);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, 'tools');
  assert.deepEqual(groups[0].entries.map((e) => e.text), ['$ ls', '$ cat a.ts', '$ grep -n foo a.ts']);

  const split = liveGroups([
    entry('code', '$ ls', { language: 'bash' }),
    entry('thinking', 'hmm'),
    entry('code', '$ cat a.ts', { language: 'bash' }),
  ]);
  assert.deepEqual(split.map((g) => g.kind), ['tools', 'thinking', 'tools']);
});

test('a tools group breaks when the node changes', () => {
  const groups = liveGroups([
    entry('code', '$ ls', { language: 'bash', nodeId: 'one' }),
    entry('code', '$ cat a.ts', { language: 'bash', nodeId: 'two' }),
  ]);
  assert.deepEqual(groups.map((g) => g.kind), ['tools', 'tools']);
});

test('error and log entries stay flat and break the open tools group', () => {
  const entries = [
    entry('code', '$ ls', { language: 'bash' }),
    entry('error', 'boom'),
    entry('log', 'note'),
    entry('code', '$ cat a.ts', { language: 'bash' }),
  ];
  const groups = liveGroups(entries);
  assert.deepEqual(groups.map((g) => g.kind), ['tools', 'flat', 'flat', 'tools']);
  assert.equal(groups[1].entries[0].kind, 'error');
  assert.equal(groups[2].entries[0].kind, 'log');
});

test('render-group-header-format pins <nodeName>/<lang>/<label> with no Specification prefix', () => {
  const chat = liveGroupHeader('review', { key: 'g', kind: 'chat', entries: [entry('text', 'ok')] });
  const thinking = liveGroupHeader('review', { key: 'g', kind: 'thinking', entries: [entry('thinking', 'hmm')] });
  const tools = liveGroupHeader('review', { key: 'g', kind: 'tools', entries: [entry('code', '$ ls', { language: 'bash' }), entry('code', '$ cat a.ts', { language: 'bash' })] });
  const toolsJson = liveGroupHeader('review', { key: 'g', kind: 'tools', entries: [entry('code', 'Read\n{"file_path":"a.ts"}', { language: 'json' })] });
  const err = liveGroupHeader('review', { key: 'g', kind: 'flat', entries: [entry('error', 'boom')] });
  const log = liveGroupHeader('review', { key: 'g', kind: 'flat', entries: [entry('log', 'info')] });
  assert.equal(chat, 'review/text/Agent');
  assert.equal(thinking, 'review/thinking/Thinking');
  assert.equal(tools, 'review/bash/Tools');
  assert.equal(toolsJson, 'review/json/Tools');
  assert.equal(err, 'review/error/Error');
  assert.equal(log, 'review/log/Log');
  for (const h of [chat, thinking, tools, err]) assert.ok(!h.includes('Specification'));
});

test('live-output-contained-and-padded pins the wrapper class', () => {
  // Covers: R-4
  const source = readFileSync(new URL('../src/renderer/components/LiveOutput.tsx', import.meta.url), 'utf8');
  const match = source.match(/className="live-output[^"]*"/);
  assert.ok(match, 'wrapper div with live-output class not found');
  assert.match(match[0], /max-w-full/);
  assert.match(match[0], /min-w-0/);
  assert.match(match[0], /px-3/);
});
