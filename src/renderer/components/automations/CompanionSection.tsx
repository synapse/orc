import { useEffect, useState } from 'react';
import type { CompanionDeviceSummary, CompanionPairing, CompanionStatus } from '../../../core/companion-contract.ts';
import { companionQrDataUrl, formatCompanionTimestamp } from '../../utils/companion.ts';
import { errorMessage } from '../../utils/errors.ts';
import { useConfirm } from '../ConfirmProvider.tsx';
import { Icon } from '../Icon.tsx';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';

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

/** Host-wide Companion settings: opt-in LAN server, pairing QR, and paired devices. */
export function CompanionSection({ status, devices, port, loading, setEnabled, regenerate, revoke }: {
  status: CompanionStatus | null;
  devices: CompanionDeviceSummary[];
  port: number | null;
  loading: boolean;
  setEnabled: (enabled: boolean) => Promise<CompanionStatus>;
  regenerate: () => Promise<CompanionStatus>;
  revoke: (id: string) => Promise<void>;
}) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const enabled = status?.enabled ?? false;
  const listening = status?.listening ?? false;
  const pairing = status?.pairing;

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
      <div className="library-section-title mb-2 flex items-center justify-between border-t px-1 pt-4 text-[10px] font-semibold tracking-[0.09em] text-muted-foreground">
        <span>COMPANION</span>
        <span className="tabular-nums">{devices.length}</span>
      </div>
      <div className="rounded-lg border bg-card/40 p-2.5" data-testid="companion-section">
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
              <div className="mt-3 rounded-md border bg-background/60 p-2.5" data-testid="companion-live">
                {pairing ? (
                  <div className="flex items-start gap-3">
                    <PairingQr pairing={pairing} />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-medium">Scan to pair</p>
                      <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground" data-testid="companion-address">
                        {pairing.host}:{pairing.port}
                      </p>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                        Scan with the Orc companion app on the same Wi-Fi. The code expires in 10 minutes and works once.
                      </p>
                      <Button variant="outline" size="xs" className="mt-2" data-testid="companion-regenerate" disabled={busy} onClick={() => void regenerateCode()}>
                        <Icon name="refresh-cw" size={12} /> Regenerate code
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <p className="text-[11px] text-muted-foreground" data-testid="companion-no-pairing">
                      {status?.host
                        ? 'No active pairing code. Regenerate a code to pair another device.'
                        : 'No LAN IPv4 address found. Connect this computer to Wi-Fi or a LAN, then regenerate a code.'}
                    </p>
                    <Button variant="outline" size="xs" className="mt-2" data-testid="companion-regenerate" disabled={busy} onClick={() => void regenerateCode()}>
                      <Icon name="refresh-cw" size={12} /> Regenerate code
                    </Button>
                  </div>
                )}
              </div>
            )}
            {enabled && !listening && (
              <p className="mt-2 text-[11px] text-warning" data-testid="companion-not-listening">
                The companion server is not running. Port {port ?? status?.port} may be in use by another app; free the
                port and restart Orc, or turn companion mode off and on again.
              </p>
            )}

            {error && <p role="alert" className="mt-2 text-[11px] text-destructive">{error}</p>}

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
    </>
  );
}
