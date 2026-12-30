import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { fillAsks, findAskDefinitions } from './asks.ts';
import { validateFormAnswers } from './engine.ts';
import { RunInputError } from './fileInputs.ts';
import type { ProjectSummary } from './projects.ts';
import type { ApprovalForm, RunEvent, RunRecord, RunStatus, Workflow } from './schema.ts';
import {
  ApprovalDecisionRequest,
  PairRequest,
  StartRunRequest,
  type CompanionDevice,
} from './companion-contract.ts';

/**
 * Pure companion API router: pairing, bearer auth, and the `/v1` endpoints. No Electron, no socket,
 * no filesystem — every side effect is injected so tests can drive it in memory. The HTTP server
 * (src/main/companion-server.ts) owns the LAN socket, body cap, and error containment.
 *
 * Security invariants:
 * - Pairing codes are 128-bit random hex, held in memory only, single-use, 10-minute expiry, and
 *   invalidated after 5 failed attempts. Comparisons are constant-time on fixed-length hex.
 * - Session tokens are 32 random bytes hex; only their SHA-256 hashes are stored. Device records are
 *   read fresh for every request, and token hash comparison is constant-time. Secrets never appear
 *   in responses or error messages.
 */

export const PAIRING_TTL_MS = 10 * 60_000;
export const MAX_PAIRING_FAILED_ATTEMPTS = 5;
export const DEFAULT_COMPANION_MAX_BODY_BYTES = 64 * 1024;
export const MAX_COMPANION_DEVICE_LABEL_LENGTH = 60;
export const COMPANION_LAST_SEEN_THROTTLE_MS = 60_000;
export const DEFAULT_RUNS_LIMIT = 50;
export const MAX_RUNS_LIMIT = 200;

export interface PairingState {
  code: string | null;
  expiresAt: number;
  failedAttempts: number;
}

export function createPairingState(): PairingState {
  return { code: null, expiresAt: 0, failedAttempts: 0 };
}

export function generatePairingCode(): string {
  return randomBytes(16).toString('hex');
}

/** Issue a fresh single-use code and reset its failed-attempt counter. */
export function issuePairingCode(state: PairingState, now = Date.now()): string {
  const code = generatePairingCode();
  state.code = code;
  state.expiresAt = now + PAIRING_TTL_MS;
  state.failedAttempts = 0;
  return code;
}

export function clearPairingState(state: PairingState): void {
  state.code = null;
  state.expiresAt = 0;
  state.failedAttempts = 0;
}

/** The current unexpired code, or null (expiry clears the state so an old code can never revive). */
export function currentPairingCode(state: PairingState, now = Date.now()): { code: string; expiresAt: number } | null {
  if (!state.code) return null;
  if (now >= state.expiresAt) {
    clearPairingState(state);
    return null;
  }
  return { code: state.code, expiresAt: state.expiresAt };
}

/** Constant-time comparison of the stored 128-bit hex code with a submitted one. */
export function verifyPairingCode(expected: string, provided: string): boolean {
  if (!/^[0-9a-f]{32}$/.test(provided)) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function recordPairingFailure(state: PairingState): void {
  state.failedAttempts += 1;
  if (state.failedAttempts >= MAX_PAIRING_FAILED_ATTEMPTS) clearPairingState(state);
}

export function generateSessionToken(): string {
  return randomBytes(32).toString('hex');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function fixedDigestMatches(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** Trim, collapse whitespace, strip control characters, cap at 60 chars; blank falls back to the device id. */
export function sanitizeDeviceLabel(label: string | undefined, deviceId: string): string {
  const cleaned = (label ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_COMPANION_DEVICE_LABEL_LENGTH)
    .trim();
  if (cleaned) return cleaned;
  const short = deviceId.replace(/^dev-/, '').slice(0, 8) || deviceId.slice(0, 8);
  return `Paired device ${short}`;
}

export interface CompanionRunIndexEntry {
  id: string;
  workflowId: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  costUsd: number | null;
}

export interface CompanionEventTail {
  events: RunEvent[];
  earliestSeq?: number;
  truncated: boolean;
}

export type CompanionApprovalForm = Record<string, string | number | boolean | string[]>;

export interface CompanionApprovalDecision {
  approved: boolean;
  form?: CompanionApprovalForm;
}

export interface CompanionDeps {
  version: string;
  now: () => number;
  pairing: PairingState;
  listDevices: () => CompanionDevice[];
  saveDevice: (device: CompanionDevice) => void;
  deleteDeviceByTokenHash: (tokenHash: string) => void;
  listProjects: () => ProjectSummary[];
  listRuns: () => CompanionRunIndexEntry[];
  getRun: (id: string) => RunRecord;
  tailEvents: (id: string, sinceSeq?: number) => CompanionEventTail;
  findWorkflow: (id: string) => { projectId: string; workflow: Workflow } | null;
  isWorkflowActive: (id: string) => boolean;
  startWorkflow: (workflow: Workflow, answers: Record<string, string>) => string;
  resolveApproval: (runId: string, nodeId: string, decision: CompanionApprovalDecision) => void;
  /** Abort an active run; false when the run is not active in the engine any more. */
  cancelRun: (runId: string) => boolean;
}

export interface CompanionHttpRequest {
  method: string;
  /** Raw request path, query string included. */
  path: string;
  /** Header values, lowercased keys (as node:http delivers them). */
  headers: Record<string, string | string[] | undefined>;
  bodyText: string;
  maxBodyBytes?: number;
}

export interface CompanionResponse {
  status: number;
  body?: unknown;
}

const headerValue = (headers: CompanionHttpRequest['headers'], name: string): string | undefined => {
  const raw = headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' ? value : undefined;
};

function bearerToken(authorization: string | undefined): string | undefined {
  if (!authorization) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1];
}

function authenticate(deps: CompanionDeps, headers: CompanionHttpRequest['headers']): CompanionDevice | undefined {
  const token = bearerToken(headerValue(headers, 'authorization'));
  if (!token) return undefined;
  const digest = hashSessionToken(token);
  let matched: CompanionDevice | undefined;
  // Compare against every stored digest so a match position is not timing-visible.
  for (const device of deps.listDevices()) {
    if (fixedDigestMatches(device.tokenHash, digest)) matched = device;
  }
  return matched;
}

function touchDevice(deps: CompanionDeps, device: CompanionDevice): void {
  const now = deps.now();
  const last = Date.parse(device.lastSeenAt);
  if (Number.isFinite(last) && now - last < COMPANION_LAST_SEEN_THROTTLE_MS) return;
  try {
    deps.saveDevice({ ...device, lastSeenAt: new Date(now).toISOString() });
  } catch { /* lastSeen is bookkeeping; never fail the request over it */ }
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; response: CompanionResponse };

function parseBody<T>(request: CompanionHttpRequest, schema: z.ZodType<T>): ParseResult<T> {
  const maxBodyBytes = request.maxBodyBytes ?? DEFAULT_COMPANION_MAX_BODY_BYTES;
  if (Buffer.byteLength(request.bodyText, 'utf8') > maxBodyBytes) {
    return { ok: false, response: { status: 413, body: { error: `Payload too large (max ${maxBodyBytes} bytes)` } } };
  }
  let parsed: unknown;
  try { parsed = JSON.parse(request.bodyText); }
  catch { return { ok: false, response: { status: 400, body: { error: 'Body must be valid JSON' } } }; }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, response: { status: 400, body: { error: 'Body must be a JSON object' } } };
  }
  const result = schema.safeParse(parsed);
  if (!result.success) return { ok: false, response: { status: 400, body: { error: 'Invalid request' } } };
  return { ok: true, value: result.data };
}

const ok = (body: unknown): CompanionResponse => ({ status: 200, body });
const badRequest = (error: string): CompanionResponse => ({ status: 400, body: { error } });
const notFound = (error: string): CompanionResponse => ({ status: 404, body: { error } });
const methodNotAllowed = (): CompanionResponse => ({ status: 405, body: { error: 'Method not allowed' } });

function splitPath(raw: string): { pathname: string; query: string } {
  const q = raw.indexOf('?');
  return q < 0 ? { pathname: raw, query: '' } : { pathname: raw.slice(0, q), query: raw.slice(q + 1) };
}

type RouteName = 'status' | 'projects' | 'workflow' | 'workflow-runs' | 'runs' | 'run' | 'cancel-run' | 'approval' | 'session';
const ROUTES: { name: RouteName; method: string; pattern: RegExp }[] = [
  { name: 'status', method: 'GET', pattern: /^\/v1\/status$/ },
  { name: 'projects', method: 'GET', pattern: /^\/v1\/projects$/ },
  { name: 'workflow', method: 'GET', pattern: /^\/v1\/workflows\/([\w-]+)$/ },
  { name: 'workflow-runs', method: 'POST', pattern: /^\/v1\/workflows\/([\w-]+)\/runs$/ },
  { name: 'runs', method: 'GET', pattern: /^\/v1\/runs$/ },
  { name: 'run', method: 'GET', pattern: /^\/v1\/runs\/([\w-]+)$/ },
  { name: 'cancel-run', method: 'POST', pattern: /^\/v1\/runs\/([\w-]+)\/cancel$/ },
  { name: 'approval', method: 'POST', pattern: /^\/v1\/runs\/([\w-]+)\/approvals\/([\w-]+)$/ },
  { name: 'session', method: 'DELETE', pattern: /^\/v1\/session$/ },
];

function matchRoute(pathname: string): { name: RouteName; method: string; params: string[] } | null {
  for (const route of ROUTES) {
    const match = route.pattern.exec(pathname);
    if (match) return { name: route.name, method: route.method, params: match.slice(1) };
  }
  return null;
}

function singleQuery(params: URLSearchParams, name: string): { value?: string; error?: string } {
  const values = params.getAll(name);
  if (values.length > 1) return { error: `Repeated query parameter: ${name}` };
  if (!values.length) return {};
  return { value: values[0] };
}

/** Nodes surfaced as waiting for approval: `waiting` present and not a stopped node (legacy absent kind = approval). */
function waitingNodeIds(deps: CompanionDeps, runId: string): string[] {
  try {
    const record = deps.getRun(runId);
    return Object.entries(record.nodes)
      .filter(([, node]) => !!node.waiting && node.waiting.kind !== 'stopped')
      .map(([id]) => id);
  } catch {
    return [];
  }
}

/** Deterministic execution order for the phone timeline: Kahn's algorithm over forward edges, doc-order ties. */
export function executionOrder(snapshot: {
  nodes: { id: string }[];
  edges: { source: string; target: string; loop?: unknown }[];
}): string[] {
  const ids = snapshot.nodes.map((node) => node.id);
  const known = new Set(ids);
  const indegree = new Map(ids.map((id) => [id, 0]));
  const outgoing = new Map(ids.map((id) => [id, [] as string[]]));
  for (const edge of snapshot.edges) {
    if (edge.loop || edge.source === edge.target || !known.has(edge.source) || !known.has(edge.target)) continue;
    outgoing.get(edge.source)!.push(edge.target);
    indegree.set(edge.target, indegree.get(edge.target)! + 1);
  }
  const ready = ids.filter((id) => indegree.get(id) === 0);
  const order: string[] = [];
  while (ready.length) {
    const id = ready.shift()!;
    order.push(id);
    for (const target of outgoing.get(id) ?? []) {
      const next = indegree.get(target)! - 1;
      indegree.set(target, next);
      if (next === 0) ready.push(target);
    }
  }
  if (order.length < ids.length) {
    const seen = new Set(order);
    for (const id of ids) if (!seen.has(id)) order.push(id);
  }
  return order;
}

// ── LAN host selection ───────────────────────────────────────────────────────────────────────────

export interface NetworkInterfaceLike {
  address: string;
  family: string | number;
  internal: boolean;
}
export type NetworkInterfacesLike = Record<string, NetworkInterfaceLike[] | undefined>;

const VIRTUAL_INTERFACE_PREFIXES = ['utun', 'tun', 'tap', 'docker', 'vmnet', 'veth', 'bridge'];

function ipv4Octets(address: string): number[] | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  return octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255) ? octets : null;
}

function isPrivateIpv4(octets: number[]): boolean {
  if (octets[0] === 10) return true;
  if (octets[0] === 192 && octets[1] === 168) return true;
  return octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31;
}

/**
 * Ordered LAN IPv4 candidates: private RFC1918, non-virtual addresses only. The server binds
 * 0.0.0.0, so advertising a public or carrier-NAT address in the pairing QR would invite the phone
 * to connect outside the trusted Wi-Fi/LAN the feature is documented for. Link-local (169.254/16),
 * loopback, unspecified, and virtual/tunnel interfaces are excluded. IPv4 only in the MVP; IPv6 is
 * a documented limitation.
 */
export function hostCandidates(interfaces: NetworkInterfacesLike): string[] {
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const [name, infos] of Object.entries(interfaces)) {
    const lower = name.toLowerCase();
    if (VIRTUAL_INTERFACE_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix))) continue;
    for (const info of infos ?? []) {
      if (!info || info.internal) continue;
      if (!(info.family === 'IPv4' || info.family === 4)) continue;
      const octets = ipv4Octets(info.address);
      if (!octets) continue;
      if (!isPrivateIpv4(octets)) continue;
      if (seen.has(info.address)) continue;
      seen.add(info.address);
      candidates.push(info.address);
    }
  }
  return candidates;
}

// ── Route handlers ───────────────────────────────────────────────────────────────────────────────

function handlePair(deps: CompanionDeps, request: CompanionHttpRequest): CompanionResponse {
  const parsed = parseBody(request, PairRequest);
  if (!parsed.ok) return parsed.response;
  const now = deps.now();
  const active = currentPairingCode(deps.pairing, now);
  if (!active) return { status: 401, body: { error: 'Pairing code is invalid or expired' } };
  if (!verifyPairingCode(active.code, parsed.value.code)) {
    recordPairingFailure(deps.pairing);
    return { status: 401, body: { error: 'Pairing code is invalid or expired' } };
  }
  // Single-use: consume before issuing anything so a write failure cannot leave a reusable code.
  clearPairingState(deps.pairing);
  const deviceId = `dev-${randomUUID()}`;
  const sessionToken = generateSessionToken();
  const iso = new Date(now).toISOString();
  const device: CompanionDevice = {
    id: deviceId,
    label: sanitizeDeviceLabel(parsed.value.label, deviceId),
    createdAt: iso,
    lastSeenAt: iso,
    tokenHash: hashSessionToken(sessionToken),
  };
  deps.saveDevice(device);
  return ok({ deviceId, sessionToken });
}

function handleRunsList(deps: CompanionDeps, query: string): CompanionResponse {
  const params = new URLSearchParams(query);
  const statusParam = singleQuery(params, 'status');
  if (statusParam.error) return badRequest(statusParam.error);
  if (statusParam.value !== undefined && statusParam.value !== 'active' && statusParam.value !== 'all') {
    return badRequest('status must be active or all');
  }
  const limitParam = singleQuery(params, 'limit');
  if (limitParam.error) return badRequest(limitParam.error);
  let limit = DEFAULT_RUNS_LIMIT;
  if (limitParam.value !== undefined) {
    if (!/^\d+$/.test(limitParam.value)) return badRequest('limit must be a positive integer');
    const parsedLimit = Number(limitParam.value);
    if (!Number.isSafeInteger(parsedLimit) || parsedLimit < 1) return badRequest('limit must be a positive integer');
    limit = Math.min(parsedLimit, MAX_RUNS_LIMIT);
  }

  let entries = deps.listRuns();
  if (statusParam.value === 'active') entries = entries.filter((entry) => entry.status === 'running');

  const projects = deps.listProjects();
  const workflowInfo = new Map<string, { projectId: string; projectName: string; workflowName: string }>();
  for (const project of projects) {
    for (const workflow of project.workflows) {
      workflowInfo.set(workflow.id, { projectId: project.id, projectName: project.name, workflowName: workflow.name });
    }
  }
  const runs = entries
    .map((entry) => {
      const info = workflowInfo.get(entry.workflowId);
      const active = entry.status === 'running';
      return {
        id: entry.id,
        workflowId: entry.workflowId,
        workflowName: info?.workflowName ?? 'Unknown workflow',
        projectId: info?.projectId ?? '',
        projectName: info?.projectName ?? 'Unknown project',
        status: entry.status,
        startedAt: entry.startedAt,
        ...(entry.finishedAt ? { finishedAt: entry.finishedAt } : {}),
        ...(entry.error ? { error: entry.error } : {}),
        costUsd: entry.costUsd ?? null,
        waitingNodeIds: active ? waitingNodeIds(deps, entry.id) : [],
      };
    })
    .sort((a, b) => {
      const activeDiff = Number(b.status === 'running') - Number(a.status === 'running');
      return activeDiff !== 0 ? activeDiff : b.startedAt.localeCompare(a.startedAt);
    })
    .slice(0, limit);
  return ok({ runs });
}

function handleRunDetail(deps: CompanionDeps, runId: string, query: string): CompanionResponse {
  const params = new URLSearchParams(query);
  const sinceParam = singleQuery(params, 'sinceSeq');
  if (sinceParam.error) return badRequest(sinceParam.error);
  let sinceSeq: number | undefined;
  if (sinceParam.value !== undefined) {
    if (!/^\d+$/.test(sinceParam.value)) return badRequest('sinceSeq must be a non-negative integer');
    const parsed = Number(sinceParam.value);
    if (!Number.isSafeInteger(parsed)) return badRequest('sinceSeq is out of range');
    sinceSeq = parsed;
  }
  let record: RunRecord;
  try { record = deps.getRun(runId); }
  catch { return notFound('Run not found'); }
  const tail = deps.tailEvents(runId, sinceSeq);
  return ok({
    run: record,
    events: tail.events,
    ...(tail.earliestSeq !== undefined ? { earliestSeq: tail.earliestSeq } : {}),
    truncated: !!tail.truncated,
    order: executionOrder(record.snapshot),
  });
}

function handleStartRun(deps: CompanionDeps, workflowId: string, request: CompanionHttpRequest): CompanionResponse {
  const parsed = parseBody(request, StartRunRequest);
  if (!parsed.ok) return parsed.response;
  const found = deps.findWorkflow(workflowId);
  if (!found) return notFound('Workflow not found');
  const workflow = found.workflow;
  const answers = parsed.value.answers;

  let asks;
  try { asks = findAskDefinitions(workflow); }
  catch (error) { return badRequest((error as Error).message.slice(0, 300)); }
  const askedKeys = new Set(asks.map((ask) => ask.key));
  const unknown = Object.keys(answers).filter((key) => !askedKeys.has(key));
  if (unknown.length) return badRequest(`Unknown answer key: ${unknown[0].slice(0, 80)}`);

  // Validate choice kinds before touching the run pipeline; file reads happen in main's start closure.
  try { fillAsks(workflow, answers); }
  catch (error) { return badRequest((error as Error).message.slice(0, 300)); }

  if (deps.isWorkflowActive(workflowId)) return { status: 409, body: { error: 'The workflow is already running' } };

  let runId: string;
  try { runId = deps.startWorkflow(workflow, answers); }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/another workflow can write|already running|already active/i.test(message)) {
      return { status: 409, body: { error: message.slice(0, 300) } };
    }
    if (error instanceof RunInputError) {
      return { status: 400, body: { error: message.slice(0, 300) } };
    }
    return { status: 500, body: { error: 'Could not start the run' } };
  }
  return ok({ runId });
}

function handleCancelRun(deps: CompanionDeps, runId: string): CompanionResponse {
  let record: RunRecord;
  try { record = deps.getRun(runId); }
  catch { return notFound('Run not found'); }
  if (record.status !== 'running') return { status: 409, body: { error: 'Run is not active' } };
  let cancelled = false;
  try { cancelled = deps.cancelRun(runId); }
  catch { return { status: 500, body: { error: 'Could not cancel the run' } }; }
  if (!cancelled) return { status: 409, body: { error: 'Run is not active' } };
  return ok({ ok: true, runId });
}

function handleApproval(deps: CompanionDeps, runId: string, nodeId: string, request: CompanionHttpRequest): CompanionResponse {
  const parsed = parseBody(request, ApprovalDecisionRequest);
  if (!parsed.ok) return parsed.response;
  let record: RunRecord;
  try { record = deps.getRun(runId); }
  catch { return notFound('Run not found'); }
  const node = record.nodes[nodeId];
  if (!node) return notFound('Node not found');
  const waiting = node.waiting;
  if (!waiting || waiting.kind === 'stopped') return notFound('This step is not waiting for approval');

  const body = parsed.value;
  if (body.approved && waiting.form) {
    const form: ApprovalForm = { title: waiting.form.title, fields: waiting.form.fields };
    const problems = validateFormAnswers(form, body.form ?? {});
    if (problems.length) {
      return { status: 422, body: { error: `Form is incomplete or invalid: ${problems.join('; ')}` } };
    }
  }
  const decision: CompanionApprovalDecision = {
    approved: body.approved,
    ...(body.form !== undefined ? { form: body.form } : {}),
  };
  try { deps.resolveApproval(runId, nodeId, decision); }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no longer waiting|not waiting/i.test(message)) return notFound('This step is no longer waiting for approval');
    return { status: 500, body: { error: 'Could not submit the approval decision' } };
  }
  return ok({ ok: true, approved: body.approved });
}

/**
 * Handle one fully buffered companion request. Returns `{ status, body }`; 204 responses carry no body.
 * The server turns this into HTTP, adds no CORS headers, and contains any throw from injected deps.
 */
export function handleCompanionRequest(deps: CompanionDeps, request: CompanionHttpRequest): CompanionResponse {
  const method = request.method.toUpperCase();
  const { pathname, query } = splitPath(request.path);

  if (pathname === '/v1/pair') {
    if (method !== 'POST') return methodNotAllowed();
    return handlePair(deps, request);
  }

  const device = authenticate(deps, request.headers);
  if (!device) return { status: 401, body: { error: 'Invalid or missing session token' } };

  const route = matchRoute(pathname);
  if (!route) return notFound('Not found');
  if (route.method !== method) return methodNotAllowed();
  if (!(route.name === 'session')) touchDevice(deps, device);

  switch (route.name) {
    case 'status':
      return ok({ version: deps.version, companionEnabled: true });
    case 'projects':
      return ok({ projects: deps.listProjects() });
    case 'workflow': {
      const found = deps.findWorkflow(route.params[0]);
      if (!found) return notFound('Workflow not found');
      let asks;
      try { asks = findAskDefinitions(found.workflow); }
      catch (error) { return badRequest((error as Error).message.slice(0, 300)); }
      return ok({ projectId: found.projectId, workflow: found.workflow, asks });
    }
    case 'workflow-runs':
      return handleStartRun(deps, route.params[0], request);
    case 'runs':
      return handleRunsList(deps, query);
    case 'run':
      return handleRunDetail(deps, route.params[0], query);
    case 'cancel-run':
      return handleCancelRun(deps, route.params[0]);
    case 'approval':
      return handleApproval(deps, route.params[0], route.params[1], request);
    case 'session':
      deps.deleteDeviceByTokenHash(device.tokenHash);
      return { status: 204 };
  }
}
