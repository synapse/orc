import { z } from 'zod';
import providerDefinitions from './data/providers.json' with { type: 'json' };

// Workflow documents are untrusted input (imported files, IPC payloads): everything goes through these schemas.

const id = z.string().regex(/^[\w-]+$/, 'ids may only contain letters, digits, _ and -');
const position = z.object({ x: z.number(), y: z.number() });
const timeoutMs = z.number().int().positive().optional();
const retries = z.number().int().min(0).max(5).default(0);
/** On failure, leave through the "error" exit instead of stopping the run. */
const errorExit = z.boolean().optional();

/** Adapter types the engine knows how to drive. A provider is a named, configured instance of one. */
export const AdapterKinds = ['claude', 'codex', 'pi', 'omp', 'hermes', 'opencode', 'freehand', 'custom'] as const;
export type AdapterKind = (typeof AdapterKinds)[number];

/**
 * Provider settings live outside workflow documents (app data / --providers file).
 * Node values override provider defaults; `args` are prepended to node args (custom: used when the node has none).
 */
/** Reasoning/thinking levels each CLI accepts (checked against claude --help, codex debug models, pi --help). */
export const DEFAULT_EFFORTS = Object.fromEntries(AdapterKinds.map(kind => [kind, providerDefinitions.find(p => p.kind === kind)?.efforts ?? []])) as Record<AdapterKind, string[]>;

/** Ordered argv fragments. Conditional groups are omitted when their setting is empty/disabled. */
const ProviderInvocation = z.object({
  args: z.array(z.union([z.string(), z.object({
    when: z.enum(['model', 'effort', 'permissionMode', 'hooksDisabled', 'skillsDisabled', 'session', 'sessionStart', 'sessionResume', 'sessionOff']),
    args: z.array(z.string()),
  }).strict()])),
}).strict();

/** Prefer the explicit model list; fall back to the legacy defaultModel, else empty. */
function normalizeModels(models: string[], defaultModel: string | undefined): string[] {
  const list = models.length ? models : defaultModel ? [defaultModel] : [];
  return list.map((m) => m.trim()).filter(Boolean);
}

/** Agent Client Protocol (ACP) connection settings for one provider. Optional: absent = CLI only. */
export const AcpConfig = z.object({
  command: z.string().trim().min(1),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  // Workflow runs are non-interactive. Reject is the safe default; allow is an explicit opt-in that avoids
  // every tool call failing on a permission prompt (ACP agents request permission before acting).
  permission: z.enum(['reject', 'allow']).default('reject'),
}).strict();

export const ProviderDef = z.object({
  id,
  name: z.string().min(1),
  homepage: z.string().trim().url().optional(), // built-ins: the provider's home page; custom CLIs have none
  icon: z.string().trim().min(1).optional(), // renderer icon name for the kind (lucide name in Icon.tsx)
  kind: z.enum(AdapterKinds),
  command: z.string().optional(), // executable path; default = kind's CLI name on PATH
  // How this provider's agent is driven. Absent (legacy and default) = the existing CLI integration.
  execution: z.enum(['cli', 'acp', 'auto']).optional(),
  acp: AcpConfig.optional(), // overrides the adapter's ACP defaults; absent = use the catalog command for the kind
  models: z.array(z.string()).default([]), // the first is the default; empty = the CLI's own default
  efforts: z.array(z.string()).optional(), // reasoning levels offered on nodes; default per kind
  permissions: z.array(z.string().trim().min(1)).optional(), // offered modes; omitted = kind's catalog defaults
  permissionLabel: z.string().trim().min(1).optional(),
  permissionLabels: z.record(z.string(), z.string()).optional(), // optional display labels keyed by mode
  defaultModel: z.string().optional(), // legacy: migrated into models[0]
  defaultPermissionMode: z.string().optional(),
  args: z.array(z.string()).default([]), // built-ins: extra args; custom: the CLI argument template ({{prompt}}, {{model}}, {{effort}})
  invocation: ProviderInvocation.optional(), // omitted = inherit the adapter kind's catalog template
  env: z.record(z.string(), z.string()).default({}), // non-secret config; keys belong in your shell environment
  enabled: z.boolean().optional(), // absent on legacy providers = enabled
  builtin: z.boolean().default(false),
  // Claude Code: run the user's own hooks/plugins (SessionStart etc.) inside workflow agents. Off by default:
  // personal hooks inject instructions into every node and a broken one can block startup.
  useHooks: z.boolean().optional(),
  useCliSkills: z.boolean().optional(), // opt in to skills automatically discovered by the CLI
}).transform(({ defaultModel, ...p }) => ({
  ...p,
  models: normalizeModels(p.models, defaultModel),
  efforts: (p.efforts ?? DEFAULT_EFFORTS[p.kind]).map((e) => e.trim()).filter(Boolean),
}));
export type ProviderDef = z.output<typeof ProviderDef>;

/** Editable source defaults; bad entries fail startup rather than disappearing. */
export function loadBuiltinProviders(input: unknown): ProviderDef[] {
  return z.array(ProviderDef).refine(list => new Set(list.map(p => p.id)).size === list.length, 'Provider IDs must be unique')
    .parse(input).map(p => ({ ...p, builtin: true }));
}
export const BUILTIN_PROVIDERS = loadBuiltinProviders(providerDefinitions);

/** Provider-specific choices, with catalog fallback for older saved and headless definitions. */
export function providerPermissions(provider: ProviderDef): { label: string; options: [string, string][] } {
  const defaults = BUILTIN_PROVIDERS.find(p => p.id === provider.kind && p.kind === provider.kind);
  const labels = provider.permissionLabels ?? defaults?.permissionLabels ?? {};
  return {
    label: provider.permissionLabel ?? defaults?.permissionLabel ?? 'Permission mode',
    options: (provider.permissions ?? defaults?.permissions ?? []).map(mode => [mode, labels[mode] ?? mode]),
  };
}


/** Fixed colour palette (keys, so light/dark themes can map them). */
export const NODE_COLORS = ['slate', 'blue', 'indigo', 'purple', 'pink', 'red', 'orange', 'yellow', 'green', 'teal', 'cyan', 'lime', 'emerald', 'fuchsia', 'rose', 'amber'] as const;
export type NodeColor = (typeof NODE_COLORS)[number];
const ui = z.object({ icon: z.string().max(16).optional(), color: z.enum(NODE_COLORS).optional() }).optional();

export const SkillDefinition = z.object({
  id, name: z.string().trim().min(1), description: z.string().default(''),
  instructions: z.string().refine(value => !!value.trim(), 'Skill instructions are required'),
  icon: z.string().min(1).max(32).default('book-open'), color: z.enum(NODE_COLORS).default('teal'),
  builtin: z.boolean().default(false),
});
export type SkillDefinition = z.infer<typeof SkillDefinition>;
export const SkillIdsList = z.array(id).refine(ids => new Set(ids).size === ids.length, 'Duplicate skill attachment');
export const SkillIds = SkillIdsList.default([]);

const base = { skillIds: SkillIds, resolvedSkills: z.array(SkillDefinition).optional(), id, name: z.string().default(''), description: z.string().optional(), position, ui };

export const StartNode = z.object({
  ...base,
  type: z.literal('start'),
  // `text` is the task, referenced as {{start}} and passed on to the next node as plain text — Start runs no AI.
  // `provider` is the workflow's default; agent/review nodes without their own use it. Model/permission settings
  // are legacy leftovers from when Start ran an agent; they are inert. `{{ask:Question}}` in the text is answered
  // when a run starts. `inputs` is the legacy multi-input form ({{inputs.X}}), kept for old files.
  config: z.object({
    text: z.string().default(''),
    provider: id.optional(), model: z.string().optional(), effort: z.string().optional(), permissionMode: z.string().optional(),
    command: z.string().optional(), args: z.array(z.string()).default([]), timeoutMs, retries,
    inputs: z.record(z.string(), z.string()).default({}),
    errorExit,
  })
    .default({ text: '', args: [], retries: 0, inputs: {} })
    .transform((c) => ({ ...c, text: c.text || c.inputs.task || '' })),
});

export const EndNode = z.object({ ...base, type: z.literal('end'), config: z.object({ showSummary: z.boolean().default(false) }).prefault({}) });

const agentConfig = z.object({
  provider: id.optional(), // ProviderDef id; empty = the Start node's provider
  prompt: z.string(),
  requireTaskItem: z.boolean().optional(),
  promptHints: z.string().optional(), // extra instructions merged after the prompt
  model: z.string().optional(),
  effort: z.string().optional(), // reasoning/thinking level; empty = CLI default
  permissionMode: z.string().optional(),
  timeoutMs,
  retries,
  command: z.string().optional(), // executable; required for custom, overrides PATH lookup for others
  args: z.array(z.string()).default([]), // custom: arg template ({{prompt}}); others: extra args
  // Review / Router / Best of N: the instruction that makes the reply parseable. Defaults live in data/nodes.json.
  routingPrompt: z.string().optional(),
  output: z.string().optional(), // Output template: {{output}} is the agent's reply; empty = pass the reply unchanged
  // Loop rounds of this node continue one provider conversation instead of starting a fresh CLI session.
  reuseSession: z.boolean().optional(),
  // Opt in to within-agent parallelism: the prompt gains a fan-out block that names the failure modes to avoid.
  fanOut: z.boolean().optional(),
  // Named outputs this node publishes: port name → template ({{output}} is the node's text; empty = its text).
  // A wire labelled with a port name hands that value to {{in.<port>}} at its target.
  outputPorts: z.record(z.string().regex(/^[\w-]+$/, 'port names may only contain letters, digits, _ and -'), z.string()).optional(),
  // Sent instead of the prompt + attached skills on resumed rounds. Empty = send the full prompt again (the session
  // still keeps the project context the agent loaded).
  resumePrompt: z.string().optional(),
  // Rounds in one provider session before the node starts a fresh one. Bounds transcript growth. Default 5.
  maxSessionRounds: z.number().int().min(2).max(20).optional(),
  // Loop re-runs in a named mode: input port (or "revise") → directive. The round carries "## Mode: <key>" and the
  // directive, so one planner serves both the first plan and the revise pass.
  modeDirectives: z.record(z.string().regex(/^[\w-]+$/, 'mode names may only contain letters, digits, _ and -'), z.string()).optional(),
  errorExit,
});

export const AgentNode = z.object({ ...base, type: z.literal('agent'), config: agentConfig });

/** One independent reviewer: its own focus, and optionally its own model and effort. */
const ReviewRole = z.object({
  key: id,
  label: z.string().default(''), // shown with its findings; empty = the key
  focus: z.string().default(''), // what this reviewer looks for, injected as "## Your role: <label>"
  model: z.string().optional(),
  effort: z.string().optional(),
});
export const ReviewRoles = z.array(ReviewRole).min(1).max(6).refine((roles) => new Set(roles.map((r) => r.key)).size === roles.length, 'Role keys must be unique');

/** An agent whose answer ends in a JSON issue list (or VERDICT: GOOD|BAD); exits through the matching handle.
 * With `roles`, one independent reviewer runs per role and their findings merge into one verdict. */
export const ReviewNode = z.object({ ...base, type: z.literal('review'), config: agentConfig.extend({ roles: ReviewRoles.optional() }) });

const execConfig = {
  args: z.array(z.string()).default([]),
  // Named values this script prints as NAME=value on its own line: {{nodes.<id>.outputs.NAME}}, or a wire's port label.
  outputs: z.array(z.string().regex(/^[\w-]+$/, 'output names may only contain letters, digits, _ and -'))
    .refine((names) => new Set(names).size === names.length, 'Output names must be unique').optional(),
  env: z.record(z.string(), z.string()).default({}),
  inheritEnv: z.boolean().default(true),
  // true: a non-zero exit takes the "fail" exit instead of failing the run (timeouts and spawn errors still fail).
  branch: z.boolean().default(false),
  timeoutMs,
  retries,
  errorExit,
};

export const ScriptNode = z.object({ ...base, type: z.literal('script'), config: z.object({ command: z.string(), ...execConfig }) });

/** Inline code, written to a temp file and run by the language's interpreter. Not templated: inputs arrive as ORC_* env vars and stdin. */
export const CodeLanguages = ['python', 'bash', 'node'] as const;
export const CodeNode = z.object({
  ...base,
  type: z.literal('code'),
  config: z.object({ language: z.enum(CodeLanguages), code: z.string(), command: z.string().optional(), ...execConfig }),
});

/** An agent that picks one of its named routes ("ROUTE: <name>") and exits through it. */
const routeName = z.string().regex(/^[\w-]+$/, 'route names may only contain letters, digits, _ and -');
export const RouterNode = z.object({
  ...base,
  type: z.literal('router'),
  config: agentConfig.extend({ routes: z.array(routeName).min(2).max(8).refine((r) => new Set(r).size === r.length, 'Route names must be unique').refine((r) => !r.includes('error'), '"error" is reserved for the error exit') }),
});

/** No agent: tests a rendered value against a pattern and exits "true" or "false". */
export const ConditionNode = z.object({
  ...base,
  type: z.literal('condition'),
  config: z.object({
    value: z.string().default('{{input}}'),
    pattern: z.string(),
    match: z.enum(['contains', 'equals', 'regex']).default('contains'),
    ignoreCase: z.boolean().default(true),
    errorExit,
  }),
});

/** Deterministic text transform: masks each rule's pattern in a rendered value (regex or literal). No agent. */
export const RedactNode = z.object({
  ...base,
  type: z.literal('redact'),
  config: z.object({
    value: z.string().default('{{input}}'), // the text to transform
    rules: z.array(z.object({
      pattern: z.string().min(1), // regex source, or fixed text when mode is "literal"
      mode: z.enum(['regex', 'literal']).default('regex'),
      replacement: z.string().default('[redacted]'),
    }).strict()).min(1).max(20),
    errorExit,
  }),
});

/** Checks that a rendered value parses as JSON (optionally with the required dot-path keys); exits valid/invalid. No agent. */
export const ValidateNode = z.object({
  ...base,
  type: z.literal('validate'),
  config: z.object({
    value: z.string().default('{{input}}'), // the JSON-ish text under test
    requireKeys: z.array(z.string().regex(/^[\w.-]+$/, 'keys may only contain letters, digits, _, - and .')).max(20).default([]), // dot-path keys that must exist
    errorExit,
  }).prefault({}),
});

/** Compares two rendered values; exits match/mismatch and publishes a line diff on mismatch. No agent. */
export const CompareNode = z.object({
  ...base,
  type: z.literal('compare'),
  config: z.object({
    left: z.string().default('{{input}}'), // the value under test
    right: z.string().default(''), // the expected value
    mode: z.enum(['exact', 'contains', 'regex']).default('exact'),
    ignoreCase: z.boolean().default(false),
    trim: z.boolean().default(true),
    errorExit,
  }).prefault({}),
});

/** A checklist gate: evaluates a named list of checks against a rendered value; exits pass/fail. No agent. */
export const AssertNode = z.object({
  ...base,
  type: z.literal('assert'),
  config: z.object({
    value: z.string().default('{{input}}'),
    ignoreCase: z.boolean().default(true),
    checks: z.array(z.object({
      name: z.string().trim().min(1).max(80),
      pattern: z.string().min(1), // regex source, or fixed text when match is "contains"
      match: z.enum(['regex', 'contains']).default('regex'),
    }).strict()).min(1).max(20),
    errorExit,
  }),
});

/** Bounded, read-only file discovery: lists files matching a glob (relative to the workflow's cwd) for For each. No agent. */
export const DiscoverNode = z.object({
  ...base,
  type: z.literal('discover'),
  config: z.object({
    pattern: z.string().trim().min(1).max(200), // relative glob, e.g. "src/**/*.ts"
    maxFiles: z.number().int().min(1).max(500).default(100),
    checksum: z.boolean().default(true), // publish a sha256 of each file next to the list
    errorExit,
  }),
});

/**
 * Workflow-level quality gate: validates the run's actual evidence — required nodes, artifacts, structured outputs,
 * critique issues, refinement iterations, QA — before the workflow may finish. Exits "approved" / "needs-refinement";
 * BLOCKED/FAILED are reported as a failed node with a full evidence report. No agent runs here.
 */
export const GateArtifactConfig = z.object({
  path: z.string().trim().min(1).max(300), // relative path (never absolute, never contains "..")
  label: z.string().trim().max(80).optional(),
}).strict();
export const GateOutputCheckConfig = z.object({
  nodeId: id,
  kind: z.enum(['review', 'refinement-report', 'json']),
}).strict();
const GateScreenshotsConfig = z.object({
  desktop: z.string().trim().max(300).optional(),
  mobile: z.string().trim().max(300).optional(),
  tablet: z.string().trim().max(300).optional(),
}).strict();
export const QualityGateNode = z.object({
  ...base,
  type: z.literal('quality-gate'),
  config: z.object({
    validationLevel: z.enum(['basic', 'standard', 'strict']).default('standard'),
    requiredNodes: z.array(id).max(20).default([]),
    requireArtifacts: z.array(GateArtifactConfig).max(20).default([]),
    requireOutputs: z.array(GateOutputCheckConfig).max(20).default([]),
    critiqueNode: id.optional(),
    secondCritiqueNode: id.optional(),
    refinerNode: id.optional(),
    accessibilityNode: id.optional(),
    qaNode: id.optional(),
    refinementLoopId: z.string().trim().max(80).optional(),
    maxRefinementIterations: z.number().int().min(0).max(50).default(2),
    blockOnSeverity: z.array(z.enum(['critical', 'major', 'minor', 'suggestion'])).max(4).optional(),
    blockMedium: z.boolean().default(false),
    screenshots: GateScreenshotsConfig.optional(),
    buildCommand: z.string().trim().max(300).optional(),
    reportName: z.string().trim().min(1).max(120).default('design-quality-gate-report.md'),
    errorExit,
  }).prefault({}),
});
export type QualityGateNode = z.infer<typeof QualityGateNode>;

export const QualityGateConfig = QualityGateNode.shape.config;

/** Splits its input into items; exits "each" once per item ({{item}}), then "done". The body loops back to it. */
export const ForEachNode = z.object({
  ...base,
  type: z.literal('foreach'),
  config: z.object({
    items: z.string().default('{{input}}'), // JSON array, or one item per non-empty line
    separator: z.string().optional(), // split on this instead (e.g. "---")
    maxItems: z.number().int().min(1).max(100).default(20),
    errorExit,
  }).prefault({}),
});

/**
 * Repeats its body branch up to maxCycles rounds; the body's last step connects back here. Round 1 passes its input
 * on, later rounds pass the previous round's result, and "done" carries the last result out. No agent runs here.
 */
export const LoopNode = z.object({
  ...base,
  type: z.literal('loop'),
  config: z.object({
    maxCycles: z.number().int().min(1).max(50).default(3),
    errorExit,
  }).prefault({}),
});

/** Passes its input on; the nodes it connects to directly run at the same time. */
export const ParallelNode = z.object({ ...base, type: z.literal('parallel'), config: z.object({ errorExit }).default({}) });
/** Passes its input on; the nodes it connects to directly run one after another. */
export const SerialNode = z.object({ ...base, type: z.literal('serial'), config: z.object({ errorExit }).default({}) });
/** Waits for every incoming branch and joins their outputs. */
export const MergeNode = z.object({ ...base, type: z.literal('merge'), config: z.object({ errorExit }).default({}) });

/** Runs the same prompt N times at once; a judge call picks the best answer. Meant for read-only work. */
export const VoteNode = z.object({ ...base, type: z.literal('vote'), config: agentConfig.extend({ count: z.number().int().min(2).max(5).default(3) }) });

/**
 * One answer the person must give: free text, a number, a checkbox, a choice, several choices, a slider, a date, a
 * file path, or a note (shown, never answered). `defaultFrom` prefills it from a template ({{input}},
 * {{nodes.<id>.output}}), so the person edits a value instead of retyping it. `showWhen` hides the field until another
 * answer matches its `equals` value.
 */
export const ApprovalField = z.object({
  key: id,
  label: z.string().default(''),
  type: z.enum(['string', 'number', 'boolean', 'enum', 'file', 'multiselect', 'slider', 'date', 'note']).default('string'),
  options: z.array(z.string().trim().min(1)).max(100).optional(), // enum and multiselect only
  min: z.number().optional(), // number and slider
  max: z.number().optional(),
  step: z.number().positive().optional(),
  required: z.boolean().default(false),
  defaultFrom: z.string().optional(),
  description: z.string().default(''),
  showWhen: z.object({ key: id, equals: z.union([z.string(), z.number(), z.boolean()]) }).optional(),
});
export const ApprovalForm = z.object({
  title: z.string().default(''),
  fields: z.array(ApprovalField).min(1).max(20).refine((fields) => new Set(fields.map((f) => f.key)).size === fields.length, 'Field keys must be unique')
    .refine((fields) => fields.every((f) => !['enum', 'multiselect'].includes(f.type) || !!f.options?.length), 'An enum or multiselect field needs options')
    .refine((fields) => fields.every((f) => f.type !== 'slider' || (f.min !== undefined && f.max !== undefined && f.min < f.max)), 'A slider needs min < max')
    .refine((fields) => fields.every((f) => !f.showWhen || (fields.some((other) => other.key === f.showWhen!.key) && f.showWhen.key !== f.key)), 'showWhen must name another field'),
});
export type ApprovalForm = z.infer<typeof ApprovalForm>;

/** Pauses the run until a person approves or rejects; exits "approve" / "reject". */
export const ApprovalNode = z.object({
  ...base,
  type: z.literal('approval'),
  config: z.object({ message: z.string().default('{{input}}'), form: ApprovalForm.optional(), errorExit }).prefault({}),
});
export type ApprovalNode = z.infer<typeof ApprovalNode>;

/** Plan gate: the person reviews the plan in rendered Markdown, edits it, and approves or rejects; exits "approve" / "reject". */
export const PlanNode = z.object({
  ...base,
  type: z.literal('plan'),
  config: z.object({ message: z.string().default('{{input}}'), errorExit }).prefault({}),
});
export type PlanNode = z.infer<typeof PlanNode>;

/** Runs another saved workflow; every run-input question in it is answered with `input` (a {{fileRead}} reads it as the Markdown/text file it names). */
export const SubworkflowNode = z.object({ ...base, type: z.literal('subworkflow'), config: z.object({ workflowId: z.string(), input: z.string().default('{{input}}'), errorExit }) });

/** No agent: renders a {{…}} template; the result is its output. */
export const TextNode = z.object({ ...base, type: z.literal('text'), config: z.object({ template: z.string().default('{{input}}'), errorExit }).prefault({}) });

/** Templated HTTP request: url/method/headers/body render as templates; publishes the response status and body. No agent. */
export const HttpNode = z.object({
  ...base,
  type: z.literal('http'),
  config: z.object({
    url: z.string().trim().min(1).max(500),
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
    headers: z.record(z.string(), z.string()).default({}), // values are templates; often auth secrets, so they are never recorded on the run
    body: z.string().default(''), // sent verbatim once rendered; empty = no body
    timeoutMs: z.number().int().positive().max(300_000).default(30_000),
    errorExit,
  }),
});

/** A Wait node carries exactly one timing: seconds, or a non-empty `until` timestamp. A blank
 *  `until` counts as absent — the node editor clears the field instead of storing "". */
const hasExactlyOneWaitTiming = (config: { seconds?: number; until?: string }) =>
  (config.seconds !== undefined) !== (config.until !== undefined && config.until !== '');

/** Cancellable delay: waits `seconds`, or until the `until` timestamp, then passes its input on. No agent. */
export const WaitNode = z.object({
  ...base,
  type: z.literal('wait'),
  config: z.object({
    seconds: z.number().positive().max(86_400).optional(),
    until: z.string().optional(), // ISO timestamp; the run waits until that moment (bounded to 24 h ahead)
    errorExit,
  }).refine(hasExactlyOneWaitTiming, 'a Wait node needs either seconds or an until timestamp'),
});

/** Bounded read of one cwd-relative file's contents, with Discover's path guards (relative, no "..", size cap). No agent. */
export const FileReadNode = z.object({
  ...base,
  type: z.literal('file-read'),
  config: z.object({
    path: z.string().trim().min(1).max(300),
    maxBytes: z.number().int().positive().max(10_485_760).default(1_048_576),
    errorExit,
  }),
});

/** Writes a rendered value to a cwd-relative path with the same traversal guards; publishes the written path and size. No agent. */
export const FileWriteNode = z.object({
  ...base,
  type: z.literal('file-write'),
  config: z.object({
    path: z.string().trim().min(1).max(300),
    value: z.string().default('{{input}}'),
    errorExit,
  }),
});

/** Read-only git facts about the project folder: status, diff --stat, recent log, or the current branch. No agent. */
export const GitNode = z.object({
  ...base,
  type: z.literal('git'),
  config: z.object({
    op: z.enum(['status', 'diff-stat', 'log', 'branch']).default('status'),
    count: z.number().int().min(1).max(100).default(10), // log only: how many commits
    errorExit,
  }),
});

/** Parses a JSON value and pulls dot-path keys out as named outputs ({{nodes.<id>.outputs.<name>}). No agent. */
export const JsonNode = z.object({
  ...base,
  type: z.literal('json'),
  config: z.object({
    value: z.string().default('{{input}}'),
    keys: z.array(z.object({
      name: z.string().regex(/^[\w-]+$/, 'output names may only contain letters, digits, _ and -'),
      path: z.string().regex(/^[\w.-]+$/, 'keys may only contain letters, digits, _, - and .'),
    }).strict()).min(1).max(20).refine((keys) => new Set(keys.map((k) => k.name)).size === keys.length, 'Output names must be unique')
      // "text" is the parsed value itself (the node's primary output); a key by that name would
      // silently clobber it and change what {{nodes.json.output}} renders downstream.
      .refine((keys) => !keys.some((k) => k.name === 'text'), 'The output name "text" is reserved for the parsed value itself'),
    errorExit,
  }),
});

/** Keeps or drops items of a list input by pattern — trims a Discover/For-each worklist before the fan-out. No agent. */
export const FilterNode = z.object({
  ...base,
  type: z.literal('filter'),
  config: z.object({
    items: z.string().default('{{input}}'), // JSON array, or one item per non-empty line
    separator: z.string().optional(), // split on this instead
    pattern: z.string().min(1).max(300),
    match: z.enum(['regex', 'contains']).default('contains'),
    mode: z.enum(['keep', 'drop']).default('keep'),
    ignoreCase: z.boolean().default(true),
    errorExit,
  }),
});

/** Deterministic replacement chain on a value — Redact's sibling: Redact masks, Replace transforms ($1/& groups work). No agent. */
export const ReplaceNode = z.object({
  ...base,
  type: z.literal('replace'),
  config: z.object({
    value: z.string().default('{{input}}'),
    rules: z.array(z.object({
      pattern: z.string().min(1).max(300), // regex source, or fixed text when mode is "literal"
      mode: z.enum(['regex', 'literal']).default('regex'),
      replacement: z.string().max(300).default(''),
    }).strict()).min(1).max(20),
    errorExit,
  }),
});

/** Sets a workflow run variable ({{vars.name}}) mid-run from a rendered value, e.g. a field parsed by the Json node. No agent. */
export const VariableNode = z.object({
  ...base,
  type: z.literal('variable'),
  config: z.object({
    name: z.string().regex(/^[A-Za-z_][\w-]*$/, 'variable names start with a letter or _ and may contain letters, digits, _ and -'),
    value: z.string().default('{{input}}'),
    errorExit,
  }),
});

/** Desktop notification and/or a webhook POST ({"text": …}, Slack-compatible). Passes its input on. */
export const NotifyNode = z.object({
  ...base,
  type: z.literal('notify'),
  config: z.object({
    title: z.string().default('Orc'),
    message: z.string().default('{{input}}'),
    desktop: z.boolean().default(true),
    webhook: z.string().optional(), // https URL, or $ENV_VAR holding it (keeps secrets out of workflow files)
    errorExit,
  }).prefault({}),
});

/** Node types that run an AI agent. Start only holds the task text — no AI, so skills and model settings don't apply to it. */
export const AGENT_TYPES = ['agent', 'review', 'router', 'vote'] as const;
export const isAgentType = (type: string) => (AGENT_TYPES as readonly string[]).includes(type);

/**
 * Older files wrapped a node's prompt with a separate prefix and suffix. Both fields are gone: the same text now lives
 * in the prompt itself. Folding it in before parsing keeps the words in documents and library entries that still carry
 * the old keys (the schemas drop unknown keys). Prefix comes first, suffix last, blank-line separated.
 */
export const foldPromptParts = (type: string, config: unknown): unknown => {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return config;
  const { promptPrefix, promptSuffix, ...rest } = config as Record<string, unknown>;
  const key = type === 'start' ? 'text' : isAgentType(type) ? 'prompt' : undefined;
  if (!key || (promptPrefix === undefined && promptSuffix === undefined)) return config;
  const parts = [promptPrefix, rest[key], promptSuffix];
  return { ...rest, [key]: parts.filter((part): part is string => typeof part === 'string' && !!part.trim()).join('\n\n') };
};

/** Fold a raw node before its config parses, while the removed prompt keys still exist. */
const foldNodePrompt = (node: unknown) => {
  if (!node || typeof node !== 'object' || !('config' in node)) return node;
  const { type, config } = node as { type?: unknown; config?: unknown };
  return { ...node, config: foldPromptParts(String(type ?? ''), config) };
};

export const WorkflowNode = z.preprocess(
  foldNodePrompt,
  z.discriminatedUnion('type', [StartNode, EndNode, AgentNode, ReviewNode, ScriptNode, CodeNode, RouterNode, ConditionNode, ForEachNode, LoopNode, ParallelNode, SerialNode, MergeNode, VoteNode, ApprovalNode, PlanNode, SubworkflowNode, TextNode, NotifyNode, RedactNode, ValidateNode, CompareNode, AssertNode, DiscoverNode, QualityGateNode, HttpNode, WaitNode, FileReadNode, FileWriteNode, GitNode, JsonNode, FilterNode, ReplaceNode, VariableNode]),
);

/** The exit a node with errorExit takes when it fails. */
export const ERROR_EXIT = 'error';

/** The exit a routing node takes when its loop runs out of rounds and the loop edge says onExhausted: 'exit'. */
export const EXHAUSTED_EXIT = 'exhausted';

/** Named exits of a branching node; undefined = one plain output. (The error exit is separate: see ERROR_EXIT.) */
export function exitsOf(node: { type: string; config?: any }): string[] | undefined {
  switch (node.type) {
    case 'review': return ['good', 'bad'];
    case 'router': return node.config?.routes ?? [];
    case 'condition': return ['true', 'false'];
    case 'foreach': return ['each', 'done'];
    case 'loop': return ['body', 'done'];
    case 'approval': case 'plan': return ['approve', 'reject'];
    case 'script': case 'code': return node.config?.branch ? ['pass', 'fail'] : undefined;
    case 'validate': return ['valid', 'invalid'];
    case 'compare': return ['match', 'mismatch'];
    case 'assert': return ['pass', 'fail'];
    case 'quality-gate': return ['approved', 'needs-refinement'];
    default: return undefined;
  }
}

/**
 * Routing nodes that can hand a run over when a loop's rounds run out. Approval only decides approve/reject, so it
 * has no exhausted exit (a reject loop that runs out fails the run instead of pretending a verdict). A Loop node
 * bounds its own rounds and leaves through "done", so it never exhausts a connection budget.
 */
export const canTakeExhaustedExit = (node: { type: string; config?: any }) => node.type !== 'approval' && node.type !== 'plan' && node.type !== 'loop' && !!exitsOf(node);

/**
 * A loop edge goes back to an earlier node (or the same node) from a branching exit. Taking it re-runs the target and
 * everything after it, at most maxCycles times; then onExhausted decides: fail the run, continue via the other exit, or
 * leave through the decision node's "exhausted" exit. Loops back into a For each are bounded by its items instead,
 * and into a Loop node by that node's own rounds.
 */
export const LoopConfig = z.object({
  maxCycles: z.number().int().min(1),
  onExhausted: z.enum(['fail', 'continue', 'exit']).default('fail'),
});
export const WorkflowEdge = z.object({
  id, source: id, target: id,
  sourceHandle: z.string().regex(/^[\w-]+$/).optional(),
  // The input port this wire fills at its target: {{in.<targetPort>}} reads the value it carried.
  targetPort: z.string().regex(/^[\w-]+$/).optional(),
  loop: LoopConfig.optional(),
});

export const Workflow = z.object({
  schemaVersion: z.literal(1), // ponytail: add a migrate(doc) step when v2 exists
  id,
  name: z.string().min(1),
  description: z.string().optional(),
  cwd: z.string().optional(), // project folder: every node runs here
  runInputs: z.record(z.string(), z.string()).optional(), // original ask answers in resolved run snapshots
  runInputKinds: z.record(z.string(), z.enum(['text', 'fileRead', 'filePath', 'singleChoice', 'multiChoice'])).optional(), // kind each runInputs answer was collected for, so refills refuse a kind swap under one title
  runVars: z.record(z.string(), z.string()).optional(), // named ask answers, referenced as {{vars.name}}
  skills: z.array(SkillDefinition).refine(skills => new Set(skills.map(s => s.id)).size === skills.length, "Skill IDs must be unique").default([]),
  nodes: z.array(WorkflowNode),
  edges: z.array(WorkflowEdge),
  settings: z.object({
    defaultTimeoutMs: z.number().int().positive().default(30 * 60_000),
    execution: z.object({
      isolate: z.boolean().optional(),
      reserveTokens: z.number().int().positive().optional(),
      strictBudget: z.boolean().optional(),
      checkTools: z.boolean().optional(),
      requireTests: z.boolean().optional(),
      requiredFiles: z.array(z.string().min(1)).optional(),
      verifyFiles: z.array(z.string().min(1)).optional(),
      requireChanges: z.boolean().optional(),
      verifyNodes: z.array(id).optional(),
      maxTokens: z.number().int().positive().optional(),
      maxUsd: z.number().positive().optional(),
      usdPerMillion: z.number().positive().optional(),
      contextChars: z.number().int().min(128).optional(),
      repeatLimit: z.number().int().min(2).optional(),
      lightModel: z.string().trim().min(1).optional(),
      shortTaskChars: z.number().int().positive().optional(),
      lightAgents: z.array(id).optional(),
      optionalAgents: z.array(id).optional(),
      handoffs: z.record(id, z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/)).min(1)).optional(),
    }).optional(),
    // Workflow-wide agent defaults. Legacy Start provider values remain readable for older imports.
    provider: id.optional(), model: z.string().optional(), effort: z.string().optional(),
  }).default({ defaultTimeoutMs: 30 * 60_000 }),
});

export type Workflow = z.infer<typeof Workflow>;
export type WorkflowNode = z.infer<typeof WorkflowNode>;
export type AgentNode = z.infer<typeof AgentNode>;
export type ReviewNode = z.infer<typeof ReviewNode>;
export type ScriptNode = z.infer<typeof ScriptNode>;
export type CodeNode = z.infer<typeof CodeNode>;
export type RouterNode = z.infer<typeof RouterNode>;
export type VoteNode = z.infer<typeof VoteNode>;
export type RedactNode = z.infer<typeof RedactNode>;
export type ValidateNode = z.infer<typeof ValidateNode>;
export type CompareNode = z.infer<typeof CompareNode>;
export type AssertNode = z.infer<typeof AssertNode>;
export type DiscoverNode = z.infer<typeof DiscoverNode>;
export type HttpNode = z.infer<typeof HttpNode>;
export type WaitNode = z.infer<typeof WaitNode>;
export type FileReadNode = z.infer<typeof FileReadNode>;
export type FileWriteNode = z.infer<typeof FileWriteNode>;
export type GitNode = z.infer<typeof GitNode>;
export type JsonNode = z.infer<typeof JsonNode>;
export type FilterNode = z.infer<typeof FilterNode>;
export type ReplaceNode = z.infer<typeof ReplaceNode>;
export type VariableNode = z.infer<typeof VariableNode>;
export type NodeType = WorkflowNode['type'];

export type RunStatus = 'running' | 'succeeded' | 'failed' | 'cancelled';
export type NodeStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped' | 'cancelled';

/** Token accounting reported by an agent CLI, or estimated when it reports none. */
export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costUsd?: number; // provider estimate, when the CLI reports one
  estimated?: boolean; // chars/4 fallback because no usage event arrived
}

export interface NodeRun {
  status: NodeStatus;
  attempt: number;
  inputs?: Record<string, unknown>; // resolved snapshot (prompt / command line)
  outputs?: Record<string, string>;
  ports?: Record<string, string>; // values this node read through {{in.<port>}} in this round
  exitCode?: number | null;
  usage?: TokenUsage; // tokens for this node run, summed across retries; absent for nodes that run no model
  providerUsage?: Record<string, TokenUsage>; // the same tokens attributed to each provider id, for the End summary
  pid?: number;
  sessionId?: string; // provider conversation this round ran in (agent nodes with session reuse)
  reusedFromRunId?: string;
  verifiedDigest?: string;
  bypassed?: boolean;
  promptVersion?: { id: string; text: string };
  variablesBefore?: Record<string, string>;
  error?: string;
  startedAt?: string;
  finishedAt?: string;
  exit?: string; // branching nodes: exit actually taken (differs from verdict when an exhausted loop continues)
  // Approval: dialog text, the payload sent on when it decides, and — with a form — its fields and prefilled answers.
  // kind: 'stopped' marks a node the human stopped (F1) — the UI offers "Start again"; absent = approval (backward compatible).
  waiting?: { message: string; text: string; kind?: 'approval' | 'stopped'; form?: { title: string; fields: ApprovalForm['fields']; values: Record<string, string> } };
  history?: Omit<NodeRun, 'history'>[]; // earlier loop iterations, oldest first
}

export interface RunRecord {
  id: string;
  workflowId: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  snapshot: Workflow;
  nodes: Record<string, NodeRun>;
  originalCwd?: string;
  checkpointDigest?: string | null;
  fileBaseline?: Record<string, string | null>;
  edgeCounts?: Record<string, number>; // times work passed along each connection
  retryOf?: { runId: string; nodeId: string };
  /** Set when a schedule (not the user pressing Run) started this run. */
  scheduledBy?: { automationId: string };
  loopState?: {
    feedback: Record<string, { from: string; text: string; cycle: number; port?: string }>;
    cycles: Record<string, number>;
    foreach?: Record<string, { items: string[]; index: number; results: string[]; finished?: boolean }>;
    // Provider conversations kept across loop rounds; `rounds` counts the rounds already run in one session.
    sessions?: Record<string, { id: string; rounds: number }>;
  };
}

/**
 * ACP progress normalized into what the live output can show. The protocol stays behind the ACP backend:
 * these are Orc's own shapes, not raw session/update payloads.
 */
export type AcpUpdate =
  | { kind: 'message'; role: 'assistant'; text: string; messageId?: string }
  | { kind: 'thought'; text: string; messageId?: string }
  | { kind: 'tool'; toolCallId: string; title: string; status?: string; toolKind?: string; content?: string }
  | { kind: 'plan'; entries: { content: string; status: string; priority?: string }[] }
  | { kind: 'notice'; severity: string; title: string; description?: string };

export type EventBody =
  | { type: 'run'; status: RunStatus; error?: string }
  | { type: 'node'; nodeId: string; status: NodeStatus; attempt: number; error?: string }
  | { type: 'stdout' | 'stderr' | 'text'; nodeId: string; text: string }
  | { type: 'acp'; nodeId: string; update: AcpUpdate }
  | { type: 'loop'; nodeId: string; target: string; cycle: number; maxCycles: number; exhausted?: boolean };

export type RunEvent = { runId: string; seq: number; ts: string } & EventBody;
