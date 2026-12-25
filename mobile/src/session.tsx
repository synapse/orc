import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as SecureStore from 'expo-secure-store';
import { createCompanionApi, type CompanionApi } from './lib/api';
import { SESSION_STORAGE_KEY, parseStoredSession, serializeStoredSession, type StoredSession } from './lib/session';

const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const REAUTH_MESSAGE =
  'Your session expired or this device was revoked. Scan the QR code in Orc on your desktop to pair again.';

interface SessionContextValue {
  loading: boolean;
  session: StoredSession | null;
  api: CompanionApi | null;
  reauthMessage: string | null;
  saveSession: (session: StoredSession) => Promise<void>;
  clearLocalSession: () => Promise<void>;
  requireReauth: () => void;
  clearReauthMessage: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<StoredSession | null>(null);
  const [reauthMessage, setReauthMessage] = useState<string | null>(null);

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
    await SecureStore.setItemAsync(SESSION_STORAGE_KEY, serializeStoredSession(next), SECURE_STORE_OPTIONS);
    setSession(next);
    setReauthMessage(null);
  }, []);

  const clearLocalSession = useCallback(async () => {
    try {
      await SecureStore.deleteItemAsync(SESSION_STORAGE_KEY, SECURE_STORE_OPTIONS);
    } finally {
      setSession(null);
    }
  }, []);

  const requireReauth = useCallback(() => {
    setReauthMessage(REAUTH_MESSAGE);
    setSession(null);
    void SecureStore.deleteItemAsync(SESSION_STORAGE_KEY, SECURE_STORE_OPTIONS).catch(() => {});
  }, []);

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
