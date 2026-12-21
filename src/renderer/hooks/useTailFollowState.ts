import { useCallback, useEffect, useState } from 'react';
import {
  setViewState,
  stateFor,
  viewKey,
  type FollowState,
  type TranscriptView,
} from '../utils/tail-follow.ts';

/**
 * Per-run, per-view follow state, owned above the conditionally rendered tab children so
 * unmounting a tab preserves its mode and reading anchor. Reset only when the focused
 * run changes; never persisted. Layout measurements stay out of React state.
 */
export function useTailFollowState(runId: string | null) {
  const [states, setStates] = useState<ReadonlyMap<string, FollowState>>(new Map());
  const [runKey, setRunKey] = useState(runId);

  useEffect(() => {
    if (runId !== runKey) {
      setRunKey(runId);
      setStates(new Map());
    }
  }, [runId, runKey]);

  const getState = useCallback((view: TranscriptView): FollowState =>
    stateFor(states, viewKey(runId, view)), [states, runId]);

  const updateState = useCallback((view: TranscriptView, next: FollowState) => {
    setStates((previous) => setViewState(previous, viewKey(runId, view), next));
  }, [runId]);

  return { getState, updateState };
}
