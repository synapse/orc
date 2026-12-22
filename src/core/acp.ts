import { spawn } from 'node:child_process';
import path from 'node:path';
import { findExecutable, killProcessTree, prepareAcpSpawn, windowsShimTarget } from './process.ts';
import type { AcpExecutableResult, AcpSettings } from './acp-config.ts';
import type { AcpUpdate } from './schema.ts';

/** The stable ACP major version Orc speaks. Bump only with a deliberate protocol migration. */
export const ACP_PROTOCOL_VERSION = 1;

/** Locate the ACP launcher. On Windows an npm-style .cmd shim is accepted when its Node entry can be
 * resolved; other batch shims cannot be spawned without a shell, which Orc never uses for agents. */
export function acpExecutable(command: string): AcpExecutableResult {
  const resolved = findExecutable(command);
  if (!resolved) return { error: `ACP executable not found: ${command}` };
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(resolved) && !windowsShimTarget(resolved)) {
    return { error: `ACP command "${command}" resolves to the Windows shim ${resolved}, but its Node entry could not be resolved. Install the provider so its Node entry is available, or configure a native executable.` };
  }
  return { path: resolved };
}

export interface AcpOptions {
  cmd: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  prompt: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  killGraceMs?: number;
  /** An earlier ACP session to continue, when the agent advertises load/resume. */
  sessionId?: string;
  resume?: boolean;
  /** The model the caller resolved for this node (node → workflow default → provider's first model).
   * Sent as `session/set_model` once the session exists; absent leaves the agent's default. */
  model?: string;
  permission: AcpSettings['permission'];
  onSpawn?: (pid: number) => void;
  onUpdate?: (update: AcpUpdate) => void;
  onStderr?: (text: string) => void;
}

/** The same settle shape runProcess produces, so a node treats both backends identically. */
export interface AcpResult {
  exitCode: number | null;
  timedOut: boolean;
  cancelled: boolean;
  error?: string;
  /** The turn's last assistant message — its final reply, not the progress notes streamed before it. */
  text: string;
  stderr: string;
  stopReason?: string;
  sessionId?: string;
}

type Rpc = { jsonrpc?: string; id?: number | string; method?: string; params?: any; result?: any; error?: { code?: number; message?: string; data?: any } };
type Pending = { resolve: (value: any) => void; reject: (error: Error) => void };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isWin = process.platform === 'win32';

/** The text of one ACP content block, or of a content array. Unknown media is skipped, never invented. */
function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(contentText).join('');
  if (!content || typeof content !== 'object') return '';
  const block = content as Record<string, any>;
  if (block.type === 'text' && typeof block.text === 'string') return block.text;
  if (block.type === 'resource' && typeof block.resource?.text === 'string') return block.resource.text;
  return '';
}

/** Tool output shown under the tool call: text content, diffs, and terminal references. */
function toolContentText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content.map((item) => {
    if (!item || typeof item !== 'object') return '';
    const entry = item as Record<string, any>;
    if (entry.type === 'content') return contentText(entry.content);
    if (entry.type === 'diff') {
      const path = typeof entry.path === 'string' ? entry.path : '';
      const text = typeof entry.newText === 'string' ? entry.newText : '';
      // A whole rewritten file can be large; the live panel shows a bounded preview.
      const preview = text.length > 4000 ? `${text.slice(0, 4000)}\n…` : text;
      return [`--- ${path}`, preview].filter(Boolean).join('\n');
    }
    if (entry.type === 'terminal' && typeof entry.terminalId === 'string') return `terminal ${entry.terminalId}`;
    return '';
  }).filter(Boolean).join('\n\n');
}

/** The option the agent offered for our configured policy. Reject is not the same as cancel: only pick a
 * reject option when the agent offers one; otherwise answer `cancelled` rather than guessing consent. */
function choosePermission(options: unknown, policy: AcpSettings['permission']): string | undefined {
  const list = Array.isArray(options) ? options.filter((option) => option && typeof option.optionId === 'string') : [];
  const preferred = policy === 'allow' ? ['allow_once', 'allow_always'] : ['reject_once', 'reject_always'];
  for (const kind of preferred) {
    const match = list.find((option) => option.kind === kind);
    if (match) return match.optionId as string;
  }
  const prefix = policy === 'allow' ? 'allow' : 'reject';
  const fallback = list.find((option) => typeof option.kind === 'string' && option.kind.startsWith(prefix));
  return fallback?.optionId as string | undefined;
}

/**
 * Run one ACP prompt turn in a fresh agent subprocess and normalize its progress into Orc events.
 * The agent is launched without a shell (command + args array). stdout belongs to the protocol; stderr is
 * forwarded as diagnostics. Resolves — never rejects — when the turn settles, the process dies, or the run
 * is cancelled/timed out.
 */
export function runAcpPrompt(o: AcpOptions): Promise<AcpResult> {
  const grace = o.killGraceMs ?? 3000;
  // ACP requires absolute paths; the workflow cwd may be relative in headless documents.
  const cwd = path.resolve(o.cwd ?? process.cwd());
  return new Promise((resolve) => {
    // One prompt turn can stream several assistant messages: progress notes between tool calls,
    // then the final reply. The node output is the last message, matching the final result CLI
    // adapters report; earlier messages still reach Live through onUpdate. ACP messageId groups
    // chunks when the agent supplies it. Agents that omit it (Freehand) get the boundary from
    // the next non-message update (a tool call or thought), so unidentified chunks stay one message.
    let text = '';
    let openMessage: { id?: string; text: string } | undefined;
    let stderr = '';
    let partial = '';
    let settled = false;
    let timedOut = false;
    let cancelled = false;
    let stopReason: string | undefined;
    let sessionId: string | undefined;
    // pi-acp announces a startup-info prelude as the first agent message after session/new;
    // its text comes back in the session/new result meta, so we can drop exactly that chunk.
    let suppressStartup: string | undefined;
    let sessionReady = false;
    let replaying = false;
    let nextId = 0;
    const pending = new Map<number | string, Pending>();
    const permissionIds = new Set<number | string>();
    const tools = new Map<string, { title: string; status?: string; toolKind?: string; content?: string }>();
    // Some agents recycle toolCallIds across calls. A tool_call for an id already handed out is a
    // new call — and gets a minted id so the Live tab starts a new entry instead of rewriting the
    // earlier call — only when the previous call is finished or carries a different title. A
    // re-emission for the same in-flight call (same title, not finished) folds into that call.
    // tool_call_updates keep targeting the latest call minted for their id.
    const liveToolIds = new Map<string, string>();
    let mintedToolSeq = 0;
    let timer: NodeJS.Timeout | undefined;
    let stopTimer: NodeJS.Timeout | undefined;
    let killTimer: NodeJS.Timeout | undefined;

    const launch = prepareAcpSpawn(o.cmd, o.args);
    const child = spawn(launch.cmd, launch.args, {
      cwd,
      env: { ...o.env, ...launch.env },
      detached: !isWin,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const send = (message: Rpc) => {
      if (settled) return;
      try { child.stdin!.write(JSON.stringify(message) + '\n'); } catch { /* pipe closed; close handler settles */ }
    };
    const request = (method: string, params: unknown): Promise<any> => new Promise((resolve_, reject_) => {
      const id = ++nextId;
      pending.set(id, { resolve: resolve_, reject: reject_ });
      send({ jsonrpc: '2.0', id, method, params });
    });
    const respond = (id: number | string, result: unknown) => send({ jsonrpc: '2.0', id, result });
    const respondError = (id: number | string, code: number, message: string) => send({ jsonrpc: '2.0', id, error: { code, message } });

    const emit = (update: AcpUpdate) => { if (!replaying) o.onUpdate?.(update); };

    const finish = (exitCode: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(stopTimer);
      clearTimeout(killTimer);
      o.signal?.removeEventListener('abort', onAbort);
      for (const [id, waiter] of pending) {
        if (permissionIds.has(id)) continue;
        waiter.reject(new Error('ACP connection closed'));
      }
      pending.clear();
      try { child.stdin!.end(); } catch { /* already closed */ }
      resolve({
        exitCode, timedOut, cancelled, error, text, stderr, stopReason,
        ...(sessionId ? { sessionId } : {}),
      });
      // An agent normally exits when stdin closes. If it lingers, reap the whole group so no orphan keeps running.
      if (child.exitCode === null) {
        setTimeout(() => { if (child.exitCode === null && child.pid) killProcessTree(child.pid, 'SIGTERM'); }, 250).unref();
        setTimeout(() => { if (child.exitCode === null && child.pid) killProcessTree(child.pid, 'SIGKILL'); }, 250 + grace).unref();
      }
    };

    const stop = (reason: 'cancelled' | 'timeout') => {
      if (settled) return;
      if (reason === 'timeout') timedOut = true; else cancelled = true;
      // Protocol cancellation first, then a bounded wait for the turn to end before the process is killed.
      if (sessionReady && sessionId) send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId } });
      for (const id of permissionIds) respond(id, { outcome: { outcome: 'cancelled' } });
      permissionIds.clear();
      stopTimer = setTimeout(() => {
        if (settled) return;
        if (child.pid) killProcessTree(child.pid, 'SIGTERM');
        killTimer = setTimeout(() => {
          if (child.exitCode === null && child.pid) killProcessTree(child.pid, 'SIGKILL');
          finish(child.exitCode, reason === 'timeout' ? `timed out after ${o.timeoutMs} ms` : undefined);
        }, grace);
      }, Math.min(250, grace));
    };
    const onAbort = () => stop('cancelled');

    if (child.pid) o.onSpawn?.(child.pid);
    if (o.signal?.aborted) onAbort();
    else o.signal?.addEventListener('abort', onAbort, { once: true });
    if (o.timeoutMs) timer = setTimeout(() => stop('timeout'), o.timeoutMs);

    child.stdin!.on('error', () => {});
    child.stderr!.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; o.onStderr?.(chunk); });

    /** Handle one agent request: session updates, permission prompts, and explicit refusals for everything
     * Orc does not implement (fs/terminal capabilities are not advertised). */
    const handle = (message: Rpc) => {
      const method = message.method ?? '';
      const id = message.id;
      if (method === 'session/update') {
        update(message.params?.update);
        return;
      }
      if (method === 'session/request_permission' && id !== undefined) {
        const toolCall = message.params?.toolCall ?? {};
        const title = typeof toolCall.title === 'string' && toolCall.title ? toolCall.title : String(toolCall.toolCallId ?? 'tool');
        const optionId = choosePermission(message.params?.options, o.permission);
        permissionIds.add(id);
        emit({
          kind: 'notice',
          severity: o.permission === 'allow' ? 'info' : 'warning',
          title: `${o.permission === 'allow' ? 'Permission granted' : 'Permission rejected'}: ${title}`,
          description: o.permission === 'allow' ? undefined : 'Workflow runs are non-interactive. Set ACP permissions to Allow in Preferences → Providers to permit agent tool calls.',
        });
        permissionIds.delete(id);
        respond(id, { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } });
        return;
      }
      if (id !== undefined) respondError(id, -32601, `Method not found: ${method}`);
      // Unknown notifications are ignored: they carry nothing Orc can render, and no response is expected.
    };

    const update = (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return;
      const u = payload as Record<string, any>;
      if (u.sessionUpdate !== 'agent_message_chunk' && openMessage?.id === undefined) openMessage = undefined;
      switch (u.sessionUpdate) {
        case 'agent_message_chunk': {
          const chunk = contentText(u.content);
          if (!chunk) return;
          if (suppressStartup !== undefined && chunk === suppressStartup) {
            suppressStartup = undefined;
            return;
          }
          const id = typeof u.messageId === 'string' && u.messageId ? u.messageId : undefined;
          if (!openMessage || (id !== undefined && openMessage.id !== undefined && openMessage.id !== id)) {
            openMessage = { ...(id ? { id } : {}), text: '' };
          } else if (id !== undefined) {
            openMessage.id = id;
          }
          openMessage.text += chunk;
          text = openMessage.text;
          emit({ kind: 'message', role: 'assistant', text: chunk, ...(typeof u.messageId === 'string' ? { messageId: u.messageId } : {}) });
          return;
        }
        case 'agent_thought_chunk': {
          const chunk = contentText(u.content);
          if (chunk) emit({ kind: 'thought', text: chunk, ...(typeof u.messageId === 'string' ? { messageId: u.messageId } : {}) });
          return;
        }
        case 'tool_call': {
          const toolCallId = String(u.toolCallId ?? '');
          if (!toolCallId) return;
          const entry = {
            title: String(u.title ?? toolCallId),
            status: typeof u.status === 'string' ? u.status : undefined,
            toolKind: typeof u.kind === 'string' ? u.kind : undefined,
            content: toolContentText(u.content) || undefined,
          };
          const mappedId = liveToolIds.get(toolCallId);
          const prior = (mappedId !== undefined ? tools.get(mappedId) : tools.get(toolCallId));
          const finishedStatuses = ['completed', 'failed', 'cancelled'];
          const finished = prior !== undefined && prior.status !== undefined
            && finishedStatuses.includes(prior.status);
          let mintedId: string;
          if (!prior) mintedId = toolCallId;
          else if (!finished && entry.title === prior.title) mintedId = mappedId ?? toolCallId;
          else {
            mintedId = `${toolCallId}#${++mintedToolSeq}`;
            while (tools.has(mintedId)) mintedId = `${toolCallId}#${++mintedToolSeq}`;
          }
          liveToolIds.set(toolCallId, mintedId);
          tools.set(mintedId, entry);
          emit({ kind: 'tool', toolCallId: mintedId, ...entry });
          return;
        }
        case 'tool_call_update': {
          const toolCallId = String(u.toolCallId ?? '');
          if (!toolCallId) return;
          const mintedId = liveToolIds.get(toolCallId) ?? toolCallId;
          if (!liveToolIds.has(toolCallId)) liveToolIds.set(toolCallId, mintedId);
          const prior = tools.get(mintedId) ?? { title: toolCallId };
          const next = {
            title: typeof u.title === 'string' && u.title ? u.title : prior.title,
            status: typeof u.status === 'string' ? u.status : prior.status,
            toolKind: typeof u.kind === 'string' ? u.kind : prior.toolKind,
            content: toolContentText(u.content) || prior.content,
          };
          tools.set(mintedId, next);
          emit({ kind: 'tool', toolCallId: mintedId, ...next });
          return;
        }
        case 'plan': {
          const entries = Array.isArray(u.entries) ? u.entries : [];
          emit({
            kind: 'plan',
            entries: entries.filter((entry: unknown) => entry && typeof entry === 'object').map((entry: Record<string, any>) => ({
              content: String(entry.content ?? ''),
              status: String(entry.status ?? 'pending'),
              ...(typeof entry.priority === 'string' ? { priority: entry.priority } : {}),
            })),
          });
          return;
        }
        case 'notice': {
          if (typeof u.title !== 'string' || !u.title) return;
          emit({
            kind: 'notice',
            severity: typeof u.severity === 'string' ? u.severity : 'info',
            title: u.title,
            ...(typeof u.description === 'string' && u.description ? { description: u.description } : {}),
          });
          return;
        }
        default:
          // available_commands, modes, usage, and extensions have no Orc surface yet: retain nothing rather
          // than flattening structured protocol data into log text.
          return;
      }
    };

    child.stdout!.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (partial + chunk).split('\n');
      partial = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let message: Rpc;
        try { message = JSON.parse(line); } catch {
          // stdout is reserved for protocol messages; a malformed line is diagnostic noise, not a turn.
          const note = `ACP: ignoring malformed stdout line: ${line.slice(0, 200)}\n`;
          stderr += note;
          o.onStderr?.(note);
          continue;
        }
        if (message.method !== undefined) { handle(message); continue; }
        if (message.id === undefined) continue;
        const waiter = pending.get(message.id);
        if (!waiter) continue;
        pending.delete(message.id);
        if (message.error) {
          const hint = message.error.code === -32000 ? ' — authenticate the agent in its own CLI, then retry' : '';
          waiter.reject(new Error(`${message.error.message ?? 'ACP request failed'}${message.error.code !== undefined ? ` (${message.error.code})` : ''}${hint}`));
        } else waiter.resolve(message.result);
      }
    });

    child.on('error', (error: NodeJS.ErrnoException) => {
      finish(null, error.code === 'ENOENT' ? `ACP executable not found: ${o.cmd}` : error.message);
    });
    child.on('close', (code) => {
      if (settled) return;
      if (timedOut || cancelled) finish(code);
      else finish(code, `ACP agent exited before the turn completed (code ${code})`);
    });

    void (async () => {
      const initialized = await request('initialize', {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: {
          // Orc lets the agent use its own tools; it does not proxy filesystem or terminal access.
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
          auth: { terminal: false },
        },
        clientInfo: { name: 'orc', title: 'Orc' },
      });
      if (initialized?.protocolVersion !== ACP_PROTOCOL_VERSION) {
        throw new Error(`ACP protocol version ${initialized?.protocolVersion ?? 'unknown'} is not supported (Orc requires version ${ACP_PROTOCOL_VERSION}).`);
      }
      const capabilities = initialized?.agentCapabilities ?? {};
      // Model ids the agent advertised for this session (session/new or session/load/resume result).
      // Undefined when the agent reports none, in which case set_model is probed and a missing method is tolerated.
      let advertisedModels: string[] | undefined;
      const captureModels = (result: any) => {
        const list = result?.models?.availableModels;
        if (Array.isArray(list)) advertisedModels = list.flatMap((entry: any) => typeof entry?.modelId === 'string' && entry.modelId ? [entry.modelId] : []);
      };
      let id = o.resume ? o.sessionId : undefined;
      if (id) {
        replaying = true;
        try {
          if (capabilities.loadSession) captureModels(await request('session/load', { sessionId: id, cwd, mcpServers: [] }));
          else if (capabilities.sessionCapabilities?.resume) captureModels(await request('session/resume', { sessionId: id, cwd, mcpServers: [] }));
          else id = undefined;
        } catch {
          id = undefined; // a stale or unsupported conversation: this round starts a fresh one
        } finally {
          replaying = false;
        }
      }
      if (!id) {
        const created = await request('session/new', { cwd, mcpServers: [] });
        if (typeof created?.sessionId !== 'string' || !created.sessionId) throw new Error('ACP agent did not return a session id');
        captureModels(created);
        const prelude = created?._meta?.piAcp?.startupInfo;
        if (typeof prelude === 'string' && prelude) suppressStartup = prelude;
        id = created.sessionId;
      }
      sessionId = id;
      sessionReady = true;
      if (o.model) {
        // Without this, every node on an ACP provider silently runs the agent's default model,
        // whatever model the node (or the provider's model list) selected.
        if (advertisedModels && !advertisedModels.includes(o.model))
          throw new Error(`ACP agent does not offer model "${o.model}" (available: ${advertisedModels.join(', ') || 'none'}). Pick one of the agent's models, or switch this provider to CLI.`);
        try {
          await request('session/set_model', { sessionId: id, modelId: o.model });
        } catch (error) {
          // An agent that advertises models but rejects the switch is an error; one that never
          // advertised a model list and does not implement set_model keeps its default.
          if (advertisedModels || !/-32601|Method not found/i.test(messageOf(error))) throw error;
        }
      }
      const turn = await request('session/prompt', { sessionId: id, prompt: [{ type: 'text', text: o.prompt }] });
      stopReason = typeof turn?.stopReason === 'string' ? turn.stopReason : undefined;
      // A cancelled stop reason is also how an agent acknowledges a timeout kill; the run's own stop wins.
      if (stopReason === 'cancelled' && !timedOut) cancelled = true;
      else if (stopReason === 'refusal' || stopReason === 'max_turn_requests') throw new Error(`ACP agent stopped the turn: ${stopReason}`);
      finish(0);
    })().catch((error) => finish(null, messageOf(error)));
  });
}
