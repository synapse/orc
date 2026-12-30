import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import * as BackgroundTask from 'expo-background-task';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import { AppState, Platform } from 'react-native';
import { usePolling } from './hooks/usePolling';
import { createCompanionApi, isUnauthorizedError, userMessageForError } from './lib/api';
import { createNotificationDeliveryCoordinator } from './lib/notification-delivery';
import {
  NOTIFICATIONS_LEASE_KEY,
  NOTIFICATIONS_PREFERENCE_KEY,
  NOTIFICATIONS_STATE_KEY,
  NOTIFICATION_CHANNEL_ID,
  createNotificationStateWriter,
  hasNotificationPermission,
  isExpectedBackgroundError,
  parseNotificationSettings,
  serializeNotificationSettings,
  type LocalNotification,
} from './lib/notifications';
import { RECENT_RUNS_POLL_MS } from './lib/polling';
import { SESSION_STORAGE_KEY, parseStoredSession } from './lib/session';
import { useSession } from './session';
import { SECURE_STORE_OPTIONS } from './storage';

/** Registered with expo-background-task; the OS decides when this actually runs. */
export const NOTIFICATION_TASK_NAME = 'orc-companion-run-alerts';
const BACKGROUND_MINIMUM_INTERVAL_MINUTES = 15;

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

let channelReady: Promise<void> | null = null;

/** Android 8+ requires a channel before a local notification can be posted reliably. */
async function ensureAndroidChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  if (!channelReady) {
    channelReady = Notifications.setNotificationChannelAsync(NOTIFICATION_CHANNEL_ID, {
      name: 'Run alerts',
      description: 'Approvals waiting and runs that finish while you are away from Orc.',
      importance: Notifications.AndroidImportance.HIGH,
      sound: 'default',
      vibrationPattern: [0, 250, 250, 250],
      enableVibrate: true,
      showBadge: true,
    })
      .then(() => undefined)
      .catch((error: unknown) => {
        channelReady = null;
        throw error;
      });
  }
  await channelReady;
}

async function presentLocalNotification(notification: LocalNotification): Promise<void> {
  await ensureAndroidChannel();
  await Notifications.scheduleNotificationAsync({
    content: {
      title: notification.title,
      body: notification.body,
      sound: 'default',
      data: {
        key: notification.key,
        runId: notification.runId,
        ...(notification.nodeId ? { nodeId: notification.nodeId } : {}),
      },
    },
    trigger: Platform.OS === 'android' ? { channelId: NOTIFICATION_CHANNEL_ID } : null,
  });
}

const alertStateWriter = createNotificationStateWriter({
  read: () => SecureStore.getItemAsync(NOTIFICATIONS_STATE_KEY, SECURE_STORE_OPTIONS),
  write: (raw) => SecureStore.setItemAsync(NOTIFICATIONS_STATE_KEY, raw, SECURE_STORE_OPTIONS),
  remove: () => SecureStore.deleteItemAsync(NOTIFICATIONS_STATE_KEY, SECURE_STORE_OPTIONS),
});

const notificationLeaseStore = {
  read: () => SecureStore.getItemAsync(NOTIFICATIONS_LEASE_KEY, SECURE_STORE_OPTIONS),
  write: (raw: string) => SecureStore.setItemAsync(NOTIFICATIONS_LEASE_KEY, raw, SECURE_STORE_OPTIONS),
  remove: () => SecureStore.deleteItemAsync(NOTIFICATIONS_LEASE_KEY, SECURE_STORE_OPTIONS),
};

const deliveryCoordinator = createNotificationDeliveryCoordinator({
  writer: alertStateWriter,
  lease: notificationLeaseStore,
  getPermission: () => Notifications.getPermissionsAsync(),
  present: presentLocalNotification,
});

/** Invalidate in-flight deliveries, clear the checkpoint, and release any claim. */
async function clearStoredAlertState(): Promise<void> {
  const cleared = alertStateWriter.clear();
  await Promise.all([
    cleared,
    notificationLeaseStore.remove().catch(() => {}),
  ]);
}

/**
 * Background refresh: poll the paired desktop over the LAN and post local alerts for newly
 * waiting approvals and runs that finished since the last snapshot. No hosted service is involved.
 * Defined at module scope so the task exists when the OS launches the app headlessly.
 */
TaskManager.defineTask(NOTIFICATION_TASK_NAME, async () => {
  try {
    const settings = parseNotificationSettings(
      await SecureStore.getItemAsync(NOTIFICATIONS_PREFERENCE_KEY, SECURE_STORE_OPTIONS),
    );
    if (!settings.enabled) return BackgroundTask.BackgroundTaskResult.Success;
    const session = parseStoredSession(
      await SecureStore.getItemAsync(SESSION_STORAGE_KEY, SECURE_STORE_OPTIONS),
    );
    if (!session) return BackgroundTask.BackgroundTaskResult.Success;

    const api = createCompanionApi({ baseUrl: session.baseUrl, token: session.sessionToken });
    await deliveryCoordinator.run({
      api,
      isCurrent: async () => {
        const currentSettings = parseNotificationSettings(
          await SecureStore.getItemAsync(NOTIFICATIONS_PREFERENCE_KEY, SECURE_STORE_OPTIONS),
        );
        if (!currentSettings.enabled) return false;
        const currentSession = parseStoredSession(
          await SecureStore.getItemAsync(SESSION_STORAGE_KEY, SECURE_STORE_OPTIONS),
        );
        return !!currentSession
          && currentSession.baseUrl === session.baseUrl
          && currentSession.sessionToken === session.sessionToken;
      },
    });
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch (error) {
    return isExpectedBackgroundError(error)
      ? BackgroundTask.BackgroundTaskResult.Success
      : BackgroundTask.BackgroundTaskResult.Failed;
  }
});

async function ensureNotificationPermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (hasNotificationPermission(current)) return true;
  if (current.canAskAgain === false) return false;
  const requested = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: true, allowSound: true },
  });
  return hasNotificationPermission(requested);
}

/** Best-effort: iOS simulators and restricted devices skip or reject background registration. */
async function syncBackgroundRegistration(enabled: boolean): Promise<void> {
  try {
    if (enabled) {
      const status = await BackgroundTask.getStatusAsync();
      if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;
      await BackgroundTask.registerTaskAsync(NOTIFICATION_TASK_NAME, {
        minimumInterval: BACKGROUND_MINIMUM_INTERVAL_MINUTES,
      });
    } else if (await TaskManager.isTaskRegisteredAsync(NOTIFICATION_TASK_NAME)) {
      await BackgroundTask.unregisterTaskAsync(NOTIFICATION_TASK_NAME);
    }
  } catch {
    // Foreground alerts still work when the OS refuses background scheduling.
  }
}

interface NotificationsContextValue {
  loaded: boolean;
  enabled: boolean;
  busy: boolean;
  permissionDenied: boolean;
  error: string | null;
  setNotificationsEnabled: (next: boolean) => Promise<void>;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { api, session, requireReauth } = useSession();
  const [loaded, setLoaded] = useState(false);
  const [enabled, setEnabledState] = useState(false);
  const [busy, setBusy] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const enabledRef = useRef(false);
  const busyRef = useRef(false);
  const pollingRef = useRef(false);
  const currentApiRef = useRef(api);
  currentApiRef.current = api;
  const sessionIdentity = session ? `${session.baseUrl}\u0000${session.sessionToken}` : null;

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const raw = await SecureStore.getItemAsync(NOTIFICATIONS_PREFERENCE_KEY, SECURE_STORE_OPTIONS);
        const settings = parseNotificationSettings(raw);
        if (cancelled) return;
        enabledRef.current = settings.enabled;
        setEnabledState(settings.enabled);
        if (settings.enabled) {
          let permitted = false;
          try {
            permitted = hasNotificationPermission(await Notifications.getPermissionsAsync());
          } catch {
            permitted = false;
          }
          if (cancelled) return;
          setPermissionDenied(!permitted);
          void syncBackgroundRegistration(true);
        }
      } catch {
        if (!cancelled) setEnabledState(false);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Re-check the OS permission whenever the app returns to the foreground.
  useEffect(() => {
    if (!loaded || !enabled) return;
    let cancelled = false;
    const checkPermission = async () => {
      try {
        const permitted = hasNotificationPermission(await Notifications.getPermissionsAsync());
        if (!cancelled) setPermissionDenied(!permitted);
      } catch {
        // Keep the current warning state if the OS query is unavailable.
      }
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkPermission();
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [loaded, enabled]);

  // A different desktop/session (or forgetting the old one) invalidates the stored alert diff.
  const previousSessionRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const previous = previousSessionRef.current;
    previousSessionRef.current = sessionIdentity;
    if (previous === undefined || previous === null) return;
    if (previous !== sessionIdentity) {
      void clearStoredAlertState().catch(() => {});
    }
  }, [sessionIdentity]);

  const pollForeground = useCallback(async () => {
    if (!api || !enabledRef.current || pollingRef.current) return;
    pollingRef.current = true;
    try {
      const outcome = await deliveryCoordinator.run({
        api,
        isCurrent: () => enabledRef.current && currentApiRef.current === api,
        onPermissionDenied: () => setPermissionDenied(true),
      });
      if (outcome === 'delivered' && currentApiRef.current === api) setPermissionDenied(false);
    } catch (caught) {
      if (currentApiRef.current === api && isUnauthorizedError(caught)) requireReauth();
    } finally {
      pollingRef.current = false;
    }
  }, [api, requireReauth]);

  usePolling(pollForeground, RECENT_RUNS_POLL_MS, loaded && enabled && !!api && !permissionDenied);

  const setNotificationsEnabled = useCallback(async (next: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      if (next) {
        const permitted = await ensureNotificationPermission();
        if (!permitted) {
          setPermissionDenied(true);
          enabledRef.current = false;
          setEnabledState(false);
          return;
        }
        setPermissionDenied(false);
        await ensureAndroidChannel();
      }
      await SecureStore.setItemAsync(
        NOTIFICATIONS_PREFERENCE_KEY,
        serializeNotificationSettings({ enabled: next }),
        SECURE_STORE_OPTIONS,
      );
      if (next) {
        enabledRef.current = true;
        setEnabledState(true);
      } else {
        enabledRef.current = false;
        setEnabledState(false);
        setPermissionDenied(false);
        await clearStoredAlertState().catch(() => {});
      }
      await syncBackgroundRegistration(next);
    } catch (caught) {
      setError(userMessageForError(caught));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const value = useMemo<NotificationsContextValue>(() => ({
    loaded,
    enabled,
    busy,
    permissionDenied,
    error,
    setNotificationsEnabled,
  }), [loaded, enabled, busy, permissionDenied, error, setNotificationsEnabled]);

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications(): NotificationsContextValue {
  const context = useContext(NotificationsContext);
  if (!context) throw new Error('useNotifications must be used inside NotificationsProvider');
  return context;
}
