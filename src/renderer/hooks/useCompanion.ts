import { useCallback, useEffect, useState } from 'react';
import type { CompanionDeviceSummary, CompanionStatus } from '../../core/companion-contract.ts';
import { orc } from '../api.ts';

/** Companion settings state: server status/pairing QR, paired devices, and the write actions. */
export function useCompanion() {
  const [status, setStatus] = useState<CompanionStatus | null>(null);
  const [devices, setDevices] = useState<CompanionDeviceSummary[]>([]);
  const [port, setPort] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const [nextStatus, nextDevices, preferences] = await Promise.all([
      orc.companionStatus(),
      orc.listCompanionDevices(),
      orc.getUpdatePreferences().catch(() => null),
    ]);
    setStatus(nextStatus);
    setDevices(nextDevices);
    if (preferences) setPort(preferences.companion.port);
    return nextStatus;
  }, []);

  useEffect(() => {
    void refresh().catch(() => {}).finally(() => setLoading(false));
    // Keep paired devices' last-seen and an expired pairing QR fresh while the pane stays open.
    const timer = setInterval(() => { void refresh().catch(() => {}); }, 3000);
    return () => clearInterval(timer);
  }, [refresh]);

  const setEnabled = useCallback(async (enabled: boolean) => {
    try { return await orc.setCompanionEnabled(enabled); }
    finally { await refresh().catch(() => {}); }
  }, [refresh]);

  const regenerate = useCallback(async () => {
    try { return await orc.regenerateCompanionCode(); }
    finally { await refresh().catch(() => {}); }
  }, [refresh]);

  const revoke = useCallback(async (id: string) => {
    try { await orc.revokeCompanionDevice(id); }
    finally { await refresh().catch(() => {}); }
  }, [refresh]);

  return { status, devices, port, loading, refresh, setEnabled, regenerate, revoke };
}
