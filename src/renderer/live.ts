import type { RunEvent } from '../core/schema.ts';
import { normalizeToolStatus } from './utils/live-view-policy.ts';

export type LiveKind = 'text' | 'thinking' | 'code' | 'log' | 'error';

/** One rendered agent message. At build time the builder folds streamed updates into the entry in place; once the group is sealed, an entry never changes again. */
export interface LiveEntry {
  key: string;
  nodeId: string;
  kind: LiveKind;
  text: string;
  language?: string;
  ts: string;
  /** Provenance for flat/plan entries: `stderr` is a stream, not a severity; `plan` is an ACP checklist. */
  source?: 'stderr' | 'plan';
  /** Provider-supplied tool status (ACP), e.g. running / completed / failed. Absent when unknown. */
  status?: string;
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
  /** True only for a provider signal that a new call/occurrence is starting (e.g. tool_execution_start):
   * reusing a known key then starts a new entry instead of replacing the previous occurrence. */
  fresh?: boolean;
  source?: LiveEntry['source'];
  status?: string;
}

/**
 * One group of the Live tab: a chat message, a thinking block, a run of consecutive tool calls, or a flat error/log.
 * Groups are built in stream order as an ordered history; once a group is created and a newer block arrives, it is
 * sealed — its contents are final and it is never updated again.
 */
export interface LiveGroup {
  key: string;
  kind: 'chat' | 'thinking' | 'tools' | 'flat';
  nodeId: string;
  ts: string;
  entries: LiveEntry[];
  sealed: boolean;
}

interface NodeState {
  claudeMessageId?: string;
  hadText: boolean;
  hermesTextRun: number;
  hermesTextOpen: boolean;
  freehandTextRun: number;
  freehandTextOpen: boolean;
  piMessageId?: string;
  plainRun: number;
  plainOpen: boolean;
  stderrRun: number;
  stderrOpen: boolean;
  tools: Map<string, { name: string; args: unknown; result?: string; key?: string }>;
}

const emptyNodeState = (): NodeState => ({
  hadText: false,
  hermesTextRun: 0,
  hermesTextOpen: false,
  freehandTextRun: 0,
  freehandTextOpen: false,
  plainRun: 0,
  plainOpen: false,
  stderrRun: 0,
  stderrOpen: false,
  tools: new Map(),
});

/** Per-node cursor for the group builder: the open group (mutable), the provider parse state, and where every block lives. */
interface Cursor {
  state: NodeState;
  openGroupIndex: number; // -1 when nothing is open (e.g. after a seal or a non-block event)
  blockIndex: Map<string, { groupIndex: number; entryIndex: number }>;
  rebirths: number; // monotonic counter for minting keys of reborn (identity-reusing) entries
}

type Obj = Record<string, any>;
type StdoutEvent = RunEvent & { type: 'stdout' };
type AcpEvent = RunEvent & { type: 'acp' };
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

/**
 * Incremental builder for the Live tab's group history.
 *
 * Feed each event batch as it arrives — before the raw event log caps its input — so evicting
 * old raw records can never rewrite groups already built (a dropped tool start or earlier text
 * would otherwise rename or resurrect later groups). Sealed groups are frozen and reused by
 * identity across snapshots; only the open group per node mutates.
 *
 * Rules (shared by every provider):
 * - chat/thinking blocks always start a new group and seal whatever was open before them
 * - consecutive tool calls (same node, same run) gather into one open `tools` group; a thinking/chat block closes it
 * - error/log lines stay flat and break the open tools group
 * - once a group is sealed, its entries never change again; a later block that reuses a sealed
 *   entry's identity starts a new entry/group instead of rewriting the sealed one. The same
 *   applies inside an open tools group when a provider signals a fresh call start (Block.fresh)
 *   reusing an id that is already in the group
 * - every group is retained, in stream order, as an immutable history entry
 */
export class LiveBuilder {
  private groups: LiveGroup[] = [];
  private cursors = new Map<string, Cursor>();

  private cursorFor(nodeId: string): Cursor {
    let cursor = this.cursors.get(nodeId);
    if (!cursor) {
      cursor = { state: emptyNodeState(), openGroupIndex: -1, blockIndex: new Map(), rebirths: 0 };
      this.cursors.set(nodeId, cursor);
    }
    return cursor;
  }

  private groupKindFor(kind: LiveKind): LiveGroup['kind'] {
    return kind === 'code' ? 'tools' : kind === 'text' ? 'chat' : kind === 'thinking' ? 'thinking' : 'flat';
  }

  private seal(index: number) {
    const group = this.groups[index];
    group.sealed = true;
    for (const entry of group.entries) Object.freeze(entry);
    Object.freeze(group.entries);
    Object.freeze(group);
  }

  /** Fold the block into an existing entry of the tail group, or create a new group for it. */
  private applyBlock(cursor: Cursor, block: Block, event: RunEvent) {
    if (block.mode === 'replace' && !block.text) return;

    let key = block.key;
    const located = cursor.blockIndex.get(block.key);
    if (located !== undefined) {
      const group = this.groups[located.groupIndex];
      const existing = group.entries[located.entryIndex];
      if (!group.sealed && !block.fresh) {
        existing.ts = event.ts;
        existing.text = block.mode === 'append' ? existing.text + (block.newline && existing.text ? '\n' : '') + block.text : block.text;
        existing.language = block.language ?? existing.language;
        existing.source = block.source ?? existing.source;
        existing.status = block.status ?? existing.status;
        return;
      }
      // The identity is being reused: either it belongs to a sealed group, or the provider
      // signalled a fresh start (block.fresh) for a call whose id was already handed out.
      // Either way it is a new occurrence: it gets its own entry below (extending the open
      // tools group or starting a new group) and the earlier entry keeps its content.
      // The one exception is an exact re-statement of the existing text, which would only
      // duplicate it — that covers providers restating a finished block at message_end.
      if (block.mode === 'replace' && block.text === existing.text) return;
      const rebirthNumber = ++cursor.rebirths;
      key = `${block.key}\u0000again\u0000${rebirthNumber}`;
    }

    // A tool-call block with the same node as the open tools group extends it.
    if (block.kind === 'code' && cursor.openGroupIndex >= 0) {
      const tail = this.groups[cursor.openGroupIndex];
      if (tail.kind === 'tools') {
        const entry: LiveEntry = { key, nodeId: block.nodeId, kind: 'code', text: block.text, language: block.language, ts: event.ts, ...(block.source ? { source: block.source } : {}), ...(block.status ? { status: block.status } : {}) };
        tail.entries.push(entry);
        cursor.blockIndex.set(block.key, { groupIndex: cursor.openGroupIndex, entryIndex: tail.entries.length - 1 });
        return;
      }
    }

    // Otherwise close the open group of this node (it is final from here on) and start a new one.
    if (cursor.openGroupIndex >= 0) {
      this.seal(cursor.openGroupIndex);
      cursor.openGroupIndex = -1;
    }
    const entry: LiveEntry = { key, nodeId: block.nodeId, kind: block.kind, text: block.text, language: block.language, ts: event.ts, ...(block.source ? { source: block.source } : {}), ...(block.status ? { status: block.status } : {}) };
    const groupIndex = this.groups.push({
      key, kind: this.groupKindFor(block.kind), nodeId: block.nodeId, ts: event.ts, entries: [entry], sealed: false,
    }) - 1;
    cursor.openGroupIndex = groupIndex;
    cursor.blockIndex.set(block.key, { groupIndex, entryIndex: 0 });
  }

  /** Feed a batch of events, folding into the open groups. Safe to call before raw retention caps input. */
  feed(events: RunEvent[]) {
    for (const event of events) {
      if (event.type === 'stderr') {
      const cursor = this.cursorFor(event.nodeId);
      const state = cursor.state;
      state.plainOpen = false;
      if (!state.stderrOpen) { state.stderrRun++; state.stderrOpen = true; }
      this.applyBlock(cursor, { key: `${event.nodeId}\u0000stderr\u0000${state.stderrRun}`, nodeId: event.nodeId, kind: 'log', source: 'stderr', text: event.text, mode: 'append', newline: true }, event);
      continue;
    }
    if (event.type === 'acp') {
      // ACP progress is already normalized by the backend; render it without re-parsing protocol payloads.
      const cursor = this.cursorFor(event.nodeId);
      cursor.state.plainOpen = false;
      cursor.state.stderrOpen = false;
      for (const block of acpBlocks(event, event.nodeId)) this.applyBlock(cursor, block, event);
      continue;
    }
    if (event.type !== 'stdout') continue;
    const cursor = this.cursorFor(event.nodeId);
    const state = cursor.state;
    state.stderrOpen = false;
    const blocks = parseStdout(event.text, event as StdoutEvent, state);
    if (blocks && blocks.length) {
      state.plainOpen = false;
      for (const block of blocks) this.applyBlock(cursor, block, event);
      continue;
    }
    if (blocks) continue; // recognized provider metadata with nothing to show
    if (!event.text) continue;
    if (!state.plainOpen) { state.plainRun++; state.plainOpen = true; }
    this.applyBlock(cursor, { key: `${event.nodeId}\u0000plain\u0000${state.plainRun}`, nodeId: event.nodeId, kind: 'log', text: event.text, mode: 'append', newline: true }, event);
    }
  }

  /** Seal every open group and forget the open cursors, so snapshot() reports no active keys.
   * The explicit end-of-stream signal: callers invoke it when the run settles or when seeding
   * a historical run — never inferred from run status at render time. Feeding more events
   * after finalisation re-opens groups as usual. */
  finalize() {
    for (const cursor of this.cursors.values()) {
      if (cursor.openGroupIndex >= 0) {
        this.seal(cursor.openGroupIndex);
        cursor.openGroupIndex = -1;
      }
    }
  }

  /** Current groups plus the keys still receiving updates: one open group per node that has
   * streamed a block and not yet been sealed by a newer one. Sealed groups are reused by
   * identity; open groups and their entries are copied so a React snapshot never mutates
   * underneath a memoised view. */
  snapshot(): { groups: LiveGroup[]; activeKeys: ReadonlySet<string> } {
    const activeKeys = new Set<string>();
    for (const cursor of this.cursors.values()) {
      if (cursor.openGroupIndex < 0) continue;
      const group = this.groups[cursor.openGroupIndex];
      activeKeys.add(group.key);
      for (const entry of group.entries) activeKeys.add(entry.key);
    }
    const groups = this.groups.map((group) => group.sealed
      ? group
      : { ...group, entries: group.entries.map((entry) => ({ ...entry })) });
    return { groups, activeKeys };
  }
}

/**
 * Build the Live tab's group history from a complete event list in one pass, frozen.
 * Equivalent to feeding the same events to a LiveBuilder and finalising it; the incremental
 * projection in eventLog.ts is the live path, this stays the batch oracle for tests and seeding.
 */
export function liveGroups(events: RunEvent[]): LiveGroup[] {
  const builder = new LiveBuilder();
  builder.feed(events);
  builder.finalize();
  return Object.freeze(builder.snapshot().groups) as LiveGroup[];
}

/** Just the kind label for a group header: "Thinking", "Agent", "Tools", "Log", "Error", "stderr". */
export function liveGroupHeader(group: LiveGroup): string {
  if (group.kind === 'flat') {
    const entry = group.entries[0];
    if (entry.source === 'stderr') return 'stderr';
    return entry.kind === 'error' ? 'Error' : 'Log';
  }
  if (group.kind === 'chat') return group.entries[0]?.source === 'plan' ? 'Plan' : 'Agent';
  if (group.kind === 'thinking') return 'Thinking';
  return 'Tools';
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
    // never inherit the previous message's id: an id-less assistant event starts its own identity
    const id = text(message.id) ?? `assistant-${event.seq}`;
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
    const status = normalizeToolStatus(item.status, typeof item.exit_code === 'number' ? item.exit_code : undefined);
    return body ? [{ key: key('command', 'code'), nodeId: event.nodeId, kind: 'code', text: body, language: 'bash', mode: 'replace', ...(status ? { status } : {}) }] : [];
  }
  if (kind === 'file_change') {
    const changes = Array.isArray(item.changes) ? item.changes : [];
    const body = changes.map((change: unknown) => {
      const entry = object(change) ?? {};
      return [text(entry.kind) ?? 'change', text(entry.path) ?? ''].filter(Boolean).join(' ');
    }).filter(Boolean).join('\n') || textFrom(item.text);
    const status = normalizeToolStatus(item.status);
    return body ? [{ key: key('files', 'code'), nodeId: event.nodeId, kind: 'code', text: body, language: 'text', mode: 'replace', ...(status ? { status } : {}) }] : [];
  }
  if (kind === 'mcp_tool_call' || kind === 'web_search' || kind === 'todo_list') {
    const body = textFrom(item.text ?? item.query ?? item.result ?? item.items) || pretty(item);
    const status = normalizeToolStatus(item.status, typeof item.exit_code === 'number' ? item.exit_code : undefined);
    return [{ key: key(kind, 'code'), nodeId: event.nodeId, kind: 'code', text: body, language: kind === 'mcp_tool_call' ? 'json' : 'text', mode: 'replace', ...(status ? { status } : {}) }];
  }
  return [];
}

function piBlocks(event: StdoutEvent, data: Obj, state: NodeState): Block[] {
  const type = text(data.type) ?? '';
  if (['session', 'agent_start', 'agent_end', 'turn_start', 'turn_end'].includes(type)) return [];
  if (type === 'message_start' || type === 'message_update' || type === 'message_end') {
    const message = object(data.message) ?? {};
    if (message.role && message.role !== 'assistant') return [];
    // A message_start always begins a new message: never inherit the previous message's id for it.
    // Continuation events (update/end) fold into the message in flight when they carry no id of their own.
    const id = text(message.id) ?? (type === 'message_start' ? undefined : state.piMessageId) ?? `message-${event.seq}`;
    state.piMessageId = id;
    return contentBlocks(event.nodeId, `pi:${id}`, message.content, state);
  }
  if (type === 'tool_execution_start') {
    const id = text(data.toolCallId) ?? text(data.id) ?? `tool-${event.seq}`;
    const tool = { name: text(data.toolName) ?? text(data.name) ?? 'tool', args: data.args ?? data.arguments };
    state.tools.set(id, tool);
    return [{ key: keyFor(event.nodeId, `pi:tool:${id}`, 0, 'code'), nodeId: event.nodeId, kind: 'code', text: toolText(tool.name, tool.args), language: 'json', mode: 'replace', fresh: true }];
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

function opencodeBlocks(event: StdoutEvent, data: Obj, state: NodeState): Block[] {
  const part = object(data.part);
  if (!part) return [];
  const id = text(part.id) ?? `${text(part.messageID) ?? event.seq}`;
  if (data.type === 'text') {
    const body = text(part.text);
    if (!body) return [];
    state.hadText = true;
    return [{ key: keyFor(event.nodeId, `opencode:${id}`, 0, 'text'), nodeId: event.nodeId, kind: 'text', text: body, mode: 'replace' }];
  }
  if (data.type === 'tool_use') {
    const statePart = object(part.state) ?? {};
    const body = [toolText(part.tool, statePart.input), textFrom(statePart.output)].filter(Boolean).join('\n\n');
    const status = normalizeToolStatus(statePart.status);
    return body ? [{ key: keyFor(event.nodeId, `opencode:${id}`, 0, 'code'), nodeId: event.nodeId, kind: 'code', text: body, language: 'json', mode: 'replace', ...(status ? { status } : {}) }] : [];
  }
  return [];
}

/** Freehand headless JSON (schema 1): text and reasoning stream `delta` and fold into one entry each, tools
 * pair tool_start with tool_end by name (the events carry no id), and the terminal result repeats the summary
 * only when no text deltas arrived (e.g. a replay gap). */
function freehandBlocks(event: StdoutEvent, data: Obj, state: NodeState): Block[] {
  const type = text(data.type) ?? '';
  if (type === 'text') {
    const body = text(data.delta) ?? '';
    if (!body) return [];
    state.hadText = true;
    if (!state.freehandTextOpen) { state.freehandTextRun++; state.freehandTextOpen = true; }
    return [{ key: keyFor(event.nodeId, `freehand:text:${state.freehandTextRun}`, 0, 'text'), nodeId: event.nodeId, kind: 'text', text: body, mode: 'append' }];
  }
  if (type === 'reasoning') {
    const body = text(data.delta) ?? '';
    if (!body) return [];
    return [{ key: keyFor(event.nodeId, `freehand:reasoning:${state.freehandTextRun}`, 0, 'thinking'), nodeId: event.nodeId, kind: 'thinking', text: body, mode: 'append' }];
  }
  state.freehandTextOpen = false;
  if (type === 'tool_start') {
    const name = text(data.name) ?? 'tool';
    const key = keyFor(event.nodeId, `freehand:tool:${event.seq}`, 0, 'code');
    state.tools.set(name, { name, args: data.args, key });
    return [{ key, nodeId: event.nodeId, kind: 'code', text: toolText(name, data.args), language: 'json', mode: 'replace', fresh: true }];
  }
  if (type === 'tool_end') {
    const name = text(data.name) ?? 'tool';
    const tool = state.tools.get(name) ?? { name, args: undefined };
    const result = textFrom(data.result ?? data.output);
    const key = tool.key ?? keyFor(event.nodeId, `freehand:tool:${event.seq}`, 0, 'code');
    state.tools.set(name, { ...tool, result, key });
    const body = [toolText(tool.name, tool.args), result].filter(Boolean).join('\n\n');
    return body ? [{ key, nodeId: event.nodeId, kind: 'code', text: body, language: 'json', mode: 'replace' }] : [];
  }
  if (type === 'result') {
    const body = text(data.summary) ?? '';
    if (body && !state.hadText) {
      state.hadText = true;
      return [{ key: keyFor(event.nodeId, `freehand:result:${event.seq}`, 0, 'text'), nodeId: event.nodeId, kind: 'text', text: body, mode: 'replace' }];
    }
    return [];
  }
  return []; // session, model_call, context_edit, compaction and retry records carry nothing to show
}

/** Hermes stream-json: bare `text` deltas (concatenated byte for byte), `tool_use`/`tool_result` pairs keyed by
 * `tool_call_id`, and one terminal `result` envelope. Every record carries a numeric `timestamp`. */
function hermesBlocks(event: StdoutEvent, data: Obj, state: NodeState): Block[] {
  const type = text(data.type) ?? '';
  if (type === 'text') {
    const body = text(data.text) ?? '';
    if (!body) return [];
    state.hadText = true;
    if (!state.hermesTextOpen) { state.hermesTextRun++; state.hermesTextOpen = true; }
    return [{ key: keyFor(event.nodeId, `hermes:text:${state.hermesTextRun}`, 0, 'text'), nodeId: event.nodeId, kind: 'text', text: body, mode: 'append' }];
  }
  state.hermesTextOpen = false;
  if (type === 'tool_use') {
    const id = text(data.tool_call_id) ?? `tool-${event.seq}`;
    const tool = { name: text(data.name) ?? 'tool', args: data.input };
    state.tools.set(id, tool);
    return [{ key: keyFor(event.nodeId, `hermes:tool:${id}`, 0, 'code'), nodeId: event.nodeId, kind: 'code', text: toolText(tool.name, tool.args), language: 'json', mode: 'replace', fresh: true }];
  }
  if (type === 'tool_result') {
    const id = text(data.tool_call_id) ?? `tool-${event.seq}`;
    const tool = state.tools.get(id) ?? { name: text(data.name) ?? 'tool', args: undefined };
    const result = textFrom(data.output ?? data.result);
    state.tools.set(id, { ...tool, result });
    const body = [toolText(tool.name, tool.args), result].filter(Boolean).join('\n\n');
    return body ? [{ key: keyFor(event.nodeId, `hermes:tool:${id}`, 0, 'code'), nodeId: event.nodeId, kind: 'code', text: body, language: 'json', mode: 'replace' }] : [];
  }
  if (type === 'result') {
    // `text` is the whole reply. It is only shown when the deltas did not arrive (e.g. a replay gap).
    const body = text(data.text) ?? '';
    if (body && !state.hadText) {
      state.hadText = true;
      return [{ key: keyFor(event.nodeId, `hermes:result:${event.seq}`, 0, 'text'), nodeId: event.nodeId, kind: 'text', text: body, mode: 'replace' }];
    }
    const error = text(data.error);
    return error ? [{ key: keyFor(event.nodeId, `hermes:error:${event.seq}`, 0, 'error'), nodeId: event.nodeId, kind: 'error', text: error, mode: 'replace' }] : [];
  }
  return []; // system/init and any other protocol record carries nothing to show
}

/** ACP events are normalized by the backend: messages/thoughts stream, tool calls update in place, plans replace. */
function acpBlocks(event: AcpEvent, nodeId: string): Block[] {
  const update = event.update;
  if (update.kind === 'message') {
    if (!update.text) return [];
    return [{ key: keyFor(nodeId, `acp:msg:${update.messageId ?? 'stream'}`, 0, 'text'), nodeId, kind: 'text', text: update.text, mode: 'append' }];
  }
  if (update.kind === 'thought') {
    if (!update.text) return [];
    return [{ key: keyFor(nodeId, `acp:thought:${update.messageId ?? 'stream'}`, 0, 'thinking'), nodeId, kind: 'thinking', text: update.text, mode: 'append' }];
  }
  if (update.kind === 'tool') {
    const status = update.status && update.status !== 'completed' ? `[${update.status}]` : '';
    const body = [update.title, status, update.content].filter(Boolean).join('\n');
    return body ? [{ key: keyFor(nodeId, `acp:tool:${update.toolCallId}`, 0, 'code'), nodeId, kind: 'code', text: body, language: 'text', mode: 'replace', ...(update.status ? { status: update.status } : {}) }] : [];
  }
  if (update.kind === 'plan') {
    const body = update.entries.map((entry) => `- [${entry.status}] ${entry.content}`).join('\n');
    return body ? [{ key: keyFor(nodeId, 'acp:plan', 0, 'text'), nodeId, kind: 'text', source: 'plan', text: body, mode: 'replace' }] : [];
  }
  if (update.kind === 'notice') {
    const text = update.description ? `${update.title} — ${update.description}` : update.title;
    return [{ key: keyFor(nodeId, `acp:notice:${event.seq}`, 0, update.severity === 'error' ? 'error' : 'log'), nodeId, kind: update.severity === 'error' ? 'error' : 'log', text, mode: 'replace' }];
  }
  return [];
}

function parseStdout(line: string, event: StdoutEvent, state: NodeState): Block[] | undefined {
  let parsed: unknown;
  try { parsed = JSON.parse(line); } catch { return undefined; }
  const data = object(parsed);
  if (!data) return undefined;
  const type = text(data.type) ?? '';
  // Freehand headless JSON: the session event carries `schema`, text/reasoning carry `delta`, tools are
  // tool_start/tool_end, and the result carries `summary` — all specific enough to gate before the others.
  if (type === 'session' && typeof data.schema === 'number') return freehandBlocks(event, data, state);
  if (type === 'model_call' || type === 'tool_start' || type === 'tool_end') return freehandBlocks(event, data, state);
  if ((type === 'text' || type === 'reasoning') && typeof data.delta === 'string') return freehandBlocks(event, data, state);
  if (type === 'result' && typeof data.summary === 'string') return freehandBlocks(event, data, state);
  // Hermes stream-json tags every record with a numeric `timestamp` and uses bare `text`/`tool_use` names;
  // OpenCode's events carry `sessionID`, Claude's do not carry a numeric timestamp, so the gate stays specific.
  if (typeof data.timestamp === 'number' && typeof data.sessionID !== 'string'
    && ['text', 'tool_use', 'tool_result', 'result', 'system'].includes(type)) return hermesBlocks(event, data, state);
  if (['stream_event', 'assistant', 'result', 'system', 'user'].includes(type)) return claudeBlocks(event, data, state);
  if (type.startsWith('item.') || type.startsWith('turn.') || type === 'thread.started' || type === 'error') return codexBlocks(event, data, state);
  if (['session', 'agent_start', 'agent_end', 'turn_start', 'turn_end', 'message_start', 'message_update', 'message_end', 'tool_execution_start', 'tool_execution_update', 'tool_execution_end'].includes(type)) return piBlocks(event, data, state);
  // Hermes also emits a bare `text` event; OpenCode's parts always carry a sessionID.
  if (type === 'step_start' || type === 'step_finish' || ((type === 'text' || type === 'tool_use') && typeof data.sessionID === 'string')) return opencodeBlocks(event, data, state);
  return undefined;
}

/**
 * Flat view of the group history: the same ordered entries the groups render, with the same
 * folding/sealing rules (streamed updates fold into the same open entry; reusing a sealed
 * entry's identity starts a new occurrence that later updates fold into).
 */
export function liveEntries(events: RunEvent[]): LiveEntry[] {
  return liveGroups(events).flatMap((group) => group.entries);
}
