import { useCallback, useEffect, useRef, useState } from 'react';
import type { CompanionDeviceSummary, CompanionStatus } from '../../core/companion-contract.ts';
import { orc } from '../api.ts';
import { settleCompanionRefresh } from '../utils/companion.ts';

/** Companion settings state: server status/pairing QR, paired devices, and the write actions. */
export function useCompanion(active: boolean) {
  const [status, setStatus] = useState<CompanionStatus | null>(null);
  const [devices, setDevices] = useState<CompanionDeviceSummary[]>([]);
  const [port, setPort] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const pollingRef = useRef(false);

  const refresh = useCallback(async () => {
    const snapshot = await settleCompanionRefresh({
      status: () => orc.companionStatus(),
      devices: () => orc.listCompanionDevices(),
      preferences: () => orc.getUpdatePreferences(),
    });
    if (snapshot.status !== undefined) setStatus(snapshot.status);
    if (snapshot.devices !== undefined) setDevices(snapshot.devices);
    if (snapshot.port !== undefined) setPort(snapshot.port);
    if (snapshot.error !== undefined) throw snapshot.error;
    return snapshot.status;
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const poll = () => {
      if (pollingRef.current) return;
      pollingRef.current = true;
      void refresh().catch(() => {}).finally(() => {
        pollingRef.current = false;
        if (!cancelled) setLoading(false);
      });
    };
    poll();
    // Keep paired devices' last-seen and an expired pairing QR fresh while the Companion tab is selected.
    const timer = setInterval(poll, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, refresh]);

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
