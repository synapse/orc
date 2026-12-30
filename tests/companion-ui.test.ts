import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CompanionQrPayload } from '../src/core/companion-contract.ts';
import {
  COMPANION_QR_OPTIONS,
  companionQrDataUrl,
  companionQrPayload,
  formatCompanionTimestamp,
  settleCompanionRefresh,
} from '../src/renderer/utils/companion.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('companionQrPayload encodes the v1 pairing payload and validates against the shared contract', () => {
  const pairing = { host: '192.168.1.20', port: 8798, code: 'a'.repeat(32) };
  const payload = companionQrPayload(pairing);
  assert.deepEqual(payload, { v: 1, host: '192.168.1.20', port: 8798, code: 'a'.repeat(32) });
  assert.equal(CompanionQrPayload.parse(payload).v, 1);
  assert.equal(COMPANION_QR_OPTIONS.errorCorrectionLevel, 'M');
  assert.equal(COMPANION_QR_OPTIONS.margin, 1);
});

test('companionQrDataUrl renders a PNG data URL containing the payload', async () => {
  const url = await companionQrDataUrl({ host: '10.0.0.5', port: 9100, code: 'b'.repeat(32) });
  assert.match(url, /^data:image\/png;base64,[A-Za-z0-9+/=]+$/);
  // PNG magic bytes in the base64 payload.
  const bytes = Buffer.from(url.split(',')[1], 'base64');
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
});

test('formatCompanionTimestamp handles valid and invalid timestamps', () => {
  assert.equal(formatCompanionTimestamp('not a date'), 'Unknown');
  assert.equal(formatCompanionTimestamp(new Date('2026-12-25T12:00:00.000Z').toISOString()), new Date('2026-12-25T12:00:00.000Z').toLocaleString());
});

test('companion settings live in their own Preferences tab: toggle, QR dialog from companion:status.pairing, devices, revoke, port note, warning copy', () => {
  const section = read('../src/renderer/components/CompanionPreferences.tsx');
  const preferences = read('../src/renderer/Preferences.tsx');
  const pane = read('../src/renderer/components/automations/AutomationsPane.tsx');
  const hook = read('../src/renderer/hooks/useCompanion.ts');

  // Toggle + explicit disable-vs-revoke warning + read-only port restart note.
  assert.match(section, /import \{ Modal \} from '\.\/Modal\.tsx'/);
  assert.match(section, /data-testid="companion-enabled"/);
  assert.match(section, /Allow companion apps on the LAN/);
  assert.match(section, /unencrypted HTTP/);
  assert.match(section, /trusted Wi-Fi/);
  assert.match(section, /does not unpair existing devices — revoke them individually/);
  assert.match(section, /applies after restart/);
  assert.match(section, /Port \{port \?\? status\?\.port \?\? '—'\}/);
  assert.equal(/type="number"|onChange=.*port/.test(section), false, 'port is not editable from the settings section');

  // The QR section lives in a modal opened from the Connect device action, not inline in settings.
  assert.match(section, /const \[connectOpen, setConnectOpen\] = useState\(false\)/);
  assert.match(section, /data-testid="companion-live"/);
  assert.match(section, /data-testid="companion-connect"/);
  assert.match(section, /onClick=\{openConnect\}/);
  assert.match(section, /Connect a device/);
  assert.match(section, /Connect device/);
  assert.doesNotMatch(section, /Connect phone|Connect a phone/);
  assert.match(section, /if \(!enabled \|\| !listening\) setConnectOpen\(false\)/);
  assert.match(section, /\{connectOpen && \(/);
  assert.match(section, /<Modal[\s\S]*?title="Connect a device"[\s\S]*?dataTestId="companion-dialog"/);
  assert.equal((section.match(/<PairingQr pairing=\{pairing\} \/>/g) ?? []).length, 1, 'QR only renders inside the dialog');
  assert.match(section, /dataTestId="companion-dialog"/);
  assert.match(section, /\{pairing \? \(/);

  // QR renders from the pairing payload returned by companion:status, not from a separate code call.
  assert.match(section, /const pairing = status\?\.pairing;/);
  assert.match(section, /<PairingQr pairing=\{pairing\} \/>/);
  assert.match(section, /data-testid="companion-qr"/);
  assert.match(section, /alt="Companion pairing QR code"/);
  assert.match(section, /data-testid="companion-address"/);
  assert.match(section, /\{pairing\.host\}:\{pairing\.port\}/);
  assert.match(section, /expires in 10 minutes and works once/);
  assert.match(section, /data-testid="companion-regenerate"/);
  assert.match(section, /Regenerate code/);
  assert.match(section, /companionQrDataUrl\(pairing\)/);

  // Devices: label/last seen, no token hash, revoke with confirm.
  assert.match(section, /data-testid="companion-device"/);
  assert.match(section, /formatCompanionTimestamp\(device\.lastSeenAt\)/);
  assert.equal(section.includes('tokenHash'), false, 'token hashes never reach the companion UI');
  assert.match(section, /Revoke \$\{device\.label\}/);
  assert.match(section, /title: `Revoke \$\{device\.label\}\?`/);
  assert.match(section, /confirmLabel: 'Revoke device'/);
  assert.match(section, /destructive: true/);

  // The section owns the companion hook and renders inside its own Preferences tab.
  assert.match(section, /export function CompanionPreferences\(\{ active \}: \{ active: boolean \}\)/);
  assert.match(section, /const \{ status, devices, port, loading, setEnabled, regenerate, revoke \} = useCompanion\(active\)/);
  assert.match(preferences, /import \{ CompanionPreferences \} from '\.\/components\/CompanionPreferences\.tsx'/);
  assert.match(preferences, /type SectionId = [^;]*'companion'/, 'companion is a Preferences section id');
  assert.match(preferences, /\{ id: 'companion', label: 'Companion', icon: 'smartphone' \}/, 'Companion tab trigger is defined');
  assert.match(preferences, /id="preferences-companion" role="tabpanel" aria-labelledby="preferences-companion-tab" hidden=\{tab !== 'companion'\}/);
  assert.match(preferences, /<CompanionPreferences active=\{tab === 'companion'\} \/>/);
  assert.equal(/useCompanion|CompanionSection|companion-/.test(pane), false, 'Automations no longer renders companion settings');

  // Hook uses the IPC triad methods and refreshes after write failures too.
  for (const method of ['companionStatus', 'listCompanionDevices', 'setCompanionEnabled', 'regenerateCompanionCode', 'revokeCompanionDevice']) {
    assert.match(hook, new RegExp(`orc\\.${method}\\(`), `hook calls orc.${method}`);
  }
  assert.match(hook, /export function useCompanion\(active: boolean\)/);
  assert.match(hook, /if \(!active\) return;/);
  assert.match(hook, /const pollingRef = useRef\(false\)/);
  assert.match(hook, /if \(pollingRef\.current\) return;\s*pollingRef\.current = true;/);
  assert.match(hook, /pollingRef\.current = false;/);
  assert.match(hook, /const timer = setInterval\(poll, 3000\)/);
  assert.match(hook, /clearInterval\(timer\)/);
  assert.match(hook, /\[active, refresh\]/);
  assert.match(hook, /settleCompanionRefresh\(/);
  assert.doesNotMatch(hook, /while the pane stays open/);
  assert.match(read('../src/renderer/utils/companion.ts'), /preferences\.value\.companion\.port/);
  assert.equal(/tokenHash/.test(hook), false, 'hook never asks for or stores token hashes');
});

test('companion refresh settles status, devices, and port independently', async () => {
  const device = { id: 'dev-1', label: 'Pixel 9', createdAt: '2026-12-25T10:00:00.000Z', lastSeenAt: '2026-12-25T11:00:00.000Z' };
  const withFailure = await settleCompanionRefresh({
    status: async () => { throw new Error('status unavailable'); },
    devices: async () => [device],
    preferences: async () => ({ companion: { port: 9100 } }),
  });
  assert.equal(withFailure.status, undefined);
  assert.deepEqual(withFailure.devices, [device]);
  assert.equal(withFailure.port, 9100);
  assert.equal((withFailure.error as Error).message, 'status unavailable');

  const allFulfilled = await settleCompanionRefresh({
    status: async () => ({ enabled: true, listening: false, port: 8798, host: null, hostCandidates: [] }),
    devices: async () => [device],
    preferences: async () => ({ companion: { port: 8798 } }),
  });
  assert.equal(allFulfilled.error, undefined);
  assert.equal(allFulfilled.status?.enabled, true);
  assert.deepEqual(allFulfilled.devices, [device]);
  assert.equal(allFulfilled.port, 8798);
});

test('renderer CSP allows the local QR image data URL without opening other sources', () => {
  const html = read('../src/renderer/index.html');
  assert.match(html, /img-src 'self' data:/);
  assert.match(html, /script-src 'self'/);
});

test('package.json declares qrcode and its types', () => {
  const pkg = JSON.parse(read('../package.json'));
  assert.match(pkg.dependencies.qrcode, /^\^1\./);
  assert.ok(pkg.devDependencies['@types/qrcode']);
});
