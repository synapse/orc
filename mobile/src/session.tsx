import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import { createCompanionApi, type CompanionApi } from './lib/api';
import { SESSION_STORAGE_KEY, parseStoredSession, serializeStoredSession, type StoredSession } from './lib/session';
import { createSessionMutationQueue } from './lib/session-queue';
import { SECURE_STORE_OPTIONS } from './storage';

export const REAUTH_MESSAGE =
  'Your session expired or this device was revoked. Scan the QR code in Orc on your desktop to pair again.';

interface SessionContextValue {
  loading: boolean;
  session: StoredSession | null;
  api: CompanionApi | null;
  reauthMessage: string | null;
  saveSession: (session: StoredSession) => Promise<void>;
  clearLocalSession: () => Promise<void>;
  requireReauth: () => Promise<void>;
  clearReauthMessage: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<StoredSession | null>(null);
  const [reauthMessage, setReauthMessage] = useState<string | null>(null);
  const mutationsRef = useRef<ReturnType<typeof createSessionMutationQueue> | null>(null);
  if (!mutationsRef.current) {
    mutationsRef.current = createSessionMutationQueue({
      write: async (value) => {
        await SecureStore.setItemAsync(SESSION_STORAGE_KEY, value, SECURE_STORE_OPTIONS);
      },
      remove: async () => {
        await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY, SECURE_STORE_OPTIONS);
      },
    });
  }
  const mutations = mutationsRef.current;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = await SecureStore.getItemAsync(SESSION_STORAGE_KEY, SECURE_STORE_OPTIONS);
        const parsed = parseStoredSession(raw);
        if (!cancelled) setSession(parsed);
      } catch {
        if (!cancelled) setSession(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const saveSession = useCallback(async (next: StoredSession) => {
    await mutations.write(serializeStoredSession(next), () => {
      setSession(next);
      setReauthMessage(null);
    });
  }, [mutations]);

  const clearLocalSession = useCallback(async () => {
    await mutations.remove(() => {
      setSession(null);
      setReauthMessage(null);
    });
  }, [mutations]);

  const requireReauth = useCallback(async () => {
    setReauthMessage(REAUTH_MESSAGE);
    setSession(null);
    try {
      await mutations.removeIfCurrent();
    } catch {
      // The in-memory session is already cleared; a storage failure should not keep the app signed in.
    }
  }, [mutations]);

  const clearReauthMessage = useCallback(() => setReauthMessage(null), []);

  const api = useMemo(
    () => (session ? createCompanionApi({ baseUrl: session.baseUrl, token: session.sessionToken }) : null),
    [session],
  );

  const value = useMemo<SessionContextValue>(() => ({
    loading,
    session,
    api,
    reauthMessage,
    saveSession,
    clearLocalSession,
    requireReauth,
    clearReauthMessage,
  }), [loading, session, api, reauthMessage, saveSession, clearLocalSession, requireReauth, clearReauthMessage]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside SessionProvider');
  return context;
}
