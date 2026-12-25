import { z } from 'zod';
import type { PairResponse } from '../contract';
import { pairingBaseUrl, parseBaseUrl, type PairingQrPayload } from './qr';

/** SecureStore key for the one session this device holds. Never use AsyncStorage for tokens. */
export const SESSION_STORAGE_KEY = 'orc.companion.session.v1';

export interface StoredSession {
  baseUrl: string;
  sessionToken: string;
  deviceId: string;
  deviceLabel: string;
}

export const StoredSessionSchema = z.strictObject({
  baseUrl: z.string().min(1),
  sessionToken: z.string().min(1),
  deviceId: z.string().min(1),
  deviceLabel: z.string().default('Paired device'),
});

export function sanitizeDeviceLabel(label: string): string {
  return label.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim() || 'Paired device';
}

/** Turn a successful pair response plus the scanned payload into what SecureStore keeps. */
export function createStoredSession(
  pair: Pick<PairResponse, 'deviceId' | 'sessionToken'>,
  payload: Pick<PairingQrPayload, 'host' | 'port'>,
  deviceLabel: string,
): StoredSession {
  return {
    baseUrl: pairingBaseUrl(payload),
    sessionToken: pair.sessionToken,
    deviceId: pair.deviceId,
    deviceLabel: sanitizeDeviceLabel(deviceLabel),
  };
}

export function serializeStoredSession(session: StoredSession): string {
  return JSON.stringify(StoredSessionSchema.parse(session));
}

/** Null for missing, malformed, or implausibly shaped stored sessions; callers treat null as unpaired. */
export function parseStoredSession(raw: string | null | undefined): StoredSession | null {
  if (!raw) return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = StoredSessionSchema.safeParse(decoded);
  if (!parsed.success) return null;
  if (!parseBaseUrl(parsed.data.baseUrl)) return null;
  return parsed.data;
}

export function connectionInfo(session: StoredSession): { host: string; port: number; label: string } {
  const parsed = parseBaseUrl(session.baseUrl);
  return {
    host: parsed?.host ?? session.baseUrl,
    port: parsed?.port ?? 0,
    label: session.deviceLabel || 'Paired device',
  };
}
