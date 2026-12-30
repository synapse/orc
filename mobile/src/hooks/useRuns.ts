import { useCallback, useEffect, useRef, useState } from 'react';
import type { RunSummary } from '../contract';
import { isUnauthorizedError, userMessageForError, type CompanionApi } from '../lib/api';
import {
  ACTIVE_RUNS_POLL_MS,
  RECENT_RUNS_POLL_MS,
  approvalBanners,
  createRequestGate,
  recentRuns,
  type ApprovalBanner,
} from '../lib/polling';
import { usePolling } from './usePolling';

interface RunsState {
  runs: RunSummary[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  /** Wall-clock time of the last successful poll, used for the connection banner. */
  lastUpdatedAt: number | null;
  refresh: () => Promise<void>;
}

export function useActiveRuns(api: CompanionApi | null, onUnauthorized: () => void): RunsState & { banners: ApprovalBanner[] } {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const mountedRef = useRef(true);
  const gateRef = useRef(createRequestGate());
  useEffect(() => () => { mountedRef.current = false; }, []);

  const load = useCallback(async (manual = false) => {
    if (!api) return;
    const token = gateRef.current.next();
    if (manual) setRefreshing(true);
    try {
      const response = await api.runs({ status: 'active', limit: 200 });
      if (!mountedRef.current || !gateRef.current.isCurrent(token)) return;
      setRuns(response.runs);
      setLastUpdatedAt(Date.now());
      setError(null);
    } catch (caught) {
      if (!mountedRef.current || !gateRef.current.isCurrent(token)) return;
      if (isUnauthorizedError(caught)) onUnauthorized();
      setError(userMessageForError(caught));
    } finally {
      if (mountedRef.current && gateRef.current.isCurrent(token)) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [api, onUnauthorized]);

  usePolling(() => load(), ACTIVE_RUNS_POLL_MS, !!api);

  useEffect(() => {
    gateRef.current.invalidate();
    setLoading(true);
    setRuns([]);
    setError(null);
    setLastUpdatedAt(null);
  }, [api]);

  const refresh = useCallback(() => load(true), [load]);
  const banners = approvalBanners(runs);
  return { runs, banners, loading, refreshing, error, lastUpdatedAt, refresh };
}

export function useRecentRuns(api: CompanionApi | null, onUnauthorized: () => void): RunsState {
  const [allRuns, setAllRuns] = useState<RunSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const mountedRef = useRef(true);
  const gateRef = useRef(createRequestGate());
  useEffect(() => () => { mountedRef.current = false; }, []);

  const load = useCallback(async (manual = false) => {
    if (!api) return;
    const token = gateRef.current.next();
    if (manual) setRefreshing(true);
    try {
      const response = await api.runs({ status: 'all', limit: 200 });
      if (!mountedRef.current || !gateRef.current.isCurrent(token)) return;
      setAllRuns(response.runs);
      setLastUpdatedAt(Date.now());
      setError(null);
    } catch (caught) {
      if (!mountedRef.current || !gateRef.current.isCurrent(token)) return;
      if (isUnauthorizedError(caught)) onUnauthorized();
      setError(userMessageForError(caught));
    } finally {
      if (mountedRef.current && gateRef.current.isCurrent(token)) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [api, onUnauthorized]);

  usePolling(() => load(), RECENT_RUNS_POLL_MS, !!api);

  useEffect(() => {
    gateRef.current.invalidate();
    setLoading(true);
    setAllRuns([]);
    setError(null);
    setLastUpdatedAt(null);
  }, [api]);

  const refresh = useCallback(() => load(true), [load]);
  return { runs: recentRuns(allRuns), loading, refreshing, error, lastUpdatedAt, refresh };
}
