import type { RunEvent } from '../core/schema.ts';

export type LiveKind = 'text' | 'thinking' | 'code' | 'log' | 'error';

/** One rendered agent message. Updates to the same provider message replace or extend this entry. */
export interface LiveEntry {
  key: string;
  nodeId: string;
  kind: LiveKind;
  text: string;
  language?: string;
  ts: string;
}

type Mode = 'replace' | 'append';

interface Block {
  key: string;
  nodeId: string;
  kind: LiveKind;
  text: string;
  language?: string;
  mode: Mode;
  newline?: boolean;
}

interface NodeState {
  claudeMessageId?: string;
  hadText: boolean;
  piMessageId?: string;
  plainRun: number;
  plainOpen: boolean;
  stderrRun: number;
  stderrOpen: boolean;
  tools: Map<string, { name: string; args: unknown; result?: string }>;
}

type Obj = Record<string, any>;
type StdoutEvent = RunEvent & { type: 'stdout' };
const object = (value: unknown): Obj | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : undefined;
const text = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined;
const count = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Flatten common provider text fields without losing newlines between blocks. */
function textFrom(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((item) => {
    if (typeof item === 'string') return item;
    const entry = object(item);
    return entry ? textFrom(entry.text ?? entry.content ?? entry.thinking) : '';
  }).filter(Boolean).join('');
  return '';
}

function pretty(value: unknown): string {
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value, null, 2) ?? String(value); } catch { return String(value); }
}

function toolText(name: unknown, args: unknown): string {
  const label = text(name) ?? 'tool';
  return args === undefined ? label : `${label}\n${pretty(args)}`;
}

const keyFor = (nodeId: string, messageId: string, index: number, kind: LiveKind) => `${nodeId}\u0000${messageId}\u0000${index}\u0000${kind}`;

/** A block the Live tab renders: a chat message, a thinking block, a group of consecutive tool calls, or a flat error/log. */
export interface LiveGroup {
  key: string;
  kind: 'chat' | 'thinking' | 'tools' | 'flat';
  entries: LiveEntry[];
}

/**
 * Group entries into display blocks:
 * - consecutive tool calls (code) gather into one `tools` group
 * - chat (text) and thinking stay as their own blocks and always break a tools group
 * - error/log lines stay flat and also break the group
 * A tools group also breaks when the node changes.
 */
export function liveGroups(entries: LiveEntry[]): LiveGroup[] {
  const groups: LiveGroup[] = [];
  let pending: LiveEntry[] = [];
  let pendingNodeId: string | undefined;

  const flushTools = () => {
    if (!pending.length) return;
    groups.push({ key: pending[0].key, kind: 'tools', entries: pending });
    pending = [];
    pendingNodeId = undefined;
  };

  for (const entry of entries) {
    if (entry.kind === 'code' && (!pending.length || pendingNodeId === entry.nodeId)) {
      pending.push(entry);
      pendingNodeId = entry.nodeId;
      continue;
    }
    flushTools();
    if (entry.kind === 'code') {
      // A tool call whose node differs from the pending group starts its own group.
      groups.push({ key: entry.key, kind: 'tools', entries: [entry] });
      continue;
    }
    if (entry.kind === 'text') {
      groups.push({ key: entry.key, kind: 'chat', entries: [entry] });
      continue;
    }
    if (entry.kind === 'thinking') {
      groups.push({ key: entry.key, kind: 'thinking', entries: [entry] });
      continue;
    }
    groups.push({ key: entry.key, kind: 'flat', entries: [entry] });
  }
  flushTools();
  return groups;
}

/** `<nodeName>/<lang>/<label>` header for a group, with no provider or mode prefix. */
export function liveGroupHeader(nodeName: string, group: LiveGroup): string {
  if (group.kind === 'flat') {
    const entry = group.entries[0];
    return `${nodeName}/${entry.kind}/${entry.kind === 'error' ? 'Error' : 'Log'}`;
  }
  if (group.kind === 'chat') return `${nodeName}/text/Agent`;
  if (group.kind === 'thinking') return `${nodeName}/thinking/Thinking`;
  const lang = group.entries.find((entry) => entry.language)?.language ?? 'tools';
  return `${nodeName}/${lang}/Tools`;
}

export interface MessagePart { code: boolean; text: string; language?: string }

/** Split a message into prose and fenced code, including a fence that is still streaming. */
export function messageParts(source: string): MessagePart[] {
  const parts: MessagePart[] = [];
  const fence = /```([^\n`]*)\r?\n([\s\S]*?)(?:```|$)/g;
  let last = 0;
  for (const match of source.matchAll(fence)) {
    const index = match.index ?? 0;
    if (index > last) parts.push({ code: false, text: source.slice(last, index) });
    parts.push({ code: true, text: match[2], language: match[1].trim() || undefined });
    last = index + match[0].length;
  }
  if (last < source.length) parts.push({ code: false, text: source.slice(last) });
  return parts.length ? parts : [{ code: false, text: source }];
}

/** Claude, Codex, and Pi all carry assistant content as typed blocks; render the useful ones. */
function contentBlocks(nodeId: string, messageId: string, content: unknown, state: NodeState): Block[] {
  if (!Array.isArray(content)) return [];
  const blocks: Block[] = [];
  content.forEach((value, index) => {
    const block = object(value);
    if (!block) return;
    const type = text(block.type);
    if (type === 'text') {
      const body = text(block.text) ?? '';
      if (body) state.hadText = true;
      blocks.push({ key: keyFor(nodeId, messageId, index, 'text'), nodeId, kind: 'text', text: body, mode: 'replace' });
    } else if (type === 'thinking' || type === 'reasoning') {
      const body = text(block.thinking) ?? text(block.text) ?? '';
      blocks.push({ key: keyFor(nodeId, messageId, index, 'thinking'), nodeId, kind: 'thinking', text: body, mode: 'replace' });
    } else if (type === 'tool_use' || type === 'toolCall' || type === 'tool_call') {
      blocks.push({
        key: keyFor(nodeId, messageId, index, 'code'), nodeId, kind: 'code',
        text: toolText(block.name ?? block.toolName, block.input ?? block.arguments ?? block.args),
        language: 'json', mode: 'replace',
      });
    } else if (type === 'tool_result' || type === 'toolResult') {
      const body = textFrom(block.content ?? block.result ?? block.output);
      if (body) blocks.push({ key: keyFor(nodeId, messageId, index, 'code'), nodeId, kind: 'code', text: body, language: 'text', mode: 'replace' });
    }
  });
  return blocks;
}

function claudeStreamBlocks(event: StdoutEvent, data: Obj, state: NodeState): Block[] {
  const stream = object(data.event) ?? {};
  const type = text(stream.type);
  const index = count(stream.index) ?? 0;
  if (type === 'message_start') {
    const id = text(object(stream.message)?.id);
    if (id) state.claudeMessageId = id;
    return [];
  }
  const messageId = `claude:${state.claudeMessageId ?? `stream-${event.seq}`}`;
  if (type === 'content_block_start') {
    const block = object(stream.content_block) ?? {};
    const body = text(block.text) ?? text(block.thinking);
    if (!body) return [];
    if (block.type === 'thinking') return [{ key: keyFor(event.nodeId, messageId, index, 'thinking'), nodeId: event.nodeId, kind: 'thinking', text: body, mode: 'replace' }];
    if (block.type === 'text') return [{ key: keyFor(event.nodeId, messageId, index, 'text'), nodeId: event.nodeId, kind: 'text', text: body, mode: 'replace' }];
    return [];
  }
  if (type === 'content_block_delta') {
    const delta = object(stream.delta) ?? {};
    const body = text(delta.text) ?? text(delta.thinking) ?? text(delta.partial_json) ?? '';
    if (!body) return [];
    if (delta.type === 'thinking_delta') return [{ key: keyFor(event.nodeId, messageId, index, 'thinking'), nodeId: event.nodeId, kind: 'thinking', text: body, mode: 'append' }];
    if (delta.type === 'input_json_delta') return [{ key: keyFor(event.nodeId, messageId, index, 'code'), nodeId: event.nodeId, kind: 'code', text: body, language: 'json', mode: 'append' }];
    state.hadText = true;
    return [{ key: keyFor(event.nodeId, messageId, index, 'text'), nodeId: event.nodeId, kind: 'text', text: body, mode: 'append' }];
  }
  return [];
}

function claudeBlocks(event: StdoutEvent, data: Obj, state: NodeState): Block[] {
  const type = text(data.type);
  if (type === 'system' || type === 'user') return [];
  if (type === 'stream_event') return claudeStreamBlocks(event, data, state);
  if (type === 'assistant') {
    const message = object(data.message) ?? {};
    const id = text(message.id) ?? state.claudeMessageId ?? `assistant-${event.seq}`;
    state.claudeMessageId = id;
    return contentBlocks(event.nodeId, `claude:${id}`, message.content, state);
  }
  if (type === 'result') {
    const result = text(data.result) ?? '';
    // Stream-json normally sends assistant blocks too. Result is only visible when they did not arrive.
    if (!result || state.hadText) return [];
    return [{ key: keyFor(event.nodeId, `claude:result:${event.seq}`, 0, 'text'), nodeId: event.nodeId, kind: 'text', text: result, mode: 'replace' }];
  }
  return [];
}

function codexBlocks(event: StdoutEvent, data: Obj, state: NodeState): Block[] {
  const type = text(data.type) ?? '';
  if (type === 'thread.started' || type === 'turn.started' || type === 'turn.completed') return [];
  if (type === 'turn.failed' || type === 'error') {
    const error = object(data.error) ?? data;
    return [{ key: keyFor(event.nodeId, `codex:error:${event.seq}`, 0, 'error'), nodeId: event.nodeId, kind: 'error', text: text(error.message) ?? 'Provider error', mode: 'replace' }];
  }
  if (!type.startsWith('item.')) return [];
  const item = object(data.item);
  if (!item) return [];
  const id = text(item.id) ?? `item-${event.seq}`;
  const kind = text(item.type) ?? '';
  const key = (suffix: string, entryKind: LiveKind) => keyFor(event.nodeId, `codex:${id}:${suffix}`, 0, entryKind);
  if (kind === 'agent_message') {
    const body = textFrom(item.text ?? item.message ?? item.content);
    if (!body) return [];
    state.hadText = true;
    return [{ key: key('text', 'text'), nodeId: event.nodeId, kind: 'text', text: body, mode: 'replace' }];
  }
  if (kind === 'reasoning') {
    const body = textFrom(item.text ?? item.summary ?? item.content);
    return body ? [{ key: key('thinking', 'thinking'), nodeId: event.nodeId, kind: 'thinking', text: body, mode: 'replace' }] : [];
  }
  if (kind === 'command_execution') {
    const command = textFrom(item.command);
    const output = textFrom(item.aggregated_output ?? item.output).replace(/\s+$/, '');
    const exit = typeof item.exit_code === 'number' && item.exit_code !== 0 ? `\n[exit ${item.exit_code}]` : '';
    const body = [command ? `$ ${command}` : '', output].filter(Boolean).join('\n') + exit;
    return body ? [{ key: key('command', 'code'), nodeId: event.nodeId, kind: 'code', text: body, language: 'bash', mode: 'replace' }] : [];
  }
  if (kind === 'file_change') {
    const changes = Array.isArray(item.changes) ? item.changes : [];
    const body = changes.map((change: unknown) => {
      const entry = object(change) ?? {};
      return [text(entry.kind) ?? 'change', text(entry.path) ?? ''].filter(Boolean).join(' ');
    }).filter(Boolean).join('\n') || textFrom(item.text);
    return body ? [{ key: key('files', 'code'), nodeId: event.nodeId, kind: 'code', text: body, language: 'text', mode: 'replace' }] : [];
  }
  if (kind === 'mcp_tool_call' || kind === 'web_search' || kind === 'todo_list') {
    const body = textFrom(item.text ?? item.query ?? item.result ?? item.items) || pretty(item);
    return [{ key: key(kind, 'code'), nodeId: event.nodeId, kind: 'code', text: body, language: kind === 'mcp_tool_call' ? 'json' : 'text', mode: 'replace' }];
  }
  return [];
}

function piBlocks(event: StdoutEvent, data: Obj, state: NodeState): Block[] {
  const type = text(data.type) ?? '';
  if (['session', 'agent_start', 'agent_end', 'turn_start', 'turn_end'].includes(type)) return [];
  if (type === 'message_start' || type === 'message_update' || type === 'message_end') {
    const message = object(data.message) ?? {};
    if (message.role && message.role !== 'assistant') return [];
    const id = text(message.id) ?? state.piMessageId ?? `message-${event.seq}`;
    state.piMessageId = id;
    return contentBlocks(event.nodeId, `pi:${id}`, message.content, state);
  }
  if (type === 'tool_execution_start') {
    const id = text(data.toolCallId) ?? text(data.id) ?? `tool-${event.seq}`;
    const tool = { name: text(data.toolName) ?? text(data.name) ?? 'tool', args: data.args ?? data.arguments };
    state.tools.set(id, tool);
    return [{ key: keyFor(event.nodeId, `pi:tool:${id}`, 0, 'code'), nodeId: event.nodeId, kind: 'code', text: toolText(tool.name, tool.args), language: 'json', mode: 'replace' }];
  }
  if (type === 'tool_execution_update' || type === 'tool_execution_end') {
    const id = text(data.toolCallId) ?? text(data.id) ?? `tool-${event.seq}`;
    const tool = state.tools.get(id) ?? { name: text(data.toolName) ?? text(data.name) ?? 'tool', args: data.args ?? data.arguments };
    const result = textFrom(data.result ?? data.output ?? data.partialResult);
    if (result) state.tools.set(id, { ...tool, result });
    const body = [toolText(tool.name, tool.args), result].filter(Boolean).join('\n\n');
    return [{ key: keyFor(event.nodeId, `pi:tool:${id}`, 0, 'code'), nodeId: event.nodeId, kind: 'code', text: body, language: 'json', mode: 'replace' }];
  }
  return [];
}

function parseStdout(line: string, event: StdoutEvent, state: NodeState): Block[] | undefined {
  let parsed: unknown;
  try { parsed = JSON.parse(line); } catch { return undefined; }
  const data = object(parsed);
  if (!data) return undefined;
  const type = text(data.type) ?? '';
  if (['stream_event', 'assistant', 'result', 'system', 'user'].includes(type)) return claudeBlocks(event, data, state);
  if (type.startsWith('item.') || type.startsWith('turn.') || type === 'thread.started' || type === 'error') return codexBlocks(event, data, state);
  if (['session', 'agent_start', 'agent_end', 'turn_start', 'turn_end', 'message_start', 'message_update', 'message_end', 'tool_execution_start', 'tool_execution_update', 'tool_execution_end'].includes(type)) return piBlocks(event, data, state);
  return undefined;
}

/**
 * Turn persisted stdout/stderr lines into agent messages. Provider messages keep a stable key, so
 * later lines for the same message replace cumulative text or append streamed deltas in place.
 */
export function liveEntries(events: RunEvent[]): LiveEntry[] {
  const entries: LiveEntry[] = [];
  const indexes = new Map<string, number>();
  const states = new Map<string, NodeState>();
  const stateFor = (nodeId: string) => {
    let state = states.get(nodeId);
    if (!state) {
      state = { hadText: false, plainRun: 0, plainOpen: false, stderrRun: 0, stderrOpen: false, tools: new Map() };
      states.set(nodeId, state);
    }
    return state;
  };
  const apply = (block: Block, event: RunEvent) => {
    if (block.mode === 'replace' && !block.text) return;
    const existing = indexes.get(block.key);
    if (existing === undefined) {
      indexes.set(block.key, entries.length);
      entries.push({ key: block.key, nodeId: block.nodeId, kind: block.kind, text: block.text, language: block.language, ts: event.ts });
      return;
    }
    const entry = entries[existing];
    entry.ts = event.ts;
    entry.text = block.mode === 'append' ? entry.text + (block.newline && entry.text ? '\n' : '') + block.text : block.text;
    entry.language = block.language ?? entry.language;
  };

  for (const event of events) {
    if (event.type === 'stderr') {
      const state = stateFor(event.nodeId);
      state.plainOpen = false;
      if (!state.stderrOpen) { state.stderrRun++; state.stderrOpen = true; }
      apply({ key: `${event.nodeId}\u0000stderr\u0000${state.stderrRun}`, nodeId: event.nodeId, kind: 'error', text: event.text, mode: 'append', newline: true }, event);
      continue;
    }
    if (event.type !== 'stdout') continue;
    const state = stateFor(event.nodeId);
    state.stderrOpen = false;
    const blocks = parseStdout(event.text, event as StdoutEvent, state);
    if (blocks && blocks.length) {
      state.plainOpen = false;
      for (const block of blocks) apply(block, event);
      continue;
    }
    if (blocks) continue; // recognized provider metadata with nothing to show
    if (!event.text) continue;
    if (!state.plainOpen) { state.plainRun++; state.plainOpen = true; }
    apply({ key: `${event.nodeId}\u0000plain\u0000${state.plainRun}`, nodeId: event.nodeId, kind: 'log', text: event.text, mode: 'append', newline: true }, event);
  }
  return entries;
}
