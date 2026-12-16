import path from 'node:path';
import { nodeSkills, runsAgent } from './skills.ts';
import { resolveProvider, usesSessions } from './adapters.ts';
import { acpExecutable } from './acp.ts';
import { BUILTIN_PROVIDERS, ERROR_EXIT, EXHAUSTED_EXIT, Workflow, canTakeExhaustedExit, exitsOf, isAgentType, type ProviderDef, type WorkflowNode } from './schema.ts';
import { FIELDS, restoreTemplateData, templateSlots } from './asks.ts';

/**
 * Every validation finding carries one of these numbered codes, so the banner, the CLI and the docs name the same issue
 * and message wording stops being a contract. `docs/validation.md` lists the same table.
 */
export const VALIDATION_CODES = {
  V1: 'the document is not a valid workflow',
  V2: 'duplicate node id',
  V3: 'duplicate edge id',
  V4: 'an edge points to a missing node',
  V5: 'the error exit is used but not enabled on the node',
  V6: 'an error exit cannot loop back',
  V7: 'the node has no exhausted exit',
  V8: 'the exhausted exit cannot loop back',
  V9: 'an edge leaving a branching node must use one of its exits',
  V10: 'the node has no such exit',
  V11: 'a looping exit cannot also lead elsewhere',
  V12: 'onExhausted: exit needs the exhausted exit connected',
  V13: 'a node cannot connect to itself',
  V14: 'need exactly one Start node',
  V15: 'need at least one End node',
  V16: 'unknown workflow default provider',
  V17: 'missing skill',
  V18: 'Start cannot have incoming edges',
  V19: 'End cannot have outgoing edges',
  V20: 'the node is a dead end',
  V21: 'the error exit is enabled but not connected',
  V22: 'the webhook must be an http(s) URL or $ENV_VAR',
  V23: 'the notify node sends nothing',
  V24: 'an exit is not connected',
  V25: 'the node needs a prompt',
  V26: 'the node needs an executable',
  V27: 'the provider cannot carry a session but the node reuses one',
  V28: 'a vote node cannot reuse one provider session',
  V29: 'the provider settings are rejected',
  V30: 'the script node needs a command',
  V31: 'the code node needs some code',
  V32: 'the condition node needs a pattern',
  V33: 'the regular expression is invalid',
  V34: 'the sub-workflow node needs a workflow',
  V35: 'a sub-workflow cannot run its own workflow',
  V36: 'the node is part of a cycle',
  V37: 'the node is not reachable from Start',
  V38: 'a loop must go back to an earlier node',
  V39: 'a loop must pass through a branching node',
  V40: 'the For each / Loop node never repeats',
  V41: 'Start has no input, so it cannot reference one',
  V42: 'a node reference must name an existing node',
  V43: '{{item}} / {{index}} need a For each upstream',
  V44: 'unknown variable reference',
  V45: 'unknown reference',
  V46: 'a wire is labelled with a port its source does not publish',
  V47: 'two wires carry the same port into one node',
  V48: 'a published port nothing reads',
  V49: '{{in.<port>}} has no wire carrying that port',
  V50: 'a mode directive cannot match an incoming loop',
  V51: 'a quality gate references an unknown node',
  V52: 'a quality gate artifact or screenshot path must be relative',
  V53: 'a quality gate references an unknown refinement loop',
  V54: 'a quality gate loop must originate at the gate',
  V55: 'a run-input tag spelled with the wrong case',
} as const;
export type ValidationCode = keyof typeof VALIDATION_CODES;

export interface Issue {
  code: ValidationCode;
  severity: 'error' | 'warning'; // warnings report a weak spot without blocking the run
  message: string;
  nodeId?: string;
  edgeId?: string;
}

const REF = /(?<!\$)\{\{\s*([\w.-]+)\s*\}\}/g;
/** A `{{word:` / `{{word[` prefix — catches run-input tags misspelled with the wrong case, which would
 *  otherwise slip past both REF and the run-input scan and reach a prompt literally. */
const RUN_INPUT_PREFIX = /(?<!\$)\{\{\s*([A-Za-z]+)\s*(?:\[|:)/g;
const RUN_INPUT_CANONICAL: Record<string, string> = { ask: 'ask', fileread: 'fileRead', filepath: 'filePath' };

/** Port names a node publishes ({{nodes.<id>.outputs.<port>}}, or the label on a wire into another node). */
export const outputPortsOf = (node: WorkflowNode): string[] => {
  if ('outputPorts' in node.config) return Object.keys(node.config.outputPorts ?? {});
  if ('outputs' in node.config) return node.config.outputs ?? [];
  return [];
};


/** Bare refs (no dots) that need no further check, plus agent-only config refs and the run-input tags. */
const KNOWN_BARE_REFS = new Set(['project.cwd', 'loop.feedback', 'loop.iteration', 'start', 'input', 'item', 'index', 'ask', 'fileRead', 'filePath']);
const AGENT_CONFIG_REFS = new Set(['prompt', 'model', 'effort', 'output']);

function isKnownReference(ref: string, nodeType: string): boolean {
  const head = ref.split('.')[0];
  if (head === 'nodes' || head === 'inputs' || head === 'vars' || head === 'in') return true;
  if (KNOWN_BARE_REFS.has(ref)) return true;
  return AGENT_CONFIG_REFS.has(ref) && isAgentType(nodeType);
}

/** Template references used by a node — every field FIELDS lists for its type, the same list run-input
 *  scanning and filling walk, so validation and filling can never drift apart. */
export function refsOf(node: WorkflowNode): string[] {
  const texts: string[] = [];
  for (const field of FIELDS[node.type] ?? []) {
    for (const slot of templateSlots(node.config as Record<string, unknown>, field)) texts.push(slot.get());
  }
  return texts.flatMap((t) => [...t.matchAll(REF)].map((m) => m[1]));
}

/** Replace {{path}} using a lookup; unknown paths throw so the node fails loudly instead of sending "undefined" to an agent.
 *  Answer text spliced in by fillAsks is brace-escaped (escapeTemplateData), so it is never re-scanned here; the
 *  guard is restored after substitution so the answer reaches the node as the literal data the user picked. */
export function render(text: string, lookup: (path: string) => string | undefined): string {
  // A wrong-case run-input tag reaching render() was never filled (fillAsks only recognises the canonical
  // spelling) and would otherwise pass through literally into a prompt or command; V55 rejects it at
  // validation time, and this keeps direct engine runs loud instead of silent. Escaped answer data cannot
  // match: the guard spaces sit between the braces, so the `{{` this regex needs is never adjacent there.
  for (const m of text.matchAll(RUN_INPUT_PREFIX)) {
    const canonical = RUN_INPUT_CANONICAL[m[1].toLowerCase()];
    if (canonical && m[1] !== canonical) throw new Error(`run-input tags are case-sensitive — use {{${canonical}…}}, not {{${m[1]}…}}`);
  }
  return restoreTemplateData(text.replace(REF, (_, path: string) => {
    const v = lookup(path);
    if (v === undefined) throw new Error(`unresolved reference {{${path}}}`);
    return v;
  }));
}

/** Prompt + hints, blank-line separated (empty parts dropped). */
export const fullPrompt = (c: { prompt: string; promptHints?: string }) =>
  [c.prompt, c.promptHints].filter((p) => p && p.trim()).join('\n\n');

/** The workflow default provider; legacy documents may still carry it on Start. */
export const startProvider = (doc: Workflow) => doc.settings.provider
  ?? (doc.nodes.find((n) => n.type === 'start')?.config as { provider?: string } | undefined)?.provider;

/**
 * Validate structure + config. Returns the execution order (topological, start first) when valid.
 * Forward edges form a DAG; back-edges are loop edges from a branching exit, which are checked separately.
 * Retries may scope execution checks; schema, connections, and references are always checked.
 */
export function validate(input: unknown, providers: ProviderDef[] = BUILTIN_PROVIDERS, executionNodes?: ReadonlySet<string>): { issues: Issue[]; order?: string[]; doc?: Workflow } {
  const parsed = Workflow.safeParse(input);
  if (!parsed.success) {
    return {
      issues: parsed.error.issues.map((i) => {
        const nodeIdx = i.path[0] === 'nodes' ? Number(i.path[1]) : -1;
        const nodeId = (input as any)?.nodes?.[nodeIdx]?.id;
        return { code: 'V1' as const, severity: 'error' as const, message: `${i.path.join('.')}: ${i.message}`, nodeId };
      }),
    };
  }
  const doc = parsed.data;
  const issues: Issue[] = [];
  const byId = new Map<string, WorkflowNode>();
  for (const n of doc.nodes) {
    if (byId.has(n.id)) issues.push({ code: 'V2', severity: 'error', nodeId: n.id, message: `duplicate node id "${n.id}"` });
    byId.set(n.id, n);
  }
  const edgeIds = new Set<string>();
  const out = new Map<string, string[]>(doc.nodes.map((n) => [n.id, []]));
  const inc = new Map<string, string[]>(doc.nodes.map((n) => [n.id, []]));
  const loops = doc.edges.filter((e) => e.loop);
  for (const e of doc.edges) {
    if (edgeIds.has(e.id)) issues.push({ code: 'V3', severity: 'error', edgeId: e.id, message: `duplicate edge id "${e.id}"` });
    edgeIds.add(e.id);
    if (!byId.has(e.source) || !byId.has(e.target)) {
      issues.push({ code: 'V4', severity: 'error', edgeId: e.id, message: `edge ${e.id} points to a missing node` });
      continue;
    }
    const src = byId.get(e.source)!;
    const exits = exitsOf(src);
    const srcLabel = src.name || src.id;
    const isError = e.sourceHandle === ERROR_EXIT;
    // A wire's port label must name an output the source publishes; only 'text' is universal.
    if (e.targetPort && e.targetPort !== 'text' && !outputPortsOf(src).includes(e.targetPort) && !(src.type === 'agent' && doc.settings.execution?.handoffs?.[src.id]?.includes(e.targetPort)))
      issues.push({ code: 'V46', severity: 'error', edgeId: e.id, nodeId: e.source, message: `"${srcLabel}" publishes no "${e.targetPort}" output (declare it under Output ports)` });
    if (e.targetPort && doc.edges.some((o) => o !== e && o.target === e.target && o.targetPort === e.targetPort))
      issues.push({ code: 'V47', severity: 'error', edgeId: e.id, nodeId: e.target, message: `"${byId.get(e.target)!.name || e.target}" already has a wire labelled "${e.targetPort}"` });
    if (isError && !(src.config as { errorExit?: boolean }).errorExit) issues.push({ code: 'V5', severity: 'error', edgeId: e.id, nodeId: e.source, message: `"${srcLabel}" has no error exit (turn on "On failure, take the error exit")` });
    if (isError && e.loop) issues.push({ code: 'V6', severity: 'error', edgeId: e.id, nodeId: e.source, message: 'an error exit can\'t loop back (use Retries to try a node again)' });
    const isExhausted = e.sourceHandle === EXHAUSTED_EXIT;
    if (isExhausted && !canTakeExhaustedExit(src)) issues.push({ code: 'V7', severity: 'error', edgeId: e.id, nodeId: e.source, message: src.type === 'approval' || src.type === 'plan'
      ? `"${srcLabel}" has no exhausted exit (an Approval or Plan only ends in approve or reject)`
      : src.type === 'loop' ? `"${srcLabel}" has no exhausted exit (it reaches "done" after its own rounds)`
      : `"${srcLabel}" has no exhausted exit (only Review, Router and other routing nodes take one)` });
    if (isExhausted && e.loop) issues.push({ code: 'V8', severity: 'error', edgeId: e.id, nodeId: e.source, message: 'the exhausted exit can\'t loop back; connect it to the work that runs when the loop gives up' });
    if (exits && !e.sourceHandle) issues.push({ code: 'V9', severity: 'error', edgeId: e.id, nodeId: e.source, message: `edges leaving "${srcLabel}" must use one of its exits (${exits.join(', ')})` });
    if (e.sourceHandle && !isError && !isExhausted && !exits?.includes(e.sourceHandle)) issues.push({ code: 'V10', severity: 'error', edgeId: e.id, nodeId: e.source, message: `"${srcLabel}" has no "${e.sourceHandle}" exit` });
    if (e.loop) {
      if (doc.edges.some((o) => o !== e && o.source === e.source && o.sourceHandle === e.sourceHandle)) {
        issues.push({ code: 'V11', severity: 'error', edgeId: e.id, nodeId: e.source, message: exits ? `the ${e.sourceHandle} exit loops back, so it can't also lead elsewhere` : 'a node that loops back can\'t have other outgoing connections' });
      }
      // A loop that hands over on exhaustion needs somewhere to hand over to. A chained guard (Review → fixer ↺ Review)
      // leaves the decision to the routing node at its start, which the engine checks at run time.
      if (e.loop.onExhausted === 'exit' && canTakeExhaustedExit(src) && !doc.edges.some((o) => o.source === e.source && o.sourceHandle === EXHAUSTED_EXIT))
        issues.push({ code: 'V12', severity: 'error', edgeId: e.id, nodeId: e.source, message: `"${srcLabel}" takes its exhausted exit when this loop runs out, so connect that exit` });
      continue; // loop edges are not part of the forward DAG
    }
    if (e.source === e.target) issues.push({ code: 'V13', severity: 'error', edgeId: e.id, nodeId: e.source, message: 'node connects to itself (make it a loop from a branching exit)' });    out.get(e.source)!.push(e.target);
    inc.get(e.target)!.push(e.source);
  }

  const referenced = new Set(doc.nodes.flatMap((n) => refsOf(n)));
  // Variable nodes declare run-vars at run time: {{vars.x}} may reference one even when the saved
  // document's runVars does not list it (runVars only carries ask-collected answers).
  const declaredVars = new Set(doc.nodes.flatMap((n) => (n.type === 'variable' ? [n.config.name] : [])));
  for (const n of doc.nodes) for (const port of outputPortsOf(n)) {
    const wired = doc.edges.some((e) => e.source === n.id && e.targetPort === port);
    if (!wired && !referenced.has(`nodes.${n.id}.outputs.${port}`))
      issues.push({ code: 'V48', severity: 'warning', nodeId: n.id, message: `"${n.name || n.id}" publishes "${port}" but nothing reads it` });
  }
  for (const n of doc.nodes) if ('modeDirectives' in n.config && n.config.modeDirectives) {
    const directives = Object.keys(n.config.modeDirectives);
    const modes = new Set(doc.edges.filter((e) => e.target === n.id && e.loop && e.targetPort).map((e) => e.targetPort));
    if (directives.length && !doc.edges.some((e) => e.target === n.id && e.loop))
      issues.push({ code: 'V50', severity: 'warning', nodeId: n.id, message: `"${n.name || n.id}" has mode directives but no incoming loop` });
    else if (directives.length > 1) for (const mode of directives) if (mode !== 'revise' && !modes.has(mode))
      issues.push({ code: 'V50', severity: 'warning', nodeId: n.id, message: `"${n.name || n.id}" has no incoming loop labelled "${mode}"; this directive cannot be selected` });
  }

  const starts = doc.nodes.filter((n) => n.type === 'start');
  if (starts.length !== 1) issues.push({ code: 'V14', severity: 'error', message: `need exactly one Start node (found ${starts.length})` });
  if (!doc.nodes.some((n) => n.type === 'end')) issues.push({ code: 'V15', severity: 'error', message: 'need at least one End node' });

  const sp = startProvider(doc);
  const executes = (node: WorkflowNode) => !executionNodes || executionNodes.has(node.id);
  const inherits = doc.nodes.some((n) => executes(n) && isAgentType(n.type) && !(n.config as { provider?: string }).provider);
  if (sp && inherits && !providers.some((p) => p.id === sp)) issues.push({ code: 'V16', severity: 'error', nodeId: doc.nodes.find((n) => n.type === 'start')?.id, message: `Workflow settings: unknown provider "${sp}" (add it under Providers)` });
  for (const n of doc.nodes) {
    const label = n.name || n.id;
    if (executes(n) && runsAgent(n)) for (const id of n.skillIds) {
      if (!nodeSkills(n, doc).some(s => s.id === id)) issues.push({ code: 'V17', severity: 'error', nodeId: n.id, message: `Missing skill "${id}". Remove or replace this attachment.` });
    }
    if (n.type === 'start' && inc.get(n.id)!.length) issues.push({ code: 'V18', severity: 'error', nodeId: n.id, message: 'Start node cannot have incoming edges' });
    if (n.type === 'end' && out.get(n.id)!.length) issues.push({ code: 'V19', severity: 'error', nodeId: n.id, message: 'End node cannot have outgoing edges' });
    if (n.type !== 'end' && n.type !== 'start' && !doc.edges.some((e) => e.source === n.id && e.sourceHandle !== ERROR_EXIT)) issues.push({ code: 'V20', severity: 'error', nodeId: n.id, message: `"${label}" is a dead end (connect it to an End node)` });
    // Start can no longer fail (no process runs): any legacy errorExit flag on it is inert.
    if ((n.config as { errorExit?: boolean }).errorExit && n.type !== 'start' && !doc.edges.some((e) => e.source === n.id && e.sourceHandle === ERROR_EXIT)) issues.push({ code: 'V21', severity: 'error', nodeId: n.id, message: `"${label}" has no error exit connected` });
    if (n.type === 'notify' && n.config.webhook && !/^(https?:\/\/\S+|\$\w+)$/.test(n.config.webhook.trim())) issues.push({ code: 'V22', severity: 'error', nodeId: n.id, message: `"${label}": the webhook must be an http(s) URL or $ENV_VAR` });
    if (n.type === 'notify' && !n.config.desktop && !n.config.webhook) issues.push({ code: 'V23', severity: 'error', nodeId: n.id, message: `"${label}" sends nothing: turn on desktop or add a webhook` });
    for (const h of exitsOf(n) ?? []) {
      // A quality gate without a refinement loop needs no needs-refinement edge: an unroutable verdict is
      // reported as a failure by the node, never as a silent continuation.
      if (n.type === 'quality-gate' && h === 'needs-refinement' && !(n.config as { refinementLoopId?: string }).refinementLoopId) continue;
      if (!doc.edges.some((e) => e.source === n.id && e.sourceHandle === h)) issues.push({ code: 'V24', severity: 'error', nodeId: n.id, message: `"${label}" has no ${h} exit connected` });
    }
    const agentLike = n.type === 'agent' || n.type === 'review' || n.type === 'router' || n.type === 'vote';
    if (executes(n) && agentLike && !fullPrompt(n.config).trim()) issues.push({ code: 'V25', severity: 'error', nodeId: n.id, message: `"${label}" needs a prompt` });
    if (executes(n) && agentLike) {
      try {
        const r = resolveProvider({ ...n.config, prompt: '' }, providers, startProvider(doc), acpExecutable);
        if (r.execution !== 'acp' && !r.command.trim()) issues.push({ code: 'V26', severity: 'error', nodeId: n.id, message: `"${label}" needs an executable (set it on the node or on provider "${r.def.name}")` });
        // ACP sessions are created and named by the agent, so no invocation placeholder is needed.
        if (n.config.reuseSession && r.execution !== 'acp' && !usesSessions(r)) issues.push({ code: 'V27', severity: 'error', nodeId: n.id, message: `"${label}" reuses a provider session, but provider "${r.def.name}" has no {{sessionId}} in its invocation template` });
        if (n.type === 'vote' && n.config.reuseSession) issues.push({ code: 'V28', severity: 'error', nodeId: n.id, message: `"${label}" runs several agents at once, so it cannot reuse one provider session` });
      } catch (e) { issues.push({ code: 'V29', severity: 'error', nodeId: n.id, message: `"${label}": ${(e as Error).message}` }); }
    }
    if (executes(n) && n.type === 'script' && !n.config.command.trim()) issues.push({ code: 'V30', severity: 'error', nodeId: n.id, message: `"${label}" needs a command` });
    if (executes(n) && n.type === 'code' && !n.config.code.trim()) issues.push({ code: 'V31', severity: 'error', nodeId: n.id, message: `"${label}" needs some code` });
    if (n.type === 'condition') {
      if (!n.config.pattern) issues.push({ code: 'V32', severity: 'error', nodeId: n.id, message: `"${label}" needs a pattern` });
      else if (n.config.match === 'regex') try { new RegExp(n.config.pattern); } catch (e) { issues.push({ code: 'V33', severity: 'error', nodeId: n.id, message: `"${label}": ${(e as Error).message}` }); }
    }
    // The new deterministic gates reuse V33 for their regex-mode patterns; a run that would die on a bad pattern
    // is reported up front, never at the first regex.
    if (n.type === 'redact') for (const rule of n.config.rules) {
      if (rule.mode !== 'regex') continue;
      try { new RegExp(rule.pattern); } catch (e) { issues.push({ code: 'V33', severity: 'error', nodeId: n.id, message: `"${label}": ${(e as Error).message}` }); }
    }
    if (n.type === 'assert') for (const check of n.config.checks) {
      if (check.match !== 'regex') continue;
      try { new RegExp(check.pattern); } catch (e) { issues.push({ code: 'V33', severity: 'error', nodeId: n.id, message: `"${label}": ${(e as Error).message}` }); }
    }
    if (n.type === 'compare' && n.config.mode === 'regex') {
      try { new RegExp(n.config.right); } catch (e) { issues.push({ code: 'V33', severity: 'error', nodeId: n.id, message: `"${label}": ${(e as Error).message}` }); }
    }
    if (n.type === 'filter' && n.config.match === 'regex') {
      try { new RegExp(n.config.pattern); } catch (e) { issues.push({ code: 'V33', severity: 'error', nodeId: n.id, message: `"${label}": ${(e as Error).message}` }); }
    }
    if (n.type === 'replace') for (const rule of n.config.rules) {
      if (rule.mode !== 'regex') continue;
      try { new RegExp(rule.pattern); } catch (e) { issues.push({ code: 'V33', severity: 'error', nodeId: n.id, message: `"${label}": ${(e as Error).message}` }); }
    }
    if (n.type === 'subworkflow' && !n.config.workflowId) issues.push({ code: 'V34', severity: 'error', nodeId: n.id, message: `"${label}" needs a workflow to run` });
    if (n.type === 'subworkflow' && n.config.workflowId === doc.id) issues.push({ code: 'V35', severity: 'error', nodeId: n.id, message: `"${label}" can't run the workflow it belongs to` });
  }

  // Kahn's algorithm: cycle detection + deterministic order (ties broken by document order).
  const indeg = new Map([...inc].map(([k, v]) => [k, v.length]));
  const ready = doc.nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const order: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const t of out.get(id) ?? []) {
      indeg.set(t, indeg.get(t)! - 1);
      if (indeg.get(t) === 0) ready.push(t);
    }
  }
  if (order.length < byId.size) {
    for (const [id, d] of indeg) if (d > 0) issues.push({ code: 'V36', severity: 'error', nodeId: id, message: 'node is part of a cycle: connect back-edges from a branching exit (Review, Router, For each…) as a loop' });
  }

  if (starts.length === 1) {
    const seen = new Set<string>();
    const stack = [starts[0].id];
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(out.get(id) ?? []));
    }
    for (const n of doc.nodes) if (!seen.has(n.id)) issues.push({ code: 'V37', severity: 'error', nodeId: n.id, message: `"${n.name || n.id}" is not reachable from Start` });
  }

  // Static reference checks: {{nodes.X.output}}, {{nodes.X.input}}, or {{nodes.X.outputs.Y}} must name an existing node.
  const ancestors = (id: string) => {
    const seen = new Set<string>();
    const stack = [...(inc.get(id) ?? [])];
    while (stack.length) {
      const a = stack.pop()!;
      if (!seen.has(a)) { seen.add(a); stack.push(...(inc.get(a) ?? [])); }
    }
    return seen;
  };
  // A loop's block may itself contain loops (a chained guard: checks ↺ test-fixer ↺ tests), so
  // loop reachability follows every edge except the loop being checked, not just the forward DAG.
  const outAll = new Map<string, { to: string; edgeId: string }[]>();
  const incAll = new Map<string, { from: string; edgeId: string }[]>();
  for (const e of doc.edges) {
    if (!byId.has(e.source) || !byId.has(e.target)) continue;
    (outAll.get(e.source) ?? outAll.set(e.source, []).get(e.source)!).push({ to: e.target, edgeId: e.id });
    (incAll.get(e.target) ?? incAll.set(e.target, []).get(e.target)!).push({ from: e.source, edgeId: e.id });
  }
  const reachAll = (from: string, excludeEdge: string) => {
    const seen = new Set([from]);
    const stack = [from];
    while (stack.length) for (const { to, edgeId } of outAll.get(stack.pop()!) ?? []) if (edgeId !== excludeEdge && !seen.has(to)) { seen.add(to); stack.push(to); }
    return seen;
  };
  const ancestorsAll = (id: string, excludeEdge: string) => {
    const seen = new Set<string>();
    const stack = [...(incAll.get(id) ?? [])];
    while (stack.length) { const { from, edgeId } = stack.pop()!; if (edgeId !== excludeEdge && !seen.has(from)) { seen.add(from); stack.push(...(incAll.get(from) ?? [])); } }
    return seen;
  };
  for (const e of loops) {
    if (!byId.has(e.target)) continue;
    if (e.target !== e.source && !reachAll(e.target, e.id).has(e.source)) { issues.push({ code: 'V38', severity: 'error', edgeId: e.id, nodeId: e.source, message: `loop ${e.id} must go back to an earlier node (or the same node)` }); continue; }
    // The nodes the loop repeats; one must branch (Review, Router, gate, For each…) so the loop can stop before its budget.
    const up = new Set([...ancestorsAll(e.source, e.id), e.source]);
    const body = [...reachAll(e.target, e.id)].filter((id) => up.has(id));
    if (!body.some((id) => exitsOf(byId.get(id)!))) issues.push({ code: 'V39', severity: 'error', edgeId: e.id, nodeId: e.source, message: 'a loop must pass through a Review or another branching node, which decides when it stops' });
  }

  for (const n of doc.nodes) {
    if (n.type === 'quality-gate') {
      const label = n.name || n.id;
      const cfg = n.config;
      const unknown = ['critiqueNode', 'secondCritiqueNode', 'refinerNode', 'accessibilityNode', 'qaNode'].flatMap((key) => cfg[key as keyof typeof cfg] && !byId.has(cfg[key as keyof typeof cfg] as string) ? [key] : []);
      for (const id of cfg.requiredNodes) if (!byId.has(id)) issues.push({ code: 'V51', severity: 'error', nodeId: n.id, message: `"${label}": required node "${id}" does not exist` });
      for (const nodeId of cfg.requireOutputs.map((o) => o.nodeId)) if (!byId.has(nodeId)) issues.push({ code: 'V51', severity: 'error', nodeId: n.id, message: `"${label}": output check references unknown node "${nodeId}"` });
      for (const key of unknown) issues.push({ code: 'V51', severity: 'error', nodeId: n.id, message: `"${label}": ${key} references an unknown node` });
      const rel = (p: string) => !p.trim() || path.isAbsolute(p) || p.split(/[\\/]/).includes('..');
      for (const artifact of cfg.requireArtifacts) if (rel(artifact.path)) issues.push({ code: 'V52', severity: 'error', nodeId: n.id, message: `"${label}": artifact path "${artifact.path}" must be relative and stay in the project folder` });
      for (const device of ['desktop', 'mobile', 'tablet'] as const) {
        const p = cfg.screenshots?.[device];
        if (p && rel(p)) issues.push({ code: 'V52', severity: 'error', nodeId: n.id, message: `"${label}": ${device} screenshot path "${p}" must be relative` });
      }
      if (cfg.refinementLoopId) {
        const loop = doc.edges.find((e) => e.id === cfg.refinementLoopId);
        if (!loop) issues.push({ code: 'V53', severity: 'error', nodeId: n.id, message: `"${label}": refinement loop "${cfg.refinementLoopId}" does not exist` });
        else if (!loop.loop || loop.source !== n.id) issues.push({ code: 'V54', severity: 'error', nodeId: n.id, message: `"${label}": refinement loop "${loop.id}" must be a loop edge that starts at this gate` });
      }
    }
    const up = ancestors(n.id);
    // A head that repeats its body only repeats if something loops back into it, or into an ancestor that re-runs it.
    const branch = exitsOf(n)?.[0];
    if ((n.type === 'foreach' || n.type === 'loop') && !doc.edges.some((e) => e.loop && (e.target === n.id || up.has(e.target))))
      issues.push({ code: 'V40', severity: 'error', nodeId: n.id, message: `"${n.name || n.id}" never repeats: connect the last step of its ${branch} branch back to it` });
    for (const ref of refsOf(n)) {
      if (n.type === 'start' && (ref === 'start' || ref === 'input' || ref.startsWith('nodes.'))) { issues.push({ code: 'V41', severity: 'error', nodeId: n.id, message: `Start has no input, so it can't use {{${ref}}}` }); continue; }
      const [head, nodeId, kind, key] = ref.split('.');
      const validNodeRef = kind === 'outputs' ? !!key : (kind === 'output' || kind === 'input') && !key;
      const varName = ref.slice('vars.'.length); // the name after the `vars.` head, read by the V44 branch below
      if (head === 'in' && !kind) {
        if (!doc.edges.some((e) => e.target === n.id && e.targetPort === ref.slice(3)))
          issues.push({ code: 'V49', severity: 'error', nodeId: n.id, message: `{{${ref}}} needs a connection labelled "${ref.slice(3)}" into this node` });
      }
      else if (head === 'nodes' && (!byId.has(nodeId) || !validNodeRef)) issues.push({ code: 'V42', severity: 'error', nodeId: n.id, message: `"${n.name || n.id}" uses {{${ref}}}, which must reference an existing node as nodes.<id>.output, nodes.<id>.input, or nodes.<id>.outputs.<name>` });
      else if ((ref === 'item' || ref === 'index') && ![...up].some((a) => byId.get(a)?.type === 'foreach')) issues.push({ code: 'V43', severity: 'error', nodeId: n.id, message: `{{${ref}}} needs a For each node upstream` });
      else if (head === 'vars' && doc.runVars && !Object.hasOwn(doc.runVars, varName) && !declaredVars.has(varName)) issues.push({ code: 'V44', severity: 'error', nodeId: n.id, message: `unknown variable {{${ref}}}; declare it with {{ask[${varName}]:Question}}, {{fileRead[${varName}]}}, {{filePath[${varName}]}}, or a Variable node` });
      else if (!isKnownReference(ref, n.type)) issues.push({ code: 'V45', severity: 'error', nodeId: n.id, message: `unknown reference {{${ref}}}` });
    }
    for (const field of FIELDS[n.type] ?? []) {
      for (const slot of templateSlots(n.config as Record<string, unknown>, field)) {
        for (const m of slot.get().matchAll(RUN_INPUT_PREFIX)) {
          const canonical = RUN_INPUT_CANONICAL[m[1].toLowerCase()];
          if (canonical && m[1] !== canonical) issues.push({ code: 'V55', severity: 'error', nodeId: n.id, message: `run-input tags are case-sensitive — use {{${canonical}…}}, not {{${m[1]}…}}` });
        }
      }
    }
  }

  // Warnings report a weak spot; only errors stop the run.
  return issues.some((issue) => issue.severity === 'error') ? { issues, doc } : { issues, order, doc };
}
