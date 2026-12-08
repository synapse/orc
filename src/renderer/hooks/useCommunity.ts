import { useCallback, useEffect, useRef, useState } from 'react';
import type { CommunityCatalog, CommunityResult } from '../../core/community.ts';
import { orc } from '../api.ts';
import { errorMessage } from '../utils/errors.ts';

export type CommunityStatus = 'loading' | 'ready' | 'error';

export interface CommunityState extends CommunityCatalog {
  status: CommunityStatus;
  stale: boolean;
  fetchedAt: string | null;
  error?: string;
  refresh: () => Promise<void>;
}

/**
 * Loads the validated community catalog from the main process. Hydrates when the tab becomes active
 * (tab open), and re-fetches on refresh. Failure degrades to an error state with empty lists — never a crash.
 */
export function useCommunity({ active }: { active: boolean }): CommunityState {
  const [data, setData] = useState<CommunityCatalog>({ nodes: [], skills: [], workflows: [], skipped: [] });
  const [status, setStatus] = useState<CommunityStatus>('loading');
  const [stale, setStale] = useState(false);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  const mounted = useRef(true);

  const load = useCallback(async (force: boolean) => {
    setStatus('loading');
    try {
      const result: CommunityResult = force ? await orc.refreshCommunity() : await orc.getCommunity();
      if (!mounted.current) return;
      setData({ nodes: result.nodes, skills: result.skills, workflows: result.workflows, skipped: result.skipped });
      setFetchedAt(result.fetchedAt);
      setStale(result.stale);
      setError(result.error);
      const listingIsEmpty = !result.nodes.length && !result.skills.length && !result.workflows.length;
      setStatus(result.error && listingIsEmpty ? 'error' : 'ready');
    } catch (error) {
      if (!mounted.current) return;
      setError(errorMessage(error));
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (active) void load(false);
  }, [active, load]);

  const refresh = useCallback(async () => { await load(true); }, [load]);

  return { ...data, status, stale, fetchedAt, error, refresh };
}
