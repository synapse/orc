import fs from 'node:fs';
import path from 'node:path';
import type { RunRecord, Workflow } from './schema.ts';

/**
 * Design Quality Gate — workflow-level, evidence-based validation.
 *
 * This module is pure (no Electron, no child processes): it reads a run record plus the filesystem and decides
 * whether a workflow may finish. It never trusts an agent's textual claim of success — every decision carries
 * evidence (statuses, files, parsed outputs) and unverifiable criteria are reported as such rather than passed.
 *
 * Frontend-specific rules (critique nodes, refiner, screenshots, build) live in the gate's config, not here:
 * the same mechanism works for code review, docs, research, data processing, or release workflows.
 */

export const GATE_VALIDATION_LEVELS = ['basic', 'standard', 'strict'] as const;
export type ValidationLevel = (typeof GATE_VALIDATION_LEVELS)[number];

/** Every validation decision is one of these states; the node's exit maps from each. */
export const GATE_STATES = ['PENDING', 'VALIDATING', 'APPROVED', 'NEEDS_REFINEMENT', 'BLOCKED', 'FAILED'] as const;
export type GateState = (typeof GATE_STATES)[number];

export const SEVERITIES = ['critical', 'major', 'minor', 'suggestion'] as const;
export type IssueSeverity = (typeof SEVERITIES)[number];

/** Aliases reviewers actually write; anything unrecognised counts as major (silence is not approval). */
const SEVERITY_ALIASES: Record<string, IssueSeverity> = {
  critical: 'critical', blocker: 'critical', p0: 'critical', severe: 'critical', fatal: 'critical',
  high: 'major', high_severity: 'major',
  major: 'major', p1: 'major', important: 'major',
  medium: 'minor', minor: 'minor', low: 'minor', p3: 'minor', nit: 'minor', nitpick: 'minor', trivial: 'minor',
  suggestion: 'suggestion', info: 'suggestion', suggest: 'suggestion', optional: 'suggestion', low_severity: 'suggestion',
};

export function normalizeSeverity(raw: unknown): IssueSeverity {
  const key = String(raw ?? '').trim().toLowerCase().replace(/[-\s]+/g, '_');
  return SEVERITY_ALIASES[key] ?? 'major';
}

/** The states a refinement entry can report. Anything else is treated as not resolved. */
export const REFINEMENT_STATUSES = ['RESOLVED', 'PARTIALLY_RESOLVED', 'NOT_RESOLVED', 'WONT_FIX'] as const;
export type RefinementStatus = (typeof REFINEMENT_STATUSES)[number];

export function normalizeRefinementStatus(raw: unknown): RefinementStatus {
  const key = String(raw ?? '').trim().toUpperCase().replace(/[-\s]+/g, '_');
  return (REFINEMENT_STATUSES as readonly string[]).includes(key) ? key as RefinementStatus : 'NOT_RESOLVED';
}

export interface GateIssue {
  id?: string;
  severity: IssueSeverity;
  title: string;
  detail?: string;
  location?: string;
  role?: string;
}

export interface RefinementEntry {
  id: string;
  status: RefinementStatus;
  changes?: string[];
  reason?: string;
}

export interface GateArtifact { path: string; label?: string }

export interface GateOutputCheck { nodeId: string; kind: 'review' | 'refinement-report' | 'json' }

export interface GateConfig {
  validationLevel?: ValidationLevel;
  /** Extra nodes the run must have completed successfully before the gate can pass. */
  requiredNodes?: string[];
  /** Artifacts that must exist in the project folder and contain content. */
  requireArtifacts?: GateArtifact[];
  /** Structured outputs that must parse: a review issue list, a refinement report, or any JSON. */
  requireOutputs?: GateOutputCheck[];
  /** First visual critic — optional context for the report (issue ids it raised). */
  critiqueNode?: string;
  /** The critique whose issue list decides the unresolved set (the second critic in a refinement flow). */
  secondCritiqueNode?: string;
  /** Design refiner whose report cross-checks the unresolved issues. */
  refinerNode?: string;
  accessibilityNode?: string;
  qaNode?: string;
  /** Id of the loop edge whose firings count as refinement iterations. */
  refinementLoopId?: string;
  /** Hard backstop in addition to the loop edge's own budget. 0 disables the backstop. */
  maxRefinementIterations?: number;
  /** Severities that block approval. Default: critical (basic), critical+major (standard), critical+major+minor (strict). */
  blockOnSeverity?: IssueSeverity[];
  /** Standard level only: also block on minor (medium) issues. Strict already does. */
  blockMedium?: boolean;
  /** Responsive screenshots required at strict level (desktop + mobile mandatory). */
  screenshots?: { desktop?: string; mobile?: string; tablet?: string };
  /** Optional command run for build evidence. At strict level, absence means strict cannot be verified. */
  buildCommand?: string;
  reportName?: string;
}

export type GateDecision = 'approved' | 'needs-refinement' | 'blocked' | 'failed';

export interface GateCheck {
  id: string;
  label: string;
  status: 'pass' | 'fail' | 'unverifiable';
  evidence: string;
}

export interface GateArtifactResult { path: string; label: string; status: 'pass' | 'fail'; evidence: string }

export interface GateScreenshotResult { device: 'desktop' | 'mobile' | 'tablet'; path: string; status: 'pass' | 'fail' | 'skip'; evidence: string }

export interface GateResult {
  state: GateState;
  decision: GateDecision;
  validationLevel: ValidationLevel;
  iterations: number;
  maxIterations: number;
  checks: GateCheck[];
  artifacts: GateArtifactResult[];
  issues: { critical: number; high: number; medium: number; low: number };
  counts: { unresolved: number; resolved: number };
  resolvedIssues: RefinementEntry[];
  remainingIssues: GateIssue[];
  screenshots: GateScreenshotResult[];
  build: { command?: string; status: 'pass' | 'fail' | 'unverifiable'; evidence: string };
  iterationsExhausted: boolean;
  report: string;
}

// ---------------------------------------------------------------------------
// Parsing

/** JSON objects and arrays in a reply, last first: fenced ```json blocks, then balanced {…} and […] slices.
 * Objects come first because a review/refinement object's own arrays (checklist, changes) are not
 * alternative top-level representations of the reply. */
function* jsonCandidates(text: string): Generator<string> {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (s: string | undefined) => { if (s && !seen.has(s)) { seen.add(s); out.push(s); } };
  for (const m of [...text.matchAll(/```(?:json)?\s*\n?([\s\S]*?)```/gi)].reverse()) push(m[1].trim());
  let tries = 0;
  for (let start = text.lastIndexOf('{'); start >= 0 && tries < 60; start = text.lastIndexOf('{', start - 1), tries++) {
    const end = matchingBrace(text, start);
    if (end > start) push(text.slice(start, end + 1));
  }
  tries = 0;
  for (let start = text.lastIndexOf('['); start >= 0 && tries < 60; start = text.lastIndexOf('[', start - 1), tries++) {
    const end = matchingBracket(text, start);
    if (end > start) push(text.slice(start, end + 1));
  }
  for (const s of out) yield s;
}

function matchingBracket(text: string, start: number): number {
  let depth = 0, quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return i;
  }
  return -1;
}

function matchingBrace(text: string, start: number): number {
  let depth = 0, quoted = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false; continue; }
    if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');

/** A checklist row (id/status/evidence) can sit in the same review object and must not be read as an issue. */
function looksLikeChecklist(list: unknown[]): boolean {
  return list.length > 0 && list.every((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const e = entry as Record<string, unknown>;
    const status = text(e.status).toLowerCase();
    return !text(e.severity) && !text(e.title) && !text(e.message) && !text(e.issue)
      && !text(e.issue_id) && !text(e.issueId) && (status === 'met' || status === 'unmet' || status === 'na');
  });
}

/** A refinement entry carries an issue id and a recognised refinement status (not a checklist row). */
function looksLikeRefinementList(list: unknown[]): boolean {
  if (!list.length) return true;
  return list.every((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const e = entry as Record<string, unknown>;
    const id = text(e.issue_id) || text(e.issueId) || text(e.id);
    const status = text(e.status).trim().toUpperCase().replace(/[-\s]+/g, '_');
    return !!id && (REFINEMENT_STATUSES as readonly string[]).includes(status);
  });
}

/**
 * Models sometimes drop the closing `]` of a nested array before the outer `}` (smoke run
 * 2026-12-23 template-visual-polish: the refiner's changes array was never closed). Insert the
 * missing closers so an otherwise-valid report is not thrown away.
 */
function repairMissingClosers(text: string): string {
  const stack: string[] = [];
  let out = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') { quoted = true; out += c; continue; }
    if (c === '{') stack.push('}');
    else if (c === '[') stack.push(']');
    else if (c === '}' || c === ']') {
      while (stack.length && stack[stack.length - 1] !== c) out += stack.pop();
      if (stack.length) stack.pop();
    }
    out += c;
  }
  while (stack.length) out += stack.pop();
  return out;
}

/** JSON.parse, with one repair attempt for a dropped closing bracket. */
function parseJsonCandidate(candidate: string): unknown {
  try { return JSON.parse(candidate); } catch {}
  const repaired = repairMissingClosers(candidate);
  if (repaired !== candidate) {
    try { return JSON.parse(repaired); } catch {}
  }
  return undefined;
}

/** Parse a critique's issue list. Accepts a JSON fence or a bare balanced object/array with an `issues` array. */
export function parseCritiqueIssues(raw: string | undefined): GateIssue[] | undefined {
  if (!raw?.trim()) return undefined;
  for (const candidate of jsonCandidates(raw)) {
    const value = parseJsonCandidate(candidate);
    if (value === undefined) continue;
    let list: unknown[] | undefined;
    if (Array.isArray(value)) list = value;
    else if (value && typeof value === 'object' && Array.isArray((value as { issues?: unknown }).issues)) list = (value as { issues: unknown[] }).issues;
    if (!list) continue;
    if (looksLikeChecklist(list)) continue;
    // A valid review with an empty issue list is valid; only an unparseable reply yields undefined.
    return list.flatMap((entry): GateIssue[] => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
      const e = entry as Record<string, unknown>;
      const title = text(e.title) || text(e.message) || text(e.issue) || '(untitled issue)';
      // The reviewer schema has no id field, so critics often carry the stable id at the front of
      // the title (`VIS-004 no post-activation feedback state`). Recover it for the gate's
      // severity lookup (a minor WONT_FIX must not default to major).
      const id = text(e.issue_id) || text(e.issueId) || text(e.id) || title.match(/^\s*([A-Za-z][A-Za-z0-9_.-]*-\d+)\b/)?.[1] || undefined;
      return [{
        severity: normalizeSeverity(e.severity),
        title,
        ...(id ? { id } : {}),
        ...(text(e.detail) ? { detail: text(e.detail) } : {}),
        ...(text(e.location) ? { location: text(e.location) } : {}),
        ...(text(e.role) ? { role: text(e.role) } : {}),
      }];
    });
  }
  return undefined;
}

/**
 * A critic can list minor/suggestion findings only in its prose (`- CONFIRMED — minor (VIS-002): …`)
 * while its JSON issue list carries just the blocking ones. Recover those ids' severities so
 * severityOfRefinement does not upgrade a reasoned minor WONT_FIX to major (smoke run
 * 2026-12-23 template-website-redesign: VIS-002 was a plan-text minor, but the gate marked it major
 * and failed after the refinement loop).
 */
const PROSE_SEVERITY_LINE = /^\s*[-*+]?\s*(?:(?:CONFIRMED|SUSPECTED)\b[^—–-]*[—–-]\s*)?(critical|major|minor|suggestion|blocker|high|medium|low|nit)\b/i;
export function parseProseIssueSeverities(...raw: (string | undefined)[]): GateIssue[] {
  const found = new Map<string, GateIssue>();
  for (const text of raw) {
    for (const line of (text ?? '').split(/\r?\n/)) {
      const m = PROSE_SEVERITY_LINE.exec(line);
      if (!m) continue;
      // Formats seen: `minor (VIS-002): …`, `suggestion: **VIS-004, …**`, `suggestion (VIS-004, VIS-005): …`.
      const tail = line.slice(m.index + m[0].length, m.index + m[0].length + 120);
      for (const id of tail.match(/[A-Z][A-Z0-9]+-\d+/g) ?? []) {
        if (!found.has(id)) found.set(id, { id, severity: normalizeSeverity(m[1]), title: line.trim().slice(0, 160) });
      }
    }
  }
  return [...found.values()];
}

/** Parse a refinement report: a JSON object (with an `issues`/`results` array) or a bare JSON array of status entries. */
export function parseRefinementReport(raw: string | undefined): RefinementEntry[] | undefined {
  if (!raw?.trim()) return undefined;
  for (const candidate of jsonCandidates(raw)) {
    const value = parseJsonCandidate(candidate);
    if (value === undefined) continue;
    const list = Array.isArray(value) ? value
      : value && typeof value === 'object' && (Array.isArray((value as { issues?: unknown }).issues) || Array.isArray((value as { results?: unknown }).results))
        ? (Array.isArray((value as { issues?: unknown }).issues) ? (value as { issues: unknown[] }).issues : (value as { results: unknown[] }).results)
        : undefined;
    if (!list) continue;
    if (!looksLikeRefinementList(list)) continue;
    // A valid report with no entries is valid; only an unparseable reply yields undefined.
    return list.flatMap((entry): RefinementEntry[] => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
      const e = entry as Record<string, unknown>;
      const id = text(e.issue_id) || text(e.issueId) || text(e.id);
      if (!id) return [];
      const changes = Array.isArray(e.changes) ? e.changes.map((c) => text(c)).filter(Boolean) : undefined;
      return [{
        id,
        status: normalizeRefinementStatus(e.status),
        ...(changes?.length ? { changes } : {}),
        ...(text(e.reason) ? { reason: text(e.reason) } : {}),
      }];
    });
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Evaluation

export interface FileAccess {
  exists(absPath: string): boolean;
  size(absPath: string): number;
}

/** Deterministic filesystem accessors relative to a base directory (cwd, or the artifact dir). */
export const fsFileAccess: FileAccess = {
  exists: (abs) => { try { return fs.statSync(abs).isFile(); } catch { return false; } },
  size: (abs) => { try { return fs.statSync(abs).size; } catch { return 0; } },
};

export interface GateContext {
  doc: Workflow;
  run: RunRecord;
  config: GateConfig;
  /** Absolute directory artifacts are checked against (the project folder). */
  cwd: string;
  fileAccess?: FileAccess;
  /** The gate's needs-refinement exit goes to findings without a loop (an audit gate). Reviewer
   *  BAD verdicts are then findings to report, not hard failures that stop the workflow. */
  findingsRoute?: boolean;
}

export interface ResolvedGateConfig {
  validationLevel: ValidationLevel;
  requiredNodes: string[];
  requireArtifacts: GateArtifact[];
  requireOutputs: GateOutputCheck[];
  critiqueNode?: string;
  secondCritiqueNode?: string;
  refinerNode?: string;
  accessibilityNode?: string;
  qaNode?: string;
  refinementLoopId?: string;
  maxRefinementIterations: number;
  blockOnSeverity: IssueSeverity[];
  blockMedium: boolean;
  screenshots?: GateConfig['screenshots'];
  buildCommand?: string;
  reportName: string;
}

export function resolveGateConfig(config: GateConfig): ResolvedGateConfig {
  const level = config.validationLevel ?? 'standard';
  const defaultSeverity: IssueSeverity[] = level === 'basic' ? ['critical'] : level === 'strict' ? ['critical', 'major', 'minor'] : ['critical', 'major'];
  const blockOnSeverity = [...new Set([...(config.blockOnSeverity ?? defaultSeverity), ...(level === 'standard' && config.blockMedium ? ['minor' as IssueSeverity] : [])])];
  return {
    validationLevel: level,
    requiredNodes: [...new Set(config.requiredNodes ?? [])],
    requireArtifacts: config.requireArtifacts ?? [],
    requireOutputs: config.requireOutputs ?? [],
    critiqueNode: config.critiqueNode,
    secondCritiqueNode: config.secondCritiqueNode,
    refinerNode: config.refinerNode,
    accessibilityNode: config.accessibilityNode,
    qaNode: config.qaNode,
    refinementLoopId: config.refinementLoopId,
    maxRefinementIterations: config.maxRefinementIterations ?? 2,
    blockOnSeverity,
    blockMedium: config.blockMedium ?? false,
    screenshots: config.screenshots,
    buildCommand: config.buildCommand,
    reportName: config.reportName ?? 'design-quality-gate-report.md',
  };
}

export interface EvaluateOptions {
  /** Optional: run a build command (async). Strict uses this; defaults to `undefined` → build is not verifiable. */
  runBuild?: (command: string, cwd: string) => Promise<{ exitCode: number | null; output: string }>;
}

const STATE_BY_DECISION: Record<GateDecision, GateState> = {
  approved: 'APPROVED',
  'needs-refinement': 'NEEDS_REFINEMENT',
  blocked: 'BLOCKED',
  failed: 'FAILED',
};

/** Report label for a check/artifact/screenshot result. */
const statusLabel = (status: 'pass' | 'fail' | 'unverifiable' | 'skip', unverifiable = 'NOT VERIFIED'): string =>
  status === 'pass' ? 'PASS' : status === 'fail' ? 'FAIL' : unverifiable;

export function evaluateQualityGate(ctx: GateContext, options: EvaluateOptions = {}): Promise<GateResult> {
  return evaluate(ctx, options);
}

async function evaluate(ctx: GateContext, options: EvaluateOptions): Promise<GateResult> {
  const cfg = resolveGateConfig(ctx.config);
  const access = ctx.fileAccess ?? fsFileAccess;
  const cwd = ctx.cwd;
  const auditFindings = ctx.findingsRoute === true && !cfg.refinerNode;
  const run = ctx.run;
  const checks: GateCheck[] = [];
  const add = (id: string, label: string, status: 'pass' | 'fail' | 'unverifiable', evidence: string) => checks.push({ id, label, status, evidence });

  const node = (id: string | undefined) => (id ? ctx.doc.nodes.find((n) => n.id === id) : undefined);
  const nodeRun = (id: string | undefined) => (id ? run.nodes[id] : undefined);

  // ---- 1. Required nodes completed ---------------------------------------
  // Required nodes are explicit config: the workflow-level gate is configured with exactly the nodes its
  // validation policy requires (e.g. a pre-QA gate omits the QA/accessibility nodes).
  const requiredIds = [...new Set([
    ...cfg.requiredNodes,
    ...(cfg.validationLevel === 'standard' || cfg.validationLevel === 'strict'
      ? [cfg.critiqueNode, cfg.secondCritiqueNode, cfg.refinerNode, cfg.accessibilityNode, cfg.qaNode].filter(Boolean) as string[]
      : []),
  ])];
  for (const id of requiredIds) {
    const nodeDef = node(id);
    if (!nodeDef) { add(`node:${id}`, `Node "${id}"`, 'fail', 'required node does not exist in the workflow'); continue; }
    const nr = nodeRun(id);
    if (!nr) add(`node:${id}`, `Node "${id}"`, 'fail', 'node never ran');
    else if (nr.status !== 'succeeded') add(`node:${id}`, `Node "${id}"`, 'fail', `status: ${nr.status}${nr.error ? ` (${nr.error})` : ''}`);
    else add(`node:${id}`, `Node "${id}"`, 'pass', `status: succeeded${nr.finishedAt ? ` (finished ${nr.finishedAt})` : ''}`);
  }

  // ---- 2. Artifacts exist and contain content -----------------------------
  const artifacts: GateArtifactResult[] = cfg.requireArtifacts.map((artifact) => {
    const abs = path.join(cwd, artifact.path);
    if (!access.exists(abs)) return { path: artifact.path, label: artifact.label ?? artifact.path, status: 'fail', evidence: 'file not found' };
    const size = access.size(abs);
    if (size <= 0) return { path: artifact.path, label: artifact.label ?? artifact.path, status: 'fail', evidence: 'file is empty' };
    return { path: artifact.path, label: artifact.label ?? artifact.path, status: 'pass', evidence: `present (${size} bytes)` };
  });
  for (const artifact of artifacts) add(`artifact:${artifact.path}`, `Artifact: ${artifact.label}`, artifact.status === 'pass' ? 'pass' : 'fail', artifact.evidence);

  // ---- 3. Structured outputs are valid ------------------------------------
  for (const spec of cfg.requireOutputs) {
    const nr = nodeRun(spec.nodeId);
    if (!nr) { add(`output:${spec.nodeId}`, `Output: ${spec.nodeId}`, 'fail', 'node never ran'); continue; }
    if (nr.status !== 'succeeded') { add(`output:${spec.nodeId}`, `Output: ${spec.nodeId}`, 'fail', `node status: ${nr.status}`); continue; }
    const raw = nr.outputs?.text ?? nr.outputs?.review ?? '';
    let valid = false;
    let detail = '';
    if (spec.kind === 'review') {
      const parsed = parseCritiqueIssues(raw);
      valid = parsed !== undefined;
      detail = parsed ? `${parsed.length} issue(s) parsed` : 'no structured issue list found';
    } else if (spec.kind === 'refinement-report') {
      const parsed = parseRefinementReport(raw);
      valid = parsed !== undefined;
      detail = parsed ? `${parsed.length} refinement entry(s) parsed` : 'no structured refinement report found';
    } else {
      // A pure-JSON reply parses whole; otherwise accept a fenced/embedded JSON object or array
      // (the website templates instruct builders to END with a fenced JSON block after their
      // markdown report — the same leniency critique parsing already applies).
      const whole = raw && (() => { try { return JSON.parse(raw); } catch { return undefined; } })();
      valid = whole !== undefined || [...jsonCandidates(raw)].some((candidate) => { try { JSON.parse(candidate); return true; } catch { return false; } });
      detail = valid ? 'valid JSON' : 'not valid JSON';
    }
    add(`output:${spec.nodeId}`, `Output: ${spec.nodeId}`, valid ? 'pass' : 'fail', `${spec.kind} — ${detail}`);
  }

  // ---- 4. Issue tracking between critique and refinement ------------------
  // The second critique is the independent re-check of what the refiner claims to have fixed.
  const critiqueSource = cfg.secondCritiqueNode ?? cfg.critiqueNode;
  const critiqueIssues = parseCritiqueIssues(nodeRun(critiqueSource)?.outputs?.review ?? nodeRun(critiqueSource)?.outputs?.text) ?? [];
  // A refiner entry often refers to an id the first critique raised that the second critique no
  // longer lists; keep the original severity so a minor WONT_FIX cannot be treated as a major.
  const firstCritiqueIssues = cfg.critiqueNode && cfg.critiqueNode !== critiqueSource
    ? parseCritiqueIssues(nodeRun(cfg.critiqueNode)?.outputs?.text) ?? []
    : [];
  // Prose-only findings still carry severity for the refiner's ids (see parseProseIssueSeverities).
  const proseSeverities = parseProseIssueSeverities(
    nodeRun(critiqueSource)?.outputs?.text,
    cfg.critiqueNode === critiqueSource ? undefined : nodeRun(cfg.critiqueNode)?.outputs?.text,
  );
  const severityIssues = [...critiqueIssues, ...firstCritiqueIssues, ...proseSeverities];
  const refinerReport = parseRefinementReport(nodeRun(cfg.refinerNode)?.outputs?.text ?? nodeRun(cfg.refinerNode)?.outputs?.review);
  // A refinement report that exists must be parseable: "Refinement completed" means the refinement happened and reported.
  if (cfg.refinerNode) {
    const nr = nodeRun(cfg.refinerNode);
    if (!nr) add('refinement', 'Refinement completed', 'fail', 'refiner node never ran');
    else if (nr.status !== 'succeeded') add('refinement', 'Refinement completed', 'fail', `refiner status: ${nr.status}`);
    else if (!refinerReport) add('refinement', 'Refinement completed', 'unverifiable', 'no structured refinement report in the refiner output');
    else add('refinement', 'Refinement completed', 'pass', `${refinerReport.length} reported issue(s)`);
  }

  // Resolved = refiner reports RESOLVED and the second critique no longer lists the issue.
  // A WONT_FIX without a reason is unverifiable: treat it as NOT_RESOLVED.
  const refinerEntries = (refinerReport ?? []).map((entry) => entry.status === 'WONT_FIX' && !entry.reason ? { ...entry, status: 'NOT_RESOLVED' as RefinementStatus } : entry);
  const critiqueIds = new Set(critiqueIssues.map((i) => i.id).filter((v): v is string => !!v));
  // Resolved = reported RESOLVED by the refiner AND no longer listed by the second critique (cross-verified).
  const resolved = refinerEntries.filter((entry) => entry.status === 'RESOLVED' && !critiqueIds.has(entry.id));

  // Remaining = second-critique issues at/above the blocking severity, plus refiner entries not resolved.
  const blocked = new Set(cfg.blockOnSeverity);
  const remaining = new Map<string, GateIssue>();
  for (const issue of critiqueIssues) {
    if (!blocked.has(issue.severity)) continue;
    remaining.set(issue.id ?? `#${remaining.size}`, issue);
  }
  for (const entry of refinerEntries) {
    if (entry.status === 'RESOLVED') continue;
    if (!blocked.has(severityOfRefinement(entry, severityIssues))) continue;
    const key = entry.id;
    const existing = remaining.get(key);
    if (!existing) remaining.set(key, { id: entry.id, severity: severityOfRefinement(entry, severityIssues), title: `${entry.id}: ${entry.status}`, detail: entry.reason });
  }
  // An audit gate reports the blockers its reviewers found instead of failing on their BAD verdicts.
  if (auditFindings) {
    for (const id of [cfg.accessibilityNode, cfg.qaNode]) {
      if (!id) continue;
      const issues = parseCritiqueIssues(nodeRun(id)?.outputs?.review ?? nodeRun(id)?.outputs?.text) ?? [];
      for (const issue of issues) if (blocked.has(issue.severity)) remaining.set(issue.id ?? `${id}:${issue.title}`, issue);
    }
  }
  const remainingIssues = [...remaining.values()];

  const counts = {
    critical: critiqueIssues.filter((i) => i.severity === 'critical').length,
    high: critiqueIssues.filter((i) => i.severity === 'major').length,
    medium: critiqueIssues.filter((i) => i.severity === 'minor').length,
    low: critiqueIssues.filter((i) => i.severity === 'suggestion').length,
  };

  const iterations = cfg.refinementLoopId ? (run.loopState?.cycles?.[cfg.refinementLoopId] ?? 0) : 0;
  const iterationsExhausted = cfg.maxRefinementIterations > 0 && iterations >= cfg.maxRefinementIterations;

  // ---- 5. Level-specific checks -------------------------------------------
  const criticalOnly = cfg.validationLevel === 'basic';
  let screenshots: GateScreenshotResult[] = [];
  let build: GateResult['build'] = { status: 'unverifiable', evidence: 'no build command configured' };

  if (cfg.validationLevel === 'strict') {
    // Screenshots: desktop + mobile mandatory (tablet optional).
    screenshots = (['desktop', 'mobile', 'tablet'] as const).flatMap((device): GateScreenshotResult[] => {
      const rel = cfg.screenshots?.[device];
      if (!rel) {
        if (device === 'desktop' || device === 'mobile') return [{ device, path: '', status: 'fail', evidence: `no ${device} screenshot configured` }];
        return [];
      }
      const abs = path.join(cwd, rel);
      if (!access.exists(abs)) return [{ device, path: rel, status: 'fail', evidence: 'screenshot not found' }];
      return [{ device, path: rel, status: 'pass', evidence: `present (${access.size(abs)} bytes)` }];
    });
    for (const shot of screenshots) add(`screenshot:${shot.device}`, `Screenshot: ${shot.device}`, shot.status === 'pass' ? 'pass' : 'fail', shot.evidence);

    // Console/network errors (from the QA node's structured verdict).
    // The QA prompt asks for a JSON verdict with a severity-tagged issues list — that verdict is
    // the authoritative signal. Free-text mentions ("checked for console errors; none found")
    // are not evidence, so an unparseable reply is unverifiable, never a raw-text guess.
    const qaNodeRun = nodeRun(cfg.qaNode);
    let consoleStatus: 'pass' | 'fail' | 'unverifiable' = 'unverifiable';
    let consoleEvidence = 'QA node did not run or did not succeed';
    if (qaNodeRun) {
      if (qaNodeRun.status !== 'succeeded') consoleEvidence = `QA node status: ${qaNodeRun.status}`;
      else {
        const verdict = parseCritiqueIssues(qaNodeRun.outputs?.text ?? '');
        if (verdict === undefined) consoleEvidence = 'QA output has no structured verdict (report a JSON verdict with a severity-tagged issues list)';
        else {
          const reported = verdict.filter((i) => /console|network|uncaught/i.test(i.title) || (i.detail != null && /console|network|uncaught/i.test(i.detail)));
          consoleStatus = reported.length ? 'fail' : 'pass';
          consoleEvidence = reported.length ? `QA verdict reports ${reported.length} console/network issue(s)` : 'QA verdict reports no console or network errors';
        }
      }
    }
    add('console-errors', 'No known console errors', consoleStatus, consoleEvidence);

    // Build and tests pass.
    if (!cfg.buildCommand) {
      build = { status: 'unverifiable', evidence: 'no build command configured; strict validation cannot be completed' };
      add('build', 'Build and tests pass', 'unverifiable', build.evidence);
    } else if (options.runBuild) {
      const result = await options.runBuild(cfg.buildCommand, cwd);
      build = { command: cfg.buildCommand, status: result.exitCode === 0 ? 'pass' : 'fail', evidence: result.exitCode === 0 ? `exit 0 (${result.output.slice(-200)})` : `exit ${result.exitCode} (${result.output.slice(-400)})` };
      add('build', 'Build and tests pass', build.status === 'pass' ? 'pass' : 'fail', build.evidence);
    } else {
      build = { command: cfg.buildCommand, status: 'unverifiable', evidence: 'build executor unavailable' };
      add('build', 'Build and tests pass', 'unverifiable', build.evidence);
    }
  }

  // Accessibility review: must have succeeded and reported good (standard/strict).
  if (!criticalOnly && cfg.accessibilityNode) {
    const a11y = nodeRun(cfg.accessibilityNode);
    const a11yOutput = a11y?.outputs?.text ?? '';
    const a11yVerdict = a11y?.outputs?.verdict;
    if (!a11y) add('accessibility', 'Accessibility review completed', 'fail', 'accessibility node never ran');
    else if (a11y.status !== 'succeeded') add('accessibility', 'Accessibility review completed', 'fail', `status: ${a11y.status}`);
    else if (a11yVerdict === 'bad' || /\bVERDICT\s*:\s*BAD\b/i.test(a11yOutput)) add('accessibility', 'Accessibility review completed', auditFindings ? 'pass' : 'fail', auditFindings ? 'accessibility reviewer reported BAD — findings routed to the audit findings' : 'accessibility reviewer reported BAD');
    else if (!a11yOutput.trim() && !a11y?.outputs?.review) add('accessibility', 'Accessibility review completed', 'unverifiable', 'accessibility output is empty');
    else add('accessibility', 'Accessibility review completed', 'pass', 'accessibility reviewer reported good');
  }

  // Final QA: must have succeeded and reported a pass verdict (standard/strict).
  if (!criticalOnly && cfg.qaNode) {
    const qa = nodeRun(cfg.qaNode);
    const qaOutput = qa?.outputs?.text ?? '';
    const qaVerdict = qa?.outputs?.verdict ?? (qaOutput.match(/\bVERDICT\s*:?\s*(GOOD|BAD)\b/i)?.[1].toLowerCase());
    if (!qa) add('qa', 'Frontend QA completed successfully', 'fail', 'QA node never ran');
    else if (qa.status !== 'succeeded') add('qa', 'Frontend QA completed successfully', 'fail', `status: ${qa.status}`);
    else if (qaVerdict === 'bad' || /\bVERDICT\s*:\s*BAD\b/i.test(qaOutput) || /\bQA\s*:\s*FAIL\b/i.test(qaOutput)) add('qa', 'Frontend QA completed successfully', auditFindings ? 'pass' : 'fail', auditFindings ? 'QA reviewer reported BAD — findings routed to the audit findings' : 'QA reviewer reported BAD');
    else if (!qaOutput.trim() && !qa?.outputs?.review) add('qa', 'Frontend QA completed successfully', 'unverifiable', 'QA output is empty; no pass verdict');
    else add('qa', 'Frontend QA completed successfully', 'pass', 'QA reported pass');
  }

  // ---- 6. Decision ---------------------------------------------------------
  const hardFailures = checks.filter((c) => (c.id.startsWith('node:') || c.id.startsWith('artifact:') || c.id.startsWith('output:') || c.id.startsWith('screenshot:') || c.id === 'accessibility' || c.id === 'qa') && c.status !== 'pass');
  const buildUnverifiable = checks.find((c) => c.id === 'build' && c.status === 'unverifiable');
  const buildFailed = checks.find((c) => c.id === 'build' && c.status === 'fail');
  const consoleFailed = checks.find((c) => c.id === 'console-errors' && c.status === 'fail');
  const refinementUnverifiable = checks.find((c) => c.id === 'refinement' && c.status === 'unverifiable');

  const blockedReasons: string[] = [];
  const seen = new Set<string>();
  const push = (reason: string) => { if (!seen.has(reason)) { seen.add(reason); blockedReasons.push(reason); } };
  for (const c of hardFailures) push(`${c.label}: ${c.evidence}`);
  if (buildUnverifiable) push(`Build: ${buildUnverifiable.evidence}`);
  if (refinementUnverifiable) push(`Refinement: ${refinementUnverifiable.evidence}`);
  const consoleUnverifiable = checks.find((c) => c.id === 'console-errors' && c.status === 'unverifiable');
  if (consoleUnverifiable) push(`Console errors: ${consoleUnverifiable.evidence}`);

  const remainingBlocked = remainingIssues.filter((i) => blocked.has(i.severity));

  let decision: GateDecision;
  if (blockedReasons.length) { decision = 'blocked'; }
  else if (buildFailed) { decision = 'failed'; }
  else if (consoleFailed) { decision = 'failed'; }
  else if (iterationsExhausted && remainingBlocked.length) { decision = 'failed'; }
  else if (remainingBlocked.length) { decision = 'needs-refinement'; }
  else { decision = 'approved'; }

  const finalState: GateState = STATE_BY_DECISION[decision];

  // ---- 7. Report ----------------------------------------------------------
  const iterationsUsed = iterations;
  const report = renderReport({
    state: finalState,
    decision,
    validationLevel: cfg.validationLevel,
    iterations: iterationsUsed,
    maxIterations: cfg.maxRefinementIterations,
    checks: checks.filter((c) => !c.id.startsWith('screenshot:') && !c.id.startsWith('artifact:') && !c.id.startsWith('output:') && !c.id.startsWith('node:')),
    artifacts,
    issues: counts,
    unresolved: remainingIssues.length,
    resolved: resolved.length,
    resolvedIssues: resolved,
    remainingIssues: remainingIssues,
    screenshots,
    build,
    iterationsExhausted,
    blockedReasons,
    config: cfg,
  });

  return {
    state: finalState, decision, validationLevel: cfg.validationLevel,
    iterations: iterationsUsed, maxIterations: cfg.maxRefinementIterations,
    checks, artifacts, issues: counts,
    counts: { resolved: resolved.length, unresolved: remainingIssues.length },
    resolvedIssues: resolved, remainingIssues, screenshots, build,
    iterationsExhausted,
    report,
  };
}

/**
 * Heuristic severity for a refiner entry lacking a severity: carry the matching critique severity,
 * else major. A critic sometimes omits `issue_id` for a minor finding, and the refiner then uses
 * that finding's title as the id (smoke run 2026-12-23 template-visual-polish); match titles too
 * so such a minor WONT_FIX is not upgraded to a blocking major.
 */
function severityOfRefinement(entry: RefinementEntry, critiqueIssues: GateIssue[]): IssueSeverity {
  const wanted = entry.id.trim().toLowerCase();
  const match = critiqueIssues.find((i) => i.id?.trim().toLowerCase() === wanted)
    ?? critiqueIssues.find((i) => i.title.trim().toLowerCase() === wanted);
  return match?.severity ?? 'major';
}

/** Render the gate report as Markdown (the artifact contract). */
function renderReport(r: {
  state: GateState; decision: GateDecision; validationLevel: ValidationLevel;
  iterations: number; maxIterations: number;
  checks: GateCheck[]; artifacts: GateArtifactResult[];
  issues: GateResult['issues']; unresolved: number; resolved: number;
  resolvedIssues: RefinementEntry[]; remainingIssues: GateIssue[];
  screenshots: GateScreenshotResult[]; build: GateResult['build'];
  iterationsExhausted: boolean; blockedReasons: string[];
  config: ResolvedGateConfig;
}): string {
  const out: string[] = [];
  const line = (s: string) => out.push(s);
  line('# Design Quality Gate Report');
  line('');
  line(`Status: ${r.state}`);
  line(`Validation Level: ${r.validationLevel[0].toUpperCase()}${r.validationLevel.slice(1)}`);
  line(`Refinement Iterations: ${r.iterations}`);
  line('');
  line('## Artifact Validation');
  if (r.artifacts.length) for (const a of r.artifacts) line(`- ${a.label}: ${statusLabel(a.status)} (${a.evidence})`);
  else line('- (no artifacts configured)');
  line('');
  const checks = r.checks.filter((c) => !c.id.startsWith('screenshot:'));
  if (checks.length) {
    line('## Gate Checks');
    for (const c of checks) line(`- ${c.label}: ${statusLabel(c.status)} (${c.evidence})`);
    line('');
  }
  line('## Visual Issues');
  line(`- Critical: ${r.issues.critical}`);
  line(`- High: ${r.issues.high}`);
  line(`- Medium: ${r.issues.medium}`);
  line(`- Low: ${r.issues.low}`);
  line('');
  line('## Resolved Issues');
  if (r.resolvedIssues.length) for (const e of r.resolvedIssues) line(`- ${e.id}${e.changes?.length ? ` — ${e.changes.join('; ')}` : ''}`);
  else line('- (none)');
  line('');
  line('## Remaining Issues');
  if (r.remainingIssues.length) for (const issue of r.remainingIssues) line(`- ${issue.id ?? '(no id)'}: ${issue.severity[0].toUpperCase()}${issue.severity.slice(1)}${issue.location ? ` — ${issue.location}` : ''} — ${issue.title}${issue.detail ? ` (${issue.detail})` : ''}`);
  else line('- (none)');
  line('');
  line('## Browser Verification');
  for (const s of r.screenshots) line(`- ${s.device[0].toUpperCase()}${s.device.slice(1)}: ${statusLabel(s.status, 'SKIP')} (${s.evidence})`);
  if (!r.screenshots.length) line('- (not required at this validation level)');
  line('');
  line('## Build Verification');
  line(`- Build: ${statusLabel(r.build.status)} (${r.build.evidence})`);
  line('');
  line('## Final Decision');
  line(r.state);
  let reason: string;
  if (r.state === 'APPROVED') reason = 'The workflow satisfied all configured validation requirements.';
  else if (r.state === 'NEEDS_REFINEMENT') reason = `Unresolved issues remain (${r.remainingIssues.length}); route back to the Design Refiner.`;
  else if (r.blockedReasons.length) reason = r.blockedReasons.join('; ');
  else if (r.iterationsExhausted) reason = `Maximum refinement iterations (${r.maxIterations}) exhausted.`;
  else reason = 'The quality gate could not complete validation.';
  line('');
  line(reason);
  line('');
  if (r.blockedReasons.length) { line('## Blocked reasons'); for (const reason of r.blockedReasons) line(`- ${reason}`); line(''); }
  return out.join('\n');
}
