import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import {
  createPairingState,
  hashSessionToken,
  issuePairingCode,
  type CompanionEventTail,
  type CompanionRunIndexEntry,
  type PairingState,
} from '../src/core/companion.ts';
import type { CompanionDevice } from '../src/core/companion-contract.ts';
import type { RunEvent, RunRecord, Workflow } from '../src/core/schema.ts';
import type { ProjectSummary } from '../src/core/projects.ts';
import {
  createCompanionServer,
  resolveCompanionPort,
  type CompanionServerDeps,
} from '../src/main/companion-server.ts';

const workflow: Workflow = {
  schemaVersion: 1,
  id: 'wf-demo',
  name: 'Demo',
  cwd: '/tmp/demo',
  nodes: [
    { id: 'start', type: 'start', name: 'Start', position: { x: 0, y: 0 }, config: {} },
    { id: 'approve', type: 'approval', name: 'Approve', position: { x: 200, y: 0 }, config: {} },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'approve' }],
  settings: {},
} as Workflow;

const projects: ProjectSummary[] = [{
  id: 'proj-1',
  name: 'Demo project',
  cwd: '/tmp/demo',
  workflowCount: 1,
  workflows: [{ id: 'wf-demo', name: 'Demo' }],
  updatedAt: '2026-12-25T10:00:00.000Z',
}];

const runRecord = (): RunRecord => ({
  id: 'run-1',
  workflowId: 'wf-demo',
  status: 'running',
  startedAt: '2026-12-25T10:00:00.000Z',
  snapshot: structuredClone(workflow),
  nodes: {
    start: { status: 'succeeded', attempt: 1 },
    approve: { status: 'running', attempt: 1, waiting: { message: 'Approve?', text: 'payload' } },
  },
});

const sampleEvents: RunEvent[] = [
  { runId: 'run-1', seq: 0, ts: '2026-12-25T10:00:00.000Z', type: 'run', status: 'running' },
  { runId: 'run-1', seq: 1, ts: '2026-12-25T10:00:01.000Z', type: 'stdout', nodeId: 'start', text: 'hi' },
];

interface Recorder {
  devices: CompanionDevice[];
  pairing: PairingState;
  errors: Error[];
  approvals: { runId: string; nodeId: string; approved: boolean }[];
  started: { workflow: Workflow; answers: Record<string, string> }[];
  cancelled: string[];
}

function makeServer(options: {
  port?: number;
  defaultPort?: number;
  maxBodyBytes?: number;
  failListDevices?: boolean;
  listDevicesThrows?: Error;
  headersTimeout?: number;
  requestTimeout?: number;
  keepAliveTimeout?: number;
  connectionsCheckingInterval?: number;
  maxConnections?: number;
} = {}) {
  const rec: Recorder = {
    devices: [],
    pairing: createPairingState(),
    errors: [],
    approvals: [],
    started: [],
    cancelled: [],
  };
  const events = sampleEvents;
  const index: CompanionRunIndexEntry[] = [{
    id: 'run-1', workflowId: 'wf-demo', status: 'running', startedAt: '2026-12-25T10:00:00.000Z', costUsd: null,
  }];
  const tail = (sinceSeq?: number): CompanionEventTail => {
    if (sinceSeq === undefined) return { events: structuredClone(events), truncated: false, earliestSeq: 0 };
    const matched = events.filter((event) => event.seq > sinceSeq);
    const truncated = matched.length > 0 && matched[0].seq > sinceSeq + 1;
    return { events: structuredClone(matched), truncated, ...(truncated ? { earliestSeq: matched[0].seq } : {}) };
  };
  const deps: CompanionServerDeps = {
    version: '9.9.9',
    now: () => Date.parse('2026-12-25T12:00:00.000Z'),
    pairing: rec.pairing,
    listDevices: () => {
      if (options.listDevicesThrows) throw options.listDevicesThrows;
      return rec.devices.map((device) => ({ ...device }));
    },
    saveDevice: (device) => {
      const index = rec.devices.findIndex((item) => item.id === device.id);
      if (index >= 0) rec.devices[index] = device;
      else rec.devices.push(device);
    },
    deleteDeviceByTokenHash: (tokenHash) => {
      const index = rec.devices.findIndex((item) => item.tokenHash === tokenHash);
      if (index >= 0) rec.devices.splice(index, 1);
    },
    listProjects: () => structuredClone(projects),
    listRuns: () => index,
    getRun: (id) => {
      if (id !== 'run-1') throw new Error('Run not found');
      return runRecord();
    },
    tailEvents: (_id, sinceSeq) => tail(sinceSeq),
    findWorkflow: (id) => (id === 'wf-demo' ? { projectId: 'proj-1', workflow: structuredClone(workflow) } : null),
    isWorkflowActive: () => false,
    startWorkflow: (doc, answers) => {
      rec.started.push({ workflow: doc, answers });
      return 'run-new';
    },
    resolveApproval: (runId, nodeId, decision) => {
      rec.approvals.push({ runId, nodeId, approved: decision.approved });
    },
    cancelRun: (runId) => {
      rec.cancelled.push(runId);
      return runId === 'run-1';
    },
    ...(options.port !== undefined ? { port: options.port } : {}),
    ...(options.defaultPort !== undefined ? { defaultPort: options.defaultPort } : {}),
    ...(options.maxBodyBytes !== undefined ? { maxBodyBytes: options.maxBodyBytes } : {}),
    ...(options.headersTimeout !== undefined ? { headersTimeout: options.headersTimeout } : {}),
    ...(options.requestTimeout !== undefined ? { requestTimeout: options.requestTimeout } : {}),
    ...(options.keepAliveTimeout !== undefined ? { keepAliveTimeout: options.keepAliveTimeout } : {}),
    ...(options.connectionsCheckingInterval !== undefined ? { connectionsCheckingInterval: options.connectionsCheckingInterval } : {}),
    ...(options.maxConnections !== undefined ? { maxConnections: options.maxConnections } : {}),
    onError: (error) => { rec.errors.push(error instanceof Error ? error : new Error(String(error))); },
  };
  const server = createCompanionServer(deps);
  return { server, rec, deps };
}

async function withServer(
  options: Parameters<typeof makeServer>[0],
  fn: (server: ReturnType<typeof createCompanionServer>, rec: Recorder) => Promise<void>,
): Promise<void> {
  const made = makeServer({ port: 0, ...options });
  await made.server.start();
  try {
    await fn(made.server, made.rec);
  } finally {
    await made.server.stop();
  }
}

const pairDevice = async (port: number, pairing: PairingState, label = 'Phone') => {
  const code = issuePairingCode(pairing, Date.parse('2026-12-25T12:00:00.000Z'));
  const res = await fetch(`http://127.0.0.1:${port}/v1/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code, label }),
  });
  assert.equal(res.status, 200);
  return { code, ...(await res.json() as { deviceId: string; sessionToken: string }) };
};

test('server: binds an ephemeral port, reports the actual port, and serves the full request flow', async () => {
  await withServer({}, async (server, rec) => {
    assert.equal(server.isListening(), true);
    const port = server.port();
    assert.ok(port > 0, 'port() returns the actual bound port after an ephemeral bind');

    const { code, deviceId, sessionToken } = await pairDevice(port, rec.pairing);
    assert.equal(rec.devices.length, 1);
    assert.equal(rec.devices[0].id, deviceId);
    assert.equal(rec.devices[0].label, 'Phone');
    assert.equal(rec.devices[0].tokenHash, hashSessionToken(sessionToken));
    assert.equal(JSON.stringify(rec.devices).includes(sessionToken), false);

    const headers = { authorization: `Bearer ${sessionToken}` };
    const status = await fetch(`http://127.0.0.1:${port}/v1/status`, { headers });
    assert.equal(status.status, 200);
    assert.deepEqual(await status.json(), { version: '9.9.9', companionEnabled: true });
    assert.equal(status.headers.get('access-control-allow-origin'), null, 'no CORS headers');
    assert.equal(status.headers.get('access-control-allow-methods'), null, 'no CORS headers');
    assert.match(status.headers.get('content-type') ?? '', /application\/json/);
    assert.equal(status.headers.get('cache-control'), 'no-store');

    const projectsRes = await fetch(`http://127.0.0.1:${port}/v1/projects`, { headers });
    assert.equal(projectsRes.status, 200);
    assert.equal(((await projectsRes.json()) as { projects: ProjectSummary[] }).projects[0].id, 'proj-1');

    const detail = await fetch(`http://127.0.0.1:${port}/v1/runs/run-1?sinceSeq=0`, { headers });
    assert.equal(detail.status, 200);
    const detailBody = await detail.json() as { events: RunEvent[]; order: string[]; truncated: boolean };
    assert.deepEqual(detailBody.events.map((event) => event.seq), [1]);
    assert.deepEqual(detailBody.order, ['start', 'approve']);
    assert.equal(detailBody.truncated, false);

    const start = await fetch(`http://127.0.0.1:${port}/v1/workflows/wf-demo/runs`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ answers: {} }),
    });
    assert.equal(start.status, 200);
    assert.deepEqual(await start.json(), { runId: 'run-new' });
    assert.equal(rec.started.length, 1);

    const approve = await fetch(`http://127.0.0.1:${port}/v1/runs/run-1/approvals/approve`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ approved: true }),
    });
    assert.equal(approve.status, 200);
    assert.deepEqual(rec.approvals, [{ runId: 'run-1', nodeId: 'approve', approved: true }]);

    const unauthorized = await fetch(`http://127.0.0.1:${port}/v1/status`);
    assert.equal(unauthorized.status, 401);
    const badCode = await fetch(`http://127.0.0.1:${port}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: code.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a')) }),
    });
    assert.equal(badCode.status, 401);

    const noStore = await fetch(`http://127.0.0.1:${port}/v1/unknown`, { headers });
    assert.equal(noStore.status, 404);
    assert.equal(noStore.headers.get('access-control-allow-origin'), null);
  });
});

test('server: DELETE /v1/session over HTTP revokes only the calling device and returns 204', async () => {
  await withServer({}, async (server, rec) => {
    const port = server.port();
    const first = await pairDevice(port, rec.pairing, 'First');
    const second = await pairDevice(port, rec.pairing, 'Second');
    assert.equal(rec.devices.length, 2);

    const res = await fetch(`http://127.0.0.1:${port}/v1/session`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${first.sessionToken}` },
    });
    assert.equal(res.status, 204);
    assert.equal(await res.text(), '');
    assert.equal(rec.devices.length, 1);
    assert.equal(rec.devices[0].id, second.deviceId);

    const oldToken = await fetch(`http://127.0.0.1:${port}/v1/status`, {
      headers: { authorization: `Bearer ${first.sessionToken}` },
    });
    assert.equal(oldToken.status, 401);
    const kept = await fetch(`http://127.0.0.1:${port}/v1/status`, {
      headers: { authorization: `Bearer ${second.sessionToken}` },
    });
    assert.equal(kept.status, 200);
  });
});

test('server: an oversized body is rejected with 413 mid-stream', async () => {
  await withServer({ maxBodyBytes: 32 }, async (server, rec) => {
    const res = await fetch(`http://127.0.0.1:${server.port()}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'a'.repeat(32), label: 'x'.repeat(200) }),
    });
    assert.equal(res.status, 413);
    assert.match(((await res.json()) as { error: string }).error, /Payload too large \(max 32 bytes\)/);
    assert.equal(rec.devices.length, 0);
    // The server is still healthy afterwards.
    const status = await fetch(`http://127.0.0.1:${server.port()}/v1/status`);
    assert.equal(status.status, 401);
  });
});

test('server: a throw escaping the handler is reported, contained, and never echoed in the 500 response', async () => {
  await withServer({ listDevicesThrows: new Error('secret detail leak') }, async (server, rec) => {
    const res = await fetch(`http://127.0.0.1:${server.port()}/v1/status`, {
      headers: { authorization: `Bearer ${'a'.repeat(64)}` },
    });
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.deepEqual(JSON.parse(text), { error: 'Internal server error' });
    assert.equal(text.includes('secret detail leak'), false);
    assert.equal(rec.errors.length, 1);
    assert.match(rec.errors[0].message, /secret detail leak/);
    assert.equal(server.isListening(), true, 'the listener survives a handler throw');
  });
});

test('server: a busy port is reported through onError and leaves the server disabled, not crashing', async () => {
  const first = makeServer({ port: 0 });
  await first.server.start();
  const busyPort = first.server.port();
  const second = makeServer({ port: busyPort });
  try {
    await second.server.start();
    assert.equal(second.server.isListening(), false);
    assert.equal(second.rec.errors.length, 1);
    assert.match(second.rec.errors[0].message, /Companion port \d+ is already in use/);
  } finally {
    await first.server.stop();
    await second.server.stop();
  }
});

test('server: a synchronous listen() throw rejects start() and a later start() retries the bind', async () => {
  const { server } = makeServer({ port: 0 });
  const originalListen = http.Server.prototype.listen;
  let throwNext = true;
  const patchedListen = function (this: http.Server, ...args: unknown[]) {
    if (throwNext) {
      throwNext = false;
      throw new Error('injected synchronous listen failure');
    }
    return (originalListen as (...listenArgs: unknown[]) => unknown).apply(this, args);
  };
  http.Server.prototype.listen = patchedListen as typeof originalListen;
  try {
    await assert.rejects(server.start(), /injected synchronous listen failure/);
    assert.equal(server.isListening(), false);
    // A second start() must retry the bind, not return the stranded rejected promise.
    await server.start();
    assert.equal(server.isListening(), true);
    assert.ok(server.port() > 0);
  } finally {
    http.Server.prototype.listen = originalListen;
    // Only stop a server that actually bound: stop() waits out `starting`, so calling it
    // while a bind is stranded would loop forever instead of failing the test cleanly.
    if (server.isListening()) await server.stop();
  }
});

test('server: concurrent start() calls share one bind', async () => {
  const { server, rec } = makeServer({ port: 0 });
  try {
    await Promise.all([server.start(), server.start(), server.start()]);
    assert.equal(server.isListening(), true);
    assert.equal(rec.errors.length, 0);
    assert.ok(server.port() > 0);
  } finally {
    await server.stop();
  }
});

test('server: stop() racing an in-flight start() still closes the socket', async () => {
  const { server } = makeServer({ port: 0 });
  try {
    const started = server.start();
    await server.stop();
    await started.catch(() => {});
    assert.equal(server.isListening(), false);
    // The server remains usable after the raced stop.
    await server.start();
    assert.equal(server.isListening(), true);
  } finally {
    // Always stop, even on assertion failure: a leaked listening socket would
    // keep the test process alive and hang the whole file.
    await server.stop();
  }
});

test('server: stop is idempotent and the same server can restart on a fresh ephemeral port', async () => {
  const { server, rec } = makeServer({ port: 0 });
  assert.equal(server.port(), 0, 'requested ephemeral port before bind');
  await server.stop();
  assert.equal(server.isListening(), false);

  await server.start();
  const firstPort = server.port();
  assert.ok(firstPort > 0);
  assert.equal(server.isListening(), true);
  await server.stop();
  await server.stop();
  assert.equal(server.isListening(), false);

  await server.start();
  try {
    const secondPort = server.port();
    assert.ok(secondPort > 0);
    assert.notEqual(secondPort, firstPort);
    const paired = await pairDevice(secondPort, rec.pairing);
    assert.equal(paired.sessionToken.length, 64);
  } finally {
    await server.stop();
  }
});

test('server: an invalid explicit port or env override rejects start() instead of crashing', async () => {
  const invalid = makeServer({ port: -1 });
  await assert.rejects(invalid.server.start(), /Invalid companion port/);
  assert.equal(invalid.server.isListening(), false);

  const previous = process.env.ORC_COMPANION_PORT;
  process.env.ORC_COMPANION_PORT = '99999';
  try {
    const fromEnv = makeServer();
    await assert.rejects(fromEnv.server.start(), /ORC_COMPANION_PORT/);
    assert.equal(fromEnv.server.isListening(), false);
  } finally {
    if (previous === undefined) delete process.env.ORC_COMPANION_PORT;
    else process.env.ORC_COMPANION_PORT = previous;
  }
});

test('resolveCompanionPort: explicit > env > persisted > default, with 0 only for explicit/smoke env', () => {
  assert.equal(resolveCompanionPort({}, {}), 8798);
  assert.equal(resolveCompanionPort({ defaultPort: 9100 }, {}), 9100);
  assert.equal(resolveCompanionPort({ defaultPort: 9100 }, { ORC_COMPANION_PORT: '9200' }), 9200);
  assert.equal(resolveCompanionPort({ port: 0, defaultPort: 9100 }, { ORC_COMPANION_PORT: '9200' }), 0);
  assert.equal(resolveCompanionPort({ port: 9550 }, { ORC_COMPANION_PORT: '9200' }), 9550);
  assert.equal(resolveCompanionPort({}, { ORC_COMPANION_PORT: '0', ORC_SMOKE: '1' }), 0);
  assert.throws(() => resolveCompanionPort({}, { ORC_COMPANION_PORT: '0' }), /between 1 and 65535/);
  assert.throws(() => resolveCompanionPort({}, { ORC_COMPANION_PORT: 'abc' }), /between 1 and 65535/);
  assert.throws(() => resolveCompanionPort({}, { ORC_COMPANION_PORT: '70000' }), /between 1 and 65535/);
});

test('server: the socket binds 0.0.0.0 — reachable on a non-loopback IPv4 address', async (t) => {
  const lan = Object.values(os.networkInterfaces()).flat()
    .find((iface) => iface && !iface.internal && iface.family === 'IPv4')?.address;
  if (!lan) { t.skip('no non-loopback IPv4 interface to test against'); return; }
  const { server, rec } = makeServer({ port: 0 });
  await server.start();
  try {
    const paired = await pairDevice(server.port(), rec.pairing);
    const res = await fetch(`http://${lan}:${server.port()}/v1/status`, {
      headers: { authorization: `Bearer ${paired.sessionToken}` },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { version: '9.9.9', companionEnabled: true });
  } finally {
    await server.stop();
  }
});

test('server: pairing code is single-use over HTTP and wrong codes never echo secrets', async () => {
  await withServer({}, async (server, rec) => {
    const port = server.port();
    const code = issuePairingCode(rec.pairing, Date.parse('2026-12-25T12:00:00.000Z'));
    const wrong = await fetch(`http://127.0.0.1:${port}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'f'.repeat(32) }),
    });
    assert.equal(wrong.status, 401);
    const wrongText = await wrong.text();
    assert.equal(wrongText.includes(code), false);
    assert.equal(wrongText.includes('f'.repeat(32)), false);

    const ok = await fetch(`http://127.0.0.1:${port}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    assert.equal(ok.status, 200);
    const body = await ok.json() as { sessionToken: string };
    assert.match(body.sessionToken, /^[0-9a-f]{64}$/);

    const reuse = await fetch(`http://127.0.0.1:${port}/v1/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    assert.equal(reuse.status, 401);
    const reuseText = await reuse.text();
    assert.equal(reuseText.includes(code), false);
    assert.equal(reuseText.includes(body.sessionToken), false);
    // The server never logs codes or tokens.
    for (const error of rec.errors) {
      assert.equal(error.message.includes(code), false);
      assert.equal(error.message.includes(body.sessionToken), false);
    }
  });
});

test('server: a dangling keep-alive connection does not block stop()', async () => {
  const { server } = makeServer({ port: 0 });
  await server.start();
  const port = server.port();
  const socket = net.connect({ host: '127.0.0.1', port });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => resolve());
    socket.once('error', reject);
  });
  const started = Date.now();
  await server.stop();
  assert.ok(Date.now() - started < 2000);
  socket.destroy();
});

test('source wiring: companion IPC handlers, preload bridge, and api types are complete and strip token hashes', () => {
  const root = new URL('..', import.meta.url);
  const main = readFileSync(new URL('src/main/main.ts', root), 'utf8');
  const preload = readFileSync(new URL('src/main/preload.cjs', root), 'utf8');
  const api = readFileSync(new URL('src/renderer/api.ts', root), 'utf8');

  for (const channel of ['companion:status', 'companion:setEnabled', 'companion:regenerateCode', 'companion:devices', 'companion:revokeDevice']) {
    assert.match(main, new RegExp(`handle\\('${channel}'`), `main handles ${channel}`);
  }
  assert.match(preload, /companionStatus: invoke\('companion:status'\)/);
  assert.match(preload, /setCompanionEnabled: invoke\('companion:setEnabled'\)/);
  assert.match(preload, /regenerateCompanionCode: invoke\('companion:regenerateCode'\)/);
  assert.match(preload, /listCompanionDevices: invoke\('companion:devices'\)/);
  assert.match(preload, /revokeCompanionDevice: invoke\('companion:revokeDevice'\)/);

  assert.match(api, /companionStatus\(\): Promise<CompanionStatus>;/);
  assert.match(api, /setCompanionEnabled\(enabled: boolean\): Promise<CompanionStatus>;/);
  assert.match(api, /regenerateCompanionCode\(\): Promise<CompanionStatus>;/);
  assert.match(api, /listCompanionDevices\(\): Promise<CompanionDeviceSummary\[\]>;/);
  assert.match(api, /revokeCompanionDevice\(id: string\): Promise<void>;/);

  // Status exposes pairing only while the code is valid and the server is listening.
  assert.match(main, /const active = currentPairingCode\(companionPairing\);/);
  assert.match(main, /\.\.\.\(listening && host && active \? \{ pairing: \{ host, port, code: active\.code \} \} : \{\}\),/);

  // Device list strips token hashes before reaching the renderer: the mapping only forwards these four fields.
  assert.match(
    main,
    /CompanionDeviceSummary\.array\(\)\.parse\([\s\S]*?store\.listCompanionDevices\(\)\.map\(\(\{ id, label, createdAt, lastSeenAt \}\) => \(\{ id, label, createdAt, lastSeenAt \}\)\)/,
  );
  const devicesBlock = main.slice(main.indexOf("handle('companion:devices'"), main.indexOf("handle('companion:revokeDevice'"));
  assert.equal(devicesBlock.includes('tokenHash'), false, 'tokenHash must not appear in the companion:devices handler');

  // Enabling, regenerating and disabling all wait for the login-shell probe and share the pairing state.
  assert.match(main, /handle\('companion:setEnabled', z\.boolean\(\), \(enabled\) => runSerializedSetEnabled\(async \(\) => \{\s*await loginShellProbe;/);
  assert.match(main, /handle\('companion:regenerateCode', None, async \(\) => \{\s*await loginShellProbe;/);
  assert.match(main, /await companionServer\.stop\(\);/);
  assert.match(main, /void companionServer\.stop\(\);/);
  assert.match(main, /handle\('companion:revokeDevice', Id, \(id\) => store\.deleteCompanionDevice\(id\)\)/);

  // Approvals reuse the existing approvals Map resolver, not a parallel mechanism.
  assert.match(
    main,
    /resolveApproval: \(runId, nodeId, decision\) => \{[\s\S]*?const resolve = approvals\.get\(key\);[\s\S]*?approvals\.delete\(key\);[\s\S]*?resolve\(decision\);/,
  );
  // Cancelling reuses the active run abort controller, not a parallel stop mechanism.
  assert.match(
    main,
    /cancelRun: \(runId\) => \{[\s\S]*?const entry = active\.get\(runId\);[\s\S]*?if \(!entry\) return false;[\s\S]*?entry\.ac\.abort\(\);[\s\S]*?return true;/,
  );

  // Smoke uses a free port (or ephemeral fallback) and never autostarts; normal launches autostart only when enabled.
  assert.match(main, /process\.env\.ORC_SMOKE \? \{ port: Number\(process\.env\.ORC_SMOKE_COMPANION_PORT \?\? 0\) \} : \{\}/);
  assert.match(main, /if \(!process\.env\.ORC_SMOKE && !quitting && store\.getPreferences\(\)\.companion\.enabled\)/);
  assert.match(main, /issuePairingCode\(companionPairing\)/);

  // The smoke runner reserves one port for the whole Electron process so toggling companion mode
  // does not strand a paired phone's saved baseUrl on the previous ephemeral port.
  const smokeRunner = readFileSync(new URL('../scripts/smoke.mjs', import.meta.url), 'utf8');
  assert.match(smokeRunner, /probe\.listen\(0, '0\.0\.0\.0'/);
  assert.match(smokeRunner, /const companionPort = await findFreePort\(\);/);
  assert.match(smokeRunner, /ORC_SMOKE_COMPANION_PORT: String\(companionPort\)/);

  // No request secrets are logged in the server or main wiring.
  const serverSource = readFileSync(new URL('src/main/companion-server.ts', root), 'utf8');
  assert.equal(/console\.(log|error|warn)/.test(serverSource), false, 'companion-server has no logging of its own');
  assert.equal(/access-control-allow/i.test(serverSource), false, 'no CORS headers');
  assert.equal(/access-control-allow/i.test(main), false, 'no CORS headers');
});

test('server: stalled requests time out instead of holding a socket forever', async () => {
  const { server } = makeServer({
    port: 0,
    headersTimeout: 100,
    requestTimeout: 120,
    keepAliveTimeout: 100,
    connectionsCheckingInterval: 20,
  });
  await server.start();
  const socket = net.connect({ host: '127.0.0.1', port: server.port() });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('error', reject);
    });
    let received = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => { received += chunk; });
    socket.write('POST /v1/pair HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{');
    const deadline = Date.now() + 2000;
    while (!received.includes(' 408 ') && socket.readyState !== 'closed' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.match(received, /^HTTP\/1\.1 408/, 'the server answers a timed-out request with 408');
  } finally {
    socket.destroy();
    await server.stop();
  }
});

test('server: excess connections beyond maxConnections are dropped', async () => {
  const { server } = makeServer({ port: 0, maxConnections: 2, headersTimeout: 5000, requestTimeout: 5000 });
  await server.start();
  const sockets = [
    net.connect({ host: '127.0.0.1', port: server.port() }),
    net.connect({ host: '127.0.0.1', port: server.port() }),
  ];
  const extra = net.connect({ host: '127.0.0.1', port: server.port() });
  try {
    await Promise.all(sockets.map((socket) => new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('error', reject);
    })));
    const dropped = await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), 1500);
      const done = () => { clearTimeout(timer); resolve(true); };
      extra.once('close', done);
      extra.once('error', done);
      if (extra.readyState === 'closed') done();
    });
    assert.equal(dropped, true, 'a third connection over the cap is closed');
  } finally {
    for (const socket of [...sockets, extra]) socket.destroy();
    await server.stop();
  }
});

test('source wiring: server binds 0.0.0.0 explicitly and drops connections before closing', () => {
  const serverSource = readFileSync(new URL('../src/main/companion-server.ts', import.meta.url), 'utf8');
  assert.match(serverSource, /server\.listen\(requestedPort, '0\.0\.0\.0'\)/);
  assert.match(serverSource, /server\.closeAllConnections\?\.\(\);/);
  assert.match(serverSource, /server\.headersTimeout = deps\.headersTimeout \?\? COMPANION_HEADERS_TIMEOUT_MS;/);
  assert.match(serverSource, /server\.requestTimeout = deps\.requestTimeout \?\? COMPANION_REQUEST_TIMEOUT_MS;/);
  assert.match(serverSource, /server\.keepAliveTimeout = deps\.keepAliveTimeout \?\? COMPANION_KEEP_ALIVE_TIMEOUT_MS;/);
  assert.match(serverSource, /connectionsCheckingInterval: deps\.connectionsCheckingInterval \?\? COMPANION_CONNECTIONS_CHECKING_INTERVAL_MS/);
  assert.match(serverSource, /server\.maxConnections = deps\.maxConnections \?\? COMPANION_MAX_CONNECTIONS;/);
});
