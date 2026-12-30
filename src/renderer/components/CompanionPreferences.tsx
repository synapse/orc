import { useEffect, useState } from 'react';
import type { CompanionDeviceSummary, CompanionPairing } from '../../core/companion-contract.ts';
import { useCompanion } from '../hooks/useCompanion.ts';
import { companionQrDataUrl, formatCompanionTimestamp } from '../utils/companion.ts';
import { errorMessage } from '../utils/errors.ts';
import { useConfirm } from './ConfirmProvider.tsx';
import { Icon } from './Icon.tsx';
import { Modal } from './Modal.tsx';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';

function PairingQr({ pairing }: { pairing: CompanionPairing }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setSrc('');
    setError('');
    void companionQrDataUrl(pairing).then(
      (url) => { if (!cancelled) setSrc(url); },
      (reason) => { if (!cancelled) setError(errorMessage(reason)); },
    );
    return () => { cancelled = true; };
  }, [pairing.host, pairing.port, pairing.code]);

  if (error) return <p role="alert" className="text-[11px] text-destructive">{error}</p>;
  if (!src) return <div className="size-[220px] animate-pulse rounded-lg bg-muted" aria-label="Rendering QR code" />;
  return (
    <img
      data-testid="companion-qr"
      src={src}
      width={220}
      height={220}
      alt="Companion pairing QR code"
      className="size-[220px] shrink-0 rounded-lg bg-white p-1"
    />
  );
}

/** Preferences → Companion: opt-in LAN server, pairing QR, and paired devices. */
export function CompanionPreferences({ active }: { active: boolean }) {
  const { status, devices, port, loading, setEnabled, regenerate, revoke } = useCompanion(active);
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [connectOpen, setConnectOpen] = useState(false);
  const enabled = status?.enabled ?? false;
  const listening = status?.listening ?? false;
  const pairing = status?.pairing;

  // Keep the pairing dialog honest if the listener stops (disable, port error, app reset).
  useEffect(() => {
    if (!enabled || !listening) setConnectOpen(false);
  }, [enabled, listening]);

  const openConnect = () => {
    setError('');
    setConnectOpen(true);
  };

  const toggle = async (next: boolean) => {
    setBusy(true);
    setError('');
    try { await setEnabled(next); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  const regenerateCode = async () => {
    setBusy(true);
    setError('');
    try { await regenerate(); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  const revokeDevice = async (device: CompanionDeviceSummary) => {
    const confirmed = await confirm({
      title: `Revoke ${device.label}?`,
      description: 'The device loses access immediately and must scan a new QR code to pair again.',
      confirmLabel: 'Revoke device',
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    setError('');
    try { await revoke(device.id); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };

  return (
    <>
      <ScrollArea className="companion-preferences min-h-0 flex-1">
        <div className="mx-auto w-full max-w-150 space-y-4 p-5">
          <header>
            <h2 className="text-sm font-semibold">Companion app</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Connect the Orc companion app on your phone or tablet to follow runs, start workflows, and answer approvals over your
              local network.
            </p>
          </header>
          <div className="rounded-lg border bg-card/40 p-4" data-testid="companion-section">
            {loading ? (
              <p className="text-[11px] text-muted-foreground">Loading companion settings…</p>
            ) : (
              <>
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="companion-enabled"
                    data-testid="companion-enabled"
                    checked={enabled}
                    disabled={busy}
                    onCheckedChange={(value) => void toggle(value === true)}
                  />
                  <label htmlFor="companion-enabled" className="text-xs font-medium leading-snug">
                    Allow companion apps on the LAN
                  </label>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                  Exposes workflows, run data (including node outputs and ask answers), and approvals to devices on your
                  local network over unencrypted HTTP. Use only on trusted Wi-Fi. Disabling stops the server and clears the
                  pairing code, but does not unpair existing devices — revoke them individually below.
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground" data-testid="companion-port">
                  Port {port ?? status?.port ?? '—'} · applies after restart
                </p>

                {enabled && listening && (
                  <div className="mt-3 flex items-center gap-2 rounded-md border bg-background/60 p-2.5" data-testid="companion-live">
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-medium">Connect a device</p>
                      <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                        Show the pairing QR code and scan it with the Orc companion app on the same Wi-Fi.
                      </p>
                    </div>
                    <Button variant="outline" size="xs" className="shrink-0" data-testid="companion-connect" disabled={busy} onClick={openConnect}>
                      Connect device
                    </Button>
                  </div>
                )}
                {enabled && !listening && (
                  <p className="mt-2 text-[11px] text-warning" data-testid="companion-not-listening">
                    The companion server is not running. Port {port ?? status?.port} may be in use by another app; free the
                    port and restart Orc, or turn companion mode off and on again.
                  </p>
                )}

                {error && !connectOpen && <p role="alert" className="mt-2 text-[11px] text-destructive">{error}</p>}

                <div className="mt-3 border-t pt-2.5">
                  <p className="text-[11px] font-medium">Paired devices</p>
                  {!devices.length ? (
                    <p className="mt-1 text-[11px] text-muted-foreground" data-testid="companion-no-devices">No paired devices yet.</p>
                  ) : (
                    <div className="mt-1.5 space-y-1.5">
                      {devices.map((device) => (
                        <div key={device.id} className="flex items-center gap-2 rounded-md border bg-background/40 px-2 py-1.5" data-testid="companion-device">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[11px] font-medium">{device.label}</p>
                            <p className="truncate text-[10px] text-muted-foreground">Last seen {formatCompanionTimestamp(device.lastSeenAt)}</p>
                          </div>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="text-destructive hover:text-destructive"
                            disabled={busy}
                            aria-label={`Revoke ${device.label}`}
                            onClick={() => void revokeDevice(device)}
                          >
                            <Icon name="trash-2" size={12} /> Revoke
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </ScrollArea>
      {connectOpen && (
        <Modal
          title="Connect a device"
          description="Scan this code with the Orc companion app on the same trusted Wi-Fi."
          onClose={() => setConnectOpen(false)}
          dataTestId="companion-dialog"
          footer={(
            <>
              <Button variant="outline" size="sm" data-testid="companion-regenerate" disabled={busy} onClick={() => void regenerateCode()}>
                <Icon name="refresh-cw" size={12} /> Regenerate code
              </Button>
              <span className="flex-1" />
              <Button variant="outline" size="sm" onClick={() => setConnectOpen(false)}>Close</Button>
            </>
          )}
        >
          {pairing ? (
            <div className="flex flex-col items-center gap-3 text-center" data-testid="companion-pairing">
              <PairingQr pairing={pairing} />
              <div className="min-w-0 max-w-full">
                <p className="text-xs font-medium">Scan to pair</p>
                <p className="mt-1 break-all font-mono text-xs text-muted-foreground" data-testid="companion-address">
                  {pairing.host}:{pairing.port}
                </p>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  Scan with the Orc companion app on the same Wi-Fi. The code expires in 10 minutes and works once.
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-muted-foreground" data-testid="companion-no-pairing">
              {status?.host
                ? 'No active pairing code. Regenerate a code to pair another device.'
                : 'No LAN IPv4 address found. Connect this computer to Wi-Fi or a LAN, then regenerate a code.'}
            </p>
          )}
          {error && <p role="alert" className="mt-3 text-xs text-destructive">{error}</p>}
        </Modal>
      )}
    </>
  );
}
