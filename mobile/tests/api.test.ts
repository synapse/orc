import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CompanionApiError,
  OFFLINE_MESSAGE,
  UNAUTHORIZED_MESSAGE,
  buildApiUrl,
  createCompanionApi,
  isUnauthorizedError,
  userMessageForError,
  type FetchLike,
  type FetchResponseLike,
} from '../src/lib/api.ts';
import { runDetail } from './fixtures.ts';

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function response(status: number, body?: unknown): FetchResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      if (body === undefined) return '';
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

function mockFetch(
  reply:
    | FetchResponseLike
    | ((url: string, init?: { method: string; headers: Record<string, string>; body?: string }) => FetchResponseLike),
): { calls: RecordedCall[]; fetchImpl: FetchLike } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, method: init?.method ?? 'GET', headers: init?.headers ?? {}, ...(init?.body !== undefined ? { body: init.body } : {}) });
    return typeof reply === 'function' ? reply(url, init) : reply;
  };
  return { calls, fetchImpl };
}

test('buildApiUrl joins base and query without losing existing encoding', () => {
  assert.equal(buildApiUrl('http://10.0.0.5:8798/', '/v1/runs', { status: 'all', limit: 50, sinceSeq: undefined }), 'http://10.0.0.5:8798/v1/runs?status=all&limit=50');
  assert.equal(buildApiUrl('http://10.0.0.5:8798', '/v1/runs/run%201'), 'http://10.0.0.5:8798/v1/runs/run%201');
});

test('pair posts the code without an Authorization header and parses PairResponse', async () => {
  const { calls, fetchImpl } = mockFetch(response(200, { deviceId: 'dev-1', sessionToken: 'a'.repeat(64) }));
  const api = createCompanionApi({ baseUrl: 'http://10.0.0.5:8798', token: 'should-not-be-sent', fetchImpl });
  const paired = await api.pair('b'.repeat(32), 'Pixel 9');
  assert.deepEqual(paired, { deviceId: 'dev-1', sessionToken: 'a'.repeat(64) });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'http://10.0.0.5:8798/v1/pair');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.Authorization, undefined);
  assert.equal(calls[0].headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(calls[0].body!), { code: 'b'.repeat(32), label: 'Pixel 9' });
});

test('authenticated calls send the bearer token and sinceSeq query', async () => {
  const { calls, fetchImpl } = mockFetch((url) => {
    if (url.includes('/v1/runs/run-1')) return response(200, runDetail());
    return response(200, { runs: [] });
  });
  const api = createCompanionApi({ baseUrl: 'http://10.0.0.5:8798', token: 'secret-token', fetchImpl });
  await api.run('run-1', 42);
  await api.runs({ status: 'active' });
  assert.equal(calls[0].url, 'http://10.0.0.5:8798/v1/runs/run-1?sinceSeq=42');
  assert.equal(calls[0].headers.Authorization, 'Bearer secret-token');
  assert.equal(calls[1].url, 'http://10.0.0.5:8798/v1/runs?status=active');
});

test('401 maps to a re-pair message without echoing secrets', async () => {
  const { fetchImpl } = mockFetch(response(401, { error: 'Invalid or missing session token' }));
  const api = createCompanionApi({ baseUrl: 'http://10.0.0.5:8798', token: 'secret-token', fetchImpl });
  await assert.rejects(() => api.status(), (error: unknown) => {
    assert.ok(error instanceof CompanionApiError);
    assert.equal(error.kind, 'unauthorized');
    assert.equal(error.status, 401);
    assert.equal(error.message, UNAUTHORIZED_MESSAGE);
    assert.equal(error.message.includes('secret-token'), false);
    assert.equal(isUnauthorizedError(error), true);
    return true;
  });
});

test('422 keeps the server validation message for approval forms', async () => {
  const { fetchImpl } = mockFetch(response(422, { error: 'Form is incomplete or invalid: Approver is required' }));
  const api = createCompanionApi({ baseUrl: 'http://10.0.0.5:8798', token: 't', fetchImpl });
  await assert.rejects(
    () => api.approve('run-1', 'approval', { approved: true, form: {} }),
    (error: unknown) => error instanceof CompanionApiError
      && error.kind === 'http'
      && error.status === 422
      && error.message === 'Form is incomplete or invalid: Approver is required',
  );
});

test('offline fetch failures and malformed success bodies map to user-facing errors', async () => {
  const offline = createCompanionApi({
    baseUrl: 'http://10.0.0.5:8798',
    token: 't',
    fetchImpl: async () => { throw new Error('network down'); },
  });
  await assert.rejects(() => offline.status(), (error: unknown) => error instanceof CompanionApiError && error.kind === 'offline' && error.message === OFFLINE_MESSAGE);

  const malformed = createCompanionApi({
    baseUrl: 'http://10.0.0.5:8798',
    token: 't',
    fetchImpl: async () => response(200, { wrong: true }),
  });
  await assert.rejects(() => malformed.status(), (error: unknown) => error instanceof CompanionApiError && error.kind === 'invalid-response');

  assert.equal(userMessageForError(new Error('plain')), 'plain');
  assert.equal(userMessageForError('weird'), 'Something went wrong.');
});

test('a hung request is aborted by the timeout and maps to the offline message', async () => {
  let signal: AbortSignal | undefined;
  const api = createCompanionApi({
    baseUrl: 'http://10.0.0.5:8798',
    token: 't',
    timeoutMs: 20,
    fetchImpl: (_url, init) => {
      signal = init?.signal;
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    },
  });
  await assert.rejects(
    () => api.status(),
    (error: unknown) => error instanceof CompanionApiError && error.kind === 'offline' && error.message === OFFLINE_MESSAGE,
  );
  assert.equal(signal?.aborted, true);
});

test('a completed request clears its timeout so a later abort does not fire', async () => {
  let signal: AbortSignal | undefined;
  const api = createCompanionApi({
    baseUrl: 'http://10.0.0.5:8798',
    token: 't',
    timeoutMs: 20,
    fetchImpl: async (_url, init) => {
      signal = init?.signal;
      return response(200, { version: '1.0.0', companionEnabled: true });
    },
  });
  await api.status();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(signal?.aborted, false);
});

test('cancelRun posts to the run cancel endpoint and validates the response', async () => {
  const { calls, fetchImpl } = mockFetch(response(200, { ok: true, runId: 'run 1' }));
  const api = createCompanionApi({ baseUrl: 'http://10.0.0.5:8798', token: 'secret-token', fetchImpl });
  const canceled = await api.cancelRun('run 1');
  assert.deepEqual(canceled, { ok: true, runId: 'run 1' });
  assert.equal(calls[0].url, 'http://10.0.0.5:8798/v1/runs/run%201/cancel');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.Authorization, 'Bearer secret-token');

  const conflict = createCompanionApi({
    baseUrl: 'http://10.0.0.5:8798',
    token: 'secret-token',
    fetchImpl: async () => response(409, { error: 'This run has already finished.' }),
  });
  await assert.rejects(
    () => conflict.cancelRun('run-1'),
    (error: unknown) => error instanceof CompanionApiError && error.kind === 'http' && error.status === 409
      && error.message === 'This run has already finished.',
  );
});

test('approvals and run start send the strict request shapes', async () => {
  const { calls, fetchImpl } = mockFetch((url) => {
    if (url.endsWith('/approvals/approval')) return response(200, { ok: true, approved: false });
    if (url.includes('/v1/workflows/')) return response(200, { runId: 'run-9' });
    if (url === 'http://10.0.0.5:8798/v1/session') return response(204);
    return response(200, { projects: [] });
  });
  const api = createCompanionApi({ baseUrl: 'http://10.0.0.5:8798', token: 't', fetchImpl });
  await api.approve('run-1', 'approval', { approved: false });
  await api.startRun('wf-1', { answers: { Spec: 'hello' } });
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'http://10.0.0.5:8798/v1/runs/run-1/approvals/approval');
  assert.deepEqual(JSON.parse(calls[0].body!), { approved: false });
  assert.equal(calls[1].url, 'http://10.0.0.5:8798/v1/workflows/wf-1/runs');
  assert.deepEqual(JSON.parse(calls[1].body!), { answers: { Spec: 'hello' } });

  const { calls: deleteCalls, fetchImpl: deleteFetch } = mockFetch(response(204));
  const deleteApi = createCompanionApi({ baseUrl: 'http://10.0.0.5:8798', token: 't', fetchImpl: deleteFetch });
  await deleteApi.deleteSession();
  assert.equal(deleteCalls[0].method, 'DELETE');
  assert.equal(deleteCalls[0].url, 'http://10.0.0.5:8798/v1/session');
});

test('contract rejects extra approval fields before hitting the network', async () => {
  const { calls, fetchImpl } = mockFetch(response(200, { ok: true, approved: true }));
  const api = createCompanionApi({ baseUrl: 'http://10.0.0.5:8798', token: 't', fetchImpl });
  await assert.rejects(() => api.approve('run-1', 'n', { approved: true, text: 'nope' } as never));
  assert.equal(calls.length, 0);
});
