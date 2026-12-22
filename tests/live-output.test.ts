import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { LiveBuilder, liveEntries, messageParts } from '../src/renderer/live.ts';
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

test('Freehand headless JSON streams text, folds tool pairs, and repeats the summary only on a gap', () => {
  const entries = liveEntries([
    stdout(json({ type: 'session', schema: 1, id: 'ses-a' })),
    stdout(json({ type: 'reasoning', delta: 'Thinking ' })),
    stdout(json({ type: 'reasoning', delta: 'through it.' })),
    stdout(json({ type: 'text', delta: 'Hello ' })),
    stdout(json({ type: 'text', delta: 'world' })),
    stdout(json({ type: 'tool_start', name: 'bash', args: { command: 'ls' } })),
    stdout(json({ type: 'tool_end', name: 'bash', output: 'a.ts', ok: true })),
    stdout(json({ type: 'result', status: 'done', summary: 'Hello world' })),
  ]);
  assert.deepEqual(entries.map((entry) => entry.kind), ['thinking', 'text', 'code']);
  assert.equal(entries[0].text, 'Thinking through it.');
  assert.equal(entries[1].text, 'Hello world');
  assert.match(entries[2].text, /bash[\s\S]*a\.ts/);
});

test('ACP updates stream messages, then thinking, tool results and plans in order', () => {
  const acp = (update: any): RunEvent => ({ runId: 'run', seq: seq++, ts: '2026-11-19T10:00:00Z', type: 'acp', nodeId: 'agent', update });
  const events = [
    acp({ kind: 'message', role: 'assistant', text: 'Hello ', messageId: 'm1' }),
    acp({ kind: 'message', role: 'assistant', text: 'world', messageId: 'm1' }),
    acp({ kind: 'thought', text: 'considering', messageId: 't1' }),
    acp({ kind: 'tool', toolCallId: 'c1', title: 'Read a.ts', status: 'pending' }),
    acp({ kind: 'tool', toolCallId: 'c1', title: 'Read a.ts', status: 'completed', content: 'const a = 1' }),
    acp({ kind: 'plan', entries: [{ content: 'Read it', status: 'completed' }] }),
  ];
  const entries = liveEntries(events);
  assert.deepEqual(entries.map((entry) => entry.kind), ['text', 'thinking', 'code', 'text']);
  assert.equal(entries[0].text, 'Hello world');
  assert.equal(entries[1].text, 'considering');
  assert.equal(entries[2].text, 'Read a.ts\nconst a = 1');
  assert.equal(entries[3].text, '- [completed] Read it');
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
  assert.deepEqual(entries.map((entry) => entry.kind), ['log', 'text', 'log']);
  assert.equal(entries[0].text, 'starting work\nstill working');
  assert.equal(entries[1].text, 'Hello there');
  assert.equal(entries[2].text, 'warning one\nwarning two');
  assert.equal(entries[2].source, 'stderr');
});

test('OpenCode text parts replace in place and tool parts show their output', () => {
  const part = (type: string, id: string, extra: Record<string, unknown>) => json({ type, sessionID: 'ses_1', part: { id, type, ...extra } });
  const events = [
    stdout(part('text', 'prt_1', { text: 'Hel' })),
    stdout(part('text', 'prt_1', { text: 'Hello' })),
    stdout(part('tool_use', 'call_1', { tool: 'read', state: { status: 'completed', input: { path: 'a.ts' }, output: 'file body' } })),
  ];
  const entries = liveEntries(events);
  assert.deepEqual(entries.map((entry) => entry.kind), ['text', 'code']);
  assert.equal(entries[0].text, 'Hello');
  assert.match(entries[1].text, /^read\n\{/);
  assert.match(entries[1].text, /file body$/);
});

test('Hermes text deltas fold into one chat message and tool calls keep their results', () => {
  const event = (value: Record<string, unknown>) => json({ timestamp: 1796307793389, ...value });
  const events = [
    stdout(event({ type: 'system', subtype: 'init', session_id: 's' })),
    stdout(event({ type: 'text', text: 'Reviewed' })),
    stdout(event({ type: 'text', text: ' the diff' })),
    stdout(event({ type: 'tool_use', name: 'search_files', tool_call_id: 'call_1', input: { pattern: 'border' } })),
    stdout(event({ type: 'tool_result', name: 'search_files', tool_call_id: 'call_1', output: 'styles.css', is_error: false })),
    stdout(event({ type: 'tool_use', name: 'terminal', tool_call_id: 'call_2', input: { command: 'npm test' } })),
    stdout(event({ type: 'tool_result', name: 'terminal', tool_call_id: 'call_2', output: 'ok', is_error: false })),
    stdout(event({ type: 'text', text: 'No issues.' })),
    stdout(event({ type: 'result', session_id: 's', exit_code: 0, text: 'Reviewed the diff\n\nNo issues.', tokens: {} })),
  ];
  const groups = liveGroups(events);
  assert.deepEqual(groups.map((group) => group.kind), ['chat', 'tools', 'chat']);
  assert.equal(groups[0].entries[0].text, 'Reviewed the diff');
  assert.equal(groups[1].entries.length, 2);
  assert.match(groups[1].entries[0].text, /^search_files\n\{/);
  assert.match(groups[1].entries[0].text, /styles\.css$/);
  assert.match(groups[1].entries[1].text, /^terminal\n\{/);
  assert.match(groups[1].entries[1].text, /ok$/);
  assert.equal(groups[2].entries[0].text, 'No issues.');
});

test('a Hermes result-only run stays visible and a failed result reports its error', () => {
  const event = (value: Record<string, unknown>) => json({ timestamp: 1796307793389, ...value });
  const entries = liveEntries([
    stdout(event({ type: 'system', subtype: 'init', session_id: 's' })),
    stdout(event({ type: 'result', session_id: 's', exit_code: 0, text: 'call 1\nVERDICT: GOOD', tokens: {} })),
  ]);
  assert.deepEqual(entries.map((entry) => entry.kind), ['text']);
  assert.equal(entries[0].text, 'call 1\nVERDICT: GOOD');

  const failed = liveEntries([stdout(event({ type: 'result', session_id: 's', exit_code: 1, text: '', error: 'rate limited' }))]);
  assert.deepEqual(failed.map((entry) => entry.kind), ['error']);
  assert.equal(failed[0].text, 'rate limited');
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

// ---- Grouping tests: build real events instead of fake entries ----
let fakeId = 0;
const thinkingEvent = (text: string, nodeId = 'agent') => stdout(json({ type: 'message_start', message: { id: `think-${fakeId++}`, role: 'assistant', content: [{ type: 'thinking', thinking: text }] } }), nodeId);
const textEvent = (text: string, nodeId = 'agent') => stdout(json({ type: 'message_start', message: { id: `chat-${fakeId++}`, role: 'assistant', content: [{ type: 'text', text }] } }), nodeId);
const codeEvent = (toolName: string, nodeId = 'agent') => stdout(json({ type: 'tool_execution_start', toolCallId: `tool-${fakeId++}`, toolName, args: {} }), nodeId);
const logEvent = (text: string, nodeId = 'agent') => stdout(text, nodeId);
const errorEvent = (text: string, nodeId = 'agent') => stderr(text, nodeId);

test('chat stays a standalone block and thinking stays separate from tools', () => {
  const groups = liveGroups([
    textEvent('hi there'),
    thinkingEvent('hmm'),
    codeEvent('ls'),
    codeEvent('cat_a'),
    thinkingEvent('let me check'),
    codeEvent('test_run'),
    codeEvent('build_run'),
    textEvent('done'),
  ]);
  assert.deepEqual(groups.map((group) => group.kind), ['chat', 'thinking', 'tools', 'thinking', 'tools', 'chat']);
  assert.equal(groups[2].entries.length, 2);
  assert.equal(groups[4].entries.length, 2);
  // The thinking blocks stay separate from the tool groups, not merged under their dropdowns.
  assert.equal(groups[1].kind, 'thinking');
  assert.equal(groups[1].entries.length, 1);
  assert.equal(groups[3].kind, 'thinking');
});

test('consecutive tool calls gather under one group; a new thinking or chat splits it', () => {
  const groups = liveGroups([codeEvent('ls'), codeEvent('cat_a'), codeEvent('grep')]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, 'tools');
  assert.equal(groups[0].entries.length, 3);

  const split = liveGroups([codeEvent('ls'), thinkingEvent('hmm'), codeEvent('cat_a')]);
  assert.deepEqual(split.map((g) => g.kind), ['tools', 'thinking', 'tools']);
});

test('a tools group breaks when the node changes', () => {
  const groups = liveGroups([
    codeEvent('ls', 'one'),
    codeEvent('cat_a', 'two'),
  ]);
  assert.deepEqual(groups.map((g) => g.kind), ['tools', 'tools']);
});

test('error and log entries stay flat and break the open tools group', () => {
  const groups = liveGroups([codeEvent('ls'), errorEvent('boom'), logEvent('note'), codeEvent('cat_a')]);
  assert.deepEqual(groups.map((g) => g.kind), ['tools', 'flat', 'flat', 'tools']);
  // errorEvent is a stderr record: a stream, not a severity — log kind with stderr source.
  assert.equal(groups[1].entries[0].kind, 'log');
  assert.equal(groups[1].entries[0].source, 'stderr');
  assert.equal(groups[2].entries[0].kind, 'log');
});

test('render-group-header-format pins the kind-only label', () => {
  const rawGroup = (kind: 'chat' | 'thinking' | 'tools' | 'flat', entries: ReturnType<typeof entry>[]) => ({ key: 'g', kind, nodeId: 'agent', ts: '2026-11-19T10:00:00Z', entries, sealed: true });
  const chat = liveGroupHeader(rawGroup('chat', [entry('text', 'ok')]));
  const thinking = liveGroupHeader(rawGroup('thinking', [entry('thinking', 'hmm')]));
  const tools = liveGroupHeader(rawGroup('tools', [entry('code', '$ ls'), entry('code', '$ cat a.ts')]));
  const toolsJson = liveGroupHeader(rawGroup('tools', [entry('code', 'Read\n{"file_path":"a.ts"}')]));
  const err = liveGroupHeader(rawGroup('flat', [entry('error', 'boom')]));
  const log = liveGroupHeader(rawGroup('flat', [entry('log', 'info')]));
  const stderrEntry = liveGroupHeader(rawGroup('flat', [entry('log', 'warn', { source: 'stderr' })]));
  const plan = liveGroupHeader(rawGroup('chat', [entry('text', '1. do it', { source: 'plan' })]));
  assert.equal(chat, 'Agent');
  assert.equal(thinking, 'Thinking');
  assert.equal(tools, 'Tools');
  assert.equal(toolsJson, 'Tools');
  assert.equal(err, 'Error');
  assert.equal(log, 'Log');
  assert.equal(stderrEntry, 'stderr');
  assert.equal(plan, 'Plan');
  for (const h of [chat, thinking, tools, toolsJson, err, log, stderrEntry, plan]) assert.ok(!h.includes('/'));
});

test('live-output-contained-and-padded pins the wrapper class', () => {
  // Covers: R-4
  const source = readFileSync(new URL('../src/renderer/components/LiveOutput.tsx', import.meta.url), 'utf8');
  const match = source.match(/className="live-output[^"]*"/);
  assert.ok(match, 'wrapper div with live-output class not found');
  assert.match(match[0], /max-w-full/);
  assert.match(match[0], /min-w-0/);
  assert.match(match[0], /px-3/);
  assert.match(match[0], /overflow-hidden/);
});

test('live-output-empty-state-is-gated-on-run-state', () => {
  // The "No live messages yet" copy must only render for a settled empty view; while a run is
  // starting or running the tab shows a neutral pending block instead of flashing the empty copy.
  const source = readFileSync(new URL('../src/renderer/components/LiveOutput.tsx', import.meta.url), 'utf8');
  assert.match(source, /livePlaceholder\(groups\.length, pending\)/);
  assert.match(source, /if \(placeholder === 'messages'\) \{/);
  assert.match(source, /else if \(placeholder === 'pending'\) \{\s*content = <PendingState \/>;/);
  assert.match(source, /else \{\s*content = <EmptyState \/>;/);
  // The empty copy belongs to the settled branch only.
  const emptyState = source.slice(source.indexOf('function EmptyState'));
  assert.match(emptyState, /No live messages yet/);
});

// ---- Step 1: example stream grouping ----
const piMessage = (id: string, content: unknown[]) => json({ type: 'message_start', message: { id, role: 'assistant', content } });
const piTool = (id: string, toolName: string, args: unknown) => json({ type: 'tool_execution_start', toolCallId: id, toolName, args });

test('live-output-example-stream-groups renders the 11-event example as [thinking, tools(3), chat, tools(2), thinking, tools(2), chat]', () => {
  const events = [
    stdout(piMessage('m1', [{ type: 'thinking', thinking: 'I need to inspect the project.' }])),
    stdout(piTool('t1', 'read_file', { path: 'src/a.ts' })),
    stdout(piTool('t2', 'list_directory', { path: 'src' })),
    stdout(piTool('t3', 'search_code', { pattern: 'liveGroups' })),
    stdout(piMessage('m2', [{ type: 'text', text: 'I found the relevant files.' }])),
    stdout(piTool('t4', 'edit_file', { path: 'src/a.ts' })),
    stdout(piTool('t5', 'run_tests', { command: 'npm test' })),
    stdout(piMessage('m3', [{ type: 'thinking', thinking: 'The tests failed. Let me investigate.' }])),
    stdout(piTool('t6', 'read_file', { path: 'src/a.ts' })),
    stdout(piTool('t7', 'edit_file', { path: 'src/a.ts' })),
    stdout(piMessage('m4', [{ type: 'text', text: 'The issue is fixed.' }])),
  ];
  const groups = liveGroups(events);
  assert.deepEqual(groups.map((g) => g.kind), ['thinking', 'tools', 'chat', 'tools', 'thinking', 'tools', 'chat']);
  assert.equal(groups[1].entries.length, 3);
  assert.equal(groups[3].entries.length, 2);
  assert.equal(groups[5].entries.length, 2);
  assert.equal(groups[0].entries[0].text, 'I need to inspect the project.');
  assert.equal(groups[2].entries[0].text, 'I found the relevant files.');
  assert.equal(groups[4].entries[0].text, 'The tests failed. Let me investigate.');
  assert.equal(groups[6].entries[0].text, 'The issue is fixed.');
});

test('split-after-thinking-and-chat-create-new-groups', () => {
  const afterThinking = liveGroups([codeEvent('ls'), thinkingEvent('hmm'), codeEvent('cat_a')]);
  assert.deepEqual(afterThinking.map((g) => g.kind), ['tools', 'thinking', 'tools']);
  const afterChat = liveGroups([codeEvent('ls'), textEvent('done'), codeEvent('cat_a')]);
  assert.deepEqual(afterChat.map((g) => g.kind), ['tools', 'chat', 'tools']);
});

test('entries-keep-chronological-order', () => {
  const events = [
    stdout(piMessage('m1', [{ type: 'thinking', thinking: 'first' }])),
    stdout(piTool('t1', 'read_file', { path: 'a.ts' })),
    stdout(piMessage('m2', [{ type: 'text', text: 'middle' }])),
    stdout(piTool('t2', 'edit_file', { path: 'a.ts' })),
    stderr('last'),
  ];
  const entries = liveEntries(events);
  assert.deepEqual(entries.map((e) => e.kind), ['thinking', 'code', 'text', 'code', 'log']);
  assert.deepEqual(entries.map((e) => e.text.split('\n')[0]), ['first', 'read_file', 'middle', 'edit_file', 'last']);
  assert.equal(entries[4].source, 'stderr');
});

// ---- Step 3: streaming updates never duplicate entries ----
test('claude-streaming-tool-updates-do-not-duplicate', () => {
  const delta = (partial: string) => json({ type: 'stream_event', event: { type: 'content_block_delta', index: 3, delta: { type: 'input_json_delta', partial_json: partial } } });
  const events = [
    stdout(json({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } })),
    stdout(delta('{"name":"edit_file","path":"a')),
    stdout(delta('.ts"}')),
  ];
  const entries = liveEntries(events);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, 'code');
  assert.equal(entries[0].text, '{"name":"edit_file","path":"a.ts"}');
});

test('pi-tool-updates-replace-in-place', () => {
  const events = [
    stdout(json({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'read_file', args: { path: 'a.ts' } })),
    stdout(json({ type: 'tool_execution_update', toolCallId: 't1', result: 'file contents' })),
    stdout(json({ type: 'tool_execution_end', toolCallId: 't1', result: 'file contents\ndone' })),
  ];
  const entries = liveEntries(events);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].kind, 'code');
  assert.match(entries[0].text, /read_file/);
  assert.match(entries[0].text, /file contents\ndone/);
});

test('live-output-input-not-mutated', () => {
  const events = [
    stdout(piMessage('m1', [{ type: 'thinking', thinking: 'hmm' }])),
    stdout(piTool('t1', 'read_file', { path: 'a.ts' })),
    stderr('warning'),
  ];
  const snapshot = JSON.parse(JSON.stringify(events));
  liveEntries(events);
  assert.deepEqual(events, snapshot);
});

// ---- Step 4: layout pins ----
test('live-output-no-horizontal-overflow pins wrapper, article, and header-span classes', () => {
  const source = readFileSync(new URL('../src/renderer/components/LiveOutput.tsx', import.meta.url), 'utf8');
  const wrapper = source.match(/className="live-output([^"]*)"/)?.[1] ?? '';
  assert.match(wrapper, /max-w-full/);
  assert.match(wrapper, /min-w-0/);
  assert.match(wrapper, /overflow-hidden/);
  const article = source.match(/<article className="([^"]*)">/)?.[1] ?? '';
  assert.match(article, /min-w-0/);
  assert.match(article, /overflow-hidden/);
  const headerSpan = source.match(/<span className="[^"]*flex-1[^"]*">\{header\}/g) ?? [];
  const groupSpan = source.match(/<span className="[^"]*flex-1[^"]*truncate[^"]*">\{liveGroupHeader/g) ?? [];
  assert.equal(headerSpan.length, 1, 'HeaderRow span must carry flex-1');
  assert.equal(groupSpan.length, 2, 'ToolsGroupView and FlatView spans must carry flex-1');
});

test('transcript-scroll caps ScrollArea content so preview min-content cannot widen the transcript', () => {
  const viewportSource = readFileSync(new URL('../src/renderer/components/activity/TranscriptViewport.tsx', import.meta.url), 'utf8');
  assert.match(viewportSource, /<ScrollArea className="transcript-scroll/, 'transcript ScrollArea must carry the transcript-scroll marker');
  const css = readFileSync(new URL('../src/renderer/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.transcript-scroll \.base-ui-scroll-area-content \{[^}]*min-width: 100% !important[^}]*max-width: 100% !important/, 'transcript content must be capped to the viewport width');
});

test('live-output-long-text-breaks-anywhere pins anywhere wrapping and contained code blocks', () => {
  const source = readFileSync(new URL('../src/renderer/components/LiveOutput.tsx', import.meta.url), 'utf8');
  const messageContent = source.match(/function MessageContent[\s\S]*?\n}\n/)?.[0] ?? '';
  const flatView = source.match(/function FlatView[\s\S]*?\n}\n/)?.[0] ?? '';
  const codeBlock = source.match(/function CodeBlock[\s\S]*?\n}\n/)?.[0] ?? '';
  assert.ok(messageContent, 'MessageContent body not found');
  assert.ok(flatView, 'FlatView body not found');
  assert.ok(codeBlock, 'CodeBlock body not found');
  const anywhere = /wrap-break-anywhere|\[overflow-wrap:anywhere\]/;
  const prose = messageContent.match(/<div key=\{index\} className="([^"]*)">\{inline\(part\.text\)\}<\/div>/)?.[1] ?? '';
  assert.ok(prose, 'MessageContent prose div not found');
  assert.match(prose, /whitespace-pre-wrap/);
  assert.match(prose, anywhere, 'MessageContent prose must break long tokens anywhere');
  assert.doesNotMatch(prose, /wrap-break-word/);
  const flatContent = flatView.match(/<div className="([^"]*whitespace-pre-wrap[^"]*)">\{entry\.text\}<\/div>/)?.[1] ?? '';
  assert.ok(flatContent, 'FlatView content div not found');
  assert.match(flatContent, anywhere, 'FlatView content must break long tokens anywhere');
  assert.doesNotMatch(flatContent, /wrap-break-word/);
  for (const [name, body] of [['MessageContent', messageContent], ['CodeBlock', codeBlock]] as const) {
    const pre = body.match(/<pre[^>]*className="([^"]*)"/)?.[1] ?? '';
    assert.ok(pre, `${name} code-block pre not found`);
    assert.match(pre, /live-code-block/);
    assert.match(pre, /max-w-full/, `${name} pre must not widen past its container`);
    assert.match(pre, /min-w-0/, `${name} pre must shrink inside flex/grid parents`);
    assert.match(pre, /overflow-auto/, `${name} pre keeps its internal scrolling`);
  }
});

test('live-output-tool-views-collapsed-by-default', () => {
  const source = readFileSync(new URL('../src/renderer/components/LiveOutput.tsx', import.meta.url), 'utf8');
  const toolItem = source.match(/function ToolItemView[\s\S]*?\n}\n/)?.[0] ?? '';
  const toolsGroup = source.match(/function ToolsGroupView[\s\S]*?\n}\n/)?.[0] ?? '';
  assert.ok(toolItem, 'ToolItemView body not found');
  assert.ok(toolsGroup, 'ToolsGroupView body not found');
  assert.ok(!toolItem.includes('defaultOpen'), 'ToolItemView must not be default-open');
  assert.ok(!toolsGroup.includes('defaultOpen'), 'ToolsGroupView must not be default-open');
});

test('live-output-flat-views-open-only-for-errors', () => {
  const source = readFileSync(new URL('../src/renderer/components/LiveOutput.tsx', import.meta.url), 'utf8');
  const flatView = source.match(/function FlatView[\s\S]*?\n}\n/)?.[0] ?? '';
  assert.ok(flatView, 'FlatView body not found');
  assert.ok(flatView.includes('Collapsible'), 'FlatView must use a Collapsible');
  assert.ok(flatView.includes('CollapsibleTrigger'), 'FlatView must use a CollapsibleTrigger');
  assert.ok(flatView.includes('CollapsibleContent'), 'FlatView must use a CollapsibleContent');
  // Errors (and stderr from a failed node) open — via controlled state, so a stderr block
  // mounted while its node is still running opens on the running→failed transition.
  assert.ok(flatView.includes('open={open}'), 'FlatView must use controlled open state');
  assert.ok(flatView.includes('shouldAutoOpenError'), 'FlatView opens failed stderr on the transition');
  assert.ok(!flatView.includes('defaultOpen={'), 'FlatView must not freeze open state at mount');
  assert.ok(flatView.includes("entry.kind === 'error'"), 'FlatView opens genuine errors');
});

// ---- Spec: history preservation + per-message groups ----
test('groups are retained as immutable history and never updated after creation', () => {
  const events = [
    stdout(json({ type: 'message_start', message: { id: 'm1', role: 'assistant', content: [{ type: 'thinking', thinking: 'first' }] } })),
    stdout(json({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'read_file', args: { path: 'a.ts' } })),
    // A late re-statement of the thinking block after its group was passed (final):
    stdout(json({ type: 'message_end', message: { id: 'm1', role: 'assistant', content: [{ type: 'thinking', thinking: 'REPLACED' }] } })),
  ];
  const groups = liveGroups(events);
  assert.equal(groups[0].kind, 'thinking');
  assert.equal(groups[0].entries[0].text, 'first', 'a passed thinking group is never updated');
  assert.equal(groups[0].sealed, true);
  assert.ok(Object.isFrozen(groups[0]));
  assert.ok(Object.isFrozen(groups[0].entries));
  assert.ok(Object.isFrozen(groups[0].entries[0]));
  // The late block reuses the sealed identity, so it starts its own group instead of
  // rewriting the passed one.
  assert.deepEqual(groups.map((g) => g.kind), ['thinking', 'tools', 'thinking']);
  assert.equal(groups[2].entries[0].text, 'REPLACED');
});

test('a passed chat group is never updated by a late re-statement', () => {
  const events = [
    stdout(json({ type: 'message_start', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'hello world' }] } })),
    stdout(json({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'read_file', args: {} })),
    // Late re-statement of the same chat block after the tools group was created:
    stdout(json({ type: 'message_end', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'REPLACED' }] } })),
  ];
  const groups = liveGroups(events);
  assert.equal(groups[0].entries[0].text, 'hello world', 'passed chat group contents are final');
  assert.deepEqual(groups.map((g) => g.kind), ['chat', 'tools', 'chat']);
  assert.equal(groups[2].entries[0].text, 'REPLACED');
});

test('an exact re-statement of a sealed block does not duplicate it', () => {
  const events = [
    stdout(json({ type: 'message_start', message: { id: 'm1', role: 'assistant', content: [{ type: 'thinking', thinking: 'same' }] } })),
    stdout(json({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'read_file', args: {} })),
    stdout(json({ type: 'message_end', message: { id: 'm1', role: 'assistant', content: [{ type: 'thinking', thinking: 'same' }] } })),
  ];
  assert.deepEqual(liveGroups(events).map((g) => g.kind), ['thinking', 'tools']);
});

test('ACP blocks reusing a sealed identity start a new bubble instead of vanishing or rewriting the old one', () => {
  const acp = (update: any): RunEvent => ({ runId: 'run', seq: seq++, ts: '2026-11-19T10:00:00Z', type: 'acp', nodeId: 'agent', update });
  const events = [
    // No messageId: both thought cycles fold to the same key.
    acp({ kind: 'thought', text: 'first think ' }),
    acp({ kind: 'thought', text: 'more' }),
    acp({ kind: 'tool', toolCallId: 'c1', title: 'Read a', status: 'completed', content: 'out-a' }),
    acp({ kind: 'thought', text: 'second think' }),
    acp({ kind: 'thought', text: ' continues' }),
    acp({ kind: 'message', role: 'assistant', text: 'answer' }),
    acp({ kind: 'tool', toolCallId: 'c1', title: 'Read b', status: 'pending' }),
  ];
  const groups = liveGroups(events);
  assert.deepEqual(groups.map((g) => g.kind), ['thinking', 'tools', 'thinking', 'chat', 'tools']);
  assert.equal(groups[0].entries[0].text, 'first think more', 'the first thinking bubble keeps its content');
  assert.equal(groups[2].entries[0].text, 'second think continues', 'later chunks fold into the new bubble');
  assert.match(groups[1].entries[0].text, /Read a/, 'the first tool call keeps its content');
  assert.match(groups[4].entries[0].text, /Read b/, 'the reused tool id starts a new tool entry');
});

test('pi tool_execution_start reusing an id inside the open tools group starts a new entry', () => {
  const events = [
    stdout(json({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'read', args: { path: 'a' } })),
    stdout(json({ type: 'tool_execution_end', toolCallId: 't1', toolName: 'read', args: { path: 'a' }, result: 'contents-of-a' })),
    stdout(json({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'read', args: { path: 'b' } })),
    stdout(json({ type: 'tool_execution_end', toolCallId: 't1', toolName: 'read', args: { path: 'b' }, result: 'contents-of-b' })),
  ];
  const groups = liveGroups(events);
  assert.deepEqual(groups.map((g) => g.kind), ['tools']);
  assert.equal(groups[0].entries.length, 2);
  assert.match(groups[0].entries[0].text, /contents-of-a/, 'the first call is not rewritten by the recycled id');
  assert.match(groups[0].entries[1].text, /contents-of-b/, 'updates for the recycled id land on the second call');
});

test('a repeated pi tool_execution_start with identical args does not duplicate the open entry', () => {
  const start = () => stdout(json({ type: 'tool_execution_start', toolCallId: 't1', toolName: 'read', args: { path: 'a' } }));
  const end = stdout(json({ type: 'tool_execution_end', toolCallId: 't1', toolName: 'read', args: { path: 'a' }, result: 'contents-of-a' }));
  const groups = liveGroups([start(), start(), end]);
  assert.deepEqual(groups.map((g) => g.kind), ['tools']);
  assert.equal(groups[0].entries.length, 1);
  assert.match(groups[0].entries[0].text, /contents-of-a/);
});

test('streaming partial output folds into a single open group', () => {
  const delta = (text: string) => json({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
  const events = [
    stdout(json({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } })),
    stdout(delta('Hel')),
    stdout(delta('lo')),
    stdout(delta(' world')),
  ];
  const groups = liveGroups(events);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, 'chat');
  assert.equal(groups[0].entries.length, 1);
  assert.equal(groups[0].entries[0].text, 'Hello world');
});

test('consecutive tool calls are retained and tool groups stay separate from chats', () => {
  const events = [
    thinkingEvent('plan'),
    codeEvent('read_file'), codeEvent('list_dir'), codeEvent('search'),
    textEvent('done'),
    codeEvent('test_run'),
  ];
  const groups = liveGroups(events);
  assert.deepEqual(groups.map((g) => g.kind), ['thinking', 'tools', 'chat', 'tools']);
  assert.equal(groups[1].entries.length, 3);
  assert.equal(groups[3].entries.length, 1);
});

test('very long histories are all retained without a visible cap', () => {
  // More than the old VISIBLE_GROUPS=100 cap so a reintroduced cap cannot pass with a different cutoff.
  const count = 150;
  const events = [];
  for (let i = 0; i < count; i++) events.push(thinkingEvent(`thought ${i}`));
  const groups = liveGroups(events);
  assert.equal(groups.length, count);
  assert.equal(new Set(groups.map((g) => g.key)).size, count, 'every group is retained');
  assert.equal(groups[count - 1].entries[0].text, `thought ${count - 1}`);
  const flat = liveEntries(events);
  assert.equal(flat.length, count);
});

test('Pi messages without an id start a new group instead of folding into the previous message', () => {
  const message = (id: string | undefined, text: string) => id === undefined
    ? stdout(json({ type: 'message_start', message: { role: 'assistant', content: [{ type: 'text', text }] } }))
    : stdout(json({ type: 'message_start', message: { id, role: 'assistant', content: [{ type: 'text', text }] } }));
  const groups = liveGroups([
    message('m1', 'first message'),
    message(undefined, 'second message'),
  ]);
  assert.deepEqual(groups.map((g) => g.kind), ['chat', 'chat']);
  assert.deepEqual(groups.map((g) => g.entries[0].text), ['first message', 'second message']);
});

test('thinking and agent-chat streams are kept separate and chronologically ordered', () => {
  const events = [
    thinkingEvent('first thought'),
    textEvent('first reply'),
    thinkingEvent('second thought'),
    textEvent('second reply'),
  ];
  const groups = liveGroups(events);
  assert.deepEqual(groups.map((g) => g.kind), ['thinking', 'chat', 'thinking', 'chat']);
  assert.deepEqual(groups.map((g) => g.entries[0].text), ['first thought', 'first reply', 'second thought', 'second reply']);
});

test('live-output-uses-trace-component-for-messages', () => {
  const source = readFileSync(new URL('../src/renderer/components/LiveOutput.tsx', import.meta.url), 'utf8');
  assert.match(source, /import \{ Trace, TraceItem \} from '@\/components\/ui\/trace'/);
  assert.match(source, /<Trace>\{content\}<\/Trace>/);
  assert.match(source, /<TraceItem key=\{group\.key\} icon=\{traceIcon\(group\)\}>/);
});

// ---- Incremental builder: fed before the raw cap, sealed history is immutable ----

test('LiveBuilder fed in batches matches the batch oracle', () => {
  const events = [
    stdout(piMessage('m1', [{ type: 'thinking', thinking: 'first' }])),
    stdout(piTool('t1', 'read_file', { path: 'a.ts' })),
    stdout(piMessage('m2', [{ type: 'text', text: 'middle' }])),
    stdout(piTool('t2', 'edit_file', { path: 'a.ts' })),
    stderr('last'),
  ];
  const builder = new LiveBuilder();
  builder.feed(events.slice(0, 2));
  builder.feed(events.slice(2));
  assert.deepEqual(
    builder.snapshot().groups.map((g) => g.entries.map((e) => [e.kind, e.text])),
    liveGroups(events).map((g) => g.entries.map((e) => [e.kind, e.text])),
  );
});

test('LiveBuilder reuses sealed groups by identity and reports active keys per node', () => {
  const builder = new LiveBuilder();
  builder.feed([stdout(piMessage('m1', [{ type: 'thinking', thinking: 'hmm' }]), 'a'), stdout(piTool('t1', 'read_file', { path: 'a.ts' }), 'b')]);
  const first = builder.snapshot();
  assert.ok(first.activeKeys.has(first.groups[0].key));
  assert.ok(first.activeKeys.has(first.groups[1].key));
  // A chat block seals node a's thinking group; node b's tools group stays open.
  builder.feed([stdout(piMessage('m2', [{ type: 'text', text: 'reply' }]), 'a')]);
  const second = builder.snapshot();
  assert.equal(second.groups[0].sealed, true);
  assert.equal(second.groups[1].sealed, false);
  assert.equal(first.groups[0].sealed, false, 'the earlier snapshot is not mutated by sealing');
  assert.ok(!second.activeKeys.has(second.groups[0].key));
  assert.ok(second.activeKeys.has(second.groups[1].key));
  // A sealed group keeps its identity for future snapshots, including after more activity.
  builder.feed([stdout('another node', 'c')]);
  assert.equal(builder.snapshot().groups[0], second.groups[0]);
});

test('LiveBuilder snapshots copy an open group so an in-place stream update changes the snapshot', () => {
  const builder = new LiveBuilder();
  const update = (text: string) => stdout(json({ type: 'message_update', message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text }] } }));
  builder.feed([stdout(piMessage('m1', [{ type: 'text', text: 'Hel' }]))]);
  const first = builder.snapshot();
  const firstGroup = first.groups[0];
  const firstEntry = firstGroup.entries[0];
  builder.feed([update('Hello')]);
  const second = builder.snapshot();
  assert.notEqual(second.groups[0], firstGroup, 'the memo prop changes for an updated open group');
  assert.notEqual(second.groups[0].entries[0], firstEntry, 'the entry prop changes too');
  assert.equal(first.groups[0].entries[0].text, 'Hel', 'an earlier snapshot is immutable');
  assert.equal(second.groups[0].entries[0].text, 'Hello');
  assert.ok(second.activeKeys.has(second.groups[0].key));
});

test('LiveBuilder retains history a capped raw log would evict', () => {
  const builder = new LiveBuilder();
  builder.feed([stdout(piTool('t1', 'read_file', { path: 'a.ts' }))]);
  // The raw window would drop the tool start; the projection already folded it, so the
  // later update still lands in the same open tools group.
  builder.feed([stdout(json({ type: 'tool_execution_end', toolCallId: 't1', result: 'done' }))]);
  const groups = builder.snapshot().groups;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].kind, 'tools');
  assert.match(groups[0].entries[0].text, /done/);
});

test('LiveBuilder reports active keys while streaming and none after finalisation', () => {
  const builder = new LiveBuilder();
  builder.feed([stdout(piMessage('m1', [{ type: 'thinking', thinking: 'hmm' }]))]);
  assert.ok(builder.snapshot().activeKeys.size > 0, 'midway activity is active');
  builder.finalize();
  const after = builder.snapshot();
  assert.equal(after.activeKeys.size, 0, 'a finished run has no active keys');
  assert.ok(after.groups.every((group) => group.sealed));
  // Feeding after finalisation re-opens (a retry re-streaming into the same builder).
  builder.feed([stdout(piMessage('m2', [{ type: 'text', text: 'again' }]))]);
  assert.ok(builder.snapshot().activeKeys.size > 0);
});

test('liveGroups is a finalised projection: every group sealed, no active keys implied', () => {
  const groups = liveGroups([stdout(piMessage('m1', [{ type: 'thinking', thinking: 'hmm' }]))]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].sealed, true);
});

test('Codex item status propagates through the builder and folds with updates', () => {
  const item = (type: string, extra: Record<string, unknown>) => json({ type, item: { id: 'i1', ...extra } });
  const builder = new LiveBuilder();
  builder.feed([stdout(item('item.started', { type: 'command_execution', command: 'ls', aggregated_output: '', status: 'in_progress' }))]);
  assert.equal(builder.snapshot().groups[0].entries[0].status, 'running');
  builder.feed([stdout(item('item.completed', { type: 'command_execution', command: 'ls', aggregated_output: 'a', exit_code: 3, status: 'failed' }))]);
  assert.equal(builder.snapshot().groups[0].entries[0].status, 'failed');
  // Exit code alone decides when the provider omits status.
  const builder2 = new LiveBuilder();
  builder2.feed([stdout(json({ type: 'item.completed', item: { id: 'i2', type: 'command_execution', command: 'ls', aggregated_output: 'a', exit_code: 1 } }))]);
  assert.equal(builder2.snapshot().groups[0].entries[0].status, 'failed');
});
