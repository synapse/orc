import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Workflow } from '../core/schema.ts';
import {
  DEFAULT_MAX_BODY_BYTES,
  evaluateWebhookRequest,
  type WebhookTrigger,
} from '../core/webhook.ts';

/** Fixed fallback port when ORC_WEBHOOK_PORT is unset. Loopback-only, so a collision is logged, not fatal. */
export const DEFAULT_WEBHOOK_PORT = 8797;

export interface WebhookServerDeps {
  listWebhooks: () => WebhookTrigger[];
  saveWebhook: (trigger: WebhookTrigger) => unknown;
  /** The current saved workflow a trigger points at; null means the project/workflow is gone. */
  findWorkflow: (workflowId: string) => { projectId: string; workflow: Workflow } | null;
  /** A run of this workflow is already active (manual, scheduled, or webhook). */
  isWorkflowActive: (workflowId: string) => boolean;
  /** Start the workflow through the normal run pipeline; returns the new run id. */
  startWorkflow: (workflow: Workflow, answers: Record<string, string>) => string;
  port?: number;
  maxBodyBytes?: number;
  onError?: (error: unknown) => void;
}

/**
 * Local webhook endpoint: node:http bound to 127.0.0.1 ONLY — never 0.0.0.0, because the only
 * authentication is a per-trigger token and a listening socket on a routable interface would put it
 * in front of the whole network. All parsing, auth, and payload rules live in the pure core module
 * (evaluateWebhookRequest); this file owns the socket, the body cap, and the run hand-off.
 *
 * Everything is injected (store access, run starter) so the server is testable without Electron.
 */
export function createWebhookServer(deps: WebhookServerDeps) {
  const envPort = Number(process.env.ORC_WEBHOOK_PORT);
  const requestedPort = deps.port ?? (Number.isInteger(envPort) && envPort > 0 ? envPort : DEFAULT_WEBHOOK_PORT);
  const maxBodyBytes = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const report = (error: unknown) => {
    try { deps.onError?.(error); } catch { /* a reporting failure never stops the server */ }
  };

  const send = (res: http.ServerResponse, status: number, body: Record<string, unknown>) => {
    if (res.writableEnded) return;
    // A client that vanished mid-answer (destroyed socket) must not throw into the caller's frame —
    // the report path is the record, the answer is best-effort.
    try {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    } catch { /* the socket is already gone */ }
  };

  /** A post-decision bookkeeping write (disabling a gone trigger, stamping lastRun): a failed write
   *  is reported, never thrown — the caller's answer must not be swallowed by the store. */
  const saveBookkeeping = (trigger: WebhookTrigger) => {
    try {
      deps.saveWebhook(trigger);
    } catch (error) {
      report(error);
    }
  };

  /**
   * Answer one fully buffered request. Nothing inside may escape: an uncaught throw here kills the
   * request (the caller hangs on a socket that never answers) and, in the app, surfaces as an
   * unhandled exception. Every step is protected so the caller always gets an answer — and a run
   * that already started always gets its id, even when the bookkeeping write after it fails.
   */
  const answerRequest = (req: http.IncomingMessage, res: http.ServerResponse, chunks: Buffer[]) => {
    let runId: string | undefined;
    let started = false;
    try {
      const decision = evaluateWebhookRequest({
        method: req.method ?? '',
        path: req.url ?? '',
        headers: req.headers as Record<string, string | string[] | undefined>,
        bodyText: Buffer.concat(chunks).toString('utf8'),
        triggers: deps.listWebhooks(),
        maxBodyBytes,
      });
      if (!decision.ok) {
        send(res, decision.status, { error: decision.error });
        return;
      }

      const { trigger, answers } = decision;
      const found = deps.findWorkflow(trigger.workflowId);
      if (!found) {
        // Same policy as the scheduler: a trigger whose workflow is gone is disabled, never deleted,
        // and the record keeps the reason for the user to inspect.
        saveBookkeeping({
          ...trigger,
          active: false,
          updatedAt: new Date().toISOString(),
          skipReason: 'Workflow unavailable',
        });
        send(res, 409, { error: 'The workflow for this webhook is no longer available.' });
        return;
      }
      if (deps.isWorkflowActive(trigger.workflowId)) {
        // A webhook is an external event, not a timer: no queueing, the caller gets a busy answer.
        send(res, 409, { error: 'The workflow is already running' });
        return;
      }

      runId = deps.startWorkflow(found.workflow, answers);
      started = true;
      // The run is live: a failed lastRun write is reported, but the caller still gets its id.
      saveBookkeeping({
        ...trigger,
        lastRun: { runId, startedAt: new Date().toISOString() },
        updatedAt: new Date().toISOString(),
        skipReason: undefined,
      });
      send(res, 200, { runId });
    } catch (error) {
      // A store read or the start itself failed before anything ran: report and answer, never throw.
      report(error);
      if (started) send(res, 200, { runId });
      else send(res, 500, { error: `Could not start: ${(error as Error).message}`.slice(0, 300) });
    }
  };

  const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
    // Buffer the body up to the cap, then hand the whole request to the pure evaluator. An oversized
    // body is rejected mid-stream instead of being fully read into memory first.
    const chunks: Buffer[] = [];
    let size = 0;
    let overflow = false;
    req.on('data', (chunk: Buffer) => {
      if (overflow) return;
      size += chunk.length;
      if (size > maxBodyBytes) {
        overflow = true;
        send(res, 413, { error: `Payload too large (max ${maxBodyBytes} bytes)` });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', (error) => { report(error); if (!res.writableEnded) res.destroy(); });
    req.on('end', () => {
      if (overflow) return;
      answerRequest(req, res, chunks);
    });
  };

  const server = http.createServer(handle);
  let started = false;

  return {
    /** The port actually bound (useful with port 0 in tests); the requested port before start. */
    port: () => (server.address() as AddressInfo | null)?.port ?? requestedPort,
    isListening: () => started,
    /**
     * Bind loopback and start accepting. Resolves once listening; a busy port is reported through
     * onError and leaves the server disabled rather than crashing the app — webhooks are optional
     * surface, the rest of Orc must not depend on this socket.
     */
    start(): Promise<void> {
      if (started) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const onError = (error: Error) => {
          server.removeListener('listening', onListening);
          started = false;
          if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
            report(new Error(`Webhook port ${requestedPort} is already in use; webhook triggers are disabled.`));
            resolve(); // disabled, not fatal
            return;
          }
          reject(error);
        };
        const onListening = () => {
          server.removeListener('error', onError);
          started = true;
          resolve();
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(requestedPort, '127.0.0.1'); // hard-coded loopback: see the module comment
      });
    },
    stop(): Promise<void> {
      if (!server.listening) return Promise.resolve();
      return new Promise((resolve) => {
        // Drop idle keep-alive sockets first so a quit never hangs on an open connection.
        server.closeAllConnections?.();
        server.close(() => { started = false; resolve(); });
      });
    },
  };
}

export type WebhookServer = ReturnType<typeof createWebhookServer>;
