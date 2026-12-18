import { BUILTIN_PROVIDERS, type AdapterKind, type AgentNode, type ProviderDef, type TokenUsage } from './schema.ts';
import { acpSettingsFor, type AcpExecutableResult, type AcpSettings } from './acp-config.ts';

/** Node config merged with its provider's defaults: what an adapter actually runs. */
export interface Resolved {
  def: ProviderDef;
  kind: AdapterKind;
  command: string;
  model?: string;
  effort?: string;
  permissionMode?: string;
  args: string[];
  env: Record<string, string>;
  /** Set when this invocation runs in a provider conversation instead of a fresh one. */
  session?: { id: string; resume: boolean };
  /** How the agent is launched: the existing one-shot CLI, or an ACP client connection. */
  execution: 'cli' | 'acp';
  acp?: AcpSettings;
}

/** Explicit ACP must be installed; AUTO only prefers ACP when its command resolves and otherwise keeps the CLI.
 * `executable` is supplied by node-side callers (graph validation, engine) so this module stays renderer-safe. */
function resolveExecution(def: ProviderDef, acp: AcpSettings | undefined, executable: ((command: string) => AcpExecutableResult) | undefined): 'cli' | 'acp' {
  const execution = def.execution ?? 'cli';
  if (execution === 'cli') return 'cli';
  const checked = acp && executable ? executable(acp.command) : undefined;
  if (execution === 'auto') return checked?.path ? 'acp' : 'cli';
  if (!acp) throw new Error(`Provider "${def.name}" is set to ACP but has no ACP command configured. Set one in Preferences → Providers or switch it back to CLI.`);
  if (executable && !checked?.path) {
    throw new Error(`${checked?.error ?? `ACP executable not found: ${acp.command}`}. Set the ACP command in Preferences → Providers, or switch this provider back to CLI.`);
  }
  return 'acp';
}
type AgentConfig = Resolved;

export interface Invocation {
  cmd: string;
  args: string[];
  stdin?: string;
}

/** Parsed info from one stdout line. `text` streams to the UI, `final` is the agent's answer, `usage` is token accounting. */
export interface Parsed {
  text?: string;
  final?: string;
  usage?: TokenUsage;
  sessionId?: string; // the provider conversation this process ran in, when the CLI names it
}

export interface Adapter {
  defaultCommand: string;
  build: (c: AgentConfig, prompt: string) => Invocation;
  parseLine: (line: string) => Parsed;
}

const json = (line: string): any => {
  if (!line.startsWith('{')) return undefined;
  try { return JSON.parse(line); } catch { return undefined; }
};

const tokenCount = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const costField = (value: unknown): Pick<TokenUsage, 'costUsd'> =>
  typeof value === 'number' && Number.isFinite(value) ? { costUsd: value } : {};

const textBlocks = (content: unknown): string =>
  Array.isArray(content) ? content.filter((b) => b?.type === 'text').map((b) => b.text).join('') : '';

const defaultsFor = (kind: AdapterKind) => BUILTIN_PROVIDERS.find(p => p.kind === kind);
const templateFor = (c: AgentConfig) => c.def.invocation ?? defaultsFor(c.kind)?.invocation;

// CreateProcessW rejects a command line over 32,767 UTF-16 units before the CLI starts (Node reports
// ENAMETOOLONG). The estimate below is deliberately generous: every argument may need quotes and its
// backslashes doubled. Leave headroom for the executable path and quoting.
const WINDOWS_COMMAND_LINE_LIMIT = 32_000;
const STDIN_PROMPT_KINDS: ReadonlySet<AdapterKind> = new Set(['claude', 'codex', 'pi', 'omp', 'opencode']);

function windowsCommandLineLength(cmd: string, args: string[]): number {
  return args.reduce((length, arg) => length + arg.length * 2 + 3, cmd.length + 1);
}

/** Windows-only: return argv without the prompt argument when the prompt can ride stdin instead.
 * Only providers whose CLI reads a piped prompt when no prompt argument is given qualify.
 * Hermes and Freehand are the exceptions: they need their prompt flag, so swap `-q <prompt>` for
 * `--query-file -` and `-p <prompt>` for `-p -` (both read the task from stdin there) and let the
 * prompt ride stdin. */
function moveOversizedPromptToStdin(kind: AdapterKind, cmd: string, args: string[], prompt: string): string[] | undefined {
  const isWindows = process.platform === 'win32';
  const commandLineTooLong = windowsCommandLineLength(cmd, args) > WINDOWS_COMMAND_LINE_LIMIT;
  if (!isWindows || !prompt || !commandLineTooLong) return undefined;
  const index = args.lastIndexOf(prompt);
  if (index < 0) return undefined;
  if (kind === 'hermes') {
    if (args[index - 1] !== '-q') return undefined;
    return [...args.slice(0, index - 1), '--query-file', '-', ...args.slice(index + 1)];
  }
  if (kind === 'freehand') {
    if (args[index - 1] !== '-p') return undefined;
    return [...args.slice(0, index - 1), '-p', '-', ...args.slice(index + 1)];
  }
  if (!STDIN_PROMPT_KINDS.has(kind)) return undefined;
  return [...args.slice(0, index), ...args.slice(index + 1)];
}

/** Every template entry that can carry a placeholder, including custom CLI args. */
function templateArgs(c: AgentConfig): string[] {
  const template = templateFor(c);
  return [...(template?.args ?? []).flatMap(part => typeof part === 'string' ? [part] : part.args), ...c.args];
}

/** True when the invocation template can carry a provider conversation (`{{sessionId}}`). */
export const usesSessions = (c: AgentConfig): boolean => templateArgs(c).some(arg => arg.includes('{{sessionId}}'));

/** Templates produce argv directly: substituted values never pass through a shell or another substitution. */
function buildInvocation(c: AgentConfig, prompt: string): Invocation {
  const template = templateFor(c);
  if (!template) throw new Error(`Provider "${c.def.name}" needs an invocation template`);
  const values = { prompt, model: c.model ?? '', effort: c.effort ?? '', permissionMode: c.permissionMode ?? '', sessionId: c.session?.id ?? '' };
  const conditions = {
    ...values,
    hooksDisabled: !c.def.useHooks,
    skillsDisabled: !c.def.useCliSkills,
    session: !!c.session,
    sessionStart: !!c.session && !c.session.resume,
    sessionResume: !!c.session && c.session.resume,
    sessionOff: !c.session,
  };
  let usesPrompt = false;
  const substitute = (arg: string) => arg.replace(/\{\{(prompt|model|effort|permissionMode|sessionId)\}\}/g, (_, key: keyof typeof values) => {
    if (key === 'prompt') usesPrompt = true;
    return values[key];
  });
  const fragments = template.args.flatMap(part => typeof part === 'string' ? [part] : conditions[part.when] ? part.args : []);
  // Custom CLI args are themselves a template; built-in extra args stay literal.
  const entries = fragments.flatMap(arg => arg === '{{args}}'
    ? c.args.map(value => ({ arg: value, template: c.kind === 'custom' }))
    : [{ arg, template: true }]);
  const args = entries.map((entry) => entry.template ? substitute(entry.arg) : entry.arg);
  if (c.kind === 'pi' && (c.permissionMode === 'plan' || c.permissionMode === 'read-only')) {
    if (args.some(a=>a!==prompt && /^(?:--tools|-t)(?:=|$)/.test(a)))
      throw Error('Remove the conflicting Pi tool list before running a read-only step.');
    args.unshift('--tools','read,grep,find,ls');
  }
  const stdinArgs = usesPrompt ? moveOversizedPromptToStdin(c.kind, c.command, args, prompt) : undefined;
  if (stdinArgs) return { cmd: c.command, args: stdinArgs, stdin: prompt };
  return { cmd: c.command, args, ...(usesPrompt ? {} : { stdin: prompt }) };
}

const CLAUDE_TOOL_FLAGS = ['--allowedTools', '--allowed-tools', '--disallowedTools', '--disallowed-tools'];
export const CODEX_SANDBOXES = BUILTIN_PROVIDERS.find(p => p.id === 'codex')?.permissions ?? [];
export type CodexSandbox = (typeof CODEX_SANDBOXES)[number];

/** User-requested conversion: discard Claude tool lists and choose an explicit Codex sandbox. */
export function repairCodexSettings<T extends { args: string[]; permissionMode?: string }>(config: T, sandbox: CodexSandbox): Omit<T, 'args' | 'permissionMode'> & { args: string[]; permissionMode: CodexSandbox } {
  const args: string[] = [];
  for (let i = 0; i < config.args.length; i++) {
    const arg = config.args[i];
    if (arg === '--') { args.push(...config.args.slice(i)); break; }
    if (CLAUDE_TOOL_FLAGS.includes(arg.split('=')[0])) {
      while (i + 1 < config.args.length && !config.args[i + 1].startsWith('-')) i++;
    } else args.push(arg);
  }
  return { ...config, args, permissionMode: sandbox };
}

// Invocation flags and defaults live in data/providers.json; output parsing stays specific to each protocol.
// Hermes stream-json: init may carry an empty pre-binding session id, text deltas stream the answer, and the
// terminal result carries the bound conversation id (the only place a fresh run names its session) plus tokens.
const hermesOutput = (line: string): Parsed => {
  const e = json(line);
  if (e?.type === 'system' && e.subtype === 'init' && typeof e.session_id === 'string' && e.session_id) return { sessionId: e.session_id };
  if (e?.type === 'text' && typeof e.text === 'string') return { text: e.text };
  if (e?.type === 'result') return {
    ...(typeof e.text === 'string' && e.text ? { final: e.text } : {}),
    ...(typeof e.session_id === 'string' && e.session_id ? { sessionId: e.session_id } : {}),
    // No cost field in the protocol; tokens are the run's total.
    ...(e.tokens ? { usage: {
      input: tokenCount(e.tokens.input),
      output: tokenCount(e.tokens.output),
      cacheRead: tokenCount(e.tokens.cache_read),
      cacheWrite: tokenCount(e.tokens.cache_write),
    } } : {}),
  };
  return {};
};
// OMP streams the same JSON events as Pi (omp is built on pi): one parser serves both.
const piOutput = (line: string): Parsed => {
  const e = json(line);
  if (e?.type === 'session' && typeof e.id === 'string') return { sessionId: e.id };
  if (e?.type === 'message_end' && e.message) {
    const text = e.message.role === 'assistant' ? textBlocks(e.message.content) : '';
    const usage = e.message.usage ? {
      input: tokenCount(e.message.usage.input),
      output: tokenCount(e.message.usage.output),
      cacheRead: tokenCount(e.message.usage.cacheRead),
      cacheWrite: tokenCount(e.message.usage.cacheWrite),
      ...costField(e.message.usage.cost?.total),
    } : undefined;
    if (text || usage) return { ...(text ? { text, final: text } : {}), ...(usage ? { usage } : {}) };
  }
  return {};
};
// OpenCode's JSON stream carries the session id on every event, assistant text as completed `text` parts,
// and one cumulative usage record per step (`step_finish`). The last text part is the final answer.
const opencodeOutput = (line: string): Parsed => {
  const e = json(line);
  if (!e) return {};
  const sessionId = typeof e.sessionID === 'string' && e.sessionID ? e.sessionID : undefined;
  const parsed: Parsed = sessionId ? { sessionId } : {};
  if (e.type === 'text' && typeof e.part?.text === 'string' && e.part.text) {
    parsed.text = e.part.text;
    parsed.final = e.part.text;
  } else if (e.type === 'step_finish' && e.part?.tokens) {
    parsed.usage = {
      input: tokenCount(e.part.tokens.input),
      output: tokenCount(e.part.tokens.output) + tokenCount(e.part.tokens.reasoning),
      cacheRead: tokenCount(e.part.tokens.cache?.read),
      cacheWrite: tokenCount(e.part.tokens.cache?.write),
      ...costField(e.part.cost),
    };
  }
  return parsed;
};
// Freehand headless JSON (`-p --json`, schema 1): the session event names the conversation, text and reasoning
// stream as deltas, and the terminal result carries the summary plus the run's token and cost totals.
const freehandOutput = (line: string): Parsed => {
  const e = json(line);
  if (e?.type === 'session' && typeof e.id === 'string') return { sessionId: e.id };
  if (e?.type === 'text' && typeof e.delta === 'string') return { text: e.delta };
  if (e?.type === 'result') return {
    ...(typeof e.summary === 'string' && e.summary ? { final: e.summary } : {}),
    ...(e.usage ? { usage: {
      input: tokenCount(e.usage.input_tokens),
      output: tokenCount(e.usage.output_tokens),
      cacheRead: tokenCount(e.usage.cached_tokens),
      cacheWrite: tokenCount(e.usage.cache_write_tokens),
      ...costField(e.usage.cost_usd),
    } } : {}),
  };
  return {};
};
export const adapters: Record<AdapterKind, Adapter> = {
  claude: {
    defaultCommand: defaultsFor('claude')?.command ?? '',
    build: buildInvocation,
    parseLine: (line) => {
      const e = json(line);
      if (e?.type === 'system' && e.subtype === 'init' && typeof e.session_id === 'string') return { sessionId: e.session_id };
      if (e?.type === 'assistant') return { text: textBlocks(e.message?.content) || undefined };
      if (e?.type === 'result') return {
        ...(typeof e.result === 'string' ? { final: e.result } : {}),
        // The result event carries the run's running total; assistant events repeat per-turn counts.
        ...(e.usage ? { usage: {
          input: tokenCount(e.usage.input_tokens),
          output: tokenCount(e.usage.output_tokens),
          cacheRead: tokenCount(e.usage.cache_read_input_tokens),
          cacheWrite: tokenCount(e.usage.cache_creation_input_tokens),
          ...costField(e.total_cost_usd),
        } } : {}),
      };
      return {};
    },
  },
  codex: {
    defaultCommand: defaultsFor('codex')?.command ?? '',
    build: buildInvocation,
    parseLine: (line) => {
      const e = json(line);
      if (e?.type === 'thread.started' && typeof e.thread_id === 'string') return { sessionId: e.thread_id };
      if (e?.type === 'item.completed' && e.item?.type === 'agent_message') return { text: e.item.text, final: e.item.text };
      // One event per turn; the engine sums turns into the node's total.
      if (e?.type === 'turn.completed' && e.usage) return { usage: {
        input: tokenCount(e.usage.input_tokens),
        output: tokenCount(e.usage.output_tokens),
        cacheRead: tokenCount(e.usage.cached_input_tokens),
        cacheWrite: 0,
      } };
      return {};
    },
  },
  pi: {
    defaultCommand: defaultsFor('pi')?.command ?? '',
    build: buildInvocation,
    parseLine: piOutput,
  },
  omp: {
    defaultCommand: defaultsFor('omp')?.command ?? '',
    build: buildInvocation,
    parseLine: piOutput,
  },
  hermes: {
    defaultCommand: defaultsFor('hermes')?.command ?? '',
    build: buildInvocation,
    parseLine: hermesOutput,
  },
  opencode: {
    defaultCommand: defaultsFor('opencode')?.command ?? '',
    build: buildInvocation,
    parseLine: opencodeOutput,
  },
  freehand: {
    defaultCommand: defaultsFor('freehand')?.command ?? '',
    build: buildInvocation,
    parseLine: freehandOutput,
  },
  custom: {
    defaultCommand: defaultsFor('custom')?.command ?? '',
    build: buildInvocation,
    parseLine: (line) => ({ text: line }), // final = whole stdout, see engine
  },
};

/** The default agents inherit when neither they nor Start name one: the first enabled provider, in catalog or user-saved order.
 * None when every provider is disabled — an explicit choice that was later disabled still reports itself as disabled. */
export const firstEnabledProvider = (providers: ProviderDef[]) => providers.find((p) => p.enabled !== false)?.id;

/** Input: the list with `id` already disabled. If `id` was the first enabled
 * provider (no enabled provider precedes it), return a new list with that
 * entry moved immediately after the last enabled provider of the remainder
 * (end of list when none remain). Otherwise return the input unchanged. */
export function demoteDisabledProvider(providers: ProviderDef[], id: string): ProviderDef[] {
  const index = providers.findIndex((p) => p.id === id);
  if (index === -1 || providers.slice(0, index).some((p) => p.enabled !== false)) return providers;
  const rest = providers.filter((p) => p.id !== id);
  const target = rest.map((p) => p.enabled !== false).lastIndexOf(true) + 1 || rest.length;
  return [...rest.slice(0, target), providers[index], ...rest.slice(target)];
}

/** Move `id` to the indicated absolute index in the pre-removal list (the drop mapping in ProviderList reports the
 * insertion slot relative to the rows as shown, dragged item included). The index is adjusted for the removal:
 * slots after the dragged row shift down by one in the post-removal list. Out-of-range indexes clamp to the list
 * bounds; unknown ids return the input unchanged. The input list is never mutated. */
export function moveProvider(providers: ProviderDef[], id: string, toIndex: number): ProviderDef[] {
  const from = providers.findIndex((p) => p.id === id);
  if (from === -1) return providers;
  const to = Math.max(0, Math.min(toIndex, providers.length));
  const next = [...providers];
  const [item] = next.splice(from, 1);
  next.splice(to > from ? to - 1 : to, 0, item);
  return next;
}

/**
 * Model precedence, highest first: the node's own choice, the provider's first model, the provider's legacy default.
 * Nothing anywhere means the CLI's own default.
 */
export const pickModel = (c: { model?: string }, def: ProviderDef): string | undefined =>
  c.model || def.models?.[0] || (def as { defaultModel?: string }).defaultModel;

/** Effort precedence: the node's level; a provider has no default level, so empty leaves the CLI's choice. */
export const pickEffort = (c: { effort?: string }): string | undefined => c.effort || undefined;

/** Permission-mode precedence: the node's mode, else the provider's default, else the CLI's choice. */
export const pickPermissionMode = (c: { permissionMode?: string }, def: ProviderDef): string | undefined =>
  c.permissionMode || def.defaultPermissionMode;

/** Merge a node's agent config with its provider. Throws for unknown or missing providers.
 * `acpCheck` is optional so the renderer can resolve display fields without filesystem access. */
export function resolveProvider(c: AgentNode['config'], providers: ProviderDef[], startChoice?: string, acpCheck?: (command: string) => AcpExecutableResult): Resolved {
  const id = c.provider || startChoice || firstEnabledProvider(providers);
  if (!id) throw new Error('no provider available (add or enable one in Preferences → Providers)');
  const def = providers.find((p) => p.id === id);
  if (!def) throw new Error(`unknown provider "${id}" (add it under Providers)`);
  if (def.enabled === false) throw new Error(`provider "${def.name}" is disabled (enable it in Preferences → Providers or choose another provider)`);
  const acp = acpSettingsFor(def);
  const execution = resolveExecution(def, acp, acpCheck);
  const resolved: Resolved = {
    def,
    kind: def.kind,
    command: c.command || def.command || adapters[def.kind].defaultCommand,
    model: pickModel(c, def),
    effort: pickEffort(c),
    permissionMode: pickPermissionMode(c, def),
    args: def.kind === 'custom' ? (c.args.length ? c.args : def.args) : [...def.args, ...c.args],
    env: def.env,
    execution,
    ...(execution === 'acp' && acp ? { acp } : {}),
  };
  if (resolved.kind === 'codex') {
    const issues: string[] = [];
    for (const [source, args] of [['the node inspector', c.args], ['Preferences → Providers', def.args]] as const) {
      const foreign = [...new Set(args.map((arg) => arg.split('=')[0]).filter((flag) => CLAUDE_TOOL_FLAGS.includes(flag)))];
      if (foreign.length) issues.push(`${foreign.join(', ')} ${foreign.length === 1 ? 'is a Claude Code option' : 'are Claude Code options'}, unsupported by Codex. Use Repair for Codex in ${source}, or select Claude Code.`);
    }
    if (resolved.permissionMode && !CODEX_SANDBOXES.some((mode) => mode === resolved.permissionMode)) {
      const source = c.permissionMode ? 'the node inspector' : 'Preferences → Providers';
      issues.push(`Sandbox "${resolved.permissionMode}" is unsupported by Codex. Use Repair for Codex in ${source} to choose read-only, workspace-write, or danger-full-access.`);
    }
    if (issues.length) throw new Error(issues.join(' '));
  }
  return resolved;
}
