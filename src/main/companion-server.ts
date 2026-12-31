import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  DEFAULT_COMPANION_MAX_BODY_BYTES,
  handleCompanionRequest,
  type CompanionDeps,
} from '../core/companion.ts';

/** Fixed fallback port when neither ORC_COMPANION_PORT nor the persisted preference is set. */
export const DEFAULT_COMPANION_PORT = 8798;

/** Slow/stalled LAN clients must not hold sockets or a body forever. */
export const COMPANION_HEADERS_TIMEOUT_MS = 10_000;
export const COMPANION_REQUEST_TIMEOUT_MS = 15_000;
export const COMPANION_KEEP_ALIVE_TIMEOUT_MS = 5_000;
export const COMPANION_CONNECTIONS_CHECKING_INTERVAL_MS = 5_000;
export const COMPANION_MAX_CONNECTIONS = 64;

export interface CompanionServerDeps extends CompanionDeps {
  /** Explicit port including 0 for an ephemeral bind (tests and smoke). Wins over env/persisted. */
  port?: number;
  /** Persisted preference port; used when no explicit port or env override is set. */
  defaultPort?: number;
  maxBodyBytes?: number;
  /** Socket guard overrides, mainly for bounded tests. */
  headersTimeout?: number;
  requestTimeout?: number;
  keepAliveTimeout?: number;
  connectionsCheckingInterval?: number;
  maxConnections?: number;
  onError?: (error: unknown) => void;
}

/** Resolve the requested port: explicit (tests/smoke) > ORC_COMPANION_PORT > persisted > default. */
export function resolveCompanionPort(deps: { port?: number; defaultPort?: number }, env = process.env): number {
  if (deps.port !== undefined) {
    if (!Number.isInteger(deps.port) || deps.port < 0 || deps.port > 65535) {
      throw new Error('Invalid companion port: expected an integer between 0 and 65535.');
    }
    return deps.port;
  }
  const raw = env.ORC_COMPANION_PORT?.trim();
  if (raw) {
    if (!/^\d+$/.test(raw)) {
      throw new Error('ORC_COMPANION_PORT must be a port between 1 and 65535.');
    }
    const parsed = Number(raw);
    if (parsed === 0 && env.ORC_SMOKE) return 0;
    if (parsed >= 1 && parsed <= 65535) return parsed;
    throw new Error('ORC_COMPANION_PORT must be a port between 1 and 65535.');
  }
  const persisted = deps.defaultPort;
  if (persisted !== undefined && Number.isInteger(persisted) && persisted >= 1 && persisted <= 65535) return persisted;
  return DEFAULT_COMPANION_PORT;
}

/**
 * LAN companion HTTP endpoint. Unlike the loopback-only webhook server, this one deliberately binds
 * 0.0.0.0 so phones on the same trusted Wi-Fi/LAN can reach it — only while the user has explicitly
 * enabled Companion mode. All parsing, auth, pairing and payload rules live in the pure core router
 * (src/core/companion.ts); this file owns the socket, the streaming body cap, and error containment.
 *
 * No CORS headers are sent: the phone is a native fetch client, and omitting CORS keeps arbitrary
 * web pages from reading responses off the LAN socket. Everything is injected so the server can be
 * tested without Electron.
 */
export function createCompanionServer(deps: CompanionServerDeps) {
  const fallbackPort = deps.defaultPort ?? DEFAULT_COMPANION_PORT;
  let requestedPort = fallbackPort;
  let portError: Error | null = null;
  try {
    requestedPort = resolveCompanionPort(deps);
  } catch (error) {
    portError = error instanceof Error ? error : new Error(String(error));
    requestedPort = fallbackPort;
  }
  const maxBodyBytes = deps.maxBodyBytes ?? DEFAULT_COMPANION_MAX_BODY_BYTES;
  const report = (error: unknown) => {
    try { deps.onError?.(error); } catch { /* a reporting failure never stops the server */ }
  };

  const send = (res: http.ServerResponse, status: number, body?: unknown) => {
    if (res.writableEnded) return;
    try {
      if (status === 204 || body === undefined) {
        res.writeHead(status, { 'cache-control': 'no-store' });
        res.end();
        return;
      }
      const payload = JSON.stringify(body);
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(payload),
        'cache-control': 'no-store',
      });
      res.end(payload);
    } catch { /* the socket is already gone */ }
  };

  const answerRequest = (req: http.IncomingMessage, res: http.ServerResponse, chunks: Buffer[]) => {
    try {
      const response = handleCompanionRequest(deps, {
        method: req.method ?? '',
        path: req.url ?? '',
        headers: req.headers as Record<string, string | string[] | undefined>,
        bodyText: Buffer.concat(chunks).toString('utf8'),
        maxBodyBytes,
      });
      send(res, response.status, response.body);
    } catch (error) {
      // Never echo the thrown detail back to the network, and never log request secrets here.
      report(error);
      send(res, 500, { error: 'Internal server error' });
    }
  };

  const handle = (req: http.IncomingMessage, res: http.ServerResponse) => {
    // Cap the body mid-stream: an oversized request is rejected without reading it all into memory.
    const chunks: Buffer[] = [];
    let size = 0;
    let overflow = false;
    req.on('data', (chunk: Buffer) => {
      if (overflow) return;
      size += chunk.length;
      if (size > maxBodyBytes) {
        overflow = true;
        // Answer first, then tear down the unread request after the 413 has flushed so the client
        // can actually read the status instead of seeing a reset socket.
        res.once('finish', () => req.destroy());
        send(res, 413, { error: `Payload too large (max ${maxBodyBytes} bytes)` });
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

  // Node only enforces headers/request timeouts on the connections-checking sweep interval;
  // shorten it so the 10–15s limits below are enforced promptly instead of on the 30s default tick.
  const server = http.createServer(
    { connectionsCheckingInterval: deps.connectionsCheckingInterval ?? COMPANION_CONNECTIONS_CHECKING_INTERVAL_MS },
    handle,
  );
  // Bound slow/stalled LAN clients and connection count so an untrusted neighbour on the Wi-Fi
  // cannot tie up the desktop's sockets indefinitely.
  server.headersTimeout = deps.headersTimeout ?? COMPANION_HEADERS_TIMEOUT_MS;
  server.requestTimeout = deps.requestTimeout ?? COMPANION_REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = deps.keepAliveTimeout ?? COMPANION_KEEP_ALIVE_TIMEOUT_MS;
  server.maxConnections = deps.maxConnections ?? COMPANION_MAX_CONNECTIONS;
  let started = false;
  // IPC handlers run concurrently, so two enable requests can race into start(). Share one
  // in-flight bind instead of calling listen() twice: Node 24 tolerates a duplicate listen(),
  // but the shared promise keeps start() deterministic and lets stop() wait out a pending
  // bind instead of early-returning while the socket is still binding.
  let starting: Promise<void> | null = null;

  /**
   * Bind 0.0.0.0 and start accepting. Resolves once listening; a busy port is reported through
   * onError and leaves the server disabled rather than crashing the app. Other bind failures reject.
   * Concurrent calls share the same bind; after it settles, start() may be called again.
   */
  function start(): Promise<void> {
    if (started) return Promise.resolve();
    if (starting) return starting;
    if (portError) return Promise.reject(portError);
    // Assign `starting` before calling listen(): a Promise executor runs synchronously, so
    // clearing `starting` inside a catch within the executor would be overwritten by the
    // outer assignment and strand the rejected bind forever (and loop stop()).
    let resolveBind!: () => void;
    let rejectBind!: (error: unknown) => void;
    const bind = new Promise<void>((resolve, reject) => {
      resolveBind = resolve;
      rejectBind = reject;
    });
    starting = bind;
    const onError = (error: Error) => {
      server.removeListener('listening', onListening);
      starting = null;
      started = false;
      if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        report(new Error(`Companion port ${requestedPort} is already in use; companion mode is disabled.`));
        resolveBind(); // disabled, not fatal
        return;
      }
      rejectBind(error);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      starting = null;
      started = true;
      resolveBind();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    // LAN bind on purpose: this socket is reachable from paired phones only via bearer tokens.
    try {
      server.listen(requestedPort, '0.0.0.0');
    } catch (error) {
      // A synchronous throw (invalid port/host) rejects the bind; clear `starting` so a
      // later start() retries instead of returning this rejected promise forever.
      server.removeListener('error', onError);
      server.removeListener('listening', onListening);
      starting = null;
      rejectBind(error);
    }
    return bind;
  }
  function stop(): Promise<void> {
    if (starting) return starting.then(stop, stop);
    if (!server.listening) {
      started = false;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      // Drop idle keep-alive sockets first so a quit never hangs on an open connection.
      server.closeAllConnections?.();
      server.close(() => { started = false; resolve(); });
    });
  }
  return {
    /** Actual bound port once listening (after port 0 binds); the requested port before start. */
    port: () => (server.address() as AddressInfo | null)?.port ?? requestedPort,
    isListening: () => started,
    start,
    stop,
  };
}

export type CompanionServer = ReturnType<typeof createCompanionServer>;
