import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import {
  DEFAULT_MAX_BODY_BYTES,
  WEBHOOK_PATH_PREFIX,
  WebhookTrigger,
  buildWebhookTrigger,
  evaluateWebhookRequest,
  generateWebhookToken,
  type WebhookRequest,
  type WebhookTrigger as TriggerRecord,
} from '../src/core/webhook.ts';
import { DEFAULT_WEBHOOK_PORT, createWebhookServer } from '../src/main/webhook-server.ts';
import type { Workflow } from '../src/core/schema.ts';
import { maskToken, webhookUrl } from '../src/renderer/utils/webhooks.ts';

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────────────

const TOKEN = 'a'.repeat(48);

function makeTrigger(overrides: Partial<TriggerRecord> = {}): TriggerRecord {
  return WebhookTrigger.parse({
    id: 'hook-abc',
    token: TOKEN,
    workflowId: 'wf-1',
    projectId: 'proj-1',
    active: true,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  });
}

function makeRequest(overrides: Partial<WebhookRequest> = {}): WebhookRequest {
  return {
    method: 'POST',
    path: '/webhooks/hook-abc',
    headers: { authorization: `Bearer ${TOKEN}` },
    bodyText: '{}',
    triggers: [makeTrigger()],
    ...overrides,
  };
}

const NOW = new Date('2026-12-14T09:00:00.000Z');

// ── generateWebhookToken ─────────────────────────────────────────────────────────────────────────────

test('generateWebhookToken: 48 lowercase hex characters', () => {
  const token = generateWebhookToken();
  assert.match(token, /^[0-9a-f]{48}$/);
});

test('generateWebhookToken: unique across calls', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 100; i++) seen.add(generateWebhookToken());
  assert.equal(seen.size, 100);
});

// ── buildWebhookTrigger ──────────────────────────────────────────────────────────────────────────────

test('buildWebhookTrigger: new trigger gets a hook-<uuid> id, fresh token, active=true, and matching timestamps', () => {
  const trigger = buildWebhookTrigger({ workflowId: 'wf-1', projectId: 'proj-1' }, undefined, NOW);
  assert.match(trigger.id, /^hook-[0-9a-f-]{36}$/);
  assert.match(trigger.token, /^[0-9a-f]{48}$/);
  assert.equal(trigger.active, true);
  assert.equal(trigger.createdAt, NOW.toISOString());
  assert.equal(trigger.updatedAt, NOW.toISOString());
  assert.equal(trigger.lastRun, undefined);
  assert.equal(trigger.skipReason, undefined);
  assert.ok(WebhookTrigger.safeParse(trigger).success);
});

test('buildWebhookTrigger: edit keeps id, token, createdAt, and run history when rotateToken is false', () => {
  const existing = makeTrigger({
    lastRun: { runId: 'run-9', startedAt: '2026-12-10T08:00:00.000Z' },
    skipReason: 'Workflow unavailable',
  });
  const edited = buildWebhookTrigger(
    { id: existing.id, workflowId: 'wf-2', projectId: 'proj-2', active: false },
    existing,
    NOW,
  );
  assert.equal(edited.id, existing.id);
  assert.equal(edited.token, existing.token);
  assert.equal(edited.createdAt, existing.createdAt);
  assert.equal(edited.updatedAt, NOW.toISOString());
  assert.equal(edited.active, false);
  assert.equal(edited.workflowId, 'wf-2');
  assert.equal(edited.projectId, 'proj-2');
  assert.deepEqual(edited.lastRun, existing.lastRun);
  assert.equal(edited.skipReason, 'Workflow unavailable');
});

test('buildWebhookTrigger: rotateToken=true regenerates the token but keeps id, createdAt, and run history', () => {
  const existing = makeTrigger({ lastRun: { runId: 'run-1', startedAt: '2026-12-10T08:00:00.000Z' } });
  const rotated = buildWebhookTrigger(
    { id: existing.id, workflowId: existing.workflowId, projectId: existing.projectId, active: true, rotateToken: true },
    existing,
    NOW,
  );
  assert.notEqual(rotated.token, existing.token);
  assert.match(rotated.token, /^[0-9a-f]{48}$/);
  assert.equal(rotated.id, existing.id);
  assert.equal(rotated.createdAt, existing.createdAt);
  assert.deepEqual(rotated.lastRun, existing.lastRun);
});

test('buildWebhookTrigger: draft with an explicit id uses it for a new trigger', () => {
  const trigger = buildWebhookTrigger({ id: 'my-hook', workflowId: 'wf-1', projectId: 'proj-1' }, undefined, NOW);
  assert.equal(trigger.id, 'my-hook');
});

test('buildWebhookTrigger: invalid draft throws', () => {
  assert.throws(() => buildWebhookTrigger({ projectId: 'proj-1' }, undefined, NOW));
  assert.throws(() => buildWebhookTrigger({ workflowId: 'wf 1', projectId: 'proj-1' }, undefined, NOW));
  assert.throws(() => buildWebhookTrigger({ workflowId: 'wf-1' }, undefined, NOW));
});

// ── evaluateWebhookRequest: method and path ──────────────────────────────────────────────────────────

test('evaluateWebhookRequest: GET returns 405', () => {
  const d = evaluateWebhookRequest(makeRequest({ method: 'GET' }));
  assert.equal(d.ok, false);
  if (!d.ok) { assert.equal(d.status, 405); assert.equal(d.error, 'Use POST'); }
});

test('evaluateWebhookRequest: wrong path prefix returns 404', () => {
  const d = evaluateWebhookRequest(makeRequest({ path: '/hooks/hook-abc' }));
  assert.equal(d.ok, false);
  if (!d.ok) { assert.equal(d.status, 404); assert.equal(d.error, 'Unknown webhook'); }
});

test('evaluateWebhookRequest: unknown trigger id returns 404', () => {
  const d = evaluateWebhookRequest(makeRequest({ path: '/webhooks/no-such-hook' }));
  assert.equal(d.ok, false);
  if (!d.ok) { assert.equal(d.status, 404); assert.equal(d.error, 'Unknown webhook'); }
});

test('evaluateWebhookRequest: inactive trigger returns 404 (indistinguishable from unknown)', () => {
  const d = evaluateWebhookRequest(makeRequest({ triggers: [makeTrigger({ active: false })] }));
  assert.equal(d.ok, false);
  if (!d.ok) { assert.equal(d.status, 404); assert.equal(d.error, 'Unknown webhook'); }
});

test('evaluateWebhookRequest: query string in path is stripped before matching', () => {
  const d = evaluateWebhookRequest(makeRequest({ path: '/webhooks/hook-abc?source=curl' }));
  assert.equal(d.ok, true);
});

// ── evaluateWebhookRequest: token ────────────────────────────────────────────────────────────────────

test('evaluateWebhookRequest: missing token returns 401', () => {
  const d = evaluateWebhookRequest(makeRequest({ headers: {} }));
  assert.equal(d.ok, false);
  if (!d.ok) { assert.equal(d.status, 401); assert.equal(d.error, 'Invalid or missing token'); }
});

test('evaluateWebhookRequest: wrong token returns 401', () => {
  const d = evaluateWebhookRequest(makeRequest({ headers: { authorization: `Bearer ${'b'.repeat(48)}` } }));
  assert.equal(d.ok, false);
  if (!d.ok) assert.equal(d.status, 401);
});

test('evaluateWebhookRequest: token of different length returns 401 (constant-time reject)', () => {
  const d = evaluateWebhookRequest(makeRequest({ headers: { authorization: 'Bearer short' } }));
  assert.equal(d.ok, false);
  if (!d.ok) assert.equal(d.status, 401);
});

test('evaluateWebhookRequest: non-Bearer Authorization (Basic) is ignored, falls through to 401', () => {
  const d = evaluateWebhookRequest(makeRequest({ headers: { authorization: 'Basic dXNlcjpwYXNz' } }));
  assert.equal(d.ok, false);
  if (!d.ok) assert.equal(d.status, 401);
});

test('evaluateWebhookRequest: valid Bearer token succeeds', () => {
  const d = evaluateWebhookRequest(makeRequest());
  assert.equal(d.ok, true);
});

test('evaluateWebhookRequest: x-orc-token header is accepted as an alternative to Bearer', () => {
  const d = evaluateWebhookRequest(makeRequest({ headers: { 'x-orc-token': TOKEN } }));
  assert.equal(d.ok, true);
});

test('evaluateWebhookRequest: x-orc-token array header uses first element', () => {
  const d = evaluateWebhookRequest(makeRequest({ headers: { 'x-orc-token': [TOKEN, 'other'] } }));
  assert.equal(d.ok, true);
});

test('evaluateWebhookRequest: Bearer scheme is case-insensitive', () => {
  const d = evaluateWebhookRequest(makeRequest({ headers: { authorization: `bearer ${TOKEN}` } }));
  assert.equal(d.ok, true);
});

test('evaluateWebhookRequest: token check happens before body-size check (401 beats 413)', () => {
  const bigBody = 'x'.repeat(DEFAULT_MAX_BODY_BYTES + 10);
  const d = evaluateWebhookRequest(makeRequest({ headers: {}, bodyText: bigBody }));
  assert.equal(d.ok, false);
  if (!d.ok) assert.equal(d.status, 401, 'auth must be checked before size cap');
});

// ── evaluateWebhookRequest: body size ────────────────────────────────────────────────────────────────

test('evaluateWebhookRequest: oversized body returns 413 with the limit in the message', () => {
  const d = evaluateWebhookRequest(makeRequest({ bodyText: 'x'.repeat(100), maxBodyBytes: 50 }));
  assert.equal(d.ok, false);
  if (!d.ok) {
    assert.equal(d.status, 413);
    assert.match(d.error, /Payload too large \(max 50 bytes\)/);
  }
});

test('evaluateWebhookRequest: body exactly at the cap is accepted', () => {
  const body = JSON.stringify({ answers: { k: 'v' } });
  const d = evaluateWebhookRequest(makeRequest({ bodyText: body, maxBodyBytes: Buffer.byteLength(body) }));
  assert.equal(d.ok, true);
});

// ── evaluateWebhookRequest: body shape ───────────────────────────────────────────────────────────────

test('evaluateWebhookRequest: invalid JSON returns 400', () => {
  const d = evaluateWebhookRequest(makeRequest({ bodyText: 'not json{' }));
  assert.equal(d.ok, false);
  if (!d.ok) { assert.equal(d.status, 400); assert.equal(d.error, 'Body must be valid JSON'); }
});

test('evaluateWebhookRequest: JSON array body returns 400', () => {
  const d = evaluateWebhookRequest(makeRequest({ bodyText: '[1,2,3]' }));
  assert.equal(d.ok, false);
  if (!d.ok) { assert.equal(d.status, 400); assert.equal(d.error, 'Body must be a JSON object'); }
});

test('evaluateWebhookRequest: JSON string body returns 400', () => {
  const d = evaluateWebhookRequest(makeRequest({ bodyText: '"hello"' }));
  assert.equal(d.ok, false);
  if (!d.ok) assert.equal(d.status, 400);
});

test('evaluateWebhookRequest: bare {key: value} object is accepted as answers', () => {
  const d = evaluateWebhookRequest(makeRequest({ bodyText: '{"name":"Alice","age":30}' }));
  assert.equal(d.ok, true);
  if (d.ok) assert.deepEqual(d.answers, { name: 'Alice', age: '30' });
});

test('evaluateWebhookRequest: {answers: {...}} wrapper is accepted', () => {
  const d = evaluateWebhookRequest(makeRequest({ bodyText: '{"answers":{"topic":"webhooks"}}' }));
  assert.equal(d.ok, true);
  if (d.ok) assert.deepEqual(d.answers, { topic: 'webhooks' });
});

test('evaluateWebhookRequest: numbers and booleans are coerced to strings', () => {
  const d = evaluateWebhookRequest(makeRequest({ bodyText: '{"n":42,"b":true,"s":"hi"}' }));
  assert.equal(d.ok, true);
  if (d.ok) assert.deepEqual(d.answers, { n: '42', b: 'true', s: 'hi' });
});

test('evaluateWebhookRequest: null value in answers returns 400 with the key named', () => {
  const d = evaluateWebhookRequest(makeRequest({ bodyText: '{"x":null}' }));
  assert.equal(d.ok, false);
  if (!d.ok) { assert.equal(d.status, 400); assert.match(d.error, /Answer "x" must be a string or scalar/); }
});

test('evaluateWebhookRequest: object value in answers returns 400 naming the key', () => {
  const d = evaluateWebhookRequest(makeRequest({ bodyText: '{"x":{"nested":1}}' }));
  assert.equal(d.ok, false);
  if (!d.ok) { assert.equal(d.status, 400); assert.match(d.error, /Answer "x" must be a string or scalar/); }
});

test('evaluateWebhookRequest: array value in answers returns 400', () => {
  const d = evaluateWebhookRequest(makeRequest({ bodyText: '{"x":[1,2]}' }));
  assert.equal(d.ok, false);
  if (!d.ok) assert.equal(d.status, 400);
});

test('evaluateWebhookRequest: successful decision carries the trigger and answers', () => {
  const trigger = makeTrigger();
  const d = evaluateWebhookRequest(makeRequest({ triggers: [trigger], bodyText: '{"k":"v"}' }));
  assert.equal(d.ok, true);
  if (d.ok) {
    assert.equal(d.trigger.id, trigger.id);
    assert.equal(d.trigger.token, TOKEN);
    assert.deepEqual(d.answers, { k: 'v' });
  }
});

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────

test('WEBHOOK_PATH_PREFIX is /webhooks/', () => {
  assert.equal(WEBHOOK_PATH_PREFIX, '/webhooks/');
});

test('DEFAULT_MAX_BODY_BYTES is 64 KiB', () => {
  assert.equal(DEFAULT_MAX_BODY_BYTES, 64 * 1024);
});

test('DEFAULT_WEBHOOK_PORT is 8797', () => {
  assert.equal(DEFAULT_WEBHOOK_PORT, 8797);
});

// ── Real-socket server tests (loopback, port 0) ──────────────────────────────────────────────────────

const FAKE_WORKFLOW = { id: 'wf-1', name: 'Fake workflow' } as unknown as Workflow;

interface Recorder {
  saved: TriggerRecord[];
  started: Array<{ workflow: Workflow; answers: Record<string, string> }>;
  foundCalls: string[];
  errors: unknown[];
}

function makeRecorder(): Recorder {
  return { saved: [], started: [], foundCalls: [], errors: [] };
}

interface ServerOpts {
  triggers?: TriggerRecord[];
  /** null means the workflow is gone; omitting the key means the default fake workflow exists. */
  found?: { projectId: string; workflow: Workflow } | null;
  active?: boolean;
  startThrows?: Error;
  /** When set, saveWebhook throws instead of recording — the bookkeeping-failure regression (H1). */
  saveThrows?: Error;
  /** When set, listWebhooks throws — a store read failure inside the handler (H1/FN2). */
  listThrows?: Error;
  maxBodyBytes?: number;
  port?: number;
}

/** Start a server on an ephemeral loopback port with injected deps, run fn, then always stop it. */
async function withServer(rec: Recorder, opts: ServerOpts, fn: (port: number) => Promise<void>): Promise<void> {
  const server = createWebhookServer({
    listWebhooks: () => { if (opts.listThrows) throw opts.listThrows; return opts.triggers ?? [makeTrigger()]; },
    saveWebhook: (trigger) => { if (opts.saveThrows) throw opts.saveThrows; rec.saved.push(trigger); },
    findWorkflow: (workflowId) => {
      rec.foundCalls.push(workflowId);
      return opts.found === undefined ? { projectId: 'proj-1', workflow: FAKE_WORKFLOW } : opts.found;
    },
    isWorkflowActive: () => opts.active ?? false,
    startWorkflow: (workflow, answers) => {
      if (opts.startThrows) throw opts.startThrows;
      rec.started.push({ workflow, answers });
      return 'run-42';
    },
    port: opts.port ?? 0,
    ...(opts.maxBodyBytes !== undefined ? { maxBodyBytes: opts.maxBodyBytes } : {}),
    onError: (error) => { rec.errors.push(error); },
  });
  await server.start();
  try {
    await fn(server.port());
  } finally {
    await server.stop();
  }
}

const post = (port: number, path: string, init: RequestInit = {}) =>
  fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', ...init });

const bearer = (token: string): HeadersInit => ({ authorization: `Bearer ${token}` });

/** Run fn while capturing any uncaught exception — a throw escaping the webhook handler would
 *  otherwise take the whole test process down instead of failing one assertion. */
async function withoutUncaught(fn: () => Promise<void>): Promise<void> {
  const seen: Error[] = [];
  const handler = (e: Error) => seen.push(e);
  process.on('uncaughtException', handler);
  try { await fn(); } finally { process.off('uncaughtException', handler); }
  assert.deepEqual(seen, [], 'a throw escaped the webhook request handler');
}

test('server: a valid POST starts the run and records lastRun on the trigger', async () => {
  const rec = makeRecorder();
  await withServer(rec, {}, async (port) => {
    const res = await post(port, '/webhooks/hook-abc', { headers: bearer(TOKEN), body: JSON.stringify({ topic: 'x' }) });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { runId: 'run-42' });
  });
  assert.equal(rec.started.length, 1);
  assert.deepEqual(rec.started[0].answers, { topic: 'x' });
  assert.equal(rec.saved.length, 1);
  assert.deepEqual(rec.saved[0].lastRun, { runId: 'run-42', startedAt: rec.saved[0].lastRun?.startedAt });
  assert.ok(!Number.isNaN(Date.parse(rec.saved[0].lastRun!.startedAt)));
  assert.equal(rec.saved[0].skipReason, undefined);
  assert.equal(rec.saved[0].active, true);
});

test('server: GET is rejected with 405 before anything runs', async () => {
  const rec = makeRecorder();
  await withServer(rec, {}, async (port) => {
    const res = await fetch(`http://127.0.0.1:${port}/webhooks/hook-abc`, { method: 'GET' });
    assert.equal(res.status, 405);
    assert.match((await res.json() as { error: string }).error, /Use POST/);
  });
  assert.equal(rec.started.length, 0);
  assert.equal(rec.foundCalls.length, 0);
});

test('server: unknown trigger id is 404 and never reaches the workflow lookup', async () => {
  const rec = makeRecorder();
  await withServer(rec, {}, async (port) => {
    const res = await post(port, '/webhooks/no-such-hook', { headers: bearer(TOKEN), body: '{}' });
    assert.equal(res.status, 404);
    assert.match((await res.json() as { error: string }).error, /Unknown webhook/);
  });
  assert.equal(rec.foundCalls.length, 0);
  assert.equal(rec.started.length, 0);
});

test('server: a bad token is 401 and never reaches the workflow lookup', async () => {
  const rec = makeRecorder();
  await withServer(rec, {}, async (port) => {
    const res = await post(port, '/webhooks/hook-abc', { headers: bearer('z'.repeat(48)), body: '{}' });
    assert.equal(res.status, 401);
    assert.match((await res.json() as { error: string }).error, /Invalid or missing token/);
  });
  assert.equal(rec.foundCalls.length, 0);
  assert.equal(rec.started.length, 0);
});

test('server: an oversized body is rejected with 413 mid-stream', async () => {
  const rec = makeRecorder();
  await withServer(rec, { maxBodyBytes: 16 }, async (port) => {
    const res = await post(port, '/webhooks/hook-abc', { headers: bearer(TOKEN), body: 'x'.repeat(200) });
    assert.equal(res.status, 413);
    assert.match((await res.json() as { error: string }).error, /Payload too large \(max 16 bytes\)/);
  });
  assert.equal(rec.started.length, 0);
});

test('server: a non-JSON body is 400', async () => {
  const rec = makeRecorder();
  await withServer(rec, {}, async (port) => {
    const res = await post(port, '/webhooks/hook-abc', { headers: bearer(TOKEN), body: 'nope{' });
    assert.equal(res.status, 400);
    assert.match((await res.json() as { error: string }).error, /Body must be valid JSON/);
  });
  assert.equal(rec.started.length, 0);
});

test('server: a busy workflow is 409 and nothing is started or saved', async () => {
  const rec = makeRecorder();
  await withServer(rec, { active: true }, async (port) => {
    const res = await post(port, '/webhooks/hook-abc', { headers: bearer(TOKEN), body: '{}' });
    assert.equal(res.status, 409);
    assert.match((await res.json() as { error: string }).error, /The workflow is already running/);
  });
  assert.deepEqual(rec.foundCalls, ['wf-1']);
  assert.equal(rec.started.length, 0);
  assert.equal(rec.saved.length, 0);
});

test('server: a gone workflow is disabled with a skip reason and answered with 409', async () => {
  const rec = makeRecorder();
  await withServer(rec, { found: null }, async (port) => {
    const res = await post(port, '/webhooks/hook-abc', { headers: bearer(TOKEN), body: '{}' });
    assert.equal(res.status, 409);
    assert.match((await res.json() as { error: string }).error, /no longer available/);
  });
  assert.equal(rec.started.length, 0);
  assert.equal(rec.saved.length, 1);
  assert.equal(rec.saved[0].active, false);
  assert.equal(rec.saved[0].skipReason, 'Workflow unavailable');
});

test('server: a throwing run starter is reported and answered with 500', async () => {
  const rec = makeRecorder();
  await withServer(rec, { startThrows: new Error('boom') }, async (port) => {
    const res = await post(port, '/webhooks/hook-abc', { headers: bearer(TOKEN), body: '{}' });
    assert.equal(res.status, 500);
    assert.match((await res.json() as { error: string }).error, /Could not start: boom/);
  });
  assert.equal(rec.errors.length, 1);
  assert.equal(rec.started.length, 0);
  assert.equal(rec.saved.length, 0);
});

// H1 regression: nothing inside the end listener may escape as an uncaught exception — a store
// failure used to kill the request (caller hangs, run already started, trigger stuck). The caller
// must always get an answer, and a started run must always get its id.

test('server: a throwing saveWebhook still answers 200 with the run id — the run is already live', async () => {
  const rec = makeRecorder();
  await withoutUncaught(async () => {
    await withServer(rec, { saveThrows: new Error('ENOSPC: no space left on device') }, async (port) => {
      const res = await post(port, '/webhooks/hook-abc', { headers: bearer(TOKEN), body: '{}' });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { runId: 'run-42' });
    });
  });
  // The run started and the caller got its id; only the lastRun bookkeeping was lost — reported.
  assert.equal(rec.started.length, 1);
  assert.equal(rec.saved.length, 0);
  assert.equal(rec.errors.length, 1);
  assert.match((rec.errors[0] as Error).message, /ENOSPC/);
});

test('server: a throwing saveWebhook on the gone-workflow path still answers 409', async () => {
  const rec = makeRecorder();
  await withoutUncaught(async () => {
    await withServer(rec, { found: null, saveThrows: new Error('ENOSPC: no space left on device') }, async (port) => {
      const res = await post(port, '/webhooks/hook-abc', { headers: bearer(TOKEN), body: '{}' });
      assert.equal(res.status, 409);
      assert.match((await res.json() as { error: string }).error, /no longer available/);
    });
  });
  assert.equal(rec.started.length, 0);
  assert.equal(rec.errors.length, 1);
  assert.match((rec.errors[0] as Error).message, /ENOSPC/);
});

test('server: a throwing listWebhooks is reported and answered with 500, never an uncaught exception', async () => {
  const rec = makeRecorder();
  await withoutUncaught(async () => {
    await withServer(rec, { listThrows: new Error('EACCES: permission denied') }, async (port) => {
      const res = await post(port, '/webhooks/hook-abc', { headers: bearer(TOKEN), body: '{}' });
      assert.equal(res.status, 500);
      assert.match((await res.json() as { error: string }).error, /Could not start: EACCES/);
    });
  });
  assert.equal(rec.started.length, 0);
  assert.equal(rec.saved.length, 0);
  assert.equal(rec.errors.length, 1);
  assert.match((rec.errors[0] as Error).message, /EACCES/);
});

test('server: answers from the {answers:{...}} wrapper reach the run pipeline', async () => {
  const rec = makeRecorder();
  await withServer(rec, {}, async (port) => {
    const res = await post(port, '/webhooks/hook-abc?from=test', {
      headers: { 'x-orc-token': TOKEN },
      body: JSON.stringify({ answers: { topic: 'wrapped', n: 7 } }),
    });
    assert.equal(res.status, 200);
  });
  assert.deepEqual(rec.started[0].answers, { topic: 'wrapped', n: '7' });
});

test('server: a busy port is reported through onError and leaves the server disabled, not crashing', async () => {
  const first = createWebhookServer({
    listWebhooks: () => [],
    saveWebhook: () => undefined,
    findWorkflow: () => null,
    isWorkflowActive: () => false,
    startWorkflow: () => 'unused',
    port: 0,
  });
  await first.start();
  const busyPort = first.port();
  assert.ok(busyPort > 0);

  const rec = makeRecorder();
  const second = createWebhookServer({
    listWebhooks: () => [],
    saveWebhook: (trigger) => { rec.saved.push(trigger); },
    findWorkflow: () => null,
    isWorkflowActive: () => false,
    startWorkflow: () => 'unused',
    port: busyPort,
    onError: (error) => { rec.errors.push(error); },
  });
  await second.start(); // must resolve, not reject
  assert.equal(second.isListening(), false);
  assert.equal(rec.errors.length, 1);
  assert.match((rec.errors[0] as Error).message, /already in use/);
  await first.stop();
});

test('server: stop() on a server that never started resolves', async () => {
  const server = createWebhookServer({
    listWebhooks: () => [],
    saveWebhook: () => undefined,
    findWorkflow: () => null,
    isWorkflowActive: () => false,
    startWorkflow: () => 'unused',
    port: 0,
  });
  await server.stop();
  assert.equal(server.isListening(), false);
});

test('server: start() rejects on an unusable port — main must catch this, not crash', async () => {
  const previous = process.env.ORC_WEBHOOK_PORT;
  process.env.ORC_WEBHOOK_PORT = '99999';
  const server = createWebhookServer({
    listWebhooks: () => [],
    saveWebhook: () => undefined,
    findWorkflow: () => null,
    isWorkflowActive: () => false,
    startWorkflow: () => 'unused',
  });
  try {
    // ERR_SOCKET_BAD_PORT: an out-of-range ORC_WEBHOOK_PORT must surface as a caught rejection,
    // never as an unhandled rejection taking the whole app down.
    await assert.rejects(server.start(), /should be >= 0/);
  } finally {
    if (previous === undefined) delete process.env.ORC_WEBHOOK_PORT;
    else process.env.ORC_WEBHOOK_PORT = previous;
  }
});

test('server: the socket binds loopback only — a non-loopback interface refuses connections', async (t) => {
  const lan = Object.values(os.networkInterfaces()).flat()
    .find((iface) => iface && !iface.internal && String(iface.family).includes('4'))?.address;
  if (!lan) { t.skip('no non-loopback IPv4 interface to test against'); return; }
  const rec = makeRecorder();
  await withServer(rec, {}, async (port) => {
    const refused = await new Promise<boolean>((resolve) => {
      const socket = net.connect({ host: lan, port });
      socket.setTimeout(2_000);
      socket.on('connect', () => { socket.destroy(); resolve(false); });
      socket.on('error', () => resolve(true));
      socket.on('timeout', () => { socket.destroy(); resolve(true); });
    });
    assert.ok(refused, `a connection to ${lan}:${port} must be refused — the server is loopback-only`);
  });
});

test('main wiring: a rejected webhook start is caught, and the port hides while not listening', () => {
  const main = readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8');
  assert.match(main, /webhookServer\.start\(\)\.catch\(/, 'an unusable ORC_WEBHOOK_PORT cannot become an unhandled rejection');
  assert.match(
    main,
    /handle\('webhook:port'[\s\S]{0,120}?isListening\(\)[\s\S]{0,80}?webhookServer\.port\(\) : null/,
    'the port IPC reports null while the server is not listening, so the UI shows its placeholder',
  );
});

// ── Renderer pure helpers (src/renderer/utils/webhooks.ts) ───────────────────────────────────────────

test('webhookUrl: builds the loopback endpoint of a bound port', () => {
  assert.equal(webhookUrl(8797, 'hook-abc'), 'http://127.0.0.1:8797/webhooks/hook-abc');
});

test('webhookUrl: null until the server reports a usable port', () => {
  assert.equal(webhookUrl(null, 'hook-abc'), null);
  assert.equal(webhookUrl(undefined, 'hook-abc'), null);
  assert.equal(webhookUrl(0, 'hook-abc'), null);
  assert.equal(webhookUrl(-1, 'hook-abc'), null);
  assert.equal(webhookUrl(1.5, 'hook-abc'), null);
  assert.equal(webhookUrl(70000, 'hook-abc'), null);
});

test('maskToken: keeps a short prefix and hides the rest', () => {
  assert.equal(maskToken('abcd1234efgh'), 'abcd…');
  assert.equal(maskToken('ab'), 'ab…');
  assert.equal(maskToken('', 4), '…');
});
