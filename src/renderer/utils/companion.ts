import QRCode from 'qrcode';
import type { CompanionDeviceSummary, CompanionPairing, CompanionQrPayload, CompanionStatus } from '../../core/companion-contract.ts';

/** QR payload encoded on the desktop and scanned by the phone (see CompanionQrPayload). */
export function companionQrPayload(pairing: CompanionPairing): CompanionQrPayload {
  return { v: 1, host: pairing.host, port: pairing.port, code: pairing.code };
}

/** Medium error correction (plenty for a short LAN payload) and a compact quiet zone. */
export const COMPANION_QR_OPTIONS = {
  errorCorrectionLevel: 'M' as const,
  margin: 1,
  width: 220,
};

/** Render the pairing QR as a data URL for the settings section. */
export function companionQrDataUrl(pairing: CompanionPairing): Promise<string> {
  return QRCode.toDataURL(JSON.stringify(companionQrPayload(pairing)), COMPANION_QR_OPTIONS);
}

export function formatCompanionTimestamp(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
}

export interface CompanionRefreshSnapshot {
  status?: CompanionStatus;
  devices?: CompanionDeviceSummary[];
  port?: number;
  /** First rejected request, if any; fulfilled fields are still returned for independent updates. */
  error?: unknown;
}

/**
 * Fetch status, devices and the persisted port independently so one failing IPC call still lets
 * the others update the settings pane.
 */
export async function settleCompanionRefresh(requests: {
  status: () => Promise<CompanionStatus>;
  devices: () => Promise<CompanionDeviceSummary[]>;
  preferences: () => Promise<{ companion: { port: number } }>;
}): Promise<CompanionRefreshSnapshot> {
  const [status, devices, preferences] = await Promise.allSettled([
    requests.status(),
    requests.devices(),
    requests.preferences(),
  ]);
  const snapshot: CompanionRefreshSnapshot = {};
  if (status.status === 'fulfilled') snapshot.status = status.value;
  if (devices.status === 'fulfilled') snapshot.devices = devices.value;
  if (preferences.status === 'fulfilled') snapshot.port = preferences.value.companion.port;
  for (const result of [status, devices, preferences]) {
    if (result.status === 'rejected') {
      snapshot.error = result.reason;
      break;
    }
  }
  return snapshot;
}
