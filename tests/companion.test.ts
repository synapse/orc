import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createStore } from '../src/core/store.ts';
import { RunInputError } from '../src/core/fileInputs.ts';
import {
  DEFAULT_COMPANION_PREFERENCES,
  DEFAULT_INTERFACE_PREFERENCES,
  normalizeCompanionPreferences,
} from '../src/core/preferences.ts';
import {
  ApprovalForm,
  Workflow,
  type RunEvent,
  type RunRecord,
  type Workflow as WorkflowType,
} from '../src/core/schema.ts';
import type { ProjectSummary } from '../src/core/projects.ts';
import {
  MAX_PAIRING_FAILED_ATTEMPTS,
  MAX_RUNS_LIMIT,
  PAIRING_TTL_MS,
  clearPairingState,
  createPairingState,
  currentPairingCode,
  executionOrder,
  generatePairingCode,
  generateSessionToken,
  handleCompanionRequest,
  hashSessionToken,
  hostCandidates,
  issuePairingCode,
  sanitizeDeviceLabel,
  verifyPairingCode,
  type CompanionApprovalDecision,
  type CompanionDeps,
  type CompanionEventTail,
  type CompanionRunIndexEntry,
} from '../src/core/companion.ts';
import type { CompanionDevice, PairResponse } from '../src/core/companion-contract.ts';
import * as DesktopContract from '../src/core/companion-contract.ts';

// Loaded through an untyped specifier so the root tsconfig does not compile the Expo app's module.
const mobileContractUrl = new URL('../mobile/src/contract.ts', import.meta.url).href;
const MobileContract = await import(mobileContractUrl) as typeof DesktopContract;

// ── Fixtures ─────────────────────────────────────────────────────────────────────────────────────

const approvalForm = ApprovalForm.parse({
  title: 'Review',
  fields: [
    { key: 'why', label: 'Why', type: 'string', required: true },
    { key: 'count', label: 'Count', type: 'number', min: 1, max: 5 },
    { key: 'ok', label: 'OK', type: 'boolean' },
    { key: 'choice', label: 'Choice', type: 'enum', options: ['a', 'b'] },
    { key: 'multi', label: 'Multi', type: 'multiselect', options: ['x', 'y'] },
    { key: 'when', label: 'When', type: 'string', showWhen: { key: 'ok', equals: true } },
    { key: 'file', label: 'Spec', type: 'file', required: true },
  ],
});

const demoWorkflow: WorkflowType = Workflow.parse({
  schemaVersion: 1,
  id: 'wf-demo',
  name: 'Demo workflow',
  cwd: '/tmp/demo',
  nodes: [
    { id: 'start', name: 'Start', type: 'start', position: { x: 0, y: 0 }, config: { text: 'Task {{ask:Task}} for {{chooseOne[color]:Color|red=Red,blue=Blue}}' } },
    { id: 'approve', name: 'Approve', type: 'approval', position: { x: 300, y: 0 }, config: { message: '{{input}}', form: approvalForm } },
    { id: 'end', name: 'End', type: 'end', position: { x: 600, y: 0 }, config: {} },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'approve' },
    { id: 'e2', source: 'approve', target: 'end', sourceHandle: 'approve' },
    { id: 'e3', source: 'approve', target: 'end', sourceHandle: 'reject' },
  ],
});

const projectSummaries: ProjectSummary[] = [{
  id: 'project-1',
  name: 'Demo project',
  cwd: '/tmp/demo',
  workflowCount: 1,
  workflows: [{ id: 'wf-demo', name: 'Demo workflow' }],
  updatedAt: '2026-12-25T10:00:00.000Z',
}];

const ts = (seq: number) => new Date(Date.parse('2026-12-25T11:00:00.000Z') + seq * 1000).toISOString();

const sampleEvents = (runId = 'run-1'): RunEvent[] => [
  { runId, seq: 0, ts: ts(0), type: 'run', status: 'running' },
  { runId, seq: 1, ts: ts(1), type: 'node', nodeId: 'start', status: 'running', attempt: 1 },
  { runId, seq: 2, ts: ts(2), type: 'stdout', nodeId: 'start', text: 'hello' },
  { runId, seq: 3, ts: ts(3), type: 'node', nodeId: 'approve', status: 'running', attempt: 1 },
];

const waitingForm = () => ({
  title: approvalForm.title,
  fields: structuredClone(approvalForm.fields),
  values: Object.fromEntries(approvalForm.fields.filter((field) => field.type !== 'note').map((field) => [field.key, ''])),
});

const waitingRun = (id = 'run-1'): RunRecord => ({
  id,
  workflowId: demoWorkflow.id,
  status: 'running',
  startedAt: '2026-12-25T11:00:00.000Z',
  snapshot: structuredClone(demoWorkflow),
  nodes: {
    start: { status: 'succeeded', attempt: 1, startedAt: ts(0), finishedAt: ts(1), outputs: { text: 'Task' } },
    approve: { status: 'running', attempt: 1, startedAt: ts(2), waiting: { message: 'Please approve', text: 'Original input', form: waitingForm() } },
    end: { status: 'pending', attempt: 0 },
  },
});

const stoppedRun = (id = 'run-1'): RunRecord => {
  const run = waitingRun(id);
  run.nodes.approve.waiting = { message: 'Stopped', text: '', kind: 'stopped' };
  return run;
};

function defaultTail(events: RunEvent[], sinceSeq?: number): CompanionEventTail {
  if (sinceSeq === undefined) {
    const tail = events.slice(-5000);
    return {
      events: structuredClone(tail),
      truncated: events.length > 5000,
      ...(tail.length ? { earliestSeq: tail[0].seq } : {}),
    };
  }
  const matched = events.filter((event) => event.seq > sinceSeq);
  const truncated = matched.length > 0 && matched[0].seq > sinceSeq + 1;
  return {
    events: structuredClone(matched),
    truncated,
    ...(truncated ? { earliestSeq: matched[0].seq } : {}),
  };
}

function harness(options: { runs?: CompanionRunIndexEntry[] } = {}) {
  const clock = { value: Date.parse('2026-12-25T12:00:00.000Z') };
  const pairing = createPairingState();
  const devices: CompanionDevice[] = [];
  const runs = new Map<string, RunRecord>();
  const events = new Map<string, RunEvent[]>();
  const index: CompanionRunIndexEntry[] = options.runs ?? [];
  const started: { workflow: WorkflowType; answers: Record<string, string> }[] = [];
  const approvals: { runId: string; nodeId: string; decision: CompanionApprovalDecision }[] = [];
  const cancelled: string[] = [];
  const active = new Set<string>();
  const hashesSeen: string[] = [];
  let nextRunId = 'run-new';

  const deps: CompanionDeps = {
    version: '1.2.3',
    now: () => clock.value,
    pairing,
    listDevices: () => devices.map((device) => ({ ...device })),
    saveDevice: (device) => {
      const existing = devices.findIndex((item) => item.id === device.id);
      if (existing >= 0) devices[existing] = device;
      else devices.push(device);
    },
    deleteDeviceByTokenHash: (tokenHash) => {
      hashesSeen.push(tokenHash);
      const existing = devices.findIndex((item) => item.tokenHash === tokenHash);
      if (existing >= 0) devices.splice(existing, 1);
    },
    listProjects: () => projectSummaries,
    listRuns: () => index,
    getRun: (id) => {
      const run = runs.get(id);
      if (!run) throw new Error('Run not found');
      return structuredClone(run);
    },
    tailEvents: (id, sinceSeq) => defaultTail(events.get(id) ?? [], sinceSeq),
    findWorkflow: (id) => (id === demoWorkflow.id ? { projectId: 'project-1', workflow: structuredClone(demoWorkflow) } : null),
    isWorkflowActive: (id) => active.has(id),
    startWorkflow: (_workflow, answers) => {
      started.push({ workflow: structuredClone(demoWorkflow), answers });
      return nextRunId;
    },
    resolveApproval: (runId, nodeId, decision) => {
      approvals.push({ runId, nodeId, decision });
    },
    cancelRun: (runId) => {
      cancelled.push(runId);
      return runs.get(runId)?.status === 'running';
    },
  };

  const req = (
    method: string,
    requestPath: string,
    opts: { token?: string; body?: unknown; rawBody?: string; headers?: Record<string, string>; maxBodyBytes?: number } = {},
  ) => {
    const headers: Record<string, string> = { ...(opts.headers ?? {}) };
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    const bodyText = opts.rawBody ?? (opts.body !== undefined ? JSON.stringify(opts.body) : '');
    return handleCompanionRequest(deps, {
      method,
      path: requestPath,
      headers,
      bodyText,
      ...(opts.maxBodyBytes !== undefined ? { maxBodyBytes: opts.maxBodyBytes } : {}),
    });
  };

  const pair = (label?: string) => {
    const code = issuePairingCode(pairing, clock.value);
    const res = req('POST', '/v1/pair', { body: { code, ...(label ? { label } : {}) } });
    assert.equal(res.status, 200);
    const body = res.body as PairResponse;
    return { ...body, token: body.sessionToken, code };
  };

  return { deps, clock, pairing, devices, runs, events, index, started, approvals, cancelled, active, hashesSeen, req, pair, setNextRunId: (id: string) => { nextRunId = id; } };
}

// ── Contract mirror & sync script ────────────────────────────────────────────────────────────────

test('sync-companion-contract --check passes and both contract copies agree on fixtures', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const check = spawnSync(process.execPath, ['scripts/sync-companion-contract.mjs', '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr || check.stdout);

  const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const mobilePkg = JSON.parse(fs.readFileSync(path.join(root, 'mobile/package.json'), 'utf8'));
  assert.equal(mobilePkg.dependencies.zod, rootPkg.dependencies.zod, 'zod version must match the desktop package');

  const run = waitingRun();
  const fixtures: Record<string, unknown> = {
    pairRequest: { code: 'a'.repeat(32), label: 'Phone' },
    pairResponse: { deviceId: 'dev-1', sessionToken: 'b'.repeat(64) },
    statusResponse: { version: '1.2.3', companionEnabled: true },
    projectsResponse: { projects: projectSummaries },
    workflowResponse: { projectId: 'project-1', workflow: demoWorkflow, asks: [{ key: 'Task', title: 'Task', kind: 'text' }] },
    runsResponse: {
      runs: [{
        id: 'run-1', workflowId: 'wf-demo', workflowName: 'Demo workflow', projectId: 'project-1', projectName: 'Demo project',
        status: 'running', startedAt: ts(0), costUsd: null, waitingNodeIds: ['approve'],
      }],
    },
    startRunRequest: { answers: { Task: 'do it', Color: 'red' } },
    startRunResponse: { runId: 'run-new' },
    approvalDecisionRequest: { approved: true, form: { why: 'ok', count: 2, ok: true, multi: ['x'] } },
    approvalResponse: { ok: true, approved: true },
    cancelRunResponse: { ok: true, runId: 'run-1' },
    runDetailResponse: {
      run,
      events: sampleEvents(),
      earliestSeq: 0,
      truncated: false,
      order: ['start', 'approve', 'end'],
    },
    errorResponse: { error: 'Nope' },
    companionQrPayload: { v: 1, host: '192.168.1.20', port: 8798, code: 'c'.repeat(32) },
    companionStatus: { enabled: true, listening: true, port: 8798, host: '192.168.1.20', hostCandidates: ['192.168.1.20'], pairing: { host: '192.168.1.20', port: 8798, code: 'c'.repeat(32) } },
    companionDeviceSummary: { id: 'dev-1', label: 'Phone', createdAt: ts(0), lastSeenAt: ts(1) },
  };

  const schemas: [string, keyof typeof DesktopContract][] = [
    ['pairRequest', 'PairRequest'],
    ['pairResponse', 'PairResponse'],
    ['statusResponse', 'StatusResponse'],
    ['projectsResponse', 'ProjectsResponse'],
    ['workflowResponse', 'WorkflowResponse'],
    ['runsResponse', 'RunsResponse'],
    ['startRunRequest', 'StartRunRequest'],
    ['startRunResponse', 'StartRunResponse'],
    ['approvalDecisionRequest', 'ApprovalDecisionRequest'],
    ['approvalResponse', 'ApprovalResponse'],
    ['cancelRunResponse', 'CancelRunResponse'],
    ['runDetailResponse', 'RunDetailResponse'],
    ['errorResponse', 'ErrorResponse'],
    ['companionQrPayload', 'CompanionQrPayload'],
    ['companionStatus', 'CompanionStatus'],
    ['companionDeviceSummary', 'CompanionDeviceSummary'],
  ];
  for (const [fixtureName, schemaName] of schemas) {
    const desktopSchema = DesktopContract[schemaName] as { safeParse: (value: unknown) => { success: boolean } };
    const mobileSchema = MobileContract[schemaName] as { safeParse: (value: unknown) => { success: boolean } };
    assert.equal(desktopSchema.safeParse(fixtures[fixtureName]).success, true, `desktop ${schemaName} rejects ${fixtureName}`);
    assert.equal(mobileSchema.safeParse(fixtures[fixtureName]).success, true, `mobile ${schemaName} rejects ${fixtureName}`);
  }
  // Strict request bodies reject secret/read-only fields on both copies.
  for (const contract of [DesktopContract, MobileContract]) {
    assert.equal(contract.ApprovalDecisionRequest.safeParse({ approved: true, text: 'edited' }).success, false);
    assert.equal(contract.ApprovalDecisionRequest.safeParse({ approved: true, note: 'comment' }).success, false);
    assert.equal(contract.PairRequest.safeParse({ code: 'x', extra: true }).success, false);
  }
});

// ── Pairing helpers ─────────────────────────────────────────────────────────────────────────────

test('pairing codes are 128-bit hex, single issue resets state, expiry clears, comparison is exact', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const code = generatePairingCode();
    assert.match(code, /^[0-9a-f]{32}$/);
    seen.add(code);
  }
  assert.equal(seen.size, 20);

  const state = createPairingState();
  assert.equal(currentPairingCode(state, 1000), null);
  const code = issuePairingCode(state, 1000);
  assert.deepEqual(currentPairingCode(state, 1000 + PAIRING_TTL_MS - 1), { code, expiresAt: 1000 + PAIRING_TTL_MS });
  assert.equal(currentPairingCode(state, 1000 + PAIRING_TTL_MS), null);
  assert.equal(state.code, null);
  assert.equal(state.failedAttempts, 0);

  assert.equal(verifyPairingCode(code, code), true);
  assert.equal(verifyPairingCode(code, 'f'.repeat(32)), false);
  assert.equal(verifyPairingCode(code, code.slice(0, 31)), false);
  assert.equal(verifyPairingCode(code, `${code}0`), false);
  assert.equal(verifyPairingCode(code, 'not-hex'), false);
  void clearPairingState;
});

test('sanitizeDeviceLabel trims, strips control chars, caps at 60, and falls back to a short id', () => {
  assert.equal(sanitizeDeviceLabel('  My   phone\n\tpro  ', 'dev-1234'), 'My phone pro');
  assert.equal(sanitizeDeviceLabel('x'.repeat(100), 'dev-1234'), 'x'.repeat(60));
  assert.equal(sanitizeDeviceLabel(undefined, 'dev-12345678-abcd'), 'Paired device 12345678');
  assert.equal(sanitizeDeviceLabel('   ', 'dev-12345678-abcd'), 'Paired device 12345678');
  assert.equal(sanitizeDeviceLabel('\u0000\u0007', 'dev-12345678-abcd'), 'Paired device 12345678');
});

test('session tokens are 64 hex chars and hashed with SHA-256', () => {
  const token = generateSessionToken();
  assert.match(token, /^[0-9a-f]{64}$/);
  const hash = hashSessionToken(token);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.notEqual(hash, token);
  assert.equal(hashSessionToken(token), hash);
});

// ── Router: pairing & auth ──────────────────────────────────────────────────────────────────────

test('POST /v1/pair exchanges a code once and stores only the token hash', () => {
  const h = harness();
  const code = issuePairingCode(h.pairing, h.clock.value);
  const res = h.req('POST', '/v1/pair', { body: { code, label: '  My   Phone  ' } });
  assert.equal(res.status, 200);
  const body = res.body as PairResponse;
  assert.match(body.deviceId, /^dev-/);
  assert.match(body.sessionToken, /^[0-9a-f]{64}$/);
  assert.equal(h.devices.length, 1);
  const stored = h.devices[0];
  assert.equal(stored.label, 'My Phone');
  assert.equal(stored.tokenHash, hashSessionToken(body.sessionToken));
  assert.equal(JSON.stringify(stored).includes(body.sessionToken), false, 'raw token is never stored');
  assert.equal(stored.createdAt, new Date(h.clock.value).toISOString());
  assert.equal(stored.lastSeenAt, stored.createdAt);

  // Single-use: the same code cannot pair a second device.
  const again = h.req('POST', '/v1/pair', { body: { code } });
  assert.equal(again.status, 401);
  assert.equal(h.devices.length, 1);
});

test('POST /v1/pair sanitizes labels and uses the fallback label when omitted', () => {
  const h = harness();
  const first = h.pair('   ');
  assert.match(h.devices.find((d) => d.id === first.deviceId)!.label, /^Paired device [0-9a-f]{8}$/);
  const second = h.pair('x'.repeat(80));
  assert.equal(h.devices.find((d) => d.id === second.deviceId)!.label, 'x'.repeat(60));
});

test('POST /v1/pair rejects wrong codes, expires codes, and invalidates after five failures', () => {
  const h = harness();
  const code = issuePairingCode(h.pairing, h.clock.value);

  const wrong = h.req('POST', '/v1/pair', { body: { code: 'f'.repeat(32) } });
  assert.equal(wrong.status, 401);
  assert.equal(JSON.stringify(wrong.body).includes('f'.repeat(32)), false, 'error must not echo the supplied code');
  assert.equal(JSON.stringify(wrong.body).includes(code), false, 'error must not echo the stored code');

  // Four failures (including the wrong code above) leave the code usable.
  for (let i = 0; i < MAX_PAIRING_FAILED_ATTEMPTS - 2; i++) h.req('POST', '/v1/pair', { body: { code: 'e'.repeat(32) } });
  const ok = h.req('POST', '/v1/pair', { body: { code } });
  assert.equal(ok.status, 200);

  // Five failures invalidate the current code.
  const secondCode = issuePairingCode(h.pairing, h.clock.value);
  for (let i = 0; i < MAX_PAIRING_FAILED_ATTEMPTS; i++) {
    assert.equal(h.req('POST', '/v1/pair', { body: { code: 'd'.repeat(32) } }).status, 401);
  }
  assert.equal(h.pairing.code, null);
  assert.equal(h.req('POST', '/v1/pair', { body: { code: secondCode } }).status, 401);

  // Expiry invalidates too.
  const thirdCode = issuePairingCode(h.pairing, h.clock.value);
  h.clock.value += PAIRING_TTL_MS;
  assert.equal(h.req('POST', '/v1/pair', { body: { code: thirdCode } }).status, 401);

  // No active code at all (disabled) answers the same.
  assert.equal(h.req('POST', '/v1/pair', { body: { code: thirdCode } }).status, 401);
});

test('POST /v1/pair validates bodies and caps body size before parsing', () => {
  const h = harness();
  const code = issuePairingCode(h.pairing, h.clock.value);
  assert.equal(h.req('POST', '/v1/pair', { rawBody: 'not json' }).status, 400);
  assert.equal(h.req('POST', '/v1/pair', { body: { code: 5 } }).status, 400);
  assert.equal(h.req('POST', '/v1/pair', { body: { code, extra: true } }).status, 400);
  assert.equal(h.req('POST', '/v1/pair', { rawBody: 'x'.repeat(200), maxBodyBytes: 100 }).status, 413);
  assert.equal(h.req('GET', '/v1/pair').status, 405);
  assert.equal(h.pairing.code, code, 'invalid bodies do not consume the code');
});

test('every non-pair route requires a valid fresh bearer token and /v1/status never exposes secrets', () => {
  const h = harness();
  const code = issuePairingCode(h.pairing, h.clock.value);
  const authedRoutes: [string, string][] = [
    ['GET', '/v1/status'],
    ['GET', '/v1/projects'],
    ['GET', '/v1/workflows/wf-demo'],
    ['GET', '/v1/runs'],
    ['GET', '/v1/runs/run-1'],
    ['POST', '/v1/workflows/wf-demo/runs'],
    ['POST', '/v1/runs/run-1/cancel'],
    ['POST', '/v1/runs/run-1/approvals/approve'],
    ['DELETE', '/v1/session'],
  ];
  for (const [method, route] of authedRoutes) {
    assert.equal(h.req(method, route, { body: {} }).status, 401, `${method} ${route} without token`);
    assert.equal(h.req(method, route, { token: 'a'.repeat(64), body: {} }).status, 401, `${method} ${route} with wrong token`);
    assert.equal(h.req(method, route, { headers: { authorization: `Basic ${code}` }, body: {} }).status, 401, `${method} ${route} with non-bearer auth`);
  }

  const paired = h.pair('Phone');
  const status = h.req('GET', '/v1/status', { token: paired.token });
  assert.equal(status.status, 200);
  assert.deepEqual(status.body, { version: '1.2.3', companionEnabled: true });
  const statusText = JSON.stringify(status.body);
  assert.equal(statusText.includes(paired.token), false);
  assert.equal(statusText.includes(code), false);

  // Device revocation is read fresh on every request.
  h.devices.splice(0, h.devices.length);
  assert.equal(h.req('GET', '/v1/status', { token: paired.token }).status, 401);
});

test('authentication refreshes lastSeenAt at most once per minute and tolerates bookkeeping failures', () => {
  const h = harness();
  const paired = h.pair();
  h.clock.value += 10_000;
  assert.equal(h.req('GET', '/v1/status', { token: paired.token }).status, 200);
  assert.equal(h.devices[0].lastSeenAt, new Date(Date.parse('2026-12-25T12:00:00.000Z')).toISOString());
  h.clock.value += 60_000;
  assert.equal(h.req('GET', '/v1/status', { token: paired.token }).status, 200);
  assert.equal(h.devices[0].lastSeenAt, new Date(h.clock.value).toISOString());

  h.deps.saveDevice = () => { throw new Error('disk full'); };
  h.clock.value += 120_000;
  assert.equal(h.req('GET', '/v1/status', { token: paired.token }).status, 200);
});

test('DELETE /v1/session revokes only the calling device and returns 204', () => {
  const h = harness();
  const first = h.pair('First');
  const second = h.pair('Second');
  const res = h.req('DELETE', '/v1/session', { token: first.token });
  assert.equal(res.status, 204);
  assert.equal(res.body, undefined);
  assert.equal(h.req('GET', '/v1/status', { token: first.token }).status, 401);
  assert.equal(h.req('GET', '/v1/status', { token: second.token }).status, 200);
  assert.equal(h.devices.length, 1);
  assert.equal(h.devices[0].id, second.deviceId);
  assert.deepEqual(h.hashesSeen, [hashSessionToken(first.token)]);
});

// ── Router: read routes ──────────────────────────────────────────────────────────────────────────

test('GET /v1/projects and /v1/workflows/:id return summaries, the saved workflow, and ask definitions', () => {
  const h = harness();
  const { token } = h.pair();
  const projects = h.req('GET', '/v1/projects', { token });
  assert.equal(projects.status, 200);
  assert.deepEqual(projects.body, { projects: projectSummaries });

  const workflow = h.req('GET', '/v1/workflows/wf-demo', { token });
  assert.equal(workflow.status, 200);
  const body = workflow.body as DesktopContract.WorkflowResponse;
  assert.equal(body.projectId, 'project-1');
  assert.equal(body.workflow.id, 'wf-demo');
  assert.deepEqual(body.asks, [
    { key: 'Task', title: 'Task', kind: 'text' },
    { key: 'Color', title: 'Color', kind: 'singleChoice', options: [{ value: 'red', label: 'Red' }, { value: 'blue', label: 'Blue' }], varName: 'color' },
  ]);
  assert.equal(h.req('GET', '/v1/workflows/missing', { token }).status, 404);
  assert.equal(h.req('GET', '/v1/unknown', { token }).status, 404);
  assert.equal(h.req('POST', '/v1/status', { token, body: {} }).status, 405);
});

test('GET /v1/runs enriches names, puts active runs first, reports waiting nodes, and validates query', () => {
  const h = harness({
    runs: [
      { id: 'run-old', workflowId: 'wf-demo', status: 'succeeded', startedAt: ts(0), finishedAt: ts(5), costUsd: 0.5 },
      { id: 'run-wait', workflowId: 'wf-demo', status: 'running', startedAt: ts(10), costUsd: null },
      { id: 'run-gone', workflowId: 'wf-missing', status: 'running', startedAt: ts(20), costUsd: null },
    ],
  });
  const waiting = waitingRun('run-wait');
  const stopped = stoppedRun('run-gone');
  // The gone run has one actual approval wait plus a stopped node: only the approval is reported.
  stopped.nodes.approve.waiting = { message: 'Stopped', text: '', kind: 'stopped' };
  stopped.nodes.end = { status: 'running', attempt: 1, waiting: { message: 'Stopped end', text: '', kind: 'stopped' } };
  h.runs.set('run-wait', waiting);
  h.runs.set('run-gone', stopped);
  const { token } = h.pair();

  const all = h.req('GET', '/v1/runs', { token });
  assert.equal(all.status, 200);
  const runs = (all.body as DesktopContract.RunsResponse).runs;
  assert.deepEqual(runs.map((run) => run.id), ['run-gone', 'run-wait', 'run-old']);
  assert.deepEqual(runs[0], {
    id: 'run-gone', workflowId: 'wf-missing', workflowName: 'Unknown workflow', projectId: '', projectName: 'Unknown project',
    status: 'running', startedAt: ts(20), costUsd: null, waitingNodeIds: [],
  });
  assert.deepEqual(runs[1].waitingNodeIds, ['approve']);
  assert.equal(runs[1].workflowName, 'Demo workflow');
  assert.equal(runs[1].projectName, 'Demo project');
  assert.equal(runs[2].waitingNodeIds.length, 0);
  assert.equal(runs[2].finishedAt, ts(5));
  assert.equal(runs[2].costUsd, 0.5);

  const active = h.req('GET', '/v1/runs?status=active', { token });
  assert.deepEqual((active.body as DesktopContract.RunsResponse).runs.map((run) => run.id), ['run-gone', 'run-wait']);
  const allExplicit = h.req('GET', '/v1/runs?status=all&limit=2', { token });
  assert.deepEqual((allExplicit.body as DesktopContract.RunsResponse).runs.map((run) => run.id), ['run-gone', 'run-wait']);
  const limited = h.req('GET', '/v1/runs?limit=1', { token });
  assert.deepEqual((limited.body as DesktopContract.RunsResponse).runs.map((run) => run.id), ['run-gone']);

  for (const query of ['status=bogus', 'status=active&status=all', 'limit=abc', 'limit=0', 'limit=-1', 'limit=1.5', 'limit=1e2', 'status=']) {
    assert.equal(h.req('GET', `/v1/runs?${query}`, { token }).status, 400, query);
  }
  assert.equal(h.req('GET', '/v1/runs?limit=100000', { token }).status, 200);
});

test('GET /v1/runs clamps limit to 200 and defaults to 50', () => {
  const many: CompanionRunIndexEntry[] = Array.from({ length: 205 }, (_, i) => ({
    id: `run-${i}`, workflowId: 'wf-demo', status: 'succeeded', startedAt: ts(i), costUsd: null,
  }));
  const h = harness({ runs: many });
  const { token } = h.pair();
  const defaultLimit = h.req('GET', '/v1/runs', { token });
  assert.equal((defaultLimit.body as DesktopContract.RunsResponse).runs.length, 50);
  const clamped = h.req('GET', '/v1/runs?limit=999', { token });
  assert.equal((clamped.body as DesktopContract.RunsResponse).runs.length, MAX_RUNS_LIMIT);
});

test('GET /v1/runs/:id returns the record, events, truncation signal, and server-computed order', () => {
  const h = harness();
  const { token } = h.pair();
  h.runs.set('run-1', waitingRun());
  h.events.set('run-1', sampleEvents());

  const detail = h.req('GET', '/v1/runs/run-1', { token });
  assert.equal(detail.status, 200);
  const body = detail.body as DesktopContract.RunDetailResponse;
  assert.equal(body.run.id, 'run-1');
  assert.deepEqual(body.order, ['start', 'approve', 'end']);
  assert.deepEqual(body.events.map((event) => event.seq), [0, 1, 2, 3]);
  assert.equal(body.earliestSeq, 0);
  assert.equal(body.truncated, false);
  DesktopContract.RunDetailResponse.parse(body);
  MobileContract.RunDetailResponse.parse(body);

  const cursor = h.req('GET', '/v1/runs/run-1?sinceSeq=1', { token });
  const cursorBody = cursor.body as DesktopContract.RunDetailResponse;
  assert.deepEqual(cursorBody.events.map((event) => event.seq), [2, 3]);
  assert.equal(cursorBody.truncated, false);
  assert.equal('earliestSeq' in cursorBody, false);

  // A cursor before available history reports the gap.
  h.events.set('run-1', sampleEvents().filter((event) => event.seq >= 2));
  const gap = h.req('GET', '/v1/runs/run-1?sinceSeq=0', { token });
  const gapBody = gap.body as DesktopContract.RunDetailResponse;
  assert.equal(gapBody.truncated, true);
  assert.equal(gapBody.earliestSeq, 2);
  assert.deepEqual(gapBody.events.map((event) => event.seq), [2, 3]);

  for (const query of ['sinceSeq=abc', 'sinceSeq=-1', 'sinceSeq=', 'sinceSeq=1.5', 'sinceSeq=1&sinceSeq=2']) {
    assert.equal(h.req('GET', `/v1/runs/run-1?${query}`, { token }).status, 400, query);
  }
  assert.equal(h.req('GET', '/v1/runs/missing', { token }).status, 404);
});

test('executionOrder follows forward edges, ignores loops, and breaks ties deterministically', () => {
  const order = executionOrder({
    nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
    edges: [
      { source: 'a', target: 'b' },
      { source: 'a', target: 'c' },
      { source: 'b', target: 'd' },
      { source: 'c', target: 'd' },
      { source: 'd', target: 'b', loop: { maxCycles: 3 } },
    ],
  });
  assert.deepEqual(order, ['a', 'b', 'c', 'd']);
});

// ── Router: run start ────────────────────────────────────────────────────────────────────────────

test('POST /v1/workflows/:id/runs starts through the injected pipeline with validated answers', () => {
  const h = harness();
  const { token } = h.pair();
  const res = h.req('POST', '/v1/workflows/wf-demo/runs', { token, body: { answers: { Task: 'hi', Color: 'red' } } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { runId: 'run-new' });
  assert.equal(h.started.length, 1);
  assert.deepEqual(h.started[0].answers, { Task: 'hi', Color: 'red' });

  // Missing answers are allowed (the pipeline fills blanks); no default values exist server-side.
  const empty = h.req('POST', '/v1/workflows/wf-demo/runs', { token, body: { answers: {} } });
  assert.equal(empty.status, 200);
  assert.deepEqual(h.started[1].answers, {});
});

test('POST /v1/workflows/:id/runs guards existence, answer keys, choice values, active state, and start errors', () => {
  const h = harness();
  const { token } = h.pair();

  assert.equal(h.req('POST', '/v1/workflows/missing/runs', { token, body: { answers: {} } }).status, 404);
  assert.equal(h.req('POST', '/v1/workflows/wf-demo/runs', { token, rawBody: 'nope' }).status, 400);
  assert.equal(h.req('POST', '/v1/workflows/wf-demo/runs', { token, body: { answers: { Task: 5 } } }).status, 400);
  assert.equal(h.req('POST', '/v1/workflows/wf-demo/runs', { token, body: { answers: { Unknown: 'x' } } }).status, 400);
  const badChoice = h.req('POST', '/v1/workflows/wf-demo/runs', { token, body: { answers: { Color: 'green' } } });
  assert.equal(badChoice.status, 400);
  assert.match((badChoice.body as { error: string }).error, /Color/);
  assert.equal(h.started.length, 0);

  h.active.add('wf-demo');
  const active = h.req('POST', '/v1/workflows/wf-demo/runs', { token, body: { answers: {} } });
  assert.equal(active.status, 409);
  h.active.delete('wf-demo');

  // Writer-root conflict from the synchronous start pipeline maps to 409.
  const originalStart = h.deps.startWorkflow;
  h.deps.startWorkflow = () => { throw new Error('Another workflow can write to this project or an overlapping folder. Wait for it to finish or stop it first.'); };
  assert.equal(h.req('POST', '/v1/workflows/wf-demo/runs', { token, body: { answers: {} } }).status, 409);

  // Typed fill-time file/answer validation errors map to 400, even when their text does not match
  // an old message heuristic; unexpected pipeline failures stay generic 500s.
  h.deps.startWorkflow = () => { throw new RunInputError('"Spec": EACCES: permission denied, open "/secret/spec.md"'); };
  const fileError = h.req('POST', '/v1/workflows/wf-demo/runs', { token, body: { answers: {} } });
  assert.equal(fileError.status, 400);
  assert.match((fileError.body as { error: string }).error, /Spec/);
  h.deps.startWorkflow = () => { throw new Error('"Task": {{filePath}} answer "nope.txt" does not exist'); };
  const untagged = h.req('POST', '/v1/workflows/wf-demo/runs', { token, body: { answers: {} } });
  assert.equal(untagged.status, 500, 'plain pipeline errors are not guessed into 400s');
  h.deps.startWorkflow = () => { throw new Error('boom with secret-like detail'); };
  const failure = h.req('POST', '/v1/workflows/wf-demo/runs', { token, body: { answers: {} } });
  assert.equal(failure.status, 500);
  assert.equal(JSON.stringify(failure.body).includes('secret-like'), false);
  h.deps.startWorkflow = originalStart;
});

test('POST /v1/workflows/:id/runs caps body size before parsing', () => {
  const h = harness();
  const { token } = h.pair();
  const res = h.req('POST', '/v1/workflows/wf-demo/runs', { token, rawBody: 'x'.repeat(200), maxBodyBytes: 100 });
  assert.equal(res.status, 413);
});

// ── Router: approvals ────────────────────────────────────────────────────────────────────────────

test('POST /v1/runs/:id/cancel aborts active runs and rejects missing or finished runs', () => {
  const h = harness();
  const { token } = h.pair();
  h.runs.set('run-1', waitingRun());

  const res = h.req('POST', '/v1/runs/run-1/cancel', { token });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true, runId: 'run-1' });
  assert.deepEqual(h.cancelled, ['run-1']);

  // Unknown run id is 404; a finished record is 409 without touching the engine.
  assert.equal(h.req('POST', '/v1/runs/run-missing/cancel', { token }).status, 404);
  const finished = waitingRun('run-finished');
  finished.status = 'succeeded';
  h.runs.set('run-finished', finished);
  const conflict = h.req('POST', '/v1/runs/run-finished/cancel', { token });
  assert.equal(conflict.status, 409);
  assert.match((conflict.body as { error: string }).error, /not active/i);
  assert.equal(h.cancelled.includes('run-finished'), false);

  // A record still marked running after the engine dropped it also maps to 409.
  h.deps.cancelRun = () => false;
  assert.equal(h.req('POST', '/v1/runs/run-1/cancel', { token }).status, 409);

  // Unexpected engine errors become a generic 500; wrong method stays 405.
  h.deps.cancelRun = () => { throw new Error('secret detail'); };
  const failure = h.req('POST', '/v1/runs/run-1/cancel', { token });
  assert.equal(failure.status, 500);
  assert.equal(JSON.stringify(failure.body).includes('secret detail'), false);
  assert.equal(h.req('GET', '/v1/runs/run-1/cancel', { token }).status, 405);
});

test('POST approvals validates the form before consuming the resolver and blocks incomplete file fields', () => {
  const h = harness();
  const { token } = h.pair();
  h.runs.set('run-1', waitingRun());

  // Missing required fields (including a required file field) leaves the node waiting and the resolver untouched.
  const incomplete = h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: true, form: { why: 'because' } } });
  assert.equal(incomplete.status, 422);
  assert.match((incomplete.body as { error: string }).error, /Spec is required/);
  assert.equal(h.approvals.length, 0);
  assert.ok(h.runs.get('run-1')!.nodes.approve.waiting, 'node is still waiting after 422');

  const invalidChoice = h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: true, form: { why: 'x', file: 'spec.md', choice: 'z' } } });
  assert.equal(invalidChoice.status, 422);
  assert.equal(h.approvals.length, 0);

  // A complete form approves, passing only approved + form (never text/note).
  const okResponse = h.req('POST', '/v1/runs/run-1/approvals/approve', {
    token,
    body: { approved: true, form: { why: 'because', file: 'spec.md', count: 3, ok: true, choice: 'a', multi: ['x'], when: 'now' } },
  });
  assert.equal(okResponse.status, 200);
  assert.deepEqual(okResponse.body, { ok: true, approved: true });
  assert.equal(h.approvals.length, 1);
  assert.deepEqual(h.approvals[0], {
    runId: 'run-1',
    nodeId: 'approve',
    decision: {
      approved: true,
      form: { why: 'because', file: 'spec.md', count: 3, ok: true, choice: 'a', multi: ['x'], when: 'now' },
    },
  });
  assert.equal('text' in h.approvals[0].decision, false);
  assert.equal('note' in h.approvals[0].decision, false);
});

test('deny stays available without form answers; text/note/read-only edits are rejected', () => {
  const h = harness();
  const { token } = h.pair();
  h.runs.set('run-1', waitingRun());

  const denied = h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: false } });
  assert.equal(denied.status, 200);
  assert.deepEqual(h.approvals[0].decision, { approved: false });

  const withText = h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: true, text: 'edited' } });
  assert.equal(withText.status, 400);
  const withNote = h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: false, note: 'reason' } });
  assert.equal(withNote.status, 400);
  const badForm = h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: true, form: { why: { nested: true } } } });
  assert.equal(badForm.status, 400);
  assert.equal(h.approvals.length, 1);
});

test('approvals 404 for missing runs/nodes, stopped nodes, nodes not waiting, and stale resolvers', () => {
  const h = harness();
  const { token } = h.pair();
  assert.equal(h.req('POST', '/v1/runs/missing/approvals/approve', { token, body: { approved: true } }).status, 404);
  h.runs.set('run-1', waitingRun());
  assert.equal(h.req('POST', '/v1/runs/run-1/approvals/missing', { token, body: { approved: true } }).status, 404);

  h.runs.set('run-1', stoppedRun());
  assert.equal(h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: true } }).status, 404);
  assert.equal(h.approvals.length, 0);

  const noWait = waitingRun();
  delete noWait.nodes.approve.waiting;
  h.runs.set('run-1', noWait);
  assert.equal(h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: true } }).status, 404);

  // Legacy waiting without a kind is still an approval; a form-less approval accepts approved alone.
  const legacy = waitingRun();
  legacy.nodes.approve.waiting = { message: 'Legacy', text: 'text' };
  h.runs.set('run-1', legacy);
  assert.equal(h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: true } }).status, 200);

  h.deps.resolveApproval = () => { throw new Error('This step is no longer waiting for approval.'); };
  assert.equal(h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: true } }).status, 404);
  h.deps.resolveApproval = () => { throw new Error('unexpected'); };
  const failure = h.req('POST', '/v1/runs/run-1/approvals/approve', { token, body: { approved: true } });
  assert.equal(failure.status, 500);
  assert.equal(JSON.stringify(failure.body).includes('unexpected'), false);
});

// ── Host selection ───────────────────────────────────────────────────────────────────────────────

test('hostCandidates returns only private non-virtual IPv4 addresses and excludes public/link-local/virtual interfaces', () => {
  const candidates = hostCandidates({
    lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    utun0: [{ address: '10.8.0.2', family: 'IPv4', internal: false }],
    docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false }],
    bridge0: [{ address: '192.168.64.1', family: 'IPv4', internal: false }],
    awdl0: [{ address: '169.254.10.2', family: 'IPv4', internal: false }],
    en0: [
      { address: 'fe80::1', family: 'IPv6', internal: false },
      { address: '192.168.1.20', family: 'IPv4', internal: false },
    ],
    en1: [{ address: '203.0.113.5', family: 4, internal: false }],
    en2: [{ address: '192.168.1.20', family: 'IPv4', internal: false }],
    en3: [{ address: '100.64.1.5', family: 'IPv4', internal: false }],
  });
  assert.deepEqual(candidates, ['192.168.1.20']);
  assert.deepEqual(hostCandidates({ lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }] }), []);
  assert.deepEqual(hostCandidates({ utun1: [{ address: '10.0.0.5', family: 'IPv4', internal: false }] }), []);
  // A desktop with only public/CGNAT addressing has no pairing candidate; enabling reports the no-LAN error.
  assert.deepEqual(hostCandidates({
    en0: [
      { address: '203.0.113.5', family: 'IPv4', internal: false },
      { address: '100.64.1.5', family: 'IPv4', internal: false },
    ],
  }), []);
});

// ── Preferences & store ──────────────────────────────────────────────────────────────────────────

test('normalizeCompanionPreferences defaults off on 8798 and falls back per field', () => {
  assert.deepEqual(normalizeCompanionPreferences(undefined), { enabled: false, port: 8798 });
  assert.deepEqual(normalizeCompanionPreferences(null), { enabled: false, port: 8798 });
  assert.deepEqual(normalizeCompanionPreferences('nope'), { enabled: false, port: 8798 });
  assert.deepEqual(normalizeCompanionPreferences({ enabled: true, port: 9000 }), { enabled: true, port: 9000 });
  assert.deepEqual(normalizeCompanionPreferences({ enabled: 'yes', port: 9000 }), { enabled: false, port: 9000 });
  for (const port of [0, -1, 1.5, 65536, Number.NaN, '8798']) {
    assert.equal(normalizeCompanionPreferences({ enabled: true, port }).port, 8798, String(port));
  }
});

test('companion preferences persist through savePreferences/getPreferences without dropping other settings', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-companion-prefs-'));
  try {
    const store = createStore(dir);
    assert.deepEqual(store.getPreferences().companion, DEFAULT_COMPANION_PREFERENCES);
    const next = store.savePreferences({ companion: { enabled: true, port: 9100 } });
    assert.deepEqual(next.companion, { enabled: true, port: 9100 });
    assert.equal(next.autoUpdate, true);
    assert.deepEqual(next.interface, DEFAULT_INTERFACE_PREFERENCES);
    assert.deepEqual(createStore(dir).getPreferences().companion, { enabled: true, port: 9100 });

    const patched = store.savePreferences({ companion: { enabled: false } });
    assert.deepEqual(patched.companion, { enabled: false, port: 9100 });
    assert.deepEqual(store.savePreferences({ companion: { port: 9200 } }).companion, { enabled: false, port: 9200 });
    assert.equal(createStore(dir).savePreferences({ autoUpdate: false }).companion.port, 9200);

    assert.throws(() => store.savePreferences({ companion: { port: 0 } as never }));
    assert.throws(() => store.savePreferences({ companion: { enabled: 'yes' } as never }));
    assert.equal(createStore(dir).getPreferences().companion.enabled, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('old preference files gain default companion settings and malformed companion fields reset individually', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-companion-prefs-'));
  try {
    fs.writeFileSync(path.join(dir, 'preferences.json'), JSON.stringify({ autoUpdate: false, interface: DEFAULT_INTERFACE_PREFERENCES }));
    const legacy = createStore(dir).getPreferences();
    assert.equal(legacy.autoUpdate, false);
    assert.deepEqual(legacy.companion, DEFAULT_COMPANION_PREFERENCES);

    fs.writeFileSync(path.join(dir, 'preferences.json'), JSON.stringify({
      autoUpdate: false,
      interface: DEFAULT_INTERFACE_PREFERENCES,
      companion: { enabled: true, port: 'bad' },
    }));
    const malformed = createStore(dir).getPreferences();
    assert.equal(malformed.autoUpdate, false);
    assert.deepEqual(malformed.companion, { enabled: true, port: 8798 });

    fs.rmSync(path.join(dir, 'preferences.json'));
    fs.writeFileSync(path.join(dir, 'preferences.json'), 'not json');
    const corrupt = createStore(dir).getPreferences();
    assert.equal(corrupt.autoUpdate, true);
    assert.deepEqual(corrupt.companion, DEFAULT_COMPANION_PREFERENCES);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const deviceRecord = (overrides: Partial<CompanionDevice> = {}): CompanionDevice => ({
  id: 'dev-one',
  label: 'Phone',
  createdAt: '2026-12-25T10:00:00.000Z',
  lastSeenAt: '2026-12-25T10:05:00.000Z',
  tokenHash: 'a'.repeat(64),
  ...overrides,
});

test('companion device CRUD round-trips through the store and strips nothing at rest except the raw token', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-companion-devices-'));
  try {
    const store = createStore(dir);
    assert.deepEqual(store.listCompanionDevices(), []);
    store.saveCompanionDevice(deviceRecord());
    store.saveCompanionDevice(deviceRecord({ id: 'dev-two', label: 'Tablet', tokenHash: 'b'.repeat(64) }));
    assert.equal(store.listCompanionDevices().length, 2);
    assert.equal(store.listCompanionDevices().find((device) => device.id === 'dev-one')?.tokenHash, 'a'.repeat(64));

    // Saving the same id replaces the record.
    store.saveCompanionDevice(deviceRecord({ label: 'New phone' }));
    assert.equal(store.listCompanionDevices().length, 2);
    assert.equal(store.listCompanionDevices().find((device) => device.id === 'dev-one')?.label, 'New phone');

    const reopened = createStore(dir);
    assert.deepEqual(reopened.listCompanionDevices().map((device) => device.id).sort(), ['dev-one', 'dev-two']);
    reopened.deleteCompanionDevice('dev-one');
    assert.deepEqual(createStore(dir).listCompanionDevices().map((device) => device.id), ['dev-two']);

    fs.writeFileSync(path.join(dir, 'companion-devices.json'), '{ nope');
    assert.deepEqual(createStore(dir).listCompanionDevices(), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('companion-devices.json is written atomically and owner-only', { skip: process.platform === 'win32' && 'chmod modes are POSIX-only' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-companion-devices-'));
  try {
    const store = createStore(dir);
    store.saveCompanionDevice(deviceRecord());
    const file = path.join(dir, 'companion-devices.json');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.existsSync(`${file}.tmp`), false);
    assert.throws(() => store.saveCompanionDevice({ ...deviceRecord(), tokenHash: 'short' }));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const eventLine = (seq: number): RunEvent => ({ runId: 'run-1', seq, ts: ts(seq), type: 'stdout', nodeId: 'n', text: `line ${seq}` });

test('store.tailEvents returns the retained tail with earliestSeq/truncation and ignores a partial trailing line', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-companion-tail-'));
  try {
    const store = createStore(dir);
    const eventsFile = path.join(dir, 'runs', 'run-1.events.jsonl');
    assert.deepEqual(store.tailEvents('run-1'), { events: [], truncated: false });

    const lines = [0, 1, 2].map((seq) => JSON.stringify(eventLine(seq))).join('\n') + '\n';
    fs.writeFileSync(eventsFile, `${lines}{"runId":"run-1","seq":3`);
    const omitted = store.tailEvents('run-1');
    assert.deepEqual(omitted.events.map((event) => event.seq), [0, 1, 2]);
    assert.equal(omitted.truncated, false);
    assert.equal(omitted.earliestSeq, 0);

    const cursor = store.tailEvents('run-1', 1);
    assert.deepEqual(cursor.events.map((event) => event.seq), [2]);
    assert.equal(cursor.truncated, false);
    assert.equal('earliestSeq' in cursor, false);

    // Cursor up to date or ahead: no events, no truncation.
    assert.deepEqual(store.tailEvents('run-1', 2), { events: [], truncated: false });
    assert.deepEqual(store.tailEvents('run-1', 100), { events: [], truncated: false });

    // A complete final line without a newline is still returned.
    fs.writeFileSync(eventsFile, '{"runId":"run-1","seq":1,"ts":"2026-12-25T11:00:00.000Z","type":"stdout","nodeId":"n","text":"x"}');
    assert.deepEqual(store.tailEvents('run-1').events.map((event) => event.seq), [1]);

    // Requested cursor before available history reports a gap.
    fs.writeFileSync(eventsFile, [2, 3, 4].map((seq) => JSON.stringify(eventLine(seq))).join('\n') + '\n');
    const gap = store.tailEvents('run-1', 0);
    assert.deepEqual(gap.events.map((event) => event.seq), [2, 3, 4]);
    assert.equal(gap.truncated, true);
    assert.equal(gap.earliestSeq, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store.tailEvents caps the omitted tail at 5000 events and marks truncation even with a partial trailing line', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-companion-tail-'));
  try {
    const store = createStore(dir);
    const eventsFile = path.join(dir, 'runs', 'run-1.events.jsonl');
    const lines = Array.from({ length: 5005 }, (_, seq) => JSON.stringify(eventLine(seq))).join('\n');
    fs.writeFileSync(eventsFile, `${lines}\n{"runId":"run-1","seq":5005`);
    const omitted = store.tailEvents('run-1');
    assert.equal(omitted.events.length, 5000);
    assert.equal(omitted.events[0].seq, 5);
    assert.equal(omitted.events.at(-1)!.seq, 5004);
    assert.equal(omitted.truncated, true);
    assert.equal(omitted.earliestSeq, 5);

    // Cursor scan still reads across the partial trailing line.
    const cursor = store.tailEvents('run-1', 5002);
    assert.deepEqual(cursor.events.map((event) => event.seq), [5003, 5004]);
    assert.equal(cursor.truncated, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('store.tailEvents caps a sinceSeq backlog to the newest 5000 events and marks the gap', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-companion-tail-'));
  try {
    const store = createStore(dir);
    const eventsFile = path.join(dir, 'runs', 'run-1.events.jsonl');
    const lines = Array.from({ length: 5005 }, (_, index) => JSON.stringify(eventLine(index + 1))).join('\n');
    fs.writeFileSync(eventsFile, `${lines}\n`);
    const backlog = store.tailEvents('run-1', 0);
    assert.equal(backlog.events.length, 5000);
    assert.equal(backlog.events[0].seq, 6);
    assert.equal(backlog.events.at(-1)!.seq, 5005);
    assert.equal(backlog.truncated, true);
    assert.equal(backlog.earliestSeq, 6);

    // Exactly within the cap remains an ordinary non-truncated cursor response.
    const exact = store.tailEvents('run-1', 5);
    assert.equal(exact.events.length, 5000);
    assert.equal(exact.events[0].seq, 6);
    assert.equal(exact.truncated, false);
    assert.equal('earliestSeq' in exact, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
