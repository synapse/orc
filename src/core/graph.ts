import { nodeSkills, runsAgent } from './skills.ts';
import { resolveProvider, usesSessions } from './adapters.ts';
import { BUILTIN_PROVIDERS, ERROR_EXIT, EXHAUSTED_EXIT, Workflow, canTakeExhaustedExit, exitsOf, isAgentType, type ProviderDef, type WorkflowNode } from './schema.ts';

export interface Issue {
  message: string;
  nodeId?: string;
  edgeId?: string;
}

const REF = /(?<!\$)\{\{\s*([\w.-]+)\s*\}\}/g;

/** Template references used by a node (prompt, args, env values). */
export function refsOf(node: WorkflowNode): string[] {
  const texts: string[] =
    node.type === 'agent' || node.type === 'review' || node.type === 'router' || node.type === 'vote' ? [node.config.promptPrefix ?? '', node.config.prompt, node.config.resumePrompt ?? '', node.config.promptSuffix ?? '', node.config.output ?? '', ...node.config.args]
    : node.type === 'start' ? [node.config.promptPrefix ?? '', node.config.text, node.config.promptSuffix ?? '', ...node.config.args]
    : node.type === 'script' ? [node.config.command, ...node.config.args, ...Object.values(node.config.env)]
    : node.type === 'code' ? [...node.config.args, ...Object.values(node.config.env)] // the code itself is never templated
    : node.type === 'condition' ? [node.config.value]
    : node.type === 'foreach' ? [node.config.items]
    : node.type === 'approval' ? [node.config.message]
    : node.type === 'subworkflow' ? [node.config.input]
    : node.type === 'text' ? [node.config.template]
    : node.type === 'notify' ? [node.config.title, node.config.message]
    : [];
  return texts.flatMap((t) => [...t.matchAll(REF)].map((m) => m[1]));
}

/** Replace {{path}} using a lookup; unknown paths throw so the node fails loudly instead of sending "undefined" to an agent. */
export function render(text: string, lookup: (path: string) => string | undefined): string {
  return text.replace(REF, (_, path: string) => {
    const v = lookup(path);
    if (v === undefined) throw new Error(`unresolved reference {{${path}}}`);
    return v;
  });
}

/** Prefix + prompt + suffix, blank-line separated (empty parts dropped). */
export const fullPrompt = (c: { prompt: string; promptPrefix?: string; promptSuffix?: string }) =>
  [c.promptPrefix, c.prompt, c.promptSuffix].filter((p) => p && p.trim()).join('\n\n');

/** The provider the Start node names, if any. Agents without their own provider inherit it. */
export const startProvider = (doc: Workflow) => (doc.nodes.find((n) => n.type === 'start')?.config as { provider?: string } | undefined)?.provider;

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
        return { message: `${i.path.join('.')}: ${i.message}`, nodeId };
      }),
    };
  }
  const doc = parsed.data;
  const issues: Issue[] = [];
  const byId = new Map<string, WorkflowNode>();
  for (const n of doc.nodes) {
    if (byId.has(n.id)) issues.push({ nodeId: n.id, message: `duplicate node id "${n.id}"` });
    byId.set(n.id, n);
  }
  const edgeIds = new Set<string>();
  const out = new Map<string, string[]>(doc.nodes.map((n) => [n.id, []]));
  const inc = new Map<string, string[]>(doc.nodes.map((n) => [n.id, []]));
  const loops = doc.edges.filter((e) => e.loop);
  for (const e of doc.edges) {
    if (edgeIds.has(e.id)) issues.push({ edgeId: e.id, message: `duplicate edge id "${e.id}"` });
    edgeIds.add(e.id);
    if (!byId.has(e.source) || !byId.has(e.target)) {
      issues.push({ edgeId: e.id, message: `edge ${e.id} points to a missing node` });
      continue;
    }
    const src = byId.get(e.source)!;
    const exits = exitsOf(src);
    const srcLabel = src.name || src.id;
    const isError = e.sourceHandle === ERROR_EXIT;
    if (isError && !(src.config as { errorExit?: boolean }).errorExit) issues.push({ edgeId: e.id, nodeId: e.source, message: `"${srcLabel}" has no error exit (turn on "On failure, take the error exit")` });
    if (isError && e.loop) issues.push({ edgeId: e.id, nodeId: e.source, message: 'an error exit can\'t loop back (use Retries to try a node again)' });
    const isExhausted = e.sourceHandle === EXHAUSTED_EXIT;
    if (isExhausted && !canTakeExhaustedExit(src)) issues.push({ edgeId: e.id, nodeId: e.source, message: src.type === 'approval'
      ? `"${srcLabel}" has no exhausted exit (an Approval only ends in approve or reject)`
      : src.type === 'loop' ? `"${srcLabel}" has no exhausted exit (it reaches "done" after its own rounds)`
      : `"${srcLabel}" has no exhausted exit (only Review, Router and other routing nodes take one)` });
    if (isExhausted && e.loop) issues.push({ edgeId: e.id, nodeId: e.source, message: 'the exhausted exit can\'t loop back; connect it to the work that runs when the loop gives up' });
    if (exits && !e.sourceHandle) issues.push({ edgeId: e.id, nodeId: e.source, message: `edges leaving "${srcLabel}" must use one of its exits (${exits.join(', ')})` });
    if (e.sourceHandle && !isError && !isExhausted && !exits?.includes(e.sourceHandle)) issues.push({ edgeId: e.id, nodeId: e.source, message: `"${srcLabel}" has no "${e.sourceHandle}" exit` });
    if (e.loop) {
      if (doc.edges.some((o) => o !== e && o.source === e.source && o.sourceHandle === e.sourceHandle)) {
        issues.push({ edgeId: e.id, nodeId: e.source, message: exits ? `the ${e.sourceHandle} exit loops back, so it can't also lead elsewhere` : 'a node that loops back can\'t have other outgoing connections' });
      }
      // A loop that hands over on exhaustion needs somewhere to hand over to. A chained guard (Review → fixer ↺ Review)
      // leaves the decision to the routing node at its start, which the engine checks at run time.
      if (e.loop.onExhausted === 'exit' && canTakeExhaustedExit(src) && !doc.edges.some((o) => o.source === e.source && o.sourceHandle === EXHAUSTED_EXIT))
        issues.push({ edgeId: e.id, nodeId: e.source, message: `"${srcLabel}" takes its exhausted exit when this loop runs out, so connect that exit` });
      continue; // loop edges are not part of the forward DAG
    }
    if (e.source === e.target) issues.push({ edgeId: e.id, nodeId: e.source, message: 'node connects to itself (make it a loop from a branching exit)' });
    out.get(e.source)!.push(e.target);
    inc.get(e.target)!.push(e.source);
  }

  const starts = doc.nodes.filter((n) => n.type === 'start');
  if (starts.length !== 1) issues.push({ message: `need exactly one Start node (found ${starts.length})` });
  if (!doc.nodes.some((n) => n.type === 'end')) issues.push({ message: 'need at least one End node' });

  const sp = startProvider(doc);
  const executes = (node: WorkflowNode) => !executionNodes || executionNodes.has(node.id);
  const inherits = doc.nodes.some((n) => executes(n) && isAgentType(n.type) && !(n.config as { provider?: string }).provider);
  if (sp && inherits && !providers.some((p) => p.id === sp)) issues.push({ nodeId: doc.nodes.find((n) => n.type === 'start')?.id, message: `Start: unknown provider "${sp}" (add it under Providers)` });
  for (const n of doc.nodes) {
    const label = n.name || n.id;
    if (executes(n) && runsAgent(n)) for (const id of n.skillIds) {
      if (!nodeSkills(n, doc).some(s => s.id === id)) issues.push({ nodeId: n.id, message: `Missing skill "${id}". Remove or replace this attachment.` });
    }
    if (n.type === 'start' && inc.get(n.id)!.length) issues.push({ nodeId: n.id, message: 'Start node cannot have incoming edges' });
    if (n.type === 'end' && out.get(n.id)!.length) issues.push({ nodeId: n.id, message: 'End node cannot have outgoing edges' });
    if (n.type !== 'end' && n.type !== 'start' && !doc.edges.some((e) => e.source === n.id && e.sourceHandle !== ERROR_EXIT)) issues.push({ nodeId: n.id, message: `"${label}" is a dead end (connect it to an End node)` });
    // Start can no longer fail (no process runs): any legacy errorExit flag on it is inert.
    if ((n.config as { errorExit?: boolean }).errorExit && n.type !== 'start' && !doc.edges.some((e) => e.source === n.id && e.sourceHandle === ERROR_EXIT)) issues.push({ nodeId: n.id, message: `"${label}" has no error exit connected` });
    if (n.type === 'notify' && n.config.webhook && !/^(https?:\/\/\S+|\$\w+)$/.test(n.config.webhook.trim())) issues.push({ nodeId: n.id, message: `"${label}": the webhook must be an http(s) URL or $ENV_VAR` });
    if (n.type === 'notify' && !n.config.desktop && !n.config.webhook) issues.push({ nodeId: n.id, message: `"${label}" sends nothing: turn on desktop or add a webhook` });
    for (const h of exitsOf(n) ?? []) {
      if (!doc.edges.some((e) => e.source === n.id && e.sourceHandle === h)) issues.push({ nodeId: n.id, message: `"${label}" has no ${h} exit connected` });
    }
    const agentLike = n.type === 'agent' || n.type === 'review' || n.type === 'router' || n.type === 'vote';
    if (executes(n) && agentLike && !fullPrompt(n.config).trim()) issues.push({ nodeId: n.id, message: `"${label}" needs a prompt` });
    if (executes(n) && agentLike) {
      try {
        const r = resolveProvider({ ...n.config, prompt: '' }, providers, startProvider(doc));
        if (!r.command.trim()) issues.push({ nodeId: n.id, message: `"${label}" needs an executable (set it on the node or on provider "${r.def.name}")` });
        if (n.config.reuseSession && !usesSessions(r)) issues.push({ nodeId: n.id, message: `"${label}" reuses a provider session, but provider "${r.def.name}" has no {{sessionId}} in its invocation template` });
        if (n.type === 'vote' && n.config.reuseSession) issues.push({ nodeId: n.id, message: `"${label}" runs several agents at once, so it cannot reuse one provider session` });
      } catch (e) { issues.push({ nodeId: n.id, message: `"${label}": ${(e as Error).message}` }); }
    }
    if (executes(n) && n.type === 'script' && !n.config.command.trim()) issues.push({ nodeId: n.id, message: `"${label}" needs a command` });
    if (executes(n) && n.type === 'code' && !n.config.code.trim()) issues.push({ nodeId: n.id, message: `"${label}" needs some code` });
    if (n.type === 'condition') {
      if (!n.config.pattern) issues.push({ nodeId: n.id, message: `"${label}" needs a pattern` });
      else if (n.config.match === 'regex') try { new RegExp(n.config.pattern); } catch (e) { issues.push({ nodeId: n.id, message: `"${label}": ${(e as Error).message}` }); }
    }
    if (n.type === 'subworkflow' && !n.config.workflowId) issues.push({ nodeId: n.id, message: `"${label}" needs a workflow to run` });
    if (n.type === 'subworkflow' && n.config.workflowId === doc.id) issues.push({ nodeId: n.id, message: `"${label}" can't run the workflow it belongs to` });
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
    for (const [id, d] of indeg) if (d > 0) issues.push({ nodeId: id, message: 'node is part of a cycle: connect back-edges from a branching exit (Review, Router, For each…) as a loop' });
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
    for (const n of doc.nodes) if (!seen.has(n.id)) issues.push({ nodeId: n.id, message: `"${n.name || n.id}" is not reachable from Start` });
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
  const reach = (from: string) => {
    const seen = new Set([from]);
    const stack = [from];
    while (stack.length) for (const t of out.get(stack.pop()!) ?? []) if (!seen.has(t)) { seen.add(t); stack.push(t); }
    return seen;
  };
  for (const e of loops) {
    if (!byId.has(e.target)) continue;
    if (e.target !== e.source && !ancestors(e.source).has(e.target)) { issues.push({ edgeId: e.id, nodeId: e.source, message: `loop ${e.id} must go back to an earlier node (or the same node)` }); continue; }
    // The nodes the loop repeats; one must branch (Review, Router, gate, For each…) so the loop can stop before its budget.
    const up = new Set([...ancestors(e.source), e.source]);
    const body = [...reach(e.target)].filter((id) => up.has(id));
    if (!body.some((id) => exitsOf(byId.get(id)!))) issues.push({ edgeId: e.id, nodeId: e.source, message: 'a loop must pass through a Review or another branching node, which decides when it stops' });
  }

  for (const n of doc.nodes) {
    const up = ancestors(n.id);
    // A head that repeats its body only repeats if something loops back into it, or into an ancestor that re-runs it.
    const branch = exitsOf(n)?.[0];
    if ((n.type === 'foreach' || n.type === 'loop') && !doc.edges.some((e) => e.loop && (e.target === n.id || up.has(e.target))))
      issues.push({ nodeId: n.id, message: `"${n.name || n.id}" never repeats: connect the last step of its ${branch} branch back to it` });
    for (const ref of refsOf(n)) {
      if (n.type === 'start' && (ref === 'start' || ref === 'input' || ref.startsWith('nodes.'))) { issues.push({ nodeId: n.id, message: `Start has no input, so it can't use {{${ref}}}` }); continue; }
      const [head, nodeId, kind, key] = ref.split('.');
      const validNodeRef = kind === 'outputs' ? !!key : (kind === 'output' || kind === 'input') && !key;
      if (head === 'nodes' && (!byId.has(nodeId) || !validNodeRef)) issues.push({ nodeId: n.id, message: `{{${ref}}} must reference an existing node as nodes.<id>.output, nodes.<id>.input, or nodes.<id>.outputs.<name>` });
      else if ((ref === 'item' || ref === 'index') && ![...up].some((a) => byId.get(a)?.type === 'foreach')) issues.push({ nodeId: n.id, message: `{{${ref}}} needs a For each node upstream` });
      else if (head === 'vars' && doc.runVars && !Object.hasOwn(doc.runVars, ref.slice(5))) issues.push({ nodeId: n.id, message: `unknown variable {{${ref}}}; declare it with {{ask[${ref.slice(5)}]:Question}}` });
      else if (head !== 'nodes' && head !== 'inputs' && head !== 'vars' && ref !== 'project.cwd' && ref !== 'loop.feedback' && ref !== 'loop.iteration' && ref !== 'start' && ref !== 'input' && ref !== 'item' && ref !== 'index' && !((ref === 'prompt' || ref === 'model' || ref === 'effort' || ref === 'output') && isAgentType(n.type)))issues.push({ nodeId: n.id, message: `unknown reference {{${ref}}}` });
    }
  }

  return issues.length ? { issues, doc } : { issues, order, doc };
}
