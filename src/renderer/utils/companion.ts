import QRCode from 'qrcode';
import type { CompanionPairing, CompanionQrPayload } from '../../core/companion-contract.ts';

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
