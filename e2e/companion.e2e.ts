import type { SmokeEnv } from './utils.ts';
import type { CompanionStatus } from '../src/core/companion-contract.ts';

interface HttpResult {
  status: number;
  body: unknown;
  headers: Headers;
}

type HttpOutcome = { ok: true; result: HttpResult } | { ok: false; error: string };

/** Main-process Node fetch: the renderer has no CORS headers on the LAN socket, so HTTP calls run here. */
async function request(url: string, init?: RequestInit): Promise<HttpOutcome> {
  try {
    const res = await fetch(url, init);
    const text = await res.text();
    let body: unknown = null;
    if (text) {
      try { body = JSON.parse(text); } catch { body = text; }
    }
    return { ok: true, result: { status: res.status, body, headers: res.headers } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

const expect = (condition: unknown, message: string): void => {
  if (!condition) throw new Error(message);
};

const pairRequest = (baseUrl: string, code: string, label: string) => request(`${baseUrl}/v1/pair`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ code, label }),
});

export async function runCompanion(env: SmokeEnv) {
  const { js, wait, check, click, press, textClick, acceptConfirm, snap } = env;

  await click('[data-testid="nav-rail"] [aria-label="Automations"]');
  await wait(`document.querySelector('input[placeholder="Search automations…"]')`, 'Automations pane opens');
  await check(`!document.querySelector('[data-testid="companion-section"]') && !document.body.textContent.includes('Allow companion apps on the LAN')`, 'companion settings are not in Automations');

  const closePreferences = async () => {
    await click('[aria-label="Close preferences"]');
    await wait(`!document.querySelector('[data-testid="preferences-dialog"]')`, 'preferences dialog closes');
    // Let the dialog's focus restoration settle before a follow-up modal opens from the native menu.
    await wait(`document.activeElement?.getAttribute('aria-label') === 'Preferences'`, 'preferences focus returns to its trigger');
  };
  await click('[aria-label="Preferences"]');
  await wait(`document.querySelector('[data-testid="preferences-dialog"][data-open]')`, 'preferences dialog opens');
  await press('#preferences-companion-tab');
  await wait(`document.querySelector('#preferences-companion-tab')?.getAttribute('aria-selected') === 'true'`, 'Companion preferences tab opens');
  await wait(`document.querySelector('#preferences-companion [data-testid="companion-section"]')`, 'companion settings section renders in Preferences');
  await wait(`document.querySelector('[data-testid="companion-enabled"]')`, 'companion toggle renders');
  await wait(`document.querySelector('[data-testid="companion-port"]')?.textContent.includes('8798')`, 'companion port is shown read-only');
  await check(`document.querySelector('[data-testid="companion-enabled"]')?.getAttribute('aria-checked') === 'false'`, 'companion mode is off by default');
  await check(`document.querySelector('[data-testid="companion-section"]')?.textContent.includes('does not unpair existing devices')`, 'settings state disable ≠ revoke');
  await check(`document.querySelector('[data-testid="companion-section"]')?.textContent.includes('unencrypted HTTP')`, 'settings warn about LAN exposure');
  await check(`document.querySelector('[data-testid="companion-section"]')?.textContent.includes('applies after restart')`, 'port restart note is shown');

  const initial = await js<CompanionStatus>(`return await window.orc.companionStatus()`);
  if (!initial.hostCandidates.length) {
    console.log('smoke: companion scenario skipped (no LAN IPv4 interface)');
    await closePreferences();
    return;
  }

  const readStatus = () => js<CompanionStatus>(`return await window.orc.companionStatus()`);
  let serverTouched = false;

  const openConnectDialog = async () => {
    await wait(
      `document.querySelector('[data-testid="companion-connect"]') && !document.querySelector('[data-testid="companion-connect"]').disabled`,
      'connect phone button is ready',
    );
    await click('[data-testid="companion-connect"]');
    await wait(`document.querySelector('[data-testid="companion-dialog"]')`, 'pairing QR dialog opens');
  };
  const closeConnectDialog = async () => {
    await textClick('[data-testid="companion-dialog"] [data-testid="dialog-footer"] button', 'Close');
    await wait(`!document.querySelector('[data-testid="companion-dialog"]')`, 'pairing QR dialog closes');
  };

  const disable = async () => {
    await js(`await window.orc.setCompanionEnabled(false)`);
    await wait(`!(await window.orc.companionStatus()).listening`, 'companion listener stopped');
    await wait(`document.querySelector('[data-testid="companion-enabled"]')?.getAttribute('aria-checked') === 'false'`, 'companion toggle shows off');
    serverTouched = false;
  };

  try {
    // ── Enable explicitly through the toggle (smoke uses a reserved free port) ──
    await click('[data-testid="companion-enabled"]');
    serverTouched = true;
    await wait(`document.querySelector('[data-testid="companion-enabled"]')?.getAttribute('aria-checked') === 'true'`, 'companion toggle turns on');
    await openConnectDialog();
    await wait(
      `document.querySelector('[data-testid="companion-dialog"] [data-testid="companion-qr"]')?.src.startsWith('data:image/png;base64,')`,
      'pairing QR renders in the dialog as a data URL',
    );
    const status1 = await readStatus();
    expect(status1.enabled && status1.listening, 'companion status reports enabled and listening');
    expect(status1.port > 0, 'reserved smoke port is reported as the actual bound port');
    expect(!!status1.pairing, 'companion:status exposes a valid pairing payload');
    const pairing1 = status1.pairing!;
    expect(pairing1.port === status1.port, 'pairing port matches the bound port');
    expect(status1.hostCandidates.includes(pairing1.host), 'pairing host is one of the LAN candidates');
    expect(!JSON.stringify(status1).includes('tokenHash'), 'status never exposes token hashes');
    await check(
      `document.querySelector('[data-testid="companion-dialog"] [data-testid="companion-address"]')?.textContent === ${JSON.stringify(`${pairing1.host}:${pairing1.port}`)}`,
      'pairing dialog shows host:port matching the pairing payload',
    );

    // ── Regenerate before pairing: new code, new QR, old code rejected ──
    const oldQr = await js<string>(`return document.querySelector('[data-testid="companion-qr"]').src`);
    await click('[data-testid="companion-regenerate"]');
    await wait(
      `(await window.orc.companionStatus()).pairing?.code && (await window.orc.companionStatus()).pairing.code !== ${JSON.stringify(pairing1.code)}`,
      'regenerate issues a new pairing code',
    );
    await wait(
      `document.querySelector('[data-testid="companion-qr"]')?.src !== ${JSON.stringify(oldQr)}`,
      'QR image redraws for the new code',
    );
    const regenerated = await readStatus();
    const pairingRegen = regenerated.pairing!;
    expect(!!pairingRegen && pairingRegen.code !== pairing1.code, 'status carries the regenerated code');
    const base1 = `http://${pairing1.host}:${pairing1.port}`;
    const stale = await pairRequest(base1, pairing1.code, 'Stale phone');
    expect(stale.ok && stale.result.status === 401, 'old pairing code is rejected after regenerate');
    if (stale.ok) expect(!JSON.stringify(stale.result.body).includes(pairing1.code), 'rejection does not echo the supplied code');

    // ── Main-process Node fetch pairs a fake phone using the IPC payload ──
    const paired1 = await pairRequest(base1, pairingRegen.code, 'Smoke phone');
    expect(paired1.ok && paired1.result.status === 200, `pairing over LAN HTTP succeeds (${paired1.ok ? paired1.result.status : paired1.error})`);
    if (!paired1.ok) throw new Error(paired1.error);
    expect(paired1.result.headers.get('access-control-allow-origin') === null, 'server sends no CORS headers');
    const device1 = paired1.result.body as { deviceId: string; sessionToken: string };
    expect(/^dev-/.test(device1.deviceId), 'pair response returns a device id');
    expect(/^[0-9a-f]{64}$/.test(device1.sessionToken), 'pair response returns a 64-hex session token');
    expect(!JSON.stringify(paired1.result.body).includes('tokenHash'), 'pair response exposes no token hash');

    const token1 = device1.sessionToken;
    const authed1 = await request(`${base1}/v1/status`, { headers: { authorization: `Bearer ${token1}` } });
    expect(authed1.ok && authed1.result.status === 200, 'paired token authorizes GET /v1/status');
    if (!authed1.ok) throw new Error(authed1.error);
    expect((authed1.result.body as { companionEnabled?: boolean }).companionEnabled === true, 'status reports companion enabled');
    expect(!JSON.stringify(authed1.result.body).includes(token1) && !JSON.stringify(authed1.result.body).includes(pairingRegen.code), 'status echoes no secrets');

    // Single-use: success consumes the code, clears the desktop QR, and cannot be replayed.
    const consumed = await readStatus();
    expect(consumed.enabled && consumed.listening && !consumed.pairing, 'pairing consumes the single-use code');
    const reused = await pairRequest(base1, pairingRegen.code, 'Reused phone');
    expect(reused.ok && reused.result.status === 401, 'used pairing code cannot be replayed');
    if (reused.ok) expect(!JSON.stringify(reused.result.body).includes(pairingRegen.code), 'replay rejection does not echo the code');
    await wait(
      `!document.querySelector('[data-testid="companion-dialog"] [data-testid="companion-qr"]')`,
      'consumed pairing QR disappears from the dialog',
      150,
    );
    await check(
      `document.querySelector('[data-testid="companion-dialog"] [data-testid="companion-no-pairing"]')?.textContent.includes('Regenerate a code')`,
      'dialog points to Regenerate after single-use pairing',
    );

    await wait(
      `[...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes('Smoke phone'))`,
      'paired device appears in the settings list',
      150,
    );
    const summaries1 = await js<Record<string, unknown>[]>(`return await window.orc.listCompanionDevices()`);
    const summary1 = summaries1.find((device) => device.label === 'Smoke phone');
    expect(!!summary1, 'IPC device list includes the paired device');
    expect(Object.keys(summary1!).sort().join(',') === 'createdAt,id,label,lastSeenAt', 'IPC device summaries strip token hashes');
    expect(!JSON.stringify(summaries1).includes('tokenHash'), 'IPC device list never includes tokenHash');
    await snap('-companion');

    // ── Regenerate a fresh code and pair a second device ──
    await click('[data-testid="companion-regenerate"]');
    await wait(
      `document.querySelector('[data-testid="companion-dialog"] [data-testid="companion-qr"]')?.src.startsWith('data:image/png;base64,')`,
      'regenerate draws a fresh pairing QR',
    );
    await wait(`(await window.orc.companionStatus()).pairing?.code`, 'regenerate issues a second pairing code');
    const status2 = await readStatus();
    const pairing2 = status2.pairing!;
    expect(pairing2.code !== pairingRegen.code, 'second pairing code is fresh');
    const paired2 = await pairRequest(base1, pairing2.code, 'Smoke tablet');
    expect(paired2.ok && paired2.result.status === 200, 'new code pairs a second device');
    if (!paired2.ok) throw new Error(paired2.error);
    const token2 = (paired2.result.body as { sessionToken: string }).sessionToken;
    await wait(
      `[...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes('Smoke tablet'))`,
      'second device appears in the settings list',
      150,
    );
    await closeConnectDialog();

    // ── Revoke removes the phone and invalidates its token immediately ──
    await click('[aria-label="Revoke Smoke phone"]');
    await acceptConfirm();
    await wait(
      `![...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes('Smoke phone'))`,
      'revoked device disappears from the settings list',
      150,
    );
    const revokedStatus = await request(`${base1}/v1/status`, { headers: { authorization: `Bearer ${token1}` } });
    expect(revokedStatus.ok && revokedStatus.result.status === 401, 'revoked token is rejected immediately');
    await check(
      `[...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes('Smoke tablet'))`,
      'revoking one device leaves the other paired',
    );

    // ── Regenerate an unscanned pre-disable code ──
    await openConnectDialog();
    await click('[data-testid="companion-regenerate"]');
    await wait(
      `(await window.orc.companionStatus()).pairing?.code && (await window.orc.companionStatus()).pairing.code !== ${JSON.stringify(pairing2.code)}`,
      'regenerate issues a pre-disable code',
    );
    const preDisable = (await readStatus()).pairing!;
    expect(!!preDisable && preDisable.code !== pairing2.code, 'pre-disable code is fresh');
    await closeConnectDialog();

    // ── Disable stops the listener and clears the QR, but leaves devices paired ──
    await click('[data-testid="companion-enabled"]');
    await wait(`document.querySelector('[data-testid="companion-enabled"]')?.getAttribute('aria-checked') === 'false'`, 'companion toggle turns off');
    await wait(`!(await window.orc.companionStatus()).listening`, 'disable stops the listener');
    await wait(`!document.querySelector('[data-testid="companion-connect"]')`, 'disable removes the connect phone action');
    serverTouched = false;
    const statusOff = await readStatus();
    expect(!statusOff.listening && !statusOff.pairing, 'disabled status is not listening and exposes no pairing code');
    await check(
      `![...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes('Smoke phone')) && [...document.querySelectorAll('[data-testid="companion-device"]')].some(el => el.textContent.includes('Smoke tablet'))`,
      'disabling leaves the paired device listed (disable ≠ revoke)',
    );
    const refused = await request(`http://127.0.0.1:${pairing2.port}/v1/status`, { headers: { authorization: `Bearer ${token2}` } });
    expect(!refused.ok, 'disabled listener refuses connections');

    // ── Re-enable issues a fresh code; the pre-disable code stays invalid; the dormant token resumes ──
    await click('[data-testid="companion-enabled"]');
    serverTouched = true;
    await wait(`document.querySelector('[data-testid="companion-enabled"]')?.getAttribute('aria-checked') === 'true'`, 'companion toggle turns back on');
    await openConnectDialog();
    await wait(
      `document.querySelector('[data-testid="companion-dialog"] [data-testid="companion-qr"]')?.src.startsWith('data:image/png;base64,')`,
      're-enable renders a new pairing QR',
    );
    await wait(`(await window.orc.companionStatus()).pairing?.code`, 're-enable issues a pairing code');
    const status3 = await readStatus();
    const pairing3 = status3.pairing!;
    expect(
      pairing3.code !== pairing1.code && pairing3.code !== pairingRegen.code && pairing3.code !== pairing2.code && pairing3.code !== preDisable.code,
      're-enable issues a fresh code',
    );
    const base3 = `http://${pairing3.host}:${pairing3.port}`;
    const oldCode = await pairRequest(base3, preDisable.code, 'Old code');
    expect(oldCode.ok && oldCode.result.status === 401, 'pre-disable pairing code stays invalid');
    const dormant = await request(`${base3}/v1/status`, { headers: { authorization: `Bearer ${token2}` } });
    expect(dormant.ok && dormant.result.status === 200, 'dormant device token works again after re-enable');
    if (dormant.ok) expect(!JSON.stringify(dormant.result.body).includes(token2), 'dormant status response echoes no token');

    // ── Always stop the listener before leaving the scenario ──
    await closeConnectDialog();
    await disable();
    const finalStatus = await readStatus();
    expect(!finalStatus.enabled && !finalStatus.listening && !finalStatus.pairing, 'companion mode is fully off at the end');
    await closePreferences();
  } finally {
    if (serverTouched) {
      await js(`await window.orc.setCompanionEnabled(false)`).catch(() => {});
      await wait(`!(await window.orc.companionStatus()).listening`, 'companion listener stopped in cleanup', 50).catch(() => {});
    }
  }
}
