import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectSummary } from '../contract';
import { isUnauthorizedError, userMessageForError, type CompanionApi } from '../lib/api';
import { createRequestGate } from '../lib/polling';

export interface ProjectsState {
  projects: ProjectSummary[];
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useProjects(api: CompanionApi | null, onUnauthorized: () => void): ProjectsState {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const gateRef = useRef(createRequestGate());
  useEffect(() => () => { mountedRef.current = false; }, []);

  const load = useCallback(async (manual = false) => {
    if (!api) return;
    const token = gateRef.current.next();
    if (manual) setRefreshing(true);
    try {
      const response = await api.projects();
      if (!mountedRef.current || !gateRef.current.isCurrent(token)) return;
      setProjects(response.projects);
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

  useEffect(() => {
    gateRef.current.invalidate();
    setLoading(true);
    setProjects([]);
    setError(null);
    void load();
  }, [load]);

  const refresh = useCallback(() => load(true), [load]);
  return { projects, loading, refreshing, error, refresh };
}
