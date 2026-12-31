import type { CompanionApi } from './api';
import {
  NOTIFICATION_LEASE_TTL_MS,
  claimNotificationLease,
  deliverNotifications,
  hasNotificationPermission,
  notificationLeaseOwner,
  parseNotificationLease,
  releaseNotificationLease,
  renewNotificationLease,
  type LocalNotification,
  type NotificationPermissionStatusLike,
  type NotificationStateWriter,
} from './notifications';

/** Wait after writing a lease so an overlapping runtime's write can settle before confirming. */
export const NOTIFICATION_LEASE_SETTLE_MS = 40;

export type NotificationDeliveryOutcome = 'delivered' | 'busy' | 'permission-denied' | 'skipped';

export interface NotificationLeaseStore {
  read: () => Promise<string | null>;
  write: (raw: string) => Promise<void>;
  remove: () => Promise<void>;
}

export interface NotificationDeliveryScope {
  api: CompanionApi;
  isCurrent: () => boolean | Promise<boolean>;
  onPermissionDenied?: () => void;
}

export interface NotificationDeliveryCoordinatorOptions {
  writer: NotificationStateWriter;
  lease: NotificationLeaseStore;
  getPermission: () => Promise<NotificationPermissionStatusLike>;
  present: (notification: LocalNotification) => Promise<void>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  createOwner?: () => string;
  leaseTtlMs?: number;
  leaseSettleMs?: number;
  renewWindowMs?: number;
}

export interface NotificationDeliveryCoordinator {
  run: (scope: NotificationDeliveryScope) => Promise<NotificationDeliveryOutcome>;
}

/**
 * Shared foreground/background notification delivery coordinator. It serializes runs in this JS
 * runtime, claims and renews a persisted lease across runtimes, requires OS permission, and only
 * checkpoints state while the lease, session, and alert-state generation stay current.
 * Semantics are at-least-once: an alert is checkpointed only after a confirmed post, so a runtime
 * that loses its lease mid-delivery leaves the alert for the next owner to post again.
 */
export function createNotificationDeliveryCoordinator(
  options: NotificationDeliveryCoordinatorOptions,
): NotificationDeliveryCoordinator {
  const now = options.now ?? (() => Date.now());
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const createOwner = options.createOwner
    ?? (() => `owner-${now().toString(36)}-${Math.random().toString(36).slice(2)}`);
  const ttlMs = options.leaseTtlMs ?? NOTIFICATION_LEASE_TTL_MS;
  const settleMs = options.leaseSettleMs ?? NOTIFICATION_LEASE_SETTLE_MS;
  const renewWindowMs = options.renewWindowMs ?? Math.floor(ttlMs / 2);
  const { writer, lease } = options;

  let tail: Promise<void> = Promise.resolve();
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work, work);
    tail = next.then(() => undefined, () => undefined);
    return next;
  };

  const acquireLease = async (owner: string): Promise<boolean> => {
    const raw = await lease.read();
    const claimed = claimNotificationLease(raw, owner, now(), ttlMs);
    if (!claimed) return false;
    await lease.write(claimed);
    await wait(settleMs);
    const confirmed = await lease.read();
    return notificationLeaseOwner(confirmed, now()) === owner;
  };

  const ensureLease = async (owner: string): Promise<boolean> => {
    const raw = await lease.read();
    const current = parseNotificationLease(raw);
    const at = now();
    if (!current || current.owner !== owner || current.expiresAt <= at) return false;
    if (current.expiresAt - at > renewWindowMs) return true;
    const renewed = renewNotificationLease(raw, owner, at, ttlMs);
    if (!renewed) return false;
    await lease.write(renewed);
    // Confirm after a settle delay, like acquireLease: a competitor that claimed after our
    // write but before this re-read is detected instead of being silently overwritten.
    // This does not close the read-to-write window: the lease store has no compare-and-swap,
    // so a claim landing between our read above and the write is still overwritten.
    await wait(settleMs);
    const confirmed = parseNotificationLease(await lease.read());
    return confirmed?.owner === owner && confirmed.expiresAt > now();
  };

  const releaseLease = async (owner: string): Promise<void> => {
    try {
      const raw = await lease.read();
      if (releaseNotificationLease(raw, owner, now())) await lease.remove();
    } catch {
      // An expired or unreadable lease is recoverable by the next claim.
    }
  };

  const run = (scope: NotificationDeliveryScope): Promise<NotificationDeliveryOutcome> =>
    serialize(async () => {
      let permissionDenied = false;
      const reportPermissionDenied = () => {
        permissionDenied = true;
        scope.onPermissionDenied?.();
      };

      if (!hasNotificationPermission(await options.getPermission())) {
        reportPermissionDenied();
        return 'permission-denied';
      }
      if (!(await scope.isCurrent())) return 'skipped';

      const owner = createOwner();
      if (!(await acquireLease(owner))) return 'busy';
      try {
        const generation = writer.generation();
        const canWrite = async (): Promise<boolean> => {
          if (!(await scope.isCurrent()) || writer.generation() !== generation) return false;
          return ensureLease(owner);
        };
        const shouldContinue = async (): Promise<boolean> => {
          if (!(await canWrite())) return false;
          if (!hasNotificationPermission(await options.getPermission())) {
            reportPermissionDenied();
            return false;
          }
          return true;
        };

        if (!(await shouldContinue())) return permissionDenied ? 'permission-denied' : 'skipped';
        const rawPrevious = await writer.read();
        if (!(await canWrite())) return 'skipped';
        const response = await scope.api.runs({ status: 'all', limit: 200 });
        if (!(await canWrite())) return 'skipped';
        const result = await deliverNotifications(
          rawPrevious,
          response.runs,
          {
            present: options.present,
            saveRawState: async (raw) => {
              if (!(await canWrite())) return false;
              return writer.write(raw, generation);
            },
          },
          { canWrite, shouldContinue },
        );
        if (permissionDenied) return 'permission-denied';
        return result.complete ? 'delivered' : 'skipped';
      } finally {
        await releaseLease(owner);
      }
    });

  return { run };
}
