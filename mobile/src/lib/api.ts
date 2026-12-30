import {
  ApprovalDecisionRequest,
  ApprovalResponse,
  CancelRunResponse,
  ErrorResponse,
  PairRequest,
  PairResponse,
  ProjectsResponse,
  RunDetailResponse,
  RunsResponse,
  StartRunRequest,
  StartRunResponse,
  StatusResponse,
  WorkflowResponse,
} from '../contract';
import type { z } from 'zod';

export type ApiErrorKind = 'offline' | 'unauthorized' | 'http' | 'invalid-response';

export class CompanionApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number | null;

  constructor(message: string, kind: ApiErrorKind, status: number | null = null) {
    super(message);
    this.name = 'CompanionApiError';
    this.kind = kind;
    this.status = status;
  }
}

export const UNAUTHORIZED_MESSAGE = 'Session expired or revoked. Pair this device again from the desktop QR code.';
export const OFFLINE_MESSAGE = 'Cannot reach Orc. Check that this phone and the desktop are on the same Wi-Fi and Companion mode is on.';
export const INVALID_RESPONSE_MESSAGE = 'Orc returned an unexpected response. Update the companion app and desktop if this keeps happening.';

export function isUnauthorizedError(error: unknown): boolean {
  return error instanceof CompanionApiError && error.kind === 'unauthorized';
}

export function userMessageForError(error: unknown): string {
  if (error instanceof CompanionApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong.';
}

/** Minimal fetch shape so tests and React Native share the wrapper without DOM-specific types. */
export interface FetchResponseLike {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type FetchLike = (
  input: string,
  init?: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<FetchResponseLike>;

export interface CompanionApiOptions {
  baseUrl: string;
  /** Omitted for the unauthenticated pair call. */
  token?: string;
  fetchImpl?: FetchLike;
  /** Abort a request that hangs on a slow or unreachable LAN. */
  timeoutMs?: number;
}

export const REQUEST_TIMEOUT_MS = 15_000;

export interface RunsQuery {
  status?: 'active' | 'all';
  limit?: number;
}

type Schema<T> = z.ZodType<T>;

export function buildApiUrl(
  baseUrl: string,
  path: string,
  query?: Record<string, string | number | undefined>,
): string {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const entries = query
    ? Object.entries(query).filter((entry): entry is [string, string | number] => entry[1] !== undefined)
    : [];
  const search = entries.length
    ? `?${entries.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`).join('&')}`
    : '';
  return `${normalizedBase}${path}${search}`;
}

export function createCompanionApi(options: CompanionApiOptions) {
  const { baseUrl, token } = options;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const fetchImpl: FetchLike = options.fetchImpl
    ?? ((input, init) => fetch(input, init) as unknown as Promise<FetchResponseLike>);

  async function request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    schema: Schema<T> | null,
    requestOptions: {
      body?: unknown;
      authenticated?: boolean;
      query?: Record<string, string | number | undefined>;
    } = {},
  ): Promise<T> {
    const authenticated = requestOptions.authenticated !== false;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (authenticated && token) headers.Authorization = `Bearer ${token}`;
    if (requestOptions.body !== undefined) headers['Content-Type'] = 'application/json';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: FetchResponseLike;
    let text = '';
    try {
      response = await fetchImpl(buildApiUrl(baseUrl, path, requestOptions.query), {
        method,
        headers,
        signal: controller.signal,
        ...(requestOptions.body !== undefined ? { body: JSON.stringify(requestOptions.body) } : {}),
      });
      try {
        text = await response.text();
      } catch {
        if (controller.signal.aborted) throw new CompanionApiError(OFFLINE_MESSAGE, 'offline');
        throw new CompanionApiError(INVALID_RESPONSE_MESSAGE, 'invalid-response', response.status);
      }
    } catch (caught) {
      if (caught instanceof CompanionApiError) throw caught;
      throw new CompanionApiError(OFFLINE_MESSAGE, 'offline');
    } finally {
      clearTimeout(timer);
    }

    let decoded: unknown = undefined;
    if (text) {
      try { decoded = JSON.parse(text); } catch {
        if (response.ok) throw new CompanionApiError(INVALID_RESPONSE_MESSAGE, 'invalid-response', response.status);
      }
    }

    if (!response.ok) {
      if (response.status === 401) {
        throw new CompanionApiError(UNAUTHORIZED_MESSAGE, 'unauthorized', 401);
      }
      const parsedError = ErrorResponse.safeParse(decoded);
      const message = parsedError.success && parsedError.data.error
        ? parsedError.data.error
        : `Orc request failed (${response.status}).`;
      throw new CompanionApiError(message, 'http', response.status);
    }

    if (!schema) return undefined as T;
    const parsed = schema.safeParse(decoded);
    if (!parsed.success) {
      throw new CompanionApiError(INVALID_RESPONSE_MESSAGE, 'invalid-response', response.status);
    }
    return parsed.data;
  }

  return {
    async pair(code: string, label?: string) {
      const body = PairRequest.parse({ code, ...(label ? { label } : {}) });
      return request('POST', '/v1/pair', PairResponse, { body, authenticated: false });
    },
    status() {
      return request('GET', '/v1/status', StatusResponse);
    },
    projects() {
      return request('GET', '/v1/projects', ProjectsResponse);
    },
    workflow(workflowId: string) {
      return request('GET', `/v1/workflows/${encodeURIComponent(workflowId)}`, WorkflowResponse);
    },
    async startRun(workflowId: string, body: { answers: Record<string, string> }) {
      const validated = StartRunRequest.parse(body);
      return request('POST', `/v1/workflows/${encodeURIComponent(workflowId)}/runs`, StartRunResponse, { body: validated });
    },
    runs(query: RunsQuery = {}) {
      return request('GET', '/v1/runs', RunsResponse, {
        query: { status: query.status, limit: query.limit },
      });
    },
    run(runId: string, sinceSeq?: number) {
      return request('GET', `/v1/runs/${encodeURIComponent(runId)}`, RunDetailResponse, {
        query: { sinceSeq },
      });
    },
    async approve(runId: string, nodeId: string, decision: ApprovalDecisionRequest) {
      const validated = ApprovalDecisionRequest.parse(decision);
      return request(
        'POST',
        `/v1/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(nodeId)}`,
        ApprovalResponse,
        { body: validated },
      );
    },
    async cancelRun(runId: string) {
      return request('POST', `/v1/runs/${encodeURIComponent(runId)}/cancel`, CancelRunResponse);
    },
    async deleteSession(): Promise<void> {
      await request('DELETE', '/v1/session', null);
    },
  };
}

export type CompanionApi = ReturnType<typeof createCompanionApi>;
