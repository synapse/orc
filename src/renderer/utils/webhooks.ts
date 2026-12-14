/**
 * Pure helpers for the webhook surface in the Automations pane. No React, no Electron: `node --test`
 * imports this module directly, so every rule the UI applies to a trigger record is covered here.
 */

/**
 * The endpoint URL of a trigger. The server binds 127.0.0.1 only, so the URL is loopback-only by
 * construction. Returns null until the server has reported the port it actually bound (port 0 in dev
 * tests, a busy-port fallback otherwise) — the UI then shows a placeholder instead of a dead link.
 */
export function webhookUrl(port: number | null | undefined, id: string): string | null {
  if (typeof port !== 'number' || !Number.isInteger(port) || port <= 0 || port > 65535) return null;
  return `http://127.0.0.1:${port}/webhooks/${id}`;
}

/**
 * Mask a token for display: keep a short prefix so the user can tell two triggers apart at a glance,
 * but never render the whole secret in the pane. The full token is only revealed on demand.
 */
export function maskToken(token: string, keep = 4): string {
  const visible = token.slice(0, Math.max(0, keep));
  return visible ? `${visible}…` : '…';
}
