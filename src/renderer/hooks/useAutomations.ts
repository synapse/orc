import { useCallback, useEffect, useState } from 'react';
import type { Automation } from '../../core/schedule.ts';
import { orc } from '../api.ts';

/** The host-wide automation list plus the write actions every automation surface shares. */
export function useAutomations() {
  const [automations, setAutomations] = useState<Automation[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    const next = await orc.listAutomations();
    setAutomations(next);
    return next;
  }, []);

  useEffect(() => {
    void refresh().catch(() => {}).finally(() => setLoading(false));
  }, [refresh]);

  // A scheduled run updates its automation's last result only when it finishes; refresh then.
  useEffect(() => orc.onRunUpdate((run) => {
    if (run.status !== 'running') void refresh().catch(() => {});
  }), [refresh]);

  const save = useCallback(async (draft: unknown) => {
    const saved = await orc.saveAutomation(draft);
    await refresh();
    return saved;
  }, [refresh]);

  const remove = useCallback(async (id: string) => {
    await orc.deleteAutomation(id);
    await refresh();
  }, [refresh]);

  const runNow = useCallback(async (id: string) => {
    const runId = await orc.runAutomation(id);
    await refresh();
    return runId;
  }, [refresh]);

  return { automations, loading, refresh, save, remove, runNow };
}
