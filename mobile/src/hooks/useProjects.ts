import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectSummary } from '../contract';
import { isUnauthorizedError, userMessageForError, type CompanionApi } from '../lib/api';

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
  useEffect(() => () => { mountedRef.current = false; }, []);

  const load = useCallback(async (manual = false) => {
    if (!api) return;
    if (manual) setRefreshing(true);
    try {
      const response = await api.projects();
      if (!mountedRef.current) return;
      setProjects(response.projects);
      setError(null);
    } catch (caught) {
      if (!mountedRef.current) return;
      if (isUnauthorizedError(caught)) onUnauthorized();
      setError(userMessageForError(caught));
    } finally {
      if (mountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [api, onUnauthorized]);

  useEffect(() => {
    setLoading(true);
    setProjects([]);
    setError(null);
    void load();
  }, [load]);

  const refresh = useCallback(() => load(true), [load]);
  return { projects, loading, refreshing, error, refresh };
}
