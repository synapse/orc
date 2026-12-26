import { CompanionQrPayload } from '../contract';

export interface PairingQrPayload {
  v: 1;
  host: string;
  port: number;
  code: string;
}

export type QrParseResult =
  | { ok: true; payload: PairingQrPayload }
  | { ok: false; error: string };

const INVALID_QR = 'This is not an Orc companion pairing QR code.';

/** The desktop only emits dotted-quad IPv4 addresses; reject anything that could reshape a URL. */
export function isIpv4Host(value: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!match) return false;
  return match.slice(1).every((part) => {
    if (part.length > 1 && part.startsWith('0')) return false;
    const octet = Number(part);
    return Number.isInteger(octet) && octet >= 0 && octet <= 255;
  });
}

/** Parse the JSON scanned from the desktop QR, enforcing the shared v1 contract. */
export function parsePairingQr(raw: string): QrParseResult {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return { ok: false, error: INVALID_QR };
  }
  const parsed = CompanionQrPayload.safeParse(decoded);
  if (!parsed.success) return { ok: false, error: INVALID_QR };
  if (!isIpv4Host(parsed.data.host)) {
    return { ok: false, error: 'Orc companion only connects over IPv4 local networks.' };
  }
  return { ok: true, payload: parsed.data };
}

/** Base HTTP URL for a pairing payload; the server is LAN-only cleartext HTTP. */
export function pairingBaseUrl(payload: Pick<PairingQrPayload, 'host' | 'port'>): string {
  if (!isIpv4Host(payload.host) || !Number.isInteger(payload.port) || payload.port < 1 || payload.port > 65535) {
    throw new Error('Invalid Orc companion address.');
  }
  return `http://${payload.host}:${payload.port}`;
}

/**
 * Build-time test seam used by the iOS simulator smoke (the simulator has no camera).
 * Production/dev builds without EXPO_PUBLIC_E2E_PAIRING=1 never read pairing deep links.
 */
export const E2E_PAIRING_ENABLED = process.env.EXPO_PUBLIC_E2E_PAIRING === '1';

/**
 * Extract the raw QR text from the test-only `orc-companion://pair?payload=<encoded>` link.
 * Callers still pass the result through `parsePairingQr`, the same validation as a camera scan.
 */
export function pairingPayloadFromDeepLink(url: string): string | null {
  const match = /^orc-companion:\/\/pair\?(.+)$/i.exec(url.trim());
  if (!match) return null;
  for (const part of match[1].split('&')) {
    const eq = part.indexOf('=');
    if (eq < 0 || part.slice(0, eq) !== 'payload') continue;
    try {
      const value = decodeURIComponent(part.slice(eq + 1));
      return value || null;
    } catch {
      return null;
    }
  }
  return null;
}

export function parseBaseUrl(baseUrl: string): { host: string; port: number } | null {
  const match = /^http:\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d{1,5})$/.exec(baseUrl);
  if (!match) return null;
  const host = match[1];
  const port = Number(match[2]);
  if (!isIpv4Host(host) || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}
