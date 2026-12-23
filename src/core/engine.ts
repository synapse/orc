import { claimWorkspace, isolatedCheckout, workspaceDigest } from './workspace.ts';
import crypto from 'node:crypto';
import { writerRoot, boundedContext, captureBaseline, createBudget, handoff, preflight, promptVersion, repeatedFailure, RunLimit, selection, verifyCompletion } from './execution.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nodeSkills, skillPrompt } from './skills.ts';
import { fillAsks, findAskDefinitions } from './asks.ts';
import { resolveRunInput } from './fileInputs.ts';
import { adapters, resolveProvider, usesSessions } from './adapters.ts';
import { fullPrompt, render, startProvider, validate } from './graph.ts';
import { runProcess, type ProcResult } from './process.ts';
import { runAcpPrompt, acpExecutable } from './acp.ts';
import type { EventBody, NodeRun, RunEvent, NodeStatus, RunRecord, RunStatus, WorkflowNode, Workflow, AgentNode, ReviewNode, RouterNode, VoteNode, ScriptNode, CodeNode, ProviderDef, TokenUsage, ApprovalForm, ApprovalNode, PlanNode } from './schema.ts';
import { BUILTIN_PROVIDERS, ERROR_EXIT, EXHAUSTED_EXIT, canTakeExhaustedExit, exitsOf } from './schema.ts';
import { addUsage, addUsageByProvider, estimateUsage, formatUsage } from './usage.ts';
import { BUILTIN_LIBRARY } from './library.ts';
import { retryNodeStates, prepareRetry } from './retry.ts';
import { evaluateQualityGate, fsFileAccess } from './quality-gate.ts';

export interface RunOptions {
  // Desktop and CLI hold a second lease while operating on a detached checkout.
  claimCheckout?: (checkout:string)=>void;
  parentBudget?: ReturnType<typeof createBudget>;
  runId: string;
  retry?: { run: RunRecord; nodeId: string };
  signal?: AbortSignal;
  onEvent?: (e: RunEvent) => void;
  onUpdate?: (r: RunRecord) => void; // called on every state transition, for persistence
  killGraceMs?: number;
  providers?: ProviderDef[]; // default: built-ins only
  /** Approval nodes wait on this; without it they fail (headless runs that can't ask anyone). */
  onApproval?: (req: { runId: string; nodeId: string; message: string; text: string; form?: ApprovalWaiting }) => Promise<ApprovalAnswer>;
  /**
   * F1: per-node Stop. Called with a node's attempt controller when it starts running, `undefined`
   * when the attempt settles. Main stores these on the run's active entry so a Stop can abort one node.
   */
  onNodeAbort?: (nodeId: string, abort: AbortController | undefined) => void;
  /**
   * F1: after a node attempt is stopped, the node pauses here until the human picks "Start again"
   * (resolves) or the run is aborted (rejects → run ends cancelled). Mirrors the approval-wait pattern.
   */
  onNodeStopped?: (nodeId: string) => Promise<void>;
  /** Sub-workflow nodes load saved workflows through this. */
  loadWorkflow?: (id: string) => unknown;
  parents?: string[]; // workflow ids of the enclosing sub-workflow runs (recursion guard)
  /** Notify nodes (desktop) and waiting approvals call this; headless runs may print instead. */
  notify?: (n: { title: string; message: string }) => void;
  /** Best-effort per-run folder: one Markdown file per producing node plus manifest.json. */
  artifactDir?: string;
  /**
   * F2: live config. Return the current saved document (with its skills) so a not-yet-run node picks up
   * edits to its `config` and the workflow's `settings`/`runVars`/`skills`. Structure — nodes, edges,
   * types, order, `cwd`, providers — stays frozen on the start-of-run snapshot. `undefined` = nothing to
   * merge. A document that fails validation is skipped entirely, so a broken edit never half-applies.
   */
  liveDoc?: () => unknown;
}

type ForEachState = NonNullable<NonNullable<RunRecord['loopState']>['foreach']>[string];

interface NodeResult {
  outputs: Record<string, string>;
  exitCode: number | null;
  inputs: Record<string, unknown>;
  exit?: string; // branching nodes: the exit to follow
  usage?: TokenUsage; // agent nodes: provider tokens, or an estimate when the CLI reported none
  providerUsage?: Record<string, TokenUsage>; // the same tokens keyed by the provider id that spent them
  sessionId?: string; // agent nodes: the provider conversation this round ran in
}

type ApprovalWaiting = NonNullable<NodeRun['waiting']>['form'];
interface ApprovalAnswer { approved: boolean; note?: string; text?: string; form?: Record<string, unknown> }

interface Feedback { from: string; text: string; cycle: number; port?: string } // port: the input slot the loop edge labelled

interface Ctx {
  budget: ReturnType<typeof createBudget>;
  doc: Workflow;
  feedback?: Feedback; // set when this node is re-run by a loop
  lookup: (path: string) => string | undefined;
  signal?: AbortSignal;
  killGraceMs?: number;
  providers: ProviderDef[];
  emit: (e: EventBody) => void;
  setPid: (pid: number) => void;
  /** Record the resolved input as soon as it is known, so the run shows it while the node is still working. */
  setInputs: (inputs: Record<string, unknown>) => void;
  forEach: () => ForEachState | undefined; // this For each node's saved state
  setForEach: (s: ForEachState) => void;
  /** The provider conversation this node continues on later loop rounds, when session reuse is on. */
  session?: { id: string; rounds: number };
  /** This pass number (1 on the first run, 2 after a loop rewinds it): what a mock reply can key on. */
  retrying: boolean;
  recordSpend(provider:string, usage:TokenUsage):void;
  round: number;
  /** Tokens spent so far, grouped by provider id (including earlier loop rounds). */
  usageByProvider: () => Record<string, TokenUsage>;
  parents: string[];
  loadWorkflow?: (id: string) => unknown;
  approve: (message: string, text: string, form?: ApprovalWaiting) => Promise<ApprovalAnswer>;
  runChild: (doc: unknown) => Promise<RunRecord>;
  notify?: RunOptions['notify'];
  /** Quality gate: the run record it validates plus the artifact folder the report is written to. */
  gate: { run: RunRecord; artifactDir?: string; cwd: string };
  /** Variable node: records a run-scoped {{vars.name}} value for every later node in this run. */
  setVar: (name: string, value: string) => void;
}

/**
 * Deterministic sequential scheduler: runs nodes in topological order (loop edges excluded), fail-fast.
 * A taken loop edge rewinds to its target and re-runs it and everything downstream, bounded by maxCycles.
 * The nodes a Parallel node connects to directly run at the same time; everything else runs one at a time.
 * ponytail: only a Parallel node's direct targets overlap; longer branches after them run sequentially.
 */
export function runProject(input:unknown,o:RunOptions) {
  const doc=input as Workflow;
  const root=writerRoot({...doc,cwd:doc.cwd || process.cwd()});
  const release=claimWorkspace(root);
  let releaseCheckout: (()=>void) | undefined;
  const claimCheckout=(folder:string)=>{ releaseCheckout=claimWorkspace(fs.realpathSync(folder)); };
  return runWorkflow(input,{...o,claimCheckout}).finally(()=>releaseCheckout?.()).finally(release);
}

export async function runWorkflow(input: unknown, o: RunOptions): Promise<RunRecord> {
  if (o.retry?.run.id === o.runId) throw new Error('Retry must create a new run ID to preserve the previous run.');
  const providers = o.providers ?? BUILTIN_PROVIDERS;
  const retry = o.retry ? prepareRetry(o.retry.run, input, o.retry.nodeId) : undefined;
  const { issues, order, doc } = validate(retry?.snapshot ?? input, providers, retry?.executionNodes);
  if (!doc || !order) throw new Error(`invalid workflow: ${issues.map((i) => i.message).join('; ')}`);
  const snapshot: Workflow = structuredClone(doc); // run is tied to this immutable copy
  for (const node of snapshot.nodes) node.resolvedSkills = structuredClone(nodeSkills(node, snapshot));
  const policy = snapshot.settings.execution;
  const budget = createBudget(policy ?? {}, o.parentBudget);
  const originalCwd = o.retry?.run.originalCwd ?? (policy?.isolate && !o.parentBudget ? snapshot.cwd || process.cwd() : undefined);
  const first = o.retry ? order.indexOf(o.retry.nodeId) : 0;
  const states: Record<string, NodeRun> = o.retry
    ? retryNodeStates(o.retry.run, order, o.retry.nodeId)
    : Object.fromEntries(order.map((id) => [id, { status: 'pending', attempt: 0 }]));

  let seq = 0;
  const run: RunRecord = {
    id: o.runId,
    workflowId: snapshot.id,
    ...(originalCwd ? {originalCwd} : {}),
    // A retry inherits the checkpoint it is checked against, so a preflight that never passes
    // (blocked digest, missing tool) leaves that checkpoint reusable instead of erasing it.
    ...(snapshot.cwd || o.claimCheckout ? {checkpointDigest: o.retry?.run.checkpointDigest ?? null} : {}),
    status: 'running',
    startedAt: new Date().toISOString(),
    snapshot,
    nodes: states,
    ...(o.retry ? { retryOf: { runId: o.retry.run.id, nodeId: o.retry.nodeId } } : {}),
    loopState: structuredClone(o.retry?.run.loopState ?? { feedback: {}, cycles: {} }),
  };
  const emit = (e: EventBody) => o.onEvent?.({ ...e, runId: run.id, seq: seq++, ts: new Date().toISOString() });
  const save = () => o.onUpdate?.(run);
  const byId = new Map(snapshot.nodes.map((n) => [n.id, n]));
  // Artifacts are a readable copy of the run, not a second source of truth: a disk error never fails the run.
  const artifactTypes = new Set<WorkflowNode['type']>(['start', 'agent', 'review', 'router', 'vote', 'script', 'code', 'approval', 'plan', 'subworkflow', 'text', 'redact', 'discover', 'quality-gate', 'http', 'wait', 'file-read', 'file-write', 'git', 'json', 'filter', 'replace', 'variable']);
  const writeManifest = () => {
    if (!o.artifactDir) return;
    try {
      fs.mkdirSync(o.artifactDir, { recursive: true });
      const manifest = {
        runId: run.id, workflow: { id: snapshot.id, name: snapshot.name }, cwd: snapshot.cwd,
        status: run.status, startedAt: run.startedAt, ...(run.finishedAt ? { finishedAt: run.finishedAt } : {}), ...(run.error ? { error: run.error } : {}),
        nodes: snapshot.nodes.map((node) => {
          const nr = run.nodes[node.id];
          return { id: node.id, name: node.name || node.id, type: node.type, status: nr.status, startedAt: nr.startedAt, finishedAt: nr.finishedAt, ...(nr.exit ? { exit: nr.exit } : {}), ...(nr.error ? { error: nr.error } : {}) };
        }),
      };
      fs.writeFileSync(path.join(o.artifactDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    } catch { /* artifacts are optional */ }
  };
  const writeArtifacts = (node: WorkflowNode, nr: NodeRun) => {
    if (!o.artifactDir) return;
    try {
      fs.mkdirSync(o.artifactDir, { recursive: true });
      if (artifactTypes.has(node.type)) {
        const lines = [`# ${node.name || node.id}`, '', `- Type: ${node.type}`, `- Status: ${nr.status}`];
        if (nr.startedAt) lines.push(`- Started: ${nr.startedAt}`);
        if (nr.finishedAt) lines.push(`- Finished: ${nr.finishedAt}`);
        if (nr.exit) lines.push(`- Exit: ${nr.exit}`);
        if ((nr.history?.length ?? 0) > 0) lines.push(`- Loop round: ${(nr.history?.length ?? 0) + 1}`);
        if (nr.error) lines.push('', '## Error', '', nr.error);
        if (nr.outputs?.text) lines.push('', '## Output', '', nr.outputs.text);
        for (const [key, value] of Object.entries(nr.outputs ?? {})) if (!['text', 'stdout', 'stderr'].includes(key)) lines.push('', `## ${key}`, '', value);
        fs.writeFileSync(path.join(o.artifactDir, `${node.id}.md`), `${lines.join('\n')}\n`);
        if (node.type === 'code') fs.writeFileSync(path.join(o.artifactDir, `${node.id}.${CODE_EXT[node.config.language]}`), node.config.code);
      }
      writeManifest();
    } catch { /* artifacts are optional */ }
  };
  writeManifest();
  const usageByProvider = () => {
    const rounds = Object.values(run.nodes).flatMap((nr) => [...(nr.history ?? []), nr]);
    return rounds.reduce<Record<string, TokenUsage>>(
      (total, nr) => addUsageByProvider(total, nr.providerUsage) ?? total,
      {},
    );
  };
  const sessions = (run.loopState!.sessions ??= {});
  // A retry reruns these nodes. A node that keeps its conversation (reuseSession) resumes the session the failed
  // attempt ran in — recorded as NodeRun.sessionId even on failure — so the new round starts with its context
  // already loaded; the others start fresh, as before.
  if (retry) for (const nodeId of retry.executionNodes) {
    const sessionId = o.retry!.run.nodes[nodeId]?.sessionId;
    if (sessionId) sessions[nodeId] = { id: sessionId, rounds: 1 };
    else delete sessions[nodeId];
  }
  const startNode = snapshot.nodes.find((n) => n.type === 'start')!;
  const startCfg = startNode.config as { inputs: Record<string, string> };
  const startOut = () => run.nodes[startNode.id].outputs?.text ?? ''; // Start's task text, always available as {{start}}

  const forward = snapshot.edges.filter((e) => !e.loop);
  const downstream = (from: string) => {
    const seen = new Set<string>([from]);
    const stack = [from];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const e of forward) if (e.source === cur && !seen.has(e.target)) { seen.add(e.target); stack.push(e.target); }
    }
    return seen;
  };
  const ancestorsOf = (to: string) => {
    const seen = new Set<string>();
    const stack = [to];
    while (stack.length) {
      const cur = stack.pop()!;
      for (const e of forward) if (e.target === cur && !seen.has(e.source)) { seen.add(e.source); stack.push(e.source); }
    }
    return seen;
  };
  const edgeCounts: Record<string, number> = (run.edgeCounts = structuredClone(o.retry?.run.edgeCounts ?? {}));
  /** {{input}}: the output of the node(s) that fed this one — live incoming edges only; several are labelled. */
  const inputOf = (to: string) => {
    const from = forward.filter((e) => e.target === to && isLive(e)).map((e) => e.source).filter((v, k, a) => a.indexOf(v) === k);
    const text = (src: string) => {
      const r = run.nodes[src];
      return r.exit === ERROR_EXIT ? [`${byId.get(src)!.name || src} failed: ${r.error}`, r.outputs?.text].filter(Boolean).join('\n\n') : r.outputs?.text ?? '';
    };
    return from.length === 1 ? text(from[0]) : from.map((src) => `## From ${byId.get(src)!.name || src}\n\n${text(src)}`).join('\n\n');
  };
  /** {{in.<port>}}: what the wires labelled with that port carried in, blank-line separated when several arrive. */
  const inputPort = (id: string, port: string) => forward
    .filter((e) => e.target === id && e.targetPort === port && isLive(e))
    .map((e) => {
      const source = run.nodes[e.source];
      const value = source.outputs?.[port];
      if (value === undefined && port !== 'text') throw new Error(`"${byId.get(e.source)?.name || e.source}" did not publish the wired output "${port}"`);
      return value ?? source.outputs?.text ?? '';
    })
    .join('\n\n');
  /** A node's declared output ports: values the wires into other nodes can name, published on its outputs. */
  const publishPorts = (node: WorkflowNode, outputs: Record<string, string> | undefined) => {
    const ports = ('outputPorts' in node.config ? node.config.outputPorts : undefined) ?? {};
    if (!outputs || !Object.keys(ports).length) return;
    const lookup = nodeLookup(node.id);
    for (const [port, template] of Object.entries(ports)) outputs[port] = template.trim() ? render(template, (ref) => ref === 'output' ? outputs.text ?? '' : lookup(ref)) : outputs.text ?? '';
  };
  const feedback: Record<string, Feedback> = run.loopState!.feedback;
  const cycles = run.loopState!.cycles;
  // Variables set mid-run by Variable nodes: they shadow the saved runVars for every later node in this run.
  const runtimeVars: Record<string, string> = Object.create(null);
  if (o.retry) {
    const before = o.retry.run.nodes[o.retry.nodeId].variablesBefore;
    if (before) Object.assign(runtimeVars, before);
    else for (const id of order.slice(0,first)) {
      const saved = states[id];
      if (byId.get(id)?.type === 'variable' && saved.status === 'succeeded' && typeof saved.inputs?.name === 'string')
        runtimeVars[saved.inputs.name] = saved.outputs?.text ?? '';
    }
  }
  const exitOf = (r: NodeRun) => r.exit ?? r.outputs?.verdict;
  const foreachState: Record<string, ForEachState> = (run.loopState!.foreach ??= {});
  /** {{item}} / {{index}}: the nearest For each upstream. */
  const loopItem = (id: string, key: 'item' | 'index') => {
    const f = [...ancestorsOf(id)].filter((a) => byId.get(a)!.type === 'foreach').sort((a, b) => order.indexOf(b) - order.indexOf(a))[0];
    return f ? run.nodes[f].outputs?.[key] : undefined;
  };
  const isLive = (e: (typeof forward)[number]) => {
    const r = run.nodes[e.source];
    if (e.sourceHandle === ERROR_EXIT) return r.status === 'failed' && r.exit === ERROR_EXIT;
    return r.status === 'succeeded' && (!e.sourceHandle || exitOf(r) === e.sourceHandle);
  };
  /** {{nodes.<self>.output}}: the node's own latest completed output — the pass it committed, else its last loop round, else ''. */
  const selfRef = (id: string, key: string | undefined) => {
    const nr = run.nodes[id];
    return (nr.outputs ?? nr.history?.at(-1)?.outputs)?.[key ?? 'text'] ?? '';
  };
  const nodeLookup = (id: string) => (p: string) => {
    const [head, a, kind, key] = p.split('.');
    if (head === 'nodes' && a === id && (kind === 'output' && !key || kind === 'outputs' && key)) return selfRef(id, kind === 'output' ? undefined : key);
    if (head === 'in' && a && !kind) return inputPort(id, a);
    return p === 'input' ? inputOf(id) : p === 'loop.feedback' ? feedback[id]?.text ?? '' : p === 'loop.iteration' ? String(feedback[id]?.cycle ?? 0)
    : p === 'item' || p === 'index' ? loopItem(id, p) : lookup(p);
  };

  /**
   * F2: live config. Pull the current saved document and merge its editable fields into this run's
   * snapshot — each node's `config` (re-resolving its skills) plus the workflow's `settings`, `runVars`,
   * and `skills`. Structure (nodes, edges, types, order, `cwd`, providers) stays frozen on the snapshot.
   * A live document that fails validation is skipped entirely, so a broken edit never half-applies.
   */
  const applyLiveConfig = () => {
    if (!o.liveDoc) return;
    let live: unknown;
    try { live = o.liveDoc(); } catch { return; }
    if (!live) return;
    const { issues, doc: liveDoc } = validate(live, providers);
    if (!liveDoc || issues.some((issue) => issue.severity === 'error')) return;
    // Run limits and verification requirements stay fixed until a new run or explicit retry.
    snapshot.settings = { ...liveDoc.settings, ...(policy ? { execution:policy } : {}) };
    if (!policy) delete snapshot.settings.execution;
    snapshot.runVars = liveDoc.runVars;
    snapshot.skills = liveDoc.skills;
    const liveById = new Map(liveDoc.nodes.map((n) => [n.id, n]));
    for (const node of snapshot.nodes) {
      const liveNode = liveById.get(node.id);
      // Record accuracy: this rewrites every node's config from the live document, including nodes
      // that already ran — their recorded attempt used the config they started with, which the
      // snapshot does not separately preserve (downstream retries compare structure only).
      if (liveNode && liveNode.type === node.type) node.config = liveNode.config;
      // Re-resolve from the FRESH snapshot.skills, deliberately not nodeSkills(): on a later attempt
      // node.resolvedSkills is already populated and nodeSkills() would prefer it over the live skills.
      node.resolvedSkills = structuredClone(node.skillIds.flatMap((skillId) => snapshot.skills.find((s) => s.id === skillId) ?? []));
    }
  };

  const testsCode = BUILTIN_LIBRARY.find(n=>n.id==='project-tests')?.config.code;
  const verifyFresh = () => {
    verifyCompletion(run);
    const required = policy?.verifyNodes ?? [];
    const checks = Object.entries(run.nodes).filter(([id,r])=>required.includes(id) || r.verifiedDigest);
    if (!checks.length) return;
    const current = workspaceDigest(snapshot.cwd || process.cwd());
    for (const [id,node] of checks) if (node.verifiedDigest !== current)
      throw Error('Workspace changed since check ' + id + '. Run verification again before accepting the result.');
  };
  let checked = false;
  // A fresh run has no earlier checkpoint to compare; a retry sets this only after its digest matches.
  let checkpointVerified = !o.retry;
  const checkPrerequisites = () => {
    if (checked) return;
    if (o.retry) {
      if (originalCwd && snapshot.cwd) o.claimCheckout?.(snapshot.cwd);
      const digest=o.retry.run.checkpointDigest;
      if (digest === null || (digest !== undefined && workspaceDigest(snapshot.cwd || process.cwd()) !== digest))
        throw Error('Workspace changed or the checkpoint was interrupted. Start a fresh run.');
    } else if (originalCwd) {
      snapshot.cwd=isolatedCheckout(originalCwd);
      o.claimCheckout?.(snapshot.cwd);
      emit({type:'stdout',nodeId:snapshot.nodes.find(n=>n.type==='start')!.id,text:'Isolated worktree: '+snapshot.cwd});
      save();
    }
    checkpointVerified = true;
    checked=true;
    if (!policy) return;
    const commands: string[] = [];
    if (policy.checkTools) for (const n of snapshot.nodes) {
      if (retry && !retry.executionNodes.has(n.id)) continue;
      if (n.type === 'script' || n.type === 'code') {
        const cmd = n.type === 'script' ? n.config.command : n.config.command || interpreter(n.config.language);
        if (!cmd.includes('{{')) commands.push(cmd);
      } else if ('prompt' in n.config) {
        const r = resolveProvider(n.config, providers, startProvider(snapshot), acpExecutable);
        commands.push(r.acp?.command ?? r.command);
      }
    }
    preflight(snapshot,commands);
    run.fileBaseline = captureBaseline(snapshot,o.retry?.run.fileBaseline);
  };
  /** Run one node (with its retries) and record the result on its NodeRun. */
  const execute = async (id: string) => {
    const node = byId.get(id)!;
    const nr = run.nodes[id];
    while (true) {
      nr.attempt++;
      if (Object.keys(runtimeVars).length) nr.variablesBefore = { ...runtimeVars };
      nr.status = 'running';
      nr.startedAt = new Date().toISOString();
      delete nr.error; delete nr.finishedAt; delete nr.exitCode; delete nr.exit; delete nr.inputs; delete nr.sessionId;
      emit({ type: 'node', nodeId: id, status: 'running', attempt: nr.attempt });
      save();
      applyLiveConfig(); // F2: a not-yet-run node picks up config/settings/runVars/skills edits made since the run started
      // F2: the node's own config is live too — its retry budget and session-reuse flag are read after the merge.
      const reuse = 'reuseSession' in node.config && node.config.reuseSession;
      const maxAttempts = 1 + ('retries' in node.config ? node.config.retries : 0);
      // F1: this attempt's Stop handle, combined with the run signal so a Stop aborts only this node.
      const nodeAbort = new AbortController();
      o.onNodeAbort?.(id, nodeAbort);
      const attemptSignal = o.signal ? AbortSignal.any([o.signal, nodeAbort.signal]) : nodeAbort.signal;
      const spent: Record<string,TokenUsage> = Object.create(null);
      let accounted = false;
      delete nr.bypassed;
      let terminal = false;
      try {
        budget.check();
        try { checkPrerequisites(); }
        catch (error) { throw new RunLimit('Preflight failed: ' + (error as Error).message); }
        if (node.type === 'end') {
          try { verifyFresh(); }
          catch (error) { throw new RunLimit('Verification failed: ' + (error as Error).message); }
        }
        const fields = node.type === 'agent' ? policy?.handoffs?.[id] : undefined;
        const version = promptVersion(node,fields);
        if (version) nr.promptVersion = version;
        // Resolve named inputs inside the error boundary so a missing wired value fails this node cleanly.
        const carried = [...new Set(forward.filter((e) => e.target === id && e.targetPort && isLive(e)).map((e) => e.targetPort!))];
        if (carried.length) nr.ports = Object.fromEntries(carried.map((port) => [port, inputPort(id, port)]));
        else delete nr.ports;
        delete nr.verifiedDigest;
        const verifyHere = policy?.verifyNodes?.includes(id) || (node.type==='code' && node.config.code===testsCode);
        const before = verifyHere ? workspaceDigest(snapshot.cwd || process.cwd()) : undefined;
        const r = await executors[node.type](node as never, {
          retrying: !!retry || nr.attempt > 1,
          recordSpend(provider,usage) { spent[provider] = addUsage(spent[provider],usage)!; },
          budget, doc: snapshot, signal: attemptSignal, killGraceMs: o.killGraceMs, providers, feedback: feedback[id],
          lookup: nodeLookup(id),
          emit, setPid: (pid) => { nr.pid = pid; save(); },
          setInputs: (inputs) => { nr.inputs = inputs; save(); },
          notify: o.notify,
          session: reuse ? sessions[id] : undefined,
          round: (nr.history?.length ?? 0) + 1,
          usageByProvider,
          forEach: () => foreachState[id], parents: o.parents ?? [], loadWorkflow: o.loadWorkflow,
          gate: { run, artifactDir: o.artifactDir, cwd: snapshot.cwd ?? process.cwd() },
          setVar: (name, value) => { runtimeVars[name] = value; },
          setForEach: (st) => { foreachState[id] = st; },
          approve: async (message, text, form) => {
            if (!o.onApproval) throw new Error('this step waits for a person to approve it; run the workflow from the app');
            nr.waiting = { message, text, ...(form ? { form } : {}) }; save();
            o.notify?.({ title: `Approval needed: ${node.name || id}`, message });
            try { return await untilAborted(o.onApproval({ runId: run.id, nodeId: id, message, text, ...(form ? { form } : {}) }), attemptSignal); }
            finally { delete nr.waiting; save(); }
          },
          runChild: (doc) => runWorkflow(doc, {
            parentBudget: budget, runId: `${run.id}-${id}`, signal: attemptSignal, killGraceMs: o.killGraceMs, providers, loadWorkflow: o.loadWorkflow, notify: o.notify,
            ...(o.artifactDir ? { artifactDir: path.join(o.artifactDir, `sub-${id}`) } : {}),
            // Approvals inside the child surface on this node, so the person sees them on the canvas they're watching.
            onApproval: o.onApproval && (async (req) => {
              nr.waiting = { message: req.message, text: req.text, ...(req.form ? { form: req.form } : {}) }; save();
              try { return await o.onApproval!({ ...req, runId: run.id, nodeId: id }); } finally { delete nr.waiting; save(); }
            }),
            parents: [...(o.parents ?? []), snapshot.id],
            onEvent: (e) => {
              if (e.type === 'text' || e.type === 'stdout' || e.type === 'stderr' || e.type === 'acp') emit({ ...e, nodeId: id });
              else if (e.type === 'node' && e.status !== 'pending') emit({ type: 'stdout', nodeId: id, text: `[${e.nodeId}] ${e.status}${e.error ? `: ${e.error}` : ''}` });
            },
          }),
        });
        const { usage: attemptUsage, providerUsage: attemptProviderUsage, sessionId, ...result } = r;
        Object.assign(nr, result);
        if (result.inputs.bypassed) nr.bypassed = true;
        publishPorts(node, nr.outputs);
        if (attemptUsage) nr.usage = addUsage(nr.usage, attemptUsage);
        if (attemptProviderUsage) nr.providerUsage = addUsageByProvider(nr.providerUsage, attemptProviderUsage);
        accounted = true;
        if (fields && nr.outputs) Object.assign(nr.outputs, handoff(nr.outputs.text,fields));
        budget.check();
        if (before && (!r.exit || ['pass','valid','true','approved'].includes(r.exit))) {
          if (workspaceDigest(snapshot.cwd || process.cwd()) !== before)
            throw new RunLimit('Workspace changed during check '+id+'. Verify on a stable workspace.');
          nr.verifiedDigest=before;
        }
        if (sessionId) {
          nr.sessionId = sessionId;
          // Count rounds in one conversation. A fresh round restarts the count, including the fallback after a
          // conversation the provider had already dropped.
          const prior = sessions[id];
          const rounds = r.inputs.sessionResumed === true && prior ? prior.rounds + 1 : 1;
          const maxRounds = ('maxSessionRounds' in node.config ? node.config.maxSessionRounds : undefined) ?? 5;
          if (rounds >= maxRounds) delete sessions[id];
          else sessions[id] = { id: sessionId, rounds };
        } else if (reuse) delete sessions[id]; // a reusable node that named no conversation cannot continue one
        nr.status = 'succeeded' as NodeStatus;
      } catch (e) {
        const err = e as Error & { result?: Partial<NodeResult>; cancelled?: boolean };
        const { usage, providerUsage, ...result } = err.result ?? {};
        const attemptProviderUsage = accounted ? undefined : Object.keys(spent).length ? spent : providerUsage;
        const attemptUsage = accounted ? undefined : Object.keys(spent).length
          ? Object.values(spent).reduce<TokenUsage | undefined>((sum,u)=>addUsage(sum,u),undefined) : usage;
        Object.assign(nr, { error: err.message, ...result });
        if (attemptUsage) nr.usage = addUsage(nr.usage, attemptUsage); // failed attempts still spend tokens
        if (attemptProviderUsage) nr.providerUsage = addUsageByProvider(nr.providerUsage, attemptProviderUsage);
        try { budget.check(); }
        catch (limit) { terminal = true; nr.error = (limit as Error).message; }
        if (terminal || e instanceof RunLimit) {
          terminal = true;
          run.status = 'failed';
          run.error = nr.error;
        }
        delete sessions[id]; // never continue a conversation whose round failed
        nr.status = err.cancelled ? 'cancelled' : 'failed';
      } finally {
        o.onNodeAbort?.(id, undefined); // F1: the attempt has settled; its Stop handle no longer applies
      }
      nr.finishedAt = new Date().toISOString();
      // F1: a node the human stopped pauses before it can produce a result — don't write an artifact for
      // an attempt whose output is discarded; the restart overwrites the file (or the run ends without one).
      const pausesForStop = nr.status === 'cancelled' && !o.signal?.aborted && !!o.onNodeStopped;
      if (!pausesForStop) writeArtifacts(node, nr);
      emit({ type: 'node', nodeId: id, status: nr.status, attempt: nr.attempt, error: nr.error });
      save();
      // F1: a node the human stopped (not a run abort) pauses for "Start again" before the loop decides.
      if (nr.status === 'cancelled' && !o.signal?.aborted && o.onNodeStopped) {
        nr.waiting = { message: `${node.name || id} was stopped`, text: '', kind: 'stopped' };
        save();
        o.notify?.({ title: `${node.name || id} stopped`, message: 'Start again to run it, or Stop the run to end it.' });
        let restarted = false;
        try {
          await untilAborted(o.onNodeStopped(id), o.signal);
          restarted = true;
        } catch { /* the run was aborted instead → fall through and end cancelled */ }
        finally { delete nr.waiting; save(); }
        if (restarted) continue; // another attempt, just as it would start the first time
      }
      if (terminal || nr.status !== 'failed' || nr.attempt >= maxAttempts || o.signal?.aborted) break;
    }
  };
  /** Nodes later in the order that share a succeeded Parallel parent with `id` and are ready now. */
  const parallelSiblings = (id: string, from: number) => {
    const parents = forward.filter((e) => e.target === id && byId.get(e.source)!.type === 'parallel' && run.nodes[e.source].status === 'succeeded').map((e) => e.source);
    if (!parents.length) return [];
    return order.slice(from).filter((t) => run.nodes[t].status === 'pending'
      && forward.some((e) => e.target === t && parents.includes(e.source))
      && forward.every((e) => e.target !== t || run.nodes[e.source].status !== 'pending'));
  };
  /** Nodes later in the order that share a succeeded Serial parent with `id` and are ready now. */
  const serialSiblings = (id: string, from: number) => {
    const parents = forward.filter((e) => e.target === id && byId.get(e.source)!.type === 'serial' && run.nodes[e.source].status === 'succeeded').map((e) => e.source);
    if (!parents.length) return [];
    return order.slice(from).filter((t) => run.nodes[t].status === 'pending'
      && forward.some((e) => e.target === t && parents.includes(e.source))
      && forward.every((e) => e.target !== t || run.nodes[e.source].status !== 'pending'));
  };
  const batched = new Set<string>(); // already executed together with an earlier Parallel sibling
  const kept = new Set<string>(); // a body past its last round (For each items, Loop rounds): keeps its results while the scheduler passes it again

  const lookup = (path: string): string | undefined => {
    const [head, a, b, c] = path.split('.');
    if (head === 'start' && !a) return startOut();
    if (head === 'inputs') return startCfg.inputs[a] ?? (a === 'task' ? startOut() : undefined);
    if (head === 'vars') return runtimeVars[path.slice(5)] ?? snapshot.runVars?.[path.slice(5)];
    if (head === 'project' && a === 'cwd') return snapshot.cwd ?? process.cwd();
    if (head === 'nodes' && b === 'outputs') return run.nodes[a]?.outputs?.[c] ?? ''; // not run yet: empty text
    if (head === 'nodes' && b === 'output' && !c) return run.nodes[a]?.outputs?.text ?? ''; // {{nodes.<id>.output}} = outputs.text
    if (head === 'nodes' && b === 'input' && !c) return inputOf(a); // {{nodes.<id>.input}} = what fed that node
    return undefined;
  };

  emit({ type: 'run', status: 'running' });
  save();

  // A loop rewind lands back on its target even when the only forward edge into that target now
  // comes from an untaken exit (template-refactor: tests pass, yet the test guard loops to
  // fix-test, whose forward incoming edge is tests:fail). Loop edges are not in `forward`, so
  // without this the target is branch-skipped, the guard re-runs by falling through and the loop
  // exhausts without the fixer ever running.
  let forcedRun: string | undefined;
  for (let i = first; i < order.length; ) {
    const id = order[i++];
    const node = byId.get(id)!;
    const nr = run.nodes[id];
    const forced = forcedRun === id;
    if (forcedRun === id) forcedRun = undefined;
    if (kept.has(id)) continue;
    const pre = batched.delete(id);
    if (pre && (run.status as RunStatus) !== 'running') continue; // ran alongside a sibling that ended the run
    if (!pre && (o.signal?.aborted || (run.status as RunStatus) !== 'running')) {
      nr.status = o.signal?.aborted ? 'cancelled' : 'skipped';
      emit({ type: 'node', nodeId: id, status: nr.status, attempt: nr.attempt });
      continue;
    }
    // Branching: run when at least one incoming edge is live (source succeeded, and for exits the taken one matches).
    // Nodes only reachable through untaken exits are skipped; joins run if any branch reached them.
    const incoming = forward.filter((e) => e.target === id);
    if (!pre && !forced && incoming.length && !incoming.some(isLive)) {
      nr.status = 'skipped';
      emit({ type: 'node', nodeId: id, status: 'skipped', attempt: 0 });
      continue;
    }
    if (!pre) {
      const serialBatch = serialSiblings(id, i).filter((t) => forward.some((e) => e.target === t && isLive(e)));
      if (serialBatch.length) {
        // A failed sibling does not stop the batch, but an aborted run must not start the next one:
        // unstarted siblings stay out of `batched` so the scheduler marks them cancelled itself.
        const ran: string[] = [];
        for (const t of [id, ...serialBatch]) {
          if (o.signal?.aborted || (run.status as RunStatus) !== 'running') break;
          await execute(t);
          ran.push(t);
        }
        for (const t of ran.slice(1)) batched.add(t);
      } else {
        const parallelBatch = parallelSiblings(id, i).filter((t) => forward.some((e) => e.target === t && isLive(e)));
        await Promise.all([id, ...parallelBatch].map(execute));
        for (const t of parallelBatch) batched.add(t);
      }
    }
    if (nr.status === 'succeeded') {
      const exits = exitsOf(node);
      const takes = (e: (typeof snapshot.edges)[number]) => !e.sourceHandle || e.sourceHandle === nr.exit;
      // The loop this decision leads into: one leaving this node directly, or — for a branching node — one reached
      // through the chosen exit that comes back here (review.bad → fixer → back to review). The budget is
      // checked HERE, so an exhausted loop never runs its body one extra time.
      const direct = snapshot.edges.find((e) => e.loop && e.source === id && takes(e));
      let guard = direct;
      if (!guard && exits) {
        const entered = new Set<string>();
        const pending = forward.filter(e => e.source === id && takes(e)).map(e => e.target);
        while (pending.length) {
          const next = pending.pop()!;
          // A later branching node owns its decision and budget; stop before crossing that gate.
          if (entered.has(next) || exitsOf(byId.get(next)!)) continue;
          entered.add(next);
          for (const e of forward) if (e.source === next) pending.push(e.target);
        }
        const back = new Set([id, ...ancestorsOf(id)]);
        guard = snapshot.edges.find((e) => e.loop && entered.has(e.source) && back.has(e.target));
      }
      let rewound = false;
      if (guard?.loop) {
        const done = cycles[guard.id] ?? 0;
        // A For each that still has items bounds its own loop, and so does a Loop node's round count.
        const head = byId.get(guard.target)!;
        const iterating = head.type === 'foreach' && !!foreachState[head.id] && !foreachState[head.id].finished;
        const bounded = iterating || head.type === 'loop';
        // The rounds on show: a Loop node sets its own, every other loop carries its budget on the connection.
        const maxCycles = head.type === 'loop' ? head.config.maxCycles : guard.loop.maxCycles;
        const { onExhausted } = guard.loop;
        if (!bounded && repeatedFailure(nr,policy?.repeatLimit,done)) {
          nr.status = 'failed';
          nr.error = 'Stopped after ' + policy!.repeatLimit + ' identical failures at ' + id + '. Inspect the evidence before retrying.';
          emit({type:'node',nodeId:id,status:'failed',attempt:nr.attempt,error:nr.error});
        } else if (!bounded && done >= maxCycles) {
          emit({ type: 'loop', nodeId: guard.source, target: guard.target, cycle: done, maxCycles, exhausted: true });
          const reason = `loop back to "${guard.target}" exhausted after ${maxCycles} round(s)`;
          // A routing node can hand the run to its "exhausted" exit instead of failing or pretending another verdict.
          const canExit = canTakeExhaustedExit(node) && forward.some((e) => e.source === id && e.sourceHandle === EXHAUSTED_EXIT);
          if (onExhausted === 'continue') {
            if (exits) nr.exit = exits.find((x) => x !== nr.exit);
          } else if (onExhausted === 'exit' && canExit) nr.exit = EXHAUSTED_EXIT;
          else {
            nr.status = 'failed';
            nr.error = onExhausted === 'exit' && canTakeExhaustedExit(node)
              ? `${reason}; connect the "${EXHAUSTED_EXIT}" exit of "${node.name || id}"`
              : reason;
          }
        } else if (direct) {
          cycles[direct.id] = done + 1;
          edgeCounts[direct.id] = (edgeCounts[direct.id] ?? 0) + 1;
          // A rejected approval loops back with the reviewer's note, not just the text it passed on.
          const note = ['approval', 'plan'].includes(byId.get(id)!.type) && nr.exit === 'reject' ? nr.outputs?.note?.trim() : '';
          // Rounds count per loop target, not per connection: a body leaving through two exits (good and bad) still
          // advances one round per pass, so the head's own round budget stays right.
          const round = (feedback[direct.target]?.cycle ?? 0) + 1;
          feedback[direct.target] = { from: node.name || id, text: note || nr.outputs!.text, cycle: round, ...(direct.targetPort ? { port: direct.targetPort } : {}) };
          emit({ type: 'loop', nodeId: id, target: direct.target, cycle: round, maxCycles });
          const reset = downstream(direct.target);
          kept.clear();
          // The last round: only the head node and its other branch run again, so the body keeps its final results.
          const lastRound = () => {
            const up = new Set([...ancestorsOf(direct.source), direct.source]);
            for (const b of reset) if (b !== direct.target && up.has(b)) { reset.delete(b); kept.add(b); }
          };
          const headNode = byId.get(direct.target)!;
          if (iterating) {
            const st = foreachState[direct.target];
            st.results.push(nr.outputs!.text);
            if (st.index >= st.items.length) lastRound();
            // Each item gets fresh budgets for the loops inside the body.
            for (const e of snapshot.edges) if (e.loop && e !== direct && reset.has(e.source) && e.target !== direct.target) delete cycles[e.id];
          } else if (headNode.type === 'loop' && round >= headNode.config.maxCycles) lastRound();
          batched.clear();
          for (const d of reset) {
            if (d !== direct.target) { delete feedback[d]; delete foreachState[d]; }
            const { history = [], ...prev } = run.nodes[d];
            if (prev.status !== 'pending') run.nodes[d] = { status: 'pending', attempt: 0, history: [...history, prev] };
          }
          i = order.indexOf(direct.target);
          forcedRun = direct.target;
          rewound = true;
        }
      }
      if (nr.status === 'succeeded' && !rewound) for (const e of forward) if (e.source === id && (!e.sourceHandle || e.sourceHandle === nr.exit)) edgeCounts[e.id] = (edgeCounts[e.id] ?? 0) + 1;
      save();
      if (rewound) continue;
    }
    if (nr.status === 'cancelled' || o.signal?.aborted) run.status = 'cancelled';
    else if ((run.status as RunStatus) === 'failed') continue;
    else if (nr.status === 'failed' && (node.config as { errorExit?: boolean }).errorExit) {
      // Handled failure: the node stays failed, the run continues through its error exit.
      nr.exit = ERROR_EXIT;
      for (const e of forward) if (e.source === id && e.sourceHandle === ERROR_EXIT) edgeCounts[e.id] = (edgeCounts[e.id] ?? 0) + 1;
      emit({ type: 'stdout', nodeId: id, text: `failed; continuing through the error exit` });
      save();
    }
    else if (nr.status === 'failed') { run.status = 'failed'; run.error = `${node.name || id}: ${nr.error}`; }
  }

  if ((run.status as RunStatus) === 'running') {
    try { budget.check(); verifyFresh(); run.status = 'succeeded'; }
    catch (error) { run.status = 'failed'; run.error = (error as Error).message; }
  }
  if (run.status !== 'succeeded' && checkpointVerified && run.checkpointDigest !== undefined) {
    try { run.checkpointDigest=workspaceDigest(snapshot.cwd || process.cwd()); }
    catch { run.checkpointDigest=null; }
  }
  run.finishedAt = new Date().toISOString();
  writeManifest();
  emit({ type: 'run', status: run.status, error: run.error });
  save();
  return run;
}

function fail(message: string, result: Partial<NodeResult>, cancelled = false): never {
  throw Object.assign(new Error(message), { result, cancelled });
}

function checkProc(p: ProcResult, inputs: Record<string, unknown>, outputs: Record<string, string>, timeoutMs: number, usage?: TokenUsage, providerUsage?: Record<string, TokenUsage>, sessionId?: string) {
  // sessionId rides the failure result so a failed attempt records the conversation it ran in (F3 retry-resume).
  const result = { inputs, outputs, exitCode: p.exitCode, ...(usage ? { usage } : {}), ...(providerUsage ? { providerUsage } : {}), ...(sessionId ? { sessionId } : {}) };
  if (p.cancelled) fail('cancelled', result, true);
  if (p.timedOut) fail(`timed out after ${timeoutMs} ms`, result);
  if (p.error) fail(p.error, result);
  if (p.exitCode !== 0) fail(`exited with code ${p.exitCode}${p.stderr ? `: ${p.stderr.trim().slice(-500)}` : ''}`, result);
}

/** The http node's response cap. The body is server-controlled data that lands in the run record and
 *  artifacts, so it is bounded like every other untrusted input (webhook payloads 64 KiB, file-read 10 MiB). */
export const HTTP_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

/** Read a response body under a hard byte cap: the declared length is checked first, then the body is
 *  streamed with a running count, so a lying header or a chunked flood cannot exhaust memory. The error
 *  carries `capped` so the executor can fail the node with the cap message instead of a transport one. */
async function readCappedText(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw Object.assign(new Error(`http response exceeds the ${maxBytes}-byte cap (content-length ${declared})`), { capped: true });
  }
  if (!res.body) return res.text();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const result = await reader.read();
    if (result.done) break;
    size += result.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw Object.assign(new Error(`http response exceeds the ${maxBytes}-byte cap`), { capped: true });
    }
    chunks.push(result.value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Refuse symlink components in a cwd-relative path: the traversal guard is about where bytes
 *  actually land, and a symlinked folder (or the entry itself) points the operation outside the
 *  project. Walks the existing prefix only — the first missing segment is created fresh by the
 *  caller, so everything below it cannot be a symlink. A dangling symlink still lstats as one. */
function assertRealPath(root: string, rel: string, label: string, result: Partial<NodeResult>): void {
  let probe = root;
  for (const segment of rel.split(/[\\/]/)) {
    probe = path.join(probe, segment);
    let st: fs.Stats;
    try { st = fs.lstatSync(probe); } catch { return; }
    if (st.isSymbolicLink()) fail(`${label}: "${rel}" passes through the symlink "${segment}" — the project folder guard follows real paths only`, result);
  }
}

// Every node runs in the workflow's project folder (headless runs without one use the current directory).

/**
 * The parent input answers every run-input question in the child. {{ask}} takes it verbatim; a child
 * {{fileRead}} wants file CONTENTS and a child {{filePath}} wants a real path, so the input is read like
 * a terminal answer for those kinds — trimmed, dequoted, ~-expanded, resolved against the folder the child
 * runs in (this project's, else the child's own), and required to name an existing file. A blank input
 * answers every question with ''. A clear failure beats a silent raw-text answer the child never meant.
 * Every child tag of the kind reads the same file the one input names.
 */
function childAnswers(saved: Workflow, input: string, cwd: string): Record<string, string> {
  const defs = findAskDefinitions(saved);
  const answers: Record<string, string> = Object.fromEntries(defs.map((d) => [d.key, input]));
  for (const kind of ['fileRead', 'filePath'] as const) {
    const targets = defs.filter((d) => d.kind === kind);
    if (!targets.length) continue;
    try {
      const value = resolveRunInput(kind, input, cwd);
      for (const d of targets) answers[d.key] = value;
    } catch (e) {
      const what = kind === 'fileRead' ? 'could not read its input as a Markdown/text file' : 'could not use its input as a file path';
      throw new Error(`sub-workflow {{${kind}}} ${what}: ${(e as Error).message}`);
    }
  }
  return answers;
}

const resolveCwd = (ctx: Ctx) => ctx.doc.cwd || process.cwd();

type Executor<N extends WorkflowNode> = (node: N, ctx: Ctx) => Promise<NodeResult>;

/** The approval gate: shared by the Approval and Plan nodes — waits, then the edited response or reject note goes on. */
const planGate: Executor<ApprovalNode | PlanNode> = async (n, ctx) => {
  const message = render(n.config.message, ctx.lookup);
  const input = ctx.lookup('input') ?? '';
  const form = 'form' in n.config ? n.config.form : undefined;
  // Prefilled answers: a field with defaultFrom starts from a rendered reference instead of nothing. A note is shown
  // but never answered, so it carries no value.
  const values = form ? Object.fromEntries(form.fields.filter((f) => f.type !== 'note').map((f) => [f.key, f.defaultFrom?.trim() ? render(f.defaultFrom, ctx.lookup) : ''])) : {};
  const inputs = { message, ...(form ? { form: values } : {}) };
  ctx.setInputs(inputs);
  const d = await ctx.approve(message, input, form ? { title: form.title, fields: form.fields, values } : undefined);
  // The dialog's response is a template too, so a person can use {{input}} or {{nodes.<id>.output}}.
  const text = d.text === undefined ? input : render(d.text, ctx.lookup);
  const note = d.note === undefined ? '' : render(d.note, ctx.lookup).trim();
  const outputs: Record<string, string> = { text, note, decision: d.approved ? 'approved' : 'rejected' };
  // A rejection is not a continuation: only an approval has to carry complete answers.
  if (form && d.approved) {
    const answers = d.form ?? {};
    const problems = validateFormAnswers(form, answers);
    if (problems.length) fail(`the answer is incomplete: ${problems.join('; ')}`, { inputs, outputs, exitCode: null, exit: 'approve' });
    // Publish only visible, answered fields: a hidden field cannot leak a prefilled value.
    outputs.form = JSON.stringify(Object.fromEntries(form.fields
      .filter((field) => field.type !== 'note' && formFieldVisible(field, answers))
      .map((field) => [field.key, answers[field.key]])));
  }
  return { inputs, outputs, exitCode: null, exit: d.approved ? 'approve' : 'reject' };
};


const executors: { [T in WorkflowNode['type']]: Executor<Extract<WorkflowNode, { type: T }>> } = {
  // Start runs no AI: its task text ({{ask:Question}} answers were filled in before the run) is the {{start}} value
  // that every node can reference. An empty task simply becomes ''.
  start: async (n, ctx) => ({
    inputs: {},
    outputs: { ...n.config.inputs, text: render(fullPrompt({ ...n.config, prompt: n.config.text }), ctx.lookup) },
    exitCode: null,
  }),
  end: async (_n, ctx) => {
    const byProvider = ctx.usageByProvider();
    const entries = Object.entries(byProvider);
    const outputs: Record<string, string> = {};
    if (entries.length) {
      const providerName = (id: string) => ctx.providers.find((p) => p.id === id)?.name ?? id;
      const lines = entries.map(([id, usage]) => `${providerName(id)} (${id}): ${formatUsage(usage)}`);
      const total = entries.reduce<TokenUsage | undefined>((sum, [, usage]) => addUsage(sum, usage), undefined)!;
      lines.push(`Total: ${formatUsage(total)}`);
      outputs.text = `Token usage by provider:\n${lines.join('\n')}`;
      outputs.providerUsage = JSON.stringify(byProvider);
    }
    return { inputs: {}, outputs, exitCode: null };
  },

  agent: (n, ctx) => runAgent(n, ctx),

  review: async (n, ctx) => {
    const roles = n.config.roles?.length ? n.config.roles : undefined;
    // One independent reviewer per role; without roles, one reviewer holds the whole review.
    const runs = roles
      ? await settleAgents(roles.map((role) => runAgent(
        { ...n, config: { ...n.config, ...(role.model ? { model: role.model } : {}), ...(role.effort ? { effort: role.effort } : {}) } },
        ctx,
        { session: false, mockRole: role.key, suffix: `\n\n## Your role: ${role.label || role.key}${role.focus.trim() ? `\n${role.focus.trim()}` : ''}\n\nEmit exactly one review — for the role named above — and exactly one final JSON block for that role; any other role heading, any other role's verdict, or any additional JSON block is a contract failure.\n\n${routingPrompt(n)}` },
      )))
      : [await runAgent(n, ctx, { suffix: `\n\n${routingPrompt(n)}` })];
    const parsed = runs.map((r) => {
      const v = parseVerdict(r.outputs.text);
      if (!v) fail('reviewer did not end with a JSON issue list or "VERDICT: GOOD" / "VERDICT: BAD"', r);
      return v;
    });
    const labelled = (k: number) => roles?.[k].label || roles?.[k].key || '';
    // Merge: every role's findings carry its label. A finding that names an agreed requirement is a concern for the
    // person, never blocking — the checklist below still enforces coverage of the plan's ids.
    const issues = parsed.flatMap((v, k): ReviewIssue[] => {
      if (!roles) return v.issues ?? [];
      if (v.review) return v.review.issues.map((issue) => ({ ...issue, role: issue.role ?? labelled(k), ...(issue.requirement ? { severity: 'minor' as const } : {}) }));
      // A role that answered the old way still blocks when it says BAD.
      return v.verdict === 'bad' ? [{ severity: 'major', title: 'reported blocking problems', role: labelled(k) }] : [];
    });
    const summaries = parsed.flatMap((v, k) => v.review?.summary ? [`- **${labelled(k) || 'review'}**: ${v.review.summary}`] : []);
    const checklists = parsed.flatMap((v) => v.review?.checklist ?? []);
    const hasReview = roles !== undefined || parsed.some((v) => v.review);
    const review: Review | undefined = hasReview
      ? { issues, ...(summaries.length ? { summary: summaries.join('\n') } : {}), ...(checklists.length ? { checklist: checklists } : {}) }
      : undefined;
    const merged: Review | undefined = review ? { ...review, issues: mergeChecklist(review, ctx.lookup('input') ?? '') } : undefined;
    // The checklist can turn a clean review into a blocking one, so the verdict follows the merged issue list.
    const verdict = merged ? (blockingIssues(merged).length ? 'bad' : 'good') : parsed[0].verdict;
    const text = roles ? runs.map((r, k) => `## ${labelled(k)}\n\n${r.outputs.text}`).join('\n\n') : runs[0].outputs.text;
    const outputs = { ...runs[0].outputs, text, verdict } as Record<string, string>;
    if (merged) {
      outputs.review = JSON.stringify(merged, null, 2);
      outputs.issues = formatIssues(blockingIssues(merged));
    }
    const usage = runs.reduce<TokenUsage | undefined>((sum, r) => addUsage(sum, r.usage), undefined);
    const providerUsage = runs.reduce<Record<string, TokenUsage> | undefined>((sum, r) => addUsageByProvider(sum, r.providerUsage), undefined);
    return { ...runs[0], inputs: { ...runs[0].inputs, ...(roles ? { prompt: runs.map((r) => String(r.inputs.prompt ?? '')).join('\n\n') } : {}) }, outputs, exit: verdict, usage, providerUsage };
  },

  script: (n, ctx) => runCommand(n, ctx, render(n.config.command, ctx.lookup)),

  code: async (n, ctx) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-code-'));
    const file = path.join(dir, `script.${CODE_EXT[n.config.language]}`);
    fs.writeFileSync(file, n.config.code);
    try {
      const v = (p: string) => ctx.lookup(p) ?? '';
      // ponytail: inputs ride in env vars (and stdin); move to files if outputs outgrow the OS env limit (~1 MB).
      const env = { ORC_INPUT: v('input'), ORC_START: v('start'), ORC_ITEM: v('item'), ORC_INDEX: v('index'), ORC_FEEDBACK: v('loop.feedback'), ORC_PROJECT: v('project.cwd') };
      return await runCommand(n, ctx, n.config.command?.trim() || interpreter(n.config.language), [file], env, v('input'));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },

  router: async (n, ctx) => {
    const { routes } = n.config;
    const r = await runAgent(n, ctx, { suffix: `\n\n${routingPrompt(n).replaceAll('{{routes}}', routes.join(', '))}` });
    const route = parseRoute(r.outputs.text, routes);
    if (!route) fail(`router did not end with "ROUTE: <name>" naming one of ${routes.join(', ')}`, r);
    return { ...r, outputs: { ...r.outputs, route }, exit: route };
  },

  condition: async (n, ctx) => {
    const c = n.config;
    const value = render(c.value, ctx.lookup);
    const inputs = { value, pattern: c.pattern, match: c.match };
    ctx.setInputs(inputs);
    const norm = (t: string) => (c.ignoreCase ? t.toLowerCase() : t);
    const hit = c.match === 'regex' ? new RegExp(c.pattern, c.ignoreCase ? 'i' : '').test(value)
      : c.match === 'equals' ? norm(value.trim()) === norm(c.pattern.trim()) : norm(value).includes(norm(c.pattern));
    return { inputs, outputs: { text: ctx.lookup('input') ?? '', value }, exitCode: null, exit: hit ? 'true' : 'false' };
  },

  foreach: async (n, ctx) => {
    let st = ctx.forEach();
    if (!st || st.finished) {
      const items = parseItems(render(n.config.items, ctx.lookup), n.config.separator);
      if (items.length > n.config.maxItems) fail(`${items.length} items is more than this For each allows (${n.config.maxItems})`, { inputs: { items } });
      st = { items, index: 0, results: [] };
      ctx.setForEach(st);
    }
    const inputs = { items: st.items };
    ctx.setInputs(inputs);
    if (st.index < st.items.length) {
      const item = st.items[st.index++];
      const outputs: Record<string, string> = { text: item, item, index: String(st.index), total: String(st.items.length) };
      return { inputs, outputs, exitCode: null, exit: 'each' };
    }
    st.finished = true;
    const text = st.results.map((r, k) => `## Item ${k + 1}: ${firstLine(st.items[k])}\n\n${r}`).join('\n\n');
    return { inputs, outputs: { text, results: JSON.stringify(st.results), total: String(st.items.length) }, exitCode: null, exit: 'done' };
  },

  // Repeats its body: round 1 hands the input in, later rounds hand back the previous round's result (the feedback the
  // engine saved when the body looped back), and the round after the last leaves through "done" with that result.
  loop: async (n, ctx) => {
    const round = (ctx.feedback?.cycle ?? 0) + 1;
    const inputs = { round: String(round), total: String(n.config.maxCycles) };
    ctx.setInputs(inputs);
    // No feedback yet means this is the first pass; from then on the carried value is the previous round's result,
    // even when that result is empty.
    const text = ctx.feedback ? ctx.feedback.text : ctx.lookup('input') ?? '';
    return { inputs, outputs: { text, ...inputs }, exitCode: null, exit: round <= n.config.maxCycles ? 'body' : 'done' };
  },

  text: async (n, ctx) => ({ inputs: {}, outputs: { text: render(n.config.template, ctx.lookup) }, exitCode: null }),

  notify: async (n, ctx) => {
    const title = render(n.config.title, ctx.lookup);
    const message = render(n.config.message, ctx.lookup);
    const sent: string[] = [];
    ctx.setInputs({ title, message, sent });
    if (n.config.desktop && ctx.notify) { ctx.notify({ title, message }); sent.push('desktop'); }
    const hook = n.config.webhook?.trim();
    if (hook) {
      const url = hook.startsWith('$') ? process.env[hook.slice(1)] : hook;
      const result = { inputs: { title, message, sent }, outputs: { text: ctx.lookup('input') ?? '' } };
      if (!url) fail(`${hook} is not set in the app's environment`, result);
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `*${title}*\n${message}` }), signal: AbortSignal.any([AbortSignal.timeout(15_000), ...(ctx.signal ? [ctx.signal] : [])]) });
        if (!res.ok) fail(`webhook answered ${res.status} ${res.statusText}`, result);
      } catch (e) {
        if ((e as { result?: unknown }).result) throw e;
        fail(ctx.signal?.aborted ? 'cancelled' : `webhook failed: ${(e as Error).message}`, result, !!ctx.signal?.aborted);
      }
      sent.push('webhook'); // the URL itself is never recorded: it is often a secret
    }
    return { inputs: { title, message, sent }, outputs: { text: ctx.lookup('input') ?? '' }, exitCode: null };
  },

  parallel: async (_n, ctx) => ({ inputs: {}, outputs: { text: ctx.lookup('input') ?? '' }, exitCode: null }),
  serial: async (_n, ctx) => ({ inputs: {}, outputs: { text: ctx.lookup('input') ?? '' }, exitCode: null }),
  merge: async (_n, ctx) => ({ inputs: {}, outputs: { text: ctx.lookup('input') ?? '' }, exitCode: null }),

  vote: async (n, ctx) => {
    const runs = await settleAgents(Array.from({ length: n.config.count }, () => runAgent(n, ctx, { session: false })));
    const candidates = runs.map((r, k) => `## Answer ${k + 1}\n\n${r.outputs.text}`).join('\n\n');
    // Filled by plain replacement, never template-rendered: the answers are agent text.
    const judgePrompt = routingPrompt(n).replaceAll('{{request}}', render(n.config.prompt, ctx.lookup)).replaceAll('{{count}}', String(runs.length)).replaceAll('{{answers}}', candidates);
    const judge = await runAgent({ ...n, skillIds: [] }, { ...ctx, feedback: undefined }, { rendered: judgePrompt, session: false });
    const k = Number([...judge.outputs.text.matchAll(/BEST:?\**\s*\**\s*(\d+)/gi)].pop()?.[1]);
    if (!(k >= 1 && k <= runs.length)) fail(`judge did not end with "BEST: <1-${runs.length}>"`, judge);
    const usage = runs.reduce<TokenUsage | undefined>((total, r) => addUsage(total, r.usage), judge.usage);
    const providerUsage = [...runs, judge].reduce<Record<string, TokenUsage> | undefined>((total, r) => addUsageByProvider(total, r.providerUsage), undefined);
    return { inputs: { ...runs[0].inputs, answers: runs.length }, outputs: { text: runs[k - 1].outputs.text, choice: String(k), answers: candidates, judge: judge.outputs.text, judgePrompt }, exitCode: 0, usage, providerUsage };
  },

  // Approval and Plan share the same gate: wait for a person, pass the edited response on or send the note back.
  approval: planGate,
  plan: planGate,

  subworkflow: async (n, ctx) => {
    const none = { inputs: {}, outputs: {} };
    const { workflowId } = n.config;
    if (ctx.parents.includes(workflowId) || workflowId === ctx.doc.id) fail(`sub-workflow "${workflowId}" would run itself`, none);
    if (!ctx.loadWorkflow) fail('sub-workflows need the app (no workflow store here)', none);
    const input = render(n.config.input, ctx.lookup);
    ctx.setInputs({ workflow: workflowId, input });
    const saved = ctx.loadWorkflow(workflowId) as Workflow;
    const cwd = ctx.doc.cwd ?? saved.cwd ?? process.cwd();
    let answers: Record<string, string>;
    try {
      answers = childAnswers(saved, input, cwd);
    } catch (e) {
      fail((e as Error).message, none);
    }
    const child = fillAsks(saved, answers);
    child.cwd = ctx.doc.cwd ?? child.cwd; // runs in this project
    const r = await ctx.runChild(child);
    const rounds = Object.values(r.nodes).flatMap((nr) => [...(nr.history ?? []), nr]);
    const usage = rounds.reduce<TokenUsage | undefined>((total, nr) => addUsage(total, nr.usage), undefined);
    const providerUsage = rounds.reduce<Record<string, TokenUsage> | undefined>((total, nr) => addUsageByProvider(total, nr.providerUsage), undefined);
    const last = Object.entries(r.nodes).filter(([cid, nr]) => nr.status === 'succeeded' && r.snapshot.nodes.find((c) => c.id === cid)?.type !== 'end').pop();
    const outputs = { text: last?.[1].outputs?.text ?? '', status: r.status };
    const inputs = { workflow: workflowId, input, runId: r.id };
    if (r.status === 'cancelled') fail('cancelled', { inputs, outputs, usage, providerUsage }, true);
    if (r.status !== 'succeeded') fail(`sub-workflow ${r.status}${r.error ? `: ${r.error}` : ''}`, { inputs, outputs, usage, providerUsage });
    return { inputs, outputs, exitCode: null, usage, providerUsage };
  },

  // Redact: deterministic text transform. Every rule is a regex (or a literal string) replaced with the rule's
  // replacement; a rule that does not parse fails the run with the rule named (never a silent skip).
  redact: async (n, ctx) => {
    const value = render(n.config.value, ctx.lookup);
    const inputs = { value };
    ctx.setInputs(inputs);
    const compiled: Array<{ rule: { pattern: string; replacement: string }; re: RegExp }> = [];
    for (const rule of n.config.rules) {
      try {
        compiled.push({ rule, re: rule.mode === 'literal' ? new RegExp(escapeRegExp(rule.pattern), 'g') : new RegExp(rule.pattern, 'g') });
      } catch {
        fail(`redact pattern "${rule.pattern}" is not valid`, { inputs });
      }
    }
    let text = value;
    let replacements = 0;
    for (const { rule, re } of compiled) {
      replacements += (text.match(re) ?? []).length;
      // Function form: the replacement is literal text. A plain string would let "$&"/"$1" echo the match
      // right back into the output — the one failure mode a redaction node must never have.
      text = text.replace(re, () => rule.replacement);
    }
    return { inputs, outputs: { text, replacements: String(replacements) }, exitCode: null };
  },

  // Validate: the rendered value must parse as JSON; optionally dot-path keys must exist. Exits valid/invalid.
  validate: async (n, ctx) => {
    const text = render(n.config.value, ctx.lookup);
    const inputs = { value: text, requireKeys: n.config.requireKeys };
    ctx.setInputs(inputs);
    const parsed = parseJsonish(text);
    const outputs: Record<string, string> = { text };
    if (parsed === undefined) {
      outputs.reason = 'not valid JSON';
      return { inputs, outputs, exitCode: null, exit: 'invalid' };
    }
    const missing = n.config.requireKeys.filter((k) => !hasDotPath(parsed, k));
    if (missing.length) {
      outputs.reason = `missing keys: ${missing.join(', ')}`;
      return { inputs, outputs, exitCode: null, exit: 'invalid' };
    }
    return { inputs, outputs, exitCode: null, exit: 'valid' };
  },

  // Compare: exact/contains/regex against the right side. Mismatch publishes a line diff for the next node.
  compare: async (n, ctx) => {
    const left = render(n.config.left, ctx.lookup);
    const right = render(n.config.right, ctx.lookup);
    const inputs = { left, right, mode: n.config.mode, trim: n.config.trim, ignoreCase: n.config.ignoreCase };
    ctx.setInputs(inputs);
    const norm = (t: string) => {
      let o = n.config.trim ? t.trim() : t;
      if (n.config.ignoreCase) o = o.toLowerCase();
      return o;
    };
    let hit: boolean;
    if (n.config.mode === 'exact') hit = norm(left) === norm(right);
    else if (n.config.mode === 'contains') hit = norm(left).includes(norm(right));
    else {
      // regex mode: right is the pattern to test against the normalized left
      const pattern = n.config.trim ? right.trim() : right;
      let re: RegExp;
      try {
        re = new RegExp(pattern, n.config.ignoreCase ? 'i' : '');
      } catch {
        fail(`compare pattern "${right}" is not valid`, { inputs });
      }
      hit = re!.test(norm(left));
    }
    if (hit) return { inputs, outputs: { text: left, match: 'true' }, exitCode: null, exit: 'match' };
    return { inputs, outputs: { text: lineDiff(left, right), match: 'false' }, exitCode: null, exit: 'mismatch' };
  },

  // Assert: a named checklist of regex/contains checks against the rendered value. Exits pass/fail.
  assert: async (n, ctx) => {
    const value = render(n.config.value, ctx.lookup);
    const inputs = { value };
    ctx.setInputs(inputs);
    const norm = (t: string) => (n.config.ignoreCase ? t.toLowerCase() : t);
    const failed: Array<{ name: string; detail: string }> = [];
    let passed = 0;
    for (const check of n.config.checks) {
      let hit: boolean;
      try {
        hit = check.match === 'regex'
          ? new RegExp(check.pattern, n.config.ignoreCase ? 'i' : '').test(value)
          : norm(value).includes(norm(check.pattern));
      } catch (e) {
        failed.push({ name: check.name, detail: `invalid pattern: ${(e as Error).message}` });
        continue;
      }
      if (hit) passed++;
      else failed.push({ name: check.name, detail: 'did not match' });
    }
    const outputs: Record<string, string> = { text: value, passed: `${passed} of ${n.config.checks.length}` };
    if (failed.length) {
      outputs.failedChecks = JSON.stringify(failed);
      return { inputs, outputs, exitCode: null, exit: 'fail' };
    }
    return { inputs, outputs, exitCode: null, exit: 'pass' };
  },

  // Discover: bounded, read-only listing of files matching a relative glob (relative to the workflow's cwd).
  // Symlinks are skipped (Dirent.isFile() is false for them); over maxFiles is a hard failure.
  discover: async (n, ctx) => {
    const inputs = { pattern: n.config.pattern };
    const pattern = n.config.pattern;
    if (path.isAbsolute(pattern) || pattern.split(/[\\/]/).includes('..')) {
      fail(`discover pattern must be a relative glob (got "${pattern}")`, { inputs });
    }
    const cwd = resolveCwd(ctx);
    ctx.setInputs(inputs);
    const files: string[] = [];
    // Deeper than this is a mistake (build output, nested node_modules), not a listing: fail cleanly instead of blowing the stack.
    const MAX_DEPTH = 32;
    const walk = (dir: string, rel: string, depth: number): void => {
      if (depth > MAX_DEPTH) throw new Error(`directory tree is deeper than ${MAX_DEPTH} levels`);
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const relPath = rel ? `${rel}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(path.join(dir, entry.name), relPath, depth + 1);
        else if (entry.isFile() && matchGlob(pattern, relPath)) files.push(relPath);
      }
    };
    try { walk(cwd, '', 0); } catch (e) { fail(`discover could not list ${cwd}: ${(e as Error).message}`, { inputs }); }
    files.sort();
    if (files.length > n.config.maxFiles) fail(`pattern matched ${files.length} files (more than maxFiles ${n.config.maxFiles})`, { inputs });
    const outputs: Record<string, string> = { text: files.join('\n'), count: String(files.length) };
    if (n.config.checksum) {
      const checksums: Record<string, string> = {};
      for (const relPath of files) {
        try { checksums[relPath] = crypto.createHash('sha256').update(fs.readFileSync(path.join(cwd, relPath))).digest('hex'); }
        catch { checksums[relPath] = '<unreadable>'; }
      }
      outputs.checksums = JSON.stringify(checksums);
    }
    return { inputs, outputs, exitCode: null };
  },

  // HTTP: a templated request. Header values are often auth secrets, so inputs record the URL and
  // method only — never the headers or the body, and never a query string (URLs commonly carry the
  // API key in one; the recorded form redacts it). A `$ENV_NAME` URL is read from the app's
  // environment at run time — the Notify node's convention — so a URL that is itself a secret never
  // has to live in the workflow document. The response is read under a hard cap. A non-2xx answer or
  // a transport failure fails the node (and takes the error exit when errorExit is on); the status
  // and body ride the outputs.
  http: async (n, ctx) => {
    const rawUrl = n.config.url.trim();
    const method = n.config.method;
    const url = rawUrl.startsWith('$')
      ? process.env[rawUrl.slice(1)] ?? ''
      : render(rawUrl, ctx.lookup);
    const headers = Object.fromEntries(Object.entries(n.config.headers).map(([k, v]) => [k, render(v, ctx.lookup)]));
    const body = n.config.body.trim() ? render(n.config.body, ctx.lookup) : undefined;
    // The recorded URL keeps scheme and host only: userinfo can carry a password, and everything from
    // a query or fragment on can carry a token — both are redacted. The same scrub guards the error
    // text below: undici's construction errors echo the full URL ("Failed to parse URL from …",
    // "…includes credentials: …"), which would otherwise put those secrets into the run record the
    // redaction exists to protect.
    const scrubUrl = (t: string) => t
      .replace(/([?#])[\s\S]*$/, '$1<redacted>')
      .replace(/\/\/[^/@\s]+@/, '//<redacted>@');
    const inputs = { url: scrubUrl(url), method };
    ctx.setInputs(inputs);
    if (!url) {
      if (rawUrl.startsWith('$')) fail(`http url "${rawUrl}" is not set in the app's environment`, { inputs });
      fail('http url is empty after rendering', { inputs });
    }
    if (!/^https?:\/\//i.test(url)) fail('http url must be an http(s) URL', { inputs });
    try {
      // The request dies on the node's timeout or on the run being cancelled, whichever comes first.
      const timeoutSignal = AbortSignal.timeout(n.config.timeoutMs);
      const signal = ctx.signal ? AbortSignal.any([timeoutSignal, ctx.signal]) : timeoutSignal;
      const res = await fetch(url, {
        method,
        ...(Object.keys(headers).length ? { headers } : {}),
        ...(body !== undefined ? { body } : {}),
        signal,
      });
      const text = await readCappedText(res, HTTP_MAX_RESPONSE_BYTES);
      const outputs = { text, status: String(res.status), body: text };
      if (!res.ok) fail(`http ${method} answered ${res.status} ${res.statusText}`, { inputs, outputs, exitCode: null });
      return { inputs, outputs, exitCode: null };
    } catch (e) {
      // A fail() thrown inside the try carries its result — rethrow it untouched.
      if ((e as { result?: unknown }).result) throw e;
      const error = e as Error & { capped?: boolean };
      if (error.capped) fail(error.message, { inputs });
      fail(ctx.signal?.aborted ? 'cancelled' : `http request failed: ${scrubUrl(error.message)}`, { inputs }, !!ctx.signal?.aborted);
    }
  },

  // Wait: a cancellable delay. Aborting the run rejects the sleep as cancelled instead of waiting it out.
  wait: async (n, ctx) => {
    const until = n.config.until;
    const seconds = n.config.seconds ?? Math.round((Date.parse(until ?? '') - Date.now()) / 1000);
    const inputs = { seconds: String(seconds) };
    ctx.setInputs(inputs);
    const hasUntil = !!until?.trim();
    if (!Number.isFinite(seconds)) {
      if (hasUntil) fail(`wait "until" is not a valid timestamp (got "${until}")`, { inputs });
      fail('wait needs either seconds or an until timestamp', { inputs });
    }
    if (seconds < 0) {
      if (hasUntil) fail(`wait "until" is in the past (got "${until}")`, { inputs });
      fail(`wait seconds must be positive (got ${seconds})`, { inputs });
    }
    if (seconds > 86_400) fail(`wait cannot exceed 24 hours (got ${seconds}s)`, { inputs });
    const text = ctx.lookup('input') ?? '';
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => { clearTimeout(timer); reject(Object.assign(new Error('cancelled'), { cancelled: true })); };
      // The resolve path removes the abort listener: a finished wait must not keep the run's signal
      // listeners alive (same discipline as untilAborted).
      const timer = setTimeout(() => { ctx.signal?.removeEventListener('abort', onAbort); resolve(); }, seconds * 1000);
      if (ctx.signal?.aborted) { onAbort(); return; }
      ctx.signal?.addEventListener('abort', onAbort, { once: true });
    });
    return { inputs, outputs: { text, waited: String(seconds) }, exitCode: null };
  },

  // File read: one cwd-relative file, with Discover's path guards (relative, no "..", size cap) plus
  // the shared symlink rejection — a symlink can point the read at any file on the machine. (A
  // symlink swapped in between the check and the read is a local attacker's game, not the
  // pre-existing-link threat this guard exists for.)
  'file-read': async (n, ctx) => {
    const rel = render(n.config.path, ctx.lookup);
    const inputs = { path: rel };
    ctx.setInputs(inputs);
    if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) fail(`file-read path must be relative to the project folder (got "${rel}")`, { inputs });
    const root = resolveCwd(ctx);
    assertRealPath(root, rel, 'file-read', { inputs });
    const file = path.join(root, rel);
    let stat: fs.Stats;
    try { stat = fs.lstatSync(file); } catch { fail(`file-read: "${rel}" could not be read`, { inputs }); }
    if (!stat.isFile()) fail(`file-read: "${rel}" is not a file`, { inputs });
    if (stat.size > n.config.maxBytes) fail(`file-read: "${rel}" is ${stat.size} bytes (more than maxBytes ${n.config.maxBytes})`, { inputs });
    const text = fs.readFileSync(file, 'utf8');
    return { inputs, outputs: { text, path: rel, bytes: String(stat.size) }, exitCode: null };
  },

  // File write: a rendered value to a cwd-relative path, with the same traversal guards as file-read
  // (including the shared symlink rejection: an ancestor symlink would silently write outside).
  'file-write': async (n, ctx) => {
    const rel = render(n.config.path, ctx.lookup);
    const value = render(n.config.value, ctx.lookup);
    const inputs = { path: rel, bytes: String(Buffer.byteLength(value)) };
    ctx.setInputs(inputs);
    if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) fail(`file-write path must be relative to the project folder (got "${rel}")`, { inputs });
    const root = resolveCwd(ctx);
    assertRealPath(root, rel, 'file-write', { inputs });
    const file = path.join(root, rel);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, value);
    } catch (e) { fail(`file-write: could not write "${rel}": ${(e as Error).message}`, { inputs }); }
    return { inputs, outputs: { text: value, path: rel, bytes: inputs.bytes }, exitCode: null };
  },

  // Git: read-only facts about the project folder. argv only (no shell), and a non-zero exit fails
  // the node — a missing repository or a bad op is a real error, never an empty success.
  git: async (n, ctx) => {
    const { op, count } = n.config;
    // One argv form per op. The map is keyed by the schema's op union, so a new op that is not
    // handled here fails typecheck instead of silently running the branch command.
    const args = {
      status: ['status', '--porcelain'],
      'diff-stat': ['diff', '--stat'],
      log: ['log', '--oneline', '-n', String(count)],
      branch: ['branch', '--show-current'],
    }[op];
    const cwd = resolveCwd(ctx);
    const inputs = { command: ['git', ...args], cwd };
    ctx.setInputs(inputs);
    const timeoutMs = ctx.doc.settings.defaultTimeoutMs;
    const p = await runProcess({ cmd: 'git', args, cwd, timeoutMs, signal: ctx.signal, killGraceMs: ctx.killGraceMs, onSpawn: ctx.setPid });
    const outputs = { text: p.stdout.trim(), stdout: p.stdout, stderr: p.stderr };
    checkProc(p, inputs, outputs, timeoutMs);
    return { inputs, outputs, exitCode: p.exitCode };
  },

  // JSON: parse a value and pull dot-path keys out as named outputs. A key that is not there fails
  // the node naming it — a silent empty would downstream-render as if the value existed and was blank.
  json: async (n, ctx) => {
    const text = render(n.config.value, ctx.lookup);
    const inputs = { value: text, keys: n.config.keys.map((k) => k.path) };
    ctx.setInputs(inputs);
    const parsed = parseJsonish(text);
    if (parsed === undefined) fail('json node: the value is not valid JSON', { inputs });
    const outputs: Record<string, string> = { text };
    for (const { name, path: keyPath } of n.config.keys) {
      if (!hasDotPath(parsed, keyPath)) fail(`json node: "${name}" needs "${keyPath}", which the value does not have`, { inputs, outputs });
      const value = getDotPath(parsed, keyPath);
      outputs[name] = typeof value === 'string' ? value : JSON.stringify(value);
    }
    return { inputs, outputs, exitCode: null };
  },

  // Filter: keep or drop list items by pattern — trims a Discover/For-each worklist before the fan-out.
  // The pattern is a template like every other field (validation blesses references inside it), so it
  // is rendered here too; matching against the raw "{{…}}" text would silently keep the wrong items.
  filter: async (n, ctx) => {
    const items = parseItems(render(n.config.items, ctx.lookup), n.config.separator);
    const pattern = render(n.config.pattern, ctx.lookup);
    const inputs = { pattern, mode: n.config.mode, match: n.config.match };
    ctx.setInputs(inputs);
    let re: RegExp | undefined;
    if (n.config.match === 'regex') {
      try { re = new RegExp(pattern, n.config.ignoreCase ? 'i' : ''); }
      catch { fail(`filter pattern "${pattern}" is not valid`, { inputs }); }
    }
    const norm = (t: string) => (n.config.ignoreCase ? t.toLowerCase() : t);
    const hit = (item: string) => re ? re.test(item) : norm(item).includes(norm(pattern));
    const kept = items.filter((item) => (n.config.mode === 'keep' ? hit(item) : !hit(item)));
    return { inputs, outputs: { text: kept.join('\n'), count: String(kept.length), total: String(items.length) }, exitCode: null };
  },

  // Replace: Redact's sibling. Redact replaces with fixed text through the function form so a match can
  // never echo back; Replace uses the string form on purpose — $1/& capture groups are the point.
  replace: async (n, ctx) => {
    const value = render(n.config.value, ctx.lookup);
    const inputs = { value };
    ctx.setInputs(inputs);
    const compiled: Array<{ re: RegExp; replacement: string }> = [];
    for (const rule of n.config.rules) {
      // A literal rule escapes its pattern; a regex rule compiles as written ($1/& work in the replacement).
      const source = rule.mode === 'literal' ? escapeRegExp(rule.pattern) : rule.pattern;
      try { compiled.push({ re: new RegExp(source, 'g'), replacement: rule.replacement }); }
      catch { fail(`replace pattern "${rule.pattern}" is not valid`, { inputs }); }
    }
    let text = value;
    let replacements = 0;
    for (const { re, replacement } of compiled) {
      replacements += (text.match(re) ?? []).length;
      text = text.replace(re, replacement);
    }
    return { inputs, outputs: { text, replacements: String(replacements) }, exitCode: null };
  },

  // Variable: sets a run-scoped {{vars.name}} for every later node in this run. The saved document's
  // runVars stay untouched — this is a run-time value, like loop feedback.
  variable: async (n, ctx) => {
    const value = render(n.config.value, ctx.lookup);
    const inputs = { name: n.config.name };
    ctx.setInputs(inputs);
    ctx.setVar(n.config.name, value);
    return { inputs, outputs: { text: value }, exitCode: null };
  },

  // Design Quality Gate: validates the run's actual evidence (nodes, artifacts, structured outputs, critique
  // issues, iterations, QA) and publishes a markdown report. It exits approved/needs-refinement; BLOCKED and
  // FAILED stop the run with the report attached. No agent runs here.
  'quality-gate': async (n, ctx) => {
    // Record the full gate config as the node's provenance: it is the exact evidence of the decision.
    const inputs = { ...n.config };
    ctx.setInputs(inputs);
    const result = await evaluateQualityGate({
      doc: ctx.doc,
      run: ctx.gate.run,
      config: n.config,
      cwd: ctx.gate.cwd,
      fileAccess: fsFileAccess,
      findingsRoute: ctx.doc.edges.some((e) => e.source === n.id && e.sourceHandle === 'needs-refinement' && !e.loop),
    }, {
      runBuild: n.config.buildCommand ? async (command, cwd) => {
        // The build command is a user-typed shell string: whitespace splitting breaks quoted
        // paths (`C:\Program Files\...`) and .cmd shims, so run it through a real shell.
        const p = await runProcess({ cmd: command, args: [], shell: true, cwd, timeoutMs: ctx.doc.settings.defaultTimeoutMs, signal: ctx.signal });
        return { exitCode: p.exitCode, output: `${p.stdout}\n${p.stderr}`.trim() };
      } : undefined,
    });
    // Write the report into the run's artifact folder (headless runs have none; the report still rides outputs).
    if (ctx.gate.artifactDir) {
      try {
        fs.mkdirSync(ctx.gate.artifactDir, { recursive: true });
        fs.writeFileSync(path.join(ctx.gate.artifactDir, n.config.reportName ?? 'design-quality-gate-report.md'), result.report);
      } catch { /* artifacts are optional */ }
    }
    // Feed the refiner the remaining issues (ids, titles and locations) so it can fix exactly
    // what failed the gate; the report stays the durable record.
    const remainingLines = result.remainingIssues
      .map((i) => `- ${i.id ?? i.title} — ${i.title}${i.location ? ` (${i.location})` : ''}`)
      .join('\n');
    const outputs: Record<string, string> = {
      text: result.remainingIssues.length
        ? `Quality gate: ${result.state} — ${result.counts.unresolved} unresolved:\n${remainingLines}\nReport: ${n.config.reportName ?? 'design-quality-gate-report.md'}`
        : `Quality gate: ${result.state} — no unresolved issues; report: ${n.config.reportName ?? 'design-quality-gate-report.md'}`,
      state: result.state,
      validationLevel: result.validationLevel,
      iterations: String(result.iterations),
      unresolved: String(result.counts.unresolved),
      report: result.report,
    };
    ctx.emit({ type: 'stdout', nodeId: n.id, text: `Quality gate: ${result.state} (${result.counts.unresolved} unresolved)` });
    if (result.decision === 'approved') return { inputs, outputs, exitCode: null, exit: 'approved' };
    // An unroutable verdict is a failure, never a silent continuation to success.
    const hasFindingsRoute = ctx.doc.edges.some(e=>e.source===n.id && e.sourceHandle==='needs-refinement' && !e.loop);
    if (result.decision === 'needs-refinement' && (n.config.refinementLoopId || hasFindingsRoute)) return { inputs, outputs, exitCode: null, exit: 'needs-refinement' };
    if (result.decision === 'needs-refinement') {
      outputs.report = result.report;
      const summary = `quality gate: issues remain but no refinement loop is connected — see the report in the run folder`;
      fail(summary, { inputs, outputs, exitCode: null });
    }
    const summary = result.decision === 'failed'
      ? `quality gate failed: ${result.state} — see the report in the run folder`
      : `quality gate blocked: ${result.state} — see the report in the run folder`;
    fail(summary, { inputs, outputs, exitCode: null });
  },
};

/** `showWhen` is satisfied when the other answer equals the value, or contains it for a multiselect. */
export function formFieldVisible(field: ApprovalForm['fields'][number], answers: Record<string, unknown>): boolean {
  if (!field.showWhen) return true;
  const value = answers[field.showWhen.key];
  return Array.isArray(value) ? value.includes(String(field.showWhen.equals)) : String(value ?? '') === String(field.showWhen.equals);
}

/** Missing required answers and values that do not fit their field: the run stops before acting on them. */
export function validateFormAnswers(form: ApprovalForm, answers: Record<string, unknown>): string[] {
  const problems: string[] = [];
  for (const field of form.fields) {
    if (field.type === 'note' || !formFieldVisible(field, answers)) continue;
    const label = field.label || field.key;
    const value = answers[field.key];
    const empty = value === undefined || value === null || (typeof value === 'string' && !value.trim()) || (Array.isArray(value) && !value.length);
    if (empty) { if (field.required) problems.push(`${label} is required`); continue; }
    if (field.type === 'number' || field.type === 'slider') {
      const number = Number(value);
      if (!Number.isFinite(number)) problems.push(`${label} must be a number`);
      else if (field.min !== undefined && number < field.min) problems.push(`${label} must be at least ${field.min}`);
      else if (field.max !== undefined && number > field.max) problems.push(`${label} must be at most ${field.max}`);
    }
    if (field.type === 'boolean' && typeof value !== 'boolean' && value !== 'true' && value !== 'false') problems.push(`${label} must be true or false`);
    if (field.type === 'enum' && !field.options?.includes(String(value))) problems.push(`${label} must be one of ${field.options?.join(', ')}`);
    if (field.type === 'multiselect') {
      if (!Array.isArray(value)) problems.push(`${label} must be a list`);
      else if (value.some((item) => !field.options?.includes(String(item)))) problems.push(`${label} must only use ${field.options?.join(', ')}`);
    }
    if (field.type === 'date') {
      const text = String(value);
      const date = new Date(`${text}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) problems.push(`${label} must be a date`);
    }
  }
  return problems;
}

const escapeRegExp = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Match a relative path against a glob: `*` (one segment), `?` (one char), `**` (any number of segments). */
export function matchGlob(pattern: string, value: string): boolean {
  const p = pattern.replace(/\\/g, '/');
  const v = value.replace(/\\/g, '/');
  const pSegs = p.split('/').filter((s) => s && s !== '.');
  const vSegs = v.split('/').filter((s) => s && s !== '.');
  const match = (pi: number, vi: number): boolean => {
    if (pi >= pSegs.length) return vi >= vSegs.length;
    const seg = pSegs[pi];
    if (seg === '**') {
      for (let k = vi; k <= vSegs.length; k++) if (match(pi + 1, k)) return true;
      return false;
    }
    if (vi >= vSegs.length) return false;
    const re = new RegExp('^' + seg.split(/([*?])/).map((part) => (part === '*' ? '[^/]*' : part === '?' ? '[^/]' : part.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('') + '$');
    return re.test(vSegs[vi]) && match(pi + 1, vi + 1);
  };
  return match(0, 0);
}

/** Bounded line diff: LCS over lines. Returns a "--- left / +++ right" block; falls back to a note for huge inputs. */
export function lineDiff(left: string, right: string): string {
  const a = left.split('\n');
  const b = right.split('\n');
  if (a.length * b.length > 2_000_000) return `<values differ; line diff skipped (${a.length} vs ${b.length} lines, too large)>`;
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--)
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: string[] = ['--- left', '+++ right'];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push(`  ${a[i]}`); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push(`- ${a[i]}`); i++; }
    else { out.push(`+ ${b[j]}`); j++; }
  }
  while (i < a.length) out.push(`- ${a[i++]}`);
  while (j < b.length) out.push(`+ ${b[j++]}`);
  return out.join('\n');
}

/** Whether `value` has a dot-path key (`a.b.0.c`): arrays are addressed by index, plain objects by key. */
function hasDotPath(value: unknown, dotPath: string): boolean {
  return getDotPath(value, dotPath) !== undefined;
}

/** The value at a dot-path key, or undefined when any segment is missing. Own keys only: `key in cur`
 *  would pass inherited prototype keys (constructor, valueOf, …) for objects that never had the key. */
function getDotPath(value: unknown, dotPath: string): unknown {
  let cur = value;
  for (const key of dotPath.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    if (!Object.hasOwn(cur, key)) return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/** Parse a rendered value as JSON, tolerating a single ```json fence (the thinking channel when an agent wraps output). */
function parseJsonish(text: string): unknown {
  const body = text.trim();
  const fenced = body.match(/^```(?:json)?\s*([\s\S]*?)```\s*$/i);
  try { return JSON.parse(fenced ? fenced[1].trim() : body); } catch { return undefined; }
}

const CODE_EXT = { python: 'py', bash: 'sh', node: 'mjs' } as const;
const interpreter = (lang: CodeNode['config']['language']) => lang === 'python' ? (process.platform === 'win32' ? 'python' : 'python3') : lang;
const firstLine = (t: string) => t.split('\n')[0].slice(0, 80);

/** Script and Code nodes: argv only (no shell), so rendered outputs can't inject commands. */
async function runCommand(n: ScriptNode | CodeNode, ctx: Ctx, cmd: string, pre: string[] = [], extraEnv: Record<string, string> = {}, stdin?: string): Promise<NodeResult> {
  const c = n.config;
  const args = [...pre, ...c.args.map((a) => render(a, ctx.lookup))];
  const env = Object.fromEntries(Object.entries(c.env).map(([k, v]) => [k, render(v, ctx.lookup)]));
  const cwd = resolveCwd(ctx);
  const timeoutMs = c.timeoutMs ?? ctx.doc.settings.defaultTimeoutMs;
  const inputs = { command: [cmd, ...args], cwd, env: Object.keys(env), inheritEnv: c.inheritEnv };
  ctx.setInputs(inputs);
  const p = await runProcess({
    cmd, args, cwd, timeoutMs, signal: ctx.signal, killGraceMs: ctx.killGraceMs, stdin,
    env: { ...(c.inheritEnv ? process.env : { PATH: process.env.PATH }), ...extraEnv, ...env },
    onSpawn: ctx.setPid,
    onStdoutLine: (line) => ctx.emit({ type: 'stdout', nodeId: n.id, text: line }),
    onStderr: (text) => ctx.emit({ type: 'stderr', nodeId: n.id, text }),
  });
  const outputs: Record<string, string> = { text: p.stdout.trim(), stdout: p.stdout, stderr: p.stderr };
  // Declared outputs: the last NAME=value line on stdout is that port's value (nothing printed leaves it absent).
  for (const name of c.outputs ?? []) {
    const line = p.stdout.split('\n').reverse().find((text) => text.startsWith(`${name}=`));
    if (line) outputs[name] = line.slice(name.length + 1).trim();
  }
  // Gate mode: a clean non-zero exit is a decision, not a failure.
  if (c.branch && !p.cancelled && !p.timedOut && !p.error && p.exitCode !== null) return { inputs, outputs, exitCode: p.exitCode, exit: p.exitCode === 0 ? 'pass' : 'fail' };
  checkProc(p, inputs, outputs, timeoutMs);
  return { inputs, outputs, exitCode: p.exitCode };
}

/** For each input: a JSON array (optionally in a ``` fence), else one item per non-empty line (list markers stripped). */
export function parseItems(text: string, separator?: string): string[] {
  if (separator) return text.split(separator).map((t) => t.trim()).filter(Boolean);
  // Last fenced block first: plans often hold earlier code fences and end with the real JSON list.
  const fences = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]).reverse();
  for (const candidate of [text, ...fences]) {
    try {
      const j = JSON.parse(candidate?.trim() ?? '');
      if (Array.isArray(j)) return j.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).filter((x) => x.trim());
    } catch { /* not JSON */ }
  }
  return text.split('\n').map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim()).filter(Boolean);
}

/** Last ROUTE line naming a known route wins; case-insensitive, tolerates markdown bold. */
export function parseRoute(text: string, routes: string[]): string | undefined {
  const m = [...text.matchAll(/ROUTE:?\**\s*\**\s*([\w-]+)/gi)].reverse().find((x) => routes.some((r) => r.toLowerCase() === x[1].toLowerCase()));
  return m && routes.find((r) => r.toLowerCase() === m[1].toLowerCase());
}

/** Resolve with the promise, or fail as cancelled when the run is aborted first. */
function untilAborted<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(Object.assign(new Error('cancelled'), { cancelled: true }));
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/**
 * The directive for this round: the entry keyed by the input port the loop edge labelled, else "revise", else the only
 * one declared. No directives, or a first pass with no loop feedback, means no mode line at all.
 */
export function modeDirective(directives: Record<string, string> | undefined, feedback: Feedback | undefined): { mode: string; text: string } | undefined {
  if (!directives || !feedback) return undefined;
  const keys = Object.keys(directives);
  const mode = feedback.port !== undefined && Object.hasOwn(directives, feedback.port) ? feedback.port
    : Object.hasOwn(directives, 'revise') ? 'revise'
    : keys.length === 1 ? keys[0] : undefined;
  const text = mode ? directives[mode] : undefined;
  return mode && text?.trim() ? { mode, text: text.trim() } : undefined;
}

/** The node's own routing prompt, else the built-in library default for its type (data/nodes.json). */
function routingPrompt(n: ReviewNode | RouterNode | VoteNode): string {
  const p = n.config.routingPrompt ?? BUILTIN_LIBRARY.find((e) => e.type === n.type)?.config.routingPrompt;
  if (!p?.trim()) fail(`no routing prompt for ${n.type} nodes (add "routingPrompt" in data/nodes.json)`, { inputs: {}, outputs: {} });
  return p;
}

/** Within one agent: how to fan work out, and the ways models waste a round waiting for it. */
export const FAN_OUT_HINT = [
  '## Fan-out ENABLED — parallelize your research',
  'Send every independent dispatch in ONE message, with the tool\'s background flag off, then collect the results when they return.',
  'Never wait for a lane with sleep, a polling loop, a timer process, or by reading sub-agent transcripts.',
].join('\n');

/**
 * A review's machine-readable verdict: the issue list plus the severity rule that decides it. Only critical and major
 * issues block. An issue whose severity is missing or unrecognised counts as major: silence is not approval, and a
 * wrong guess costs one bounded fix cycle.
 */
export const SEVERITIES = ['critical', 'major', 'minor', 'suggestion'] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface ReviewIssue {
  severity: Severity;
  title: string;
  detail?: string;
  location?: string;
  role?: string; // which reviewer raised it (role review)
  requirement?: string; // the agreed requirement id it concerns, when the reviewer names one
  issueId?: string; // stable id, e.g. "VIS-001" — the refiner must report the same id
}

/** A checklist verdict for one requirement id: met, unmet, or not applicable to this change. */
export type ChecklistStatus = 'met' | 'unmet' | 'na';
export interface ReviewCheck { id: string; status: ChecklistStatus; evidence?: string }
export interface Review { issues: ReviewIssue[]; summary?: string; checklist?: ReviewCheck[] }

/** Aliases reviewers actually write; anything else (or nothing) blocks as major. */
const SEVERITY_ALIASES: Record<string, Severity> = {
  critical: 'critical', blocker: 'critical', p0: 'critical', severe: 'critical', fatal: 'critical',
  major: 'major', high: 'major', p1: 'major', important: 'major',
  minor: 'minor', low: 'minor', p3: 'minor', nit: 'minor', nitpick: 'minor', trivial: 'minor',
  suggestion: 'suggestion', info: 'suggestion', suggest: 'suggestion', optional: 'suggestion',
};

export function normalizeSeverity(raw: unknown): Severity {
  const key = String(raw ?? '').trim().toLowerCase();
  return SEVERITY_ALIASES[key] ?? 'major';
}

export const blockingIssues = (review: Review): ReviewIssue[] => review.issues.filter((i) => i.severity === 'critical' || i.severity === 'major');

/** `- **critical** title — detail (location)`, the shape a fixer prompt handles best. */
export function formatIssues(issues: ReviewIssue[]): string {
  return issues.map((i) => `- **${i.severity}** ${i.role ? `[${i.role}] ` : ''}${i.title}${i.detail ? ` — ${i.detail}` : ''}${i.location ? ` (${i.location})` : ''}`).join('\n');
}

/** JSON objects in a reply, last first: fenced ```json blocks, then balanced {…} objects. */
function* reviewCandidates(text: string): Generator<string> {
  for (const m of [...text.matchAll(/```json\s*\n?([\s\S]*?)```/gi)].reverse()) yield m[1].trim();
  // Bounded: a reply full of code braces should not cost a scan per brace.
  let tries = 0;
  for (let start = text.lastIndexOf('{'); start >= 0 && tries < 50; start = text.lastIndexOf('{', start - 1), tries++) {
    const end = matchingBrace(text, start);
    if (end > start) yield text.slice(start, end + 1);
  }
}

/** The index of the brace that closes the one at `start`, ignoring braces inside JSON strings. */
function matchingBrace(text: string, start: number): number {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');

/** The reply's last usable review JSON, with severities normalized and checklist statuses validated. */
export function parseReview(reply: string): Review | undefined {
  for (const candidate of reviewCandidates(reply)) {
    let value: unknown;
    try { value = JSON.parse(candidate); } catch { continue; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const raw = (value as { issues?: unknown }).issues;
    if (!Array.isArray(raw)) continue;
    const issues = raw.flatMap((entry): ReviewIssue[] => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
      const e = entry as Record<string, unknown>;
      const title = text(e.title) || text(e.message) || text(e.issue) || '(untitled issue)';
      const issueId = text(e.issue_id) || text(e.issueId) || text(e.id) || undefined;
      return [{
        severity: normalizeSeverity(e.severity),
        title,
        ...(issueId ? { issueId } : {}),
        ...(text(e.detail) ? { detail: text(e.detail) } : {}),
        ...(text(e.location) ? { location: text(e.location) } : {}),
        ...(text(e.role) ? { role: text(e.role) } : {}),
        ...(text(e.requirement) ? { requirement: text(e.requirement) } : {}),
      }];
    });
    const summary = text((value as { summary?: unknown }).summary);
    const list = (value as { checklist?: unknown }).checklist;
    const checklist = Array.isArray(list) ? list.flatMap((entry): ReviewCheck[] => {
      const e = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
      const id = text(e.id);
      if (!id) return [];
      const status = text(e.status).toLowerCase();
      return [{ id, status: status === 'met' || status === 'na' ? status : 'unmet', ...(text(e.evidence) ? { evidence: text(e.evidence) } : {}) }];
    }) : undefined;
    return { issues, ...(summary ? { summary } : {}), ...(checklist?.length ? { checklist } : {}) };
  }
  return undefined;
}

export interface Verdict { verdict: 'good' | 'bad'; review?: Review; issues?: ReviewIssue[] }

/** Requirement ids a plan numbers: a line or list item that starts with one (`R-arch-2`, `- **R-po-1**: …`).
 *  The id must end in a digit: prose like "the R-IDs were not supplied" is not a declared requirement
 *  (smoke run 2026-12-23 template-visual-polish: a checklist line starting "- R-IDs …" created a
 *  phantom requirement the review hadn't covered, so the whole review was forced to bad). */
const REQUIREMENT_ID = /\bR-(?:[A-Za-z0-9]+[.-])*\d+\b/g;
const DECLARED_ID = new RegExp(`^\\s*(?:[-*+]|\\d+[.)])?\\s*\\**\\s*(R-(?:[A-Za-z0-9]+[.-])*\\d+)\\b`, 'gm');
const idOf = (line: string, re: RegExp) => [...line.matchAll(re)].map((m) => m[1] ?? m[0]);
export const requirementIds = (body: string): string[] => [...new Set([...body.matchAll(DECLARED_ID)].map((m) => m[1]))];

/** Ids the text claims to cover: only `Covers:` lines count, never headings. */
export function coveredIds(body: string): string[] {
  return [...new Set(body.split('\n')
    .filter((line) => !/^\s*#/.test(line) && /\bcovers\s*:/i.test(line))
    .flatMap((line) => [line.slice(line.search(/\bcovers\s*:/i))].flatMap((claim) => idOf(claim, REQUIREMENT_ID))))];
}

/** Declared ids with no `Covers:` claim anywhere in the text. */
export function uncoveredIds(body: string): string[] {
  const covered = new Set(coveredIds(body));
  return requirementIds(body).filter((id) => !covered.has(id));
}

/**
 * The checklist decides which requirement ids the review accounted for. An id marked `unmet` — or left out of the
 * checklist entirely, which counts as unmet — becomes a major issue, so the run goes back and fixes it.
 * Returns the issue list to use, in place of the reviewer's own.
 */
function mergeChecklist(review: Review, reviewed: string): ReviewIssue[] {
  if (!review.checklist?.length) return review.issues;
  const seen = new Map(review.checklist.map((check) => [check.id, check]));
  // A reviewed plan numbers its own requirements; the checklist must account for every one of them.
  const missing = [...requirementIds(reviewed).filter((id) => !seen.has(id)), ...review.checklist.filter((c) => c.status === 'unmet').map((c) => c.id)];
  if (!missing.length) return review.issues;
  return [...review.issues, ...[...new Set(missing)].map((id): ReviewIssue => ({
    severity: 'major',
    title: `Requirement ${id} is unmet`,
    detail: seen.get(id)?.evidence?.trim() || 'the review checklist does not account for this requirement',
  }))];
}

/**
 * The review decision: a JSON issue list when the reply has one (last block wins), else the legacy `VERDICT:` line.
 * Undefined means neither arrived, and the node fails as before.
 */
export function parseVerdict(reply: string): Verdict | undefined {
  const review = parseReview(reply);
  if (review) {
    const issues = blockingIssues(review);
    return { verdict: issues.length ? 'bad' : 'good', review, issues };
  }
  const m = [...reply.matchAll(/VERDICT:?\**\s*\**\s*(GOOD|BAD)\b/gi)].pop();
  if (m) return { verdict: m[1].toLowerCase() as 'good' | 'bad' };
  // Reviewer charters also end with a bold prose verdict; accept that legacy shape (last one wins, like VERDICT:)
  // instead of failing the node when the model omitted the JSON block and the VERDICT: line. Only a bold phrase
  // standing at a line or sentence opening (optional bullet or "Verdict:" label, ending the line or sentence)
  // counts: a bold phrase quoted mid-sentence from the criteria or the input is a mention, not a verdict.
  const bold = [...reply.matchAll(/(?:^[ \t]*|[.!?][ \t]+)(?:[-*+>][ \t]*)?(?:(?:\*\*Verdict:?\*\*:?|Verdict:)[ \t]*)?\*\*(Request changes|Approve with changes|Approve)\*\*(?=[ \t]*(?:[.:;—–-]|$))/gim)].pop();
  if (bold) return { verdict: /request/i.test(bold[1]) ? 'bad' : 'good' };
  // Missing-material gate: reviewer charters forbid any verdict/JSON shape when there is nothing to
  // review and require a plain reply naming the absent material. That explicit stop is a blocking
  // outcome, not a malformed review \u2014 surface it as one major issue instead of failing the node.
  // The pattern stays narrow — absence statements only ("missing material …", "no material to
  // review", "the diff was not provided", "the diff is missing.") — so a verdict-free reply that
  // engaged with the material ("no diff issues found", "the diff is missing a test") still fails
  // the node as malformed instead of being misread as a stop: "missing" counts only directly
  // before a material noun or at clause end, never governing a following "a test/…".
  const missingMaterial = /\bmissing\s+(?:the\s+|a\s+|an\s+)?(material|repository|repo|diff|reviewable)\b|\bno\s+(material|repository|repo|diff|reviewable material)\b[^.\n]{0,40}\b(to review|provided|included|available|present)\b|\bno\s+(material|repository|repo|diff)\s*(?:[.,;:]|$)|\b(material|repository|repo|diff)\b[^.\n]{0,30}\b(not\s+(provided|included|available|present)|absent|unavailable)\b|\b(material|repository|repo|diff)\b[^.\n]{0,30}\bmissing\s*(?:[.,;:]|$)/i;
  if (missingMaterial.test(reply)) {
    const issue: ReviewIssue = { severity: 'major', title: 'Missing review material', detail: reply.trim().replace(/\s+/g, ' ').slice(0, 500) };
    return { verdict: 'bad', review: { issues: [issue] }, issues: [issue] };
  }
  return undefined;
}

interface AgentCall {
  /** Routing instructions appended last (Review verdict, Router route). */
  suffix?: string;
  /** Ready-made prompt: no {{…}} rendering, no skills, no feedback (Best of N judge). */
  rendered?: string;
  /** false: never continue a provider conversation (Best of N candidates and judge). */
  session?: boolean;
  /** Role review: which role this slice answers for, so a mock reply can key on it. */
  mockRole?: string;
}

/** The CLI forgot this conversation: cleaned up, a different folder, or a newer session format. */
const sessionGone = (stderr: string) =>
  /no conversation|conversation .*not found|session .*not found|no session found|unknown session|cannot resume|failed to resume|thread .*not found|no such session/i.test(stderr);

async function settleAgents(calls: Promise<NodeResult>[]) {
  const results = await Promise.allSettled(calls);
  return results.map(result => {
    if (result.status === 'rejected') throw result.reason;
    return result.value;
  });
}

async function runAgent(n: AgentNode | ReviewNode | RouterNode | VoteNode, ctx: Ctx, call: AgentCall = {}): Promise<NodeResult> {
  const c = n.config;
  const policy = ctx.doc.settings.execution ?? {};
  const choice = selection(n, policy, ctx.lookup('start') ?? '', ctx.retrying || !!ctx.feedback || ctx.round > 1);
  if (choice.bypass) {
    ctx.emit({ type:'stdout',nodeId:n.id,text:'Optional step bypassed for a short task. Passing input unchanged.' });
    return { inputs:{bypassed:true},outputs:{text:ctx.lookup('input') ?? ''},exitCode:null };
  }
  ctx.budget.check();
  const routedModel = !c.provider || c.provider === startProvider(ctx.doc) ? choice.model : undefined;
  const resolved = resolveProvider({ ...c, model: c.model ?? routedModel ?? ctx.doc.settings.model, effort: c.effort ?? ctx.doc.settings.effort }, ctx.providers, startProvider(ctx.doc), acpExecutable);
  const item = c.requireTaskItem ? ctx.lookup('item')?.trim() : undefined;
  const missingItem = c.requireTaskItem && (!item || item === ctx.lookup('start')?.trim());
  if (missingItem) {
    if (resolved.execution !== 'cli' || !['pi','claude','codex','freehand'].includes(resolved.kind))
      throw new RunLimit('Missing distinct task item. Implementation blocked before provider launch.');
    resolved.permissionMode = resolved.kind === 'claude' ? 'plan' : 'read-only';
  }
  const adapter = adapters[resolved.kind];
  // ACP sessions are named by the agent; only CLI templates need an id invented up front.
  const reuse = !missingItem && call.session !== false && c.reuseSession && (resolved.execution === 'acp' || usesSessions(resolved));
  const prior = reuse ? ctx.session : undefined;
  const resume = !!prior;
  const sessionId = reuse && resolved.execution === 'cli' ? prior?.id ?? crypto.randomUUID() : undefined;
  const full = fullPrompt(c);
  const resumeText = resume && c.resumePrompt?.trim() ? c.resumePrompt : '';
  const promptFor = (resumeMode: boolean) => {
    if (missingItem) return 'The workflow provided no distinct current task item or handoff. Report this blocker only. Do not choose a task, edit files or claim verification.';
    const chosen = resumeMode && resumeText ? resumeText : full;
    const rendered = call.rendered ?? render(chosen, ref => {
      const value = ctx.lookup(ref);
      if (value === ctx.lookup('start')) return value;
      return ref === 'input' || /^nodes\.[^.]+\.output$/.test(ref) ? boundedContext(value,policy.contextChars) : value;
    });
    // A continuation prompt already carries the session's instructions; fan-out guidance rides with every full prompt.
    const body = resumeMode && resumeText ? rendered : [rendered, c.fanOut ? FAN_OUT_HINT : ''].filter(Boolean).join('\n\n');
    const skills = resumeMode && resumeText ? '' : skillPrompt(n, ctx.doc);
    // Loop re-runs get the feedback that sent them back, unless the prompt already places it via {{loop.feedback}}.
    // A node with mode directives also gets "## Mode: <name>" first, so one planner serves PLAN and REVISE.
    // Mode belongs to the round, including role/vote prompts and session-resume prompts.
    const directive = modeDirective(c.modeDirectives, ctx.feedback);
    // Custom role/vote prompts already render {{loop.feedback}}. Ordinary prompts can place it themselves.
    const feedback = ctx.feedback
      ? [directive ? `## Mode: ${directive.mode}\n${directive.text}` : '', call.rendered !== undefined || chosen.includes('loop.feedback') ? '' : `## Feedback from ${ctx.feedback.from} (round ${ctx.feedback.cycle})\n${ctx.feedback.text}`]
        .filter(Boolean).map((block) => `\n\n${block}`).join('')
      : '';
    // ORC_MOCK adds deterministic markers, so a mock CLI can script replies per node, round and role.
    const mock = process.env.ORC_MOCK ? `\n\nMOCK_NODE: ${n.id}\nMOCK_ROUND: ${ctx.round}${call.mockRole ? `\nMOCK_ROLE: ${call.mockRole}` : ''}` : '';
    const keys = n.type === 'agent' ? policy.handoffs?.[n.id] : undefined;
    const contract = keys ? '\n\nReturn only one JSON object. Required nonempty fields: ' + keys.join(', ') + '.' : '';
    const refinement = ctx.doc.nodes.some(g => g.type==='quality-gate' && g.config.refinerNode===n.id)
      ? '\n\nRequired by the quality gate after all other output: finish with a fenced json object {"issues":[{"issue_id":"ID","status":"RESOLVED","changes":["observed change"]}]}. Replace the example with actual IDs. Use RESOLVED, PARTIALLY_RESOLVED, NOT_RESOLVED or WONT_FIX with a reason. Use {"issues":[]} only when no issues were assigned.' : '';
    return [body, skills].filter(Boolean).join('\n\n') + feedback + contract + (call.suffix ?? '') + refinement + mock;
  };
  const keep = (p: string) => (p === 'prompt' || p === 'model' || p === 'effort' || p === 'sessionId' ? `{{${p}}}` : ctx.lookup(p));
  const cwd = resolveCwd(ctx);
  const timeoutMs = c.timeoutMs ?? ctx.doc.settings.defaultTimeoutMs;

  const invoke = async (prompt: string, session: { id: string; resume: boolean } | undefined) => {
    const cap=ctx.budget.cap(resolved.kind,resolved.execution,estimateUsage(prompt,'').input);
    if (resolved.execution === 'acp' && resolved.acp) {
      const acp = resolved.acp;
      const inputs = {
        prompt, cwd, command: [acp.command, ...acp.args], provider: `${resolved.def.name} (acp)`, model: resolved.model, effort: resolved.effort,
        permissionMode: resolved.permissionMode, providerEnv: [...Object.keys(resolved.env), ...Object.keys(acp.env)],
        execution: 'acp', ...(session ? { sessionId: session.id, ...(session.resume ? { sessionResumed: true } : {}) } : {}),
      };
      ctx.setInputs(inputs);
      const result = await runAcpPrompt({
        cmd: acp.command,
        args: acp.args,
        cwd,
        env: { ...process.env, ...resolved.env, ...acp.env },
        prompt,
        timeoutMs,
        signal: ctx.signal,
        killGraceMs: ctx.killGraceMs,
        permission: acp.permission,
        model: resolved.model,
        ...(session ? { sessionId: session.id, resume: session.resume } : {}),
        onSpawn: ctx.setPid,
        onUpdate: (update) => ctx.emit({ type: 'acp', nodeId: n.id, update }),
        onStderr: (text) => ctx.emit({ type: 'stderr', nodeId: n.id, text }),
      });
      const p: ProcResult = {
        exitCode: result.exitCode, timedOut: result.timedOut, cancelled: result.cancelled,
        error: result.error, stdout: '', stderr: result.stderr,
      };
      return {
        p, inputs,
        outputs: { text: result.text.trim(), stdout: '', stderr: result.stderr },
        usage: undefined,
        sessionId: result.sessionId ?? (session?.resume ? session.id : undefined),
      };
    }
    const inv = adapter.build({ ...resolved, session, args: resolved.args.map((a) => render(a, keep)) }, prompt);
    if (cap!==undefined) {
      if (!inv.args.includes('-p') || inv.args.some(a=>/^--max-budget-usd(?:=|$)/.test(a)))
        throw new RunLimit('Strict spending requires Claude print mode without an existing budget flag.');
      inv.args.unshift('--max-budget-usd',String(cap));
    }
    const inputs = {
      prompt, cwd, command: [inv.cmd, ...inv.args], provider: `${resolved.def.name} (${resolved.kind})`, model: resolved.model, effort: resolved.effort,
      permissionMode: resolved.permissionMode, providerEnv: Object.keys(resolved.env),
      ...(session ? { sessionId: session.id, ...(session.resume ? { sessionResumed: true } : {}) } : {}),
    };
    ctx.setInputs(inputs);
    let final: string | undefined;
    let streamed = '';
    let usage: TokenUsage | undefined;
    let reported: string | undefined;
    const p = await runProcess({
      ...inv, cwd, timeoutMs, signal: ctx.signal, killGraceMs: ctx.killGraceMs, env: { ...process.env, ...resolved.env },
      onSpawn: ctx.setPid,
      onStdoutLine: (line) => {
        ctx.emit({ type: 'stdout', nodeId: n.id, text: line });
        const parsed = adapter.parseLine(line);
        if (parsed.text) { streamed += parsed.text; ctx.emit({ type: 'text', nodeId: n.id, text: parsed.text }); }
        if (parsed.final !== undefined) final = parsed.final;
        if (parsed.usage) usage = addUsage(usage, parsed.usage);
        if (parsed.sessionId) reported = parsed.sessionId;
      },
      onStderr: (text) => ctx.emit({ type: 'stderr', nodeId: n.id, text }),
    });
    const text = (resolved.kind === 'custom' ? p.stdout : final ?? streamed).trim();
    return { p, inputs, outputs: { text, stdout: p.stdout, stderr: p.stderr }, usage, sessionId: reported ?? (session?.resume ? session.id : undefined) };
  };

  const measured: typeof invoke = async (prompt,session) => ctx.budget.admit(async () => {
    if (ctx.signal?.aborted) throw Object.assign(new Error('cancelled'),{cancelled:true});
    ctx.budget.check();
    const result = await invoke(prompt,session);
    result.usage ??= estimateUsage(prompt,result.outputs.text);
    ctx.budget.charge(result.usage);
    ctx.recordSpend(resolved.def.id,result.usage);
    return result;
  });
  let attempt = await measured(promptFor(resume), sessionId ? { id: sessionId, resume } : undefined);
  if (resume && attempt.p.exitCode !== 0 && !attempt.p.cancelled && !attempt.p.timedOut && !attempt.p.error && sessionGone(attempt.p.stderr)) {
    // The conversation is gone. Run this round in a fresh one rather than failing the node.
    const retried = await measured(promptFor(false), { id: crypto.randomUUID(), resume: false });
    attempt = { ...retried, usage: addUsage(attempt.usage, retried.usage) };
  }
  const { p, inputs, outputs, usage: spent, sessionId: ranIn } = attempt;
  // Custom CLIs have no usage protocol, and a crash can arrive before the final usage event: estimate from what we have.
  const usage = spent ?? estimateUsage(String(inputs.prompt ?? ''), outputs.text);
  const providerUsage = { [resolved.def.id]: usage };
  checkProc(p, inputs, outputs, timeoutMs, usage, providerUsage, ranIn);
  // The Output template shapes what the next step receives: {{output}} is the raw reply, other refs resolve as usual.
  const shaped = c.output?.trim() ? render(c.output, (ref) => ref === 'output' ? outputs.text : ctx.lookup(ref)) : outputs.text;
  return { inputs, outputs: { ...outputs, text: shaped }, exitCode: p.exitCode, usage, providerUsage, ...(ranIn ? { sessionId: ranIn } : {}) };
}
