import { z } from 'zod';
import type { RunSummary } from '../contract';
import { CompanionApiError } from './api';
import { runStatusLabel } from './time';

/**
 * Cap on stored run ids so the SecureStore value stays small even on a busy desktop.
 * Matches the API's MAX_RUNS_LIMIT (200): one `/v1/runs` snapshot can never contain more running
 * runs than this, so a running run is not pushed out of the diff state before it can finish.
 */
export const MAX_ALERT_STATE_ENTRIES = 200;

export const NOTIFICATIONS_PREFERENCE_KEY = 'orc.companion.notifications.v1';
export const NOTIFICATIONS_STATE_KEY = 'orc.companion.notifications.state.v1';
export const NOTIFICATIONS_LEASE_KEY = 'orc.companion.notifications.lease.v1';
/** Long enough for a LAN request plus a few local alerts, short enough to recover after a killed task. */
export const NOTIFICATION_LEASE_TTL_MS = 120_000;
/** Android notification channel used for approval and run-finished alerts. */
export const NOTIFICATION_CHANNEL_ID = 'orc-alerts';
/** expo-notifications IosAuthorizationStatus values accepted for local alerts. */
export const IOS_NOTIFICATION_AUTHORIZED = 2;
export const IOS_NOTIFICATION_PROVISIONAL = 3;

export interface NotificationPermissionStatusLike {
  granted: boolean;
  ios?: { status?: number };
}

/**
 * Whether system notification permission allows local alerts. Foreground and background delivery
 * both gate on this so a revoked permission never advances the alert checkpoint.
 */
export function hasNotificationPermission(status: NotificationPermissionStatusLike): boolean {
  if (status.granted) return true;
  const iosStatus = status.ios?.status;
  return iosStatus === IOS_NOTIFICATION_AUTHORIZED || iosStatus === IOS_NOTIFICATION_PROVISIONAL;
}

/**
 * LAN/API failures are expected while the desktop is off or the phone is away from Wi-Fi, and a
 * revoked session is handled by foreground reauth. Background tasks treat them as completed work
 * instead of failures the OS should retry with backoff; local/storage faults still fail.
 */
export function isExpectedBackgroundError(error: unknown): boolean {
  return error instanceof CompanionApiError;
}

export const NotificationLeaseSchema = z.strictObject({
  owner: z.string().min(1),
  expiresAt: z.number().refine(Number.isFinite, 'expected finite timestamp'),
});
export type NotificationLease = z.infer<typeof NotificationLeaseSchema>;

export function parseNotificationLease(raw: string | null | undefined): NotificationLease | null {
  if (!raw) return null;
  try {
    const parsed = NotificationLeaseSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function serializeNotificationLease(lease: NotificationLease): string {
  return JSON.stringify(NotificationLeaseSchema.parse(lease));
}

/**
 * Build the serialized lease to write, or null when another unexpired owner holds it. A caller
 * that owns an expired/malformed lease can take it over. Persisted because foreground and headless
 * background tasks can run in separate JS runtimes.
 */
export function claimNotificationLease(
  raw: string | null | undefined,
  owner: string,
  now: number,
  ttlMs = NOTIFICATION_LEASE_TTL_MS,
): string | null {
  const current = parseNotificationLease(raw);
  if (current && current.owner !== owner && current.expiresAt > now) return null;
  return serializeNotificationLease({ owner, expiresAt: now + ttlMs });
}

/** Extend a lease only while the same owner still holds a live claim. */
export function renewNotificationLease(
  raw: string | null | undefined,
  owner: string,
  now: number,
  ttlMs = NOTIFICATION_LEASE_TTL_MS,
): string | null {
  const current = parseNotificationLease(raw);
  if (!current || current.owner !== owner || current.expiresAt <= now) return null;
  return serializeNotificationLease({ owner, expiresAt: now + ttlMs });
}

/** The owner of an unexpired lease, or null when missing, malformed, or expired. */
export function notificationLeaseOwner(raw: string | null | undefined, now: number): string | null {
  const lease = parseNotificationLease(raw);
  return lease && lease.expiresAt > now ? lease.owner : null;
}

/** Whether a release request should delete the stored lease. */
export function releaseNotificationLease(
  raw: string | null | undefined,
  owner: string,
  now: number,
): boolean {
  return notificationLeaseOwner(raw, now) === owner;
}

export interface NotificationStateStorePort {
  read: () => Promise<string | null>;
  write: (raw: string) => Promise<void>;
  remove: () => Promise<void>;
}

export interface NotificationStateWriter {
  /** Monotonic in-memory epoch; clear() invalidates earlier delivery writes immediately. */
  generation: () => number;
  read: () => Promise<string | null>;
  /** Serialized write; false when a newer clear/disable epoch invalidated this generation. */
  write: (raw: string, generation?: number) => Promise<boolean>;
  clear: () => Promise<void>;
}

/**
 * Serialize alert-state reads/writes/clears in one JS runtime. clear() bumps the epoch before its
 * queued delete, so a delivery that started earlier cannot write a checkpoint after (or even just
 * before) the clear and resurrect stale state.
 */
export function createNotificationStateWriter(port: NotificationStateStorePort): NotificationStateWriter {
  let latest = 0;
  let tail: Promise<void> = Promise.resolve();
  const enqueue = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = tail.then(operation, operation);
    tail = next.then(() => undefined, () => undefined);
    return next;
  };

  return {
    generation: () => latest,
    read: () => enqueue(() => port.read()),
    write(raw, generation = latest) {
      const requested = generation;
      return enqueue(async () => {
        if (requested !== latest) return false;
        await port.write(raw);
        return true;
      });
    },
    clear() {
      latest += 1;
      return enqueue(() => port.remove());
    },
  };
}

export const NotificationSettingsSchema = z.strictObject({
  enabled: z.boolean().default(false),
});
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;

export function parseNotificationSettings(raw: string | null | undefined): NotificationSettings {
  if (!raw) return { enabled: false };
  try {
    const parsed = NotificationSettingsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : { enabled: false };
  } catch {
    return { enabled: false };
  }
}

export function serializeNotificationSettings(settings: NotificationSettings): string {
  return JSON.stringify(NotificationSettingsSchema.parse(settings));
}

export interface AlertRunState {
  /** Active run id → waiting node ids observed on the last successful poll. */
  waiting: Record<string, string[]>;
  /** Run ids observed as running on the last successful poll. */
  running: string[];
}

export const EMPTY_ALERT_STATE: AlertRunState = { waiting: {}, running: [] };

const AlertRunStateSchema = z.strictObject({
  waiting: z.record(z.string(), z.array(z.string())),
  running: z.array(z.string()),
});

/** Stored state is advisory; a malformed value reseeds silently instead of failing the poll. */
export function parseAlertState(raw: string | null | undefined): AlertRunState | null {
  if (!raw) return null;
  try {
    const parsed = AlertRunStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function serializeAlertState(state: AlertRunState): string {
  return JSON.stringify(AlertRunStateSchema.parse(state));
}

export interface LocalNotification {
  /** Stable dedupe key (`approval:<runId>:<nodeId>` / `finished:<runId>`). */
  key: string;
  kind: 'approval' | 'finished';
  runId: string;
  nodeId?: string;
  title: string;
  body: string;
}

function capState(state: AlertRunState): AlertRunState {
  const running = state.running.slice(0, MAX_ALERT_STATE_ENTRIES);
  const waitingEntries: Array<[string, string[]]> = Object.entries(state.waiting)
    .slice(0, MAX_ALERT_STATE_ENTRIES)
    .map(([runId, nodeIds]) => [runId, [...nodeIds]]);
  return { waiting: Object.fromEntries(waitingEntries), running };
}

export interface NotificationPlan {
  state: AlertRunState;
  notifications: LocalNotification[];
  /**
   * Prefix checkpoints: `checkpoints[i]` is the state to store once `notifications[0..i-1]` have
   * been posted. Persisting after each post keeps a retry from duplicating earlier alerts while
   * still remembering undelivered transitions.
   */
  checkpoints: AlertRunState[];
}

/**
 * State after the first `delivered` notifications have posted. The full current snapshot is kept
 * except for pending transitions: approval nodes still pending delivery are omitted from
 * `waiting`, and finished runs still pending delivery stay in `running` so the retry detects them.
 */
function stateWithPending(state: AlertRunState, pending: LocalNotification[]): AlertRunState {
  if (!pending.length) return state;
  const pendingApprovals = new Set<string>();
  const pendingFinished: string[] = [];
  for (const notification of pending) {
    if (notification.kind === 'approval' && notification.nodeId) {
      pendingApprovals.add(`${notification.runId}\u0000${notification.nodeId}`);
    } else if (notification.kind === 'finished') {
      pendingFinished.push(notification.runId);
    }
  }
  const waiting: Record<string, string[]> = {};
  for (const [runId, nodeIds] of Object.entries(state.waiting)) {
    const remaining = nodeIds.filter((nodeId) => !pendingApprovals.has(`${runId}\u0000${nodeId}`));
    if (remaining.length) waiting[runId] = remaining;
  }
  const running = [...pendingFinished.filter((runId) => !state.running.includes(runId)), ...state.running];
  return capState({ waiting, running });
}

/**
 * Compare one `/v1/runs?status=all` snapshot with the previous state and plan the local
 * notifications for transitions worth interrupting the user for:
 *
 * - a node newly waiting for approval (`waitingNodeIds` gains a node id), and
 * - a run we previously saw running that has now reached a terminal status.
 *
 * The first snapshot (`previous === null`) seeds state without notifications, so enabling the
 * feature or starting the app never replays existing approvals and finished runs.
 */
export function planNotifications(previous: AlertRunState | null, runs: RunSummary[]): NotificationPlan {
  const waiting: Record<string, string[]> = {};
  const running: string[] = [];
  for (const run of runs) {
    if (run.status !== 'running') continue;
    running.push(run.id);
    if (run.waitingNodeIds.length) waiting[run.id] = [...run.waitingNodeIds];
  }
  const state = capState({ waiting, running });
  if (previous === null) return { state, notifications: [], checkpoints: [state] };

  const notifications: LocalNotification[] = [];
  const previousRunning = new Set(previous.running);
  for (const run of runs) {
    if (run.status === 'running') {
      const alreadyWaiting = new Set(previous.waiting[run.id] ?? []);
      for (const nodeId of run.waitingNodeIds) {
        if (alreadyWaiting.has(nodeId)) continue;
        notifications.push({
          key: `approval:${run.id}:${nodeId}`,
          kind: 'approval',
          runId: run.id,
          nodeId,
          title: `Approval needed: ${run.workflowName}`,
          body: `${run.projectName} is waiting for your approval`,
        });
      }
    } else if (previousRunning.has(run.id)) {
      const title = run.status === 'succeeded'
        ? `Run finished: ${run.workflowName}`
        : run.status === 'failed'
          ? `Run failed: ${run.workflowName}`
          : `Run canceled: ${run.workflowName}`;
      const body = run.status === 'failed' && run.error
        ? `${run.projectName} · ${run.error.slice(0, 160)}`
        : `${run.projectName} · ${runStatusLabel(run.status)}`;
      notifications.push({
        key: `finished:${run.id}`,
        kind: 'finished',
        runId: run.id,
        title,
        body,
      });
    }
  }
  const checkpoints = Array.from({ length: notifications.length + 1 }, (_, delivered) =>
    stateWithPending(state, notifications.slice(delivered)),
  );
  return { state, notifications, checkpoints };
}

export function nextNotifications(
  previous: AlertRunState | null,
  runs: RunSummary[],
): { state: AlertRunState; notifications: LocalNotification[] } {
  const { state, notifications } = planNotifications(previous, runs);
  return { state, notifications };
}

export interface NotificationDelivery {
  present: (notification: LocalNotification) => Promise<void>;
  /** Return false to report that the checkpoint could not be persisted (e.g. stale generation). */
  saveRawState: (raw: string) => Promise<void | boolean>;
}

export interface NotificationDeliveryControl {
  /** Whether another notification may be posted; stopping after a post still saves its checkpoint. */
  shouldContinue?: () => boolean | Promise<boolean>;
  /** Whether this delivery's session/lease generation may still persist state. */
  canWrite?: () => boolean | Promise<boolean>;
}

/**
 * Post planned notifications one by one and persist a checkpoint after each successful post.
 * Callers hand the previously stored raw state and runs snapshot; a failed post leaves already
 * posted alerts recorded so the next poll retries only the undelivered notifications.
 *
 * `shouldContinue` only limits posting more alerts: a successful post is checkpointed immediately
 * even when the caller stops afterwards. `canWrite` protects state ownership: when a disable,
 * session change, or lease loss invalidates the delivery, no late checkpoint is written.
 */
export async function deliverNotifications(
  rawPrevious: string | null,
  runs: RunSummary[],
  delivery: NotificationDelivery,
  control: NotificationDeliveryControl = {},
): Promise<{ state: AlertRunState; delivered: number; complete: boolean }> {
  const plan = planNotifications(parseAlertState(rawPrevious), runs);
  const shouldContinue = control.shouldContinue ?? (() => true);
  const canWrite = control.canWrite ?? (() => true);
  let saved = rawPrevious;
  for (let index = 0; index < plan.notifications.length; index++) {
    if (!(await canWrite())) {
      return { state: plan.checkpoints[index], delivered: index, complete: false };
    }
    if (!(await shouldContinue())) {
      return { state: plan.checkpoints[index], delivered: index, complete: false };
    }
    await delivery.present(plan.notifications[index]);
    if (!(await canWrite())) {
      return { state: plan.checkpoints[index + 1], delivered: index + 1, complete: false };
    }
    const serialized = serializeAlertState(plan.checkpoints[index + 1]);
    if (serialized !== saved) {
      const written = await delivery.saveRawState(serialized);
      if (written === false) {
        return { state: plan.checkpoints[index + 1], delivered: index + 1, complete: false };
      }
      saved = serialized;
    }
    if (!(await shouldContinue())) {
      return { state: plan.checkpoints[index + 1], delivered: index + 1, complete: false };
    }
  }
  if (!(await canWrite())) {
    return { state: plan.checkpoints[plan.notifications.length], delivered: plan.notifications.length, complete: false };
  }
  if (!(await shouldContinue())) {
    return { state: plan.checkpoints[plan.notifications.length], delivered: plan.notifications.length, complete: false };
  }
  const finalSerialized = serializeAlertState(plan.state);
  if (finalSerialized !== saved) {
    const written = await delivery.saveRawState(finalSerialized);
    if (written === false) {
      return { state: plan.state, delivered: plan.notifications.length, complete: false };
    }
  }
  return { state: plan.state, delivered: plan.notifications.length, complete: true };
}

/** Whether a list snapshot is needed for notification watching (shared by tests/diagnostics). */
export function hasRunningRuns(runs: RunSummary[]): boolean {
  return runs.some((run) => run.status === 'running');
}

/** Run id carried in a tapped local notification's `data` payload, when present. */
export function notificationRunId(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const runId = (data as Record<string, unknown>).runId;
  return typeof runId === 'string' && runId.length > 0 ? runId : null;
}
