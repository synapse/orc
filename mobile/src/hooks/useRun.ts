import { useCallback, useEffect, useRef, useState } from 'react';
import type { RunDetailResponse } from '../contract';
import { isUnauthorizedError, userMessageForError, type CompanionApi } from '../lib/api';
import {
  EMPTY_RUN_TAIL,
  RUN_DETAIL_POLL_MS,
  applyRunDetail,
  createRequestGate,
  nextSinceSeq,
  type RunTailState,
} from '../lib/polling';
import { usePolling } from './usePolling';

export interface RunState {
  detail: RunDetailResponse | null;
  tail: RunTailState;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

/**
 * Poll `GET /v1/runs/:id` with a `sinceSeq` cursor while the app is foregrounded.
 * Merging, gap detection and truncation reloads live in `applyRunDetail` (pure and unit-tested).
 */
export function useRun(api: CompanionApi | null, runId: string | undefined, onUnauthorized: () => void): RunState {
  const [detail, setDetail] = useState<RunDetailResponse | null>(null);
  const [tail, setTail] = useState<RunTailState>(EMPTY_RUN_TAIL);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tailRef = useRef<RunTailState>(EMPTY_RUN_TAIL);
  tailRef.current = tail;
  const activeRunRef = useRef<string | undefined>(undefined);
  const activeApiRef = useRef<CompanionApi | null>(null);
  const mountedRef = useRef(true);
  const gateRef = useRef(createRequestGate());
  useEffect(() => () => { mountedRef.current = false; }, []);

  useEffect(() => {
    activeRunRef.current = runId;
    activeApiRef.current = api;
    gateRef.current.invalidate();
    tailRef.current = EMPTY_RUN_TAIL;
    setTail(EMPTY_RUN_TAIL);
    setDetail(null);
    setError(null);
    setLoading(true);
    setRefreshing(false);
  }, [runId, api]);

  const load = useCallback(async (manual = false) => {
    if (!api || !runId) return;
    if (!mountedRef.current || activeRunRef.current !== runId || activeApiRef.current !== api) return;
    const token = gateRef.current.next();
    if (manual) setRefreshing(true);
    const sinceSeq = tailRef.current.runId === runId ? nextSinceSeq(tailRef.current) : undefined;
    const isCurrent = () => mountedRef.current
      && activeRunRef.current === runId
      && activeApiRef.current === api
      && gateRef.current.isCurrent(token);
    try {
      const response = await api.run(runId, sinceSeq);
      if (!isCurrent()) return;
      const nextTail = applyRunDetail(tailRef.current, response);
      tailRef.current = nextTail;
      setTail(nextTail);
      setDetail(response);
      setError(null);
    } catch (caught) {
      if (!isCurrent()) return;
      if (isUnauthorizedError(caught)) onUnauthorized();
      setError(userMessageForError(caught));
    } finally {
      if (isCurrent()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [api, runId, onUnauthorized]);

  const running = detail === null || detail.run.status === 'running';
  usePolling(() => load(), RUN_DETAIL_POLL_MS, !!api && !!runId && running);

  const refresh = useCallback(() => load(true), [load]);
  return { detail, tail, loading, refreshing, error, refresh };
}
