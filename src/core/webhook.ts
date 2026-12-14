import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Webhook triggers: a host-wide list of local HTTP endpoints that start a saved workflow from a POST
 * payload, the event-driven twin of the automations in schedule.ts. This module is pure (no Electron,
 * no filesystem, no socket): schema, record building, and request evaluation. The main process owns
 * the http server (src/main/webhook-server.ts) and the run pipeline; the renderer only lists and edits.
 *
 * Security invariants, built in from day one because the feature opens a listening socket:
 * - The server binds 127.0.0.1 only (never a routable interface); this module never sees the address.
 * - Every request must present the trigger's token; comparison here is constant-time style so a wrong
 *   token cannot be learned byte-by-byte from response timing.
 * - Bodies are capped before parsing (DEFAULT_MAX_BODY_BYTES) so a localhost peer cannot make the app
 *   buffer an unbounded payload.
 */

/** Path prefix of a trigger endpoint: `/webhooks/<id>`. */
export const WEBHOOK_PATH_PREFIX = '/webhooks/';
/** The full endpoint pattern, derived from the prefix so the two cannot drift. */
const TRIGGER_PATH_PATTERN = new RegExp('^' + WEBHOOK_PATH_PREFIX + '([\\w-]+)$');
/** Payload bodies above this are rejected with 413 before JSON.parse ever sees them. */
export const DEFAULT_MAX_BODY_BYTES = 64 * 1024;

const isInstant = (value: string) => !Number.isNaN(Date.parse(value));
const stamp = z.string().refine(isInstant, 'not a valid date');

/** The save request from the UI: everything except the server-owned record fields. */
export const WebhookTriggerDraft = z.object({
  id: z.string().regex(/^[\w-]+$/).optional(),
  workflowId: z.string().regex(/^[\w-]+$/),
  projectId: z.string().regex(/^[\w-]+$/),
  active: z.boolean().default(true),
  // Editing keeps the token stable by default: a leaked curl command must not break on the next save.
  rotateToken: z.boolean().default(false),
});
export type WebhookTriggerDraft = z.infer<typeof WebhookTriggerDraft>;

export const WebhookTrigger = z.object({
  id: z.string().regex(/^[\w-]+$/),
  token: z.string().min(16),
  workflowId: z.string().regex(/^[\w-]+$/),
  projectId: z.string().regex(/^[\w-]+$/),
  active: z.boolean(),
  createdAt: stamp,
  updatedAt: stamp,
  lastRun: z.object({ runId: z.string(), startedAt: stamp }).optional(),
  skipReason: z.string().optional(),
});
export type WebhookTrigger = z.infer<typeof WebhookTrigger>;

/** A fresh 192-bit token, hex so it is safe in any header or URL a user copies. */
export function generateWebhookToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Build the persisted record from a UI draft, mirroring buildAutomation. A new trigger gets an id and a
 * fresh token; an edit keeps both unless the draft asks to rotate the token (then only the token changes,
 * so the URL stays valid and the old secret dies).
 */
export function buildWebhookTrigger(input: unknown, existing: WebhookTrigger | undefined, now: Date): WebhookTrigger {
  const draft = WebhookTriggerDraft.parse(input);
  const updatedAt = now.toISOString();
  return WebhookTrigger.parse({
    id: existing?.id ?? draft.id ?? `hook-${crypto.randomUUID()}`,
    token: existing && !draft.rotateToken ? existing.token : generateWebhookToken(),
    workflowId: draft.workflowId,
    projectId: draft.projectId,
    active: draft.active,
    createdAt: existing?.createdAt ?? updatedAt,
    updatedAt,
    ...(existing?.lastRun ? { lastRun: existing.lastRun } : {}),
    ...(existing?.skipReason ? { skipReason: existing.skipReason } : {}),
  });
}

// ── Request evaluation ──────────────────────────────────────────────────────────────────────────────
// Pure decision function: the server feeds it one request and turns the result into an HTTP response.
// No socket, no fs, so every rule (method, path, auth, size cap, payload shape) is unit-testable.

export interface WebhookRequest {
  method: string;
  /** The raw request path, query string included is fine — only the `/webhooks/<id>` prefix matters. */
  path: string;
  /** Header values, lowercased keys (as node:http delivers them). */
  headers: Record<string, string | string[] | undefined>;
  bodyText: string;
  triggers: readonly WebhookTrigger[];
  maxBodyBytes?: number;
}

export type WebhookDecision =
  | { ok: true; trigger: WebhookTrigger; answers: Record<string, string> }
  | { ok: false; status: number; error: string };

const headerValue = (headers: WebhookRequest['headers'], name: string): string | undefined => {
  const raw = headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' ? value : undefined;
};

/**
 * Constant-time style token comparison: timingSafeEqual throws on unequal lengths, so a length mismatch
 * is a plain reject and equal-length buffers go through the real comparison.
 */
function tokenMatches(expected: string, provided: string | undefined): boolean {
  if (provided === undefined) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** The bearer token of an `Authorization` header, or undefined when it is not a Bearer credential. */
function bearerToken(authorization: string | undefined): string | undefined {
  if (!authorization) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
  return match?.[1];
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Coerce one payload value to the run-answer string. Strings pass; numbers and booleans are coerced
 * (a JSON payload is the common way to feed these in); null, objects, and arrays are rejected — an
 * answer is text a {{ask}} splices into a template, nothing richer survives that.
 */
function coerceAnswer(key: string, value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  throw new Error(`Answer "${key}" must be a string or scalar`);
}

/**
 * Decide one incoming request. Order matters for information leaks: method and path are checked before
 * the token (a wrong path must not confirm a token), and an inactive trigger answers 404 like an unknown
 * one so pausing does not reveal that the id exists.
 *
 * The answers returned here are merged over the workflow's ask defaults in main (fillRunAnswers)
 * because that merge reads workflow files off disk; this module stays pure. Unlike automations, no
 * assertAnswerKinds runs on this path: webhook answers are fresh with every request and are not
 * persisted with kinds, so there is no stale kind to assert against. Unknown payload keys never
 * reach the run record either: fillAsks keeps only the keys the workflow actually asks for.
 */
export function evaluateWebhookRequest(request: WebhookRequest): WebhookDecision {
  if (request.method !== 'POST') return { ok: false, status: 405, error: 'Use POST' };

  const match = TRIGGER_PATH_PATTERN.exec(request.path.split('?')[0] ?? '');
  const id = match?.[1];
  const trigger = id ? request.triggers.find((item) => item.id === id && item.active) : undefined;
  if (!trigger) return { ok: false, status: 404, error: 'Unknown webhook' };

  const provided = bearerToken(headerValue(request.headers, 'authorization')) ?? headerValue(request.headers, 'x-orc-token');
  if (!tokenMatches(trigger.token, provided)) return { ok: false, status: 401, error: 'Invalid or missing token' };

  const maxBodyBytes = request.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  if (Buffer.byteLength(request.bodyText, 'utf8') > maxBodyBytes) {
    return { ok: false, status: 413, error: `Payload too large (max ${maxBodyBytes} bytes)` };
  }

  let parsed: unknown;
  try { parsed = JSON.parse(request.bodyText); }
  catch { return { ok: false, status: 400, error: 'Body must be valid JSON' }; }
  if (!isPlainObject(parsed)) return { ok: false, status: 400, error: 'Body must be a JSON object' };

  // Two accepted shapes: { "answers": { key: value } } or a bare { key: value } map of run inputs.
  const source = isPlainObject(parsed.answers) ? parsed.answers : parsed;
  const answers: Record<string, string> = {};
  try {
    for (const [key, value] of Object.entries(source)) answers[key] = coerceAnswer(key, value);
  } catch (error) {
    return { ok: false, status: 400, error: (error as Error).message };
  }
  return { ok: true, trigger, answers };
}
