import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RunSummary } from '../src/contract.ts';
import { CompanionApiError, type CompanionApi } from '../src/lib/api.ts';
import {
  createNotificationDeliveryCoordinator,
  type NotificationLeaseStore,
} from '../src/lib/notification-delivery.ts';
import {
  createNotificationStateWriter,
  nextNotifications,
  parseAlertState,
  parseNotificationLease,
  serializeAlertState,
  serializeNotificationLease,
  type LocalNotification,
  type NotificationPermissionStatusLike,
} from '../src/lib/notifications.ts';

function summary(overrides: Partial<RunSummary> = {}): RunSummary {
  return {
    id: 'run-1',
    workflowId: 'wf-1',
    workflowName: 'Release check',
    projectId: 'proj-1',
    projectName: 'Orc demo',
    status: 'running',
    startedAt: '2026-12-25T12:00:00.000Z',
    waitingNodeIds: [],
    ...overrides,
  };
}

function createState(initial: string | null) {
  let stored = initial;
  const writer = createNotificationStateWriter({
    read: async () => stored,
    write: async (raw) => { stored = raw; },
    remove: async () => { stored = null; },
  });
  return { writer, raw: () => stored };
}

function createLease(initial: string | null = null) {
  let raw = initial;
  const writes: string[] = [];
  const store: NotificationLeaseStore = {
    read: async () => raw,
    write: async (value) => {
      raw = value;
      writes.push(value);
    },
    remove: async () => { raw = null; },
  };
  return { store, raw: () => raw, writes };
}

const seededRunning = () => serializeAlertState(nextNotifications(null, [summary()]).state);

test('delivery coordinator serializes overlapping runs and posts each transition once', async () => {
  const state = createState(seededRunning());
  const lease = createLease();
  const waiting = summary({ waitingNodeIds: ['approval'] });
  let calls = 0;
  let active = 0;
  let maxActive = 0;
  let releaseFirst!: () => void;
  const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const api = {
    runs: async () => {
      calls += 1;
      active += 1;
      maxActive = Math.max(maxActive, active);
      const call = calls;
      try {
        if (call === 1) await gate;
        return { runs: [waiting] };
      } finally {
        active -= 1;
      }
    },
  } as unknown as CompanionApi;
  const presented: LocalNotification[] = [];
  const coordinator = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: lease.store,
    getPermission: async () => ({ granted: true }),
    present: async (notification) => { presented.push(notification); },
    now: () => 1_000,
    wait: async () => {},
    createOwner: () => 'owner-1',
  });
  const scope = { api, isCurrent: () => true };

  const first = coordinator.run(scope);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(calls, 1);
  const second = coordinator.run(scope);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(calls, 1, 'the second run waits behind the first instead of polling concurrently');

  releaseFirst();
  assert.deepEqual(await Promise.all([first, second]), ['delivered', 'delivered']);
  assert.equal(maxActive, 1);
  assert.equal(calls, 2);
  assert.deepEqual(presented.map((item) => item.key), ['approval:run-1:approval']);
  assert.deepEqual(parseAlertState(state.raw())?.waiting, { 'run-1': ['approval'] });
  assert.equal(lease.raw(), null, 'the lease is released after delivery');
});

test('delivery coordinator backs off when another owner holds an unexpired lease', async () => {
  const state = createState(serializeAlertState(nextNotifications(null, []).state));
  const held = serializeNotificationLease({ owner: 'other-runtime', expiresAt: 5_000 });
  const lease = createLease(held);
  let calls = 0;
  let presented = 0;
  const coordinator = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: lease.store,
    getPermission: async () => ({ granted: true }),
    present: async () => { presented += 1; },
    now: () => 1_000,
    wait: async () => {},
    createOwner: () => 'this-runtime',
  });
  const outcome = await coordinator.run({
    api: {
      runs: async () => {
        calls += 1;
        return { runs: [] };
      },
    } as unknown as CompanionApi,
    isCurrent: () => true,
  });
  assert.equal(outcome, 'busy');
  assert.equal(calls, 0);
  assert.equal(presented, 0);
  assert.equal(lease.raw(), held, 'the live lease belongs to the other runtime');
});

test('delivery coordinator pauses without consuming transitions while permission is missing', async () => {
  const seeded = seededRunning();
  const state = createState(seeded);
  const lease = createLease();
  let permitted = false;
  let calls = 0;
  let denials = 0;
  const presented: LocalNotification[] = [];
  const runs = [summary({ waitingNodeIds: ['first', 'second'] })];
  const coordinator = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: lease.store,
    getPermission: async (): Promise<NotificationPermissionStatusLike> => ({ granted: permitted }),
    present: async (notification) => { presented.push(notification); },
    now: () => 1_000,
    wait: async () => {},
    createOwner: () => 'owner-1',
  });
  const scope = {
    api: {
      runs: async () => {
        calls += 1;
        return { runs };
      },
    } as unknown as CompanionApi,
    isCurrent: () => true,
    onPermissionDenied: () => { denials += 1; },
  };

  assert.equal(await coordinator.run(scope), 'permission-denied');
  assert.equal(calls, 0, 'a missing permission never polls or advances the checkpoint');
  assert.equal(denials, 1);
  assert.equal(state.raw(), seeded, 'the stored alert state is untouched while paused');

  permitted = true;
  assert.equal(await coordinator.run(scope), 'delivered');
  assert.equal(denials, 1);
  assert.deepEqual(presented.map((item) => item.nodeId), ['first', 'second']);
  assert.deepEqual(parseAlertState(state.raw())?.waiting, { 'run-1': ['first', 'second'] });
});

test('delivery coordinator handles permission revocation between alerts and resumes later', async () => {
  const state = createState(seededRunning());
  const lease = createLease();
  let permitted = true;
  let denials = 0;
  const presented: LocalNotification[] = [];
  const runs = [summary({ waitingNodeIds: ['a', 'b'] })];
  const coordinator = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: lease.store,
    getPermission: async (): Promise<NotificationPermissionStatusLike> => ({ granted: permitted }),
    present: async (notification) => {
      presented.push(notification);
      if (notification.nodeId === 'a') permitted = false;
    },
    now: () => 1_000,
    wait: async () => {},
    createOwner: () => 'owner-1',
  });
  const scope = {
    api: { runs: async () => ({ runs }) } as unknown as CompanionApi,
    isCurrent: () => true,
    onPermissionDenied: () => { denials += 1; },
  };

  assert.equal(await coordinator.run(scope), 'permission-denied');
  assert.equal(denials, 1);
  assert.deepEqual(presented.map((item) => item.nodeId), ['a']);
  assert.deepEqual(parseAlertState(state.raw())?.waiting, { 'run-1': ['a'] });

  permitted = true;
  assert.equal(await coordinator.run(scope), 'delivered');
  assert.deepEqual(presented.map((item) => item.nodeId), ['a', 'b']);
  assert.deepEqual(parseAlertState(state.raw())?.waiting, { 'run-1': ['a', 'b'] });
});

test('delivery coordinator cannot save a late checkpoint after alert state is cleared', async () => {
  const state = createState(seededRunning());
  const lease = createLease();
  const presented: LocalNotification[] = [];
  const coordinator = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: lease.store,
    getPermission: async () => ({ granted: true }),
    present: async (notification) => {
      presented.push(notification);
      await state.writer.clear();
      await lease.store.remove();
    },
    now: () => 1_000,
    wait: async () => {},
    createOwner: () => 'owner-1',
  });

  const outcome = await coordinator.run({
    api: {
      runs: async () => ({ runs: [summary({ waitingNodeIds: ['approval'] })] }),
    } as unknown as CompanionApi,
    isCurrent: () => true,
  });
  assert.equal(presented.length, 1);
  assert.equal(outcome, 'skipped');
  assert.equal(state.raw(), null, 'a clear during presentation wins over the stale checkpoint');
  assert.equal(lease.raw(), null);
});

test('delivery coordinator renews its persisted lease during a long delivery', async () => {
  const state = createState(seededRunning());
  const lease = createLease();
  let now = 10_000;
  const presented: LocalNotification[] = [];
  const coordinator = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: lease.store,
    getPermission: async () => ({ granted: true }),
    present: async (notification) => {
      presented.push(notification);
      now += 70;
    },
    now: () => now,
    wait: async () => {},
    createOwner: () => 'owner-1',
    leaseTtlMs: 100,
    renewWindowMs: 60,
  });

  const outcome = await coordinator.run({
    api: {
      runs: async () => ({ runs: [summary({ waitingNodeIds: ['a', 'b'] })] }),
    } as unknown as CompanionApi,
    isCurrent: () => true,
  });
  assert.equal(outcome, 'delivered');
  assert.deepEqual(presented.map((item) => item.nodeId), ['a', 'b']);
  const expiries = lease.writes.map((raw) => parseNotificationLease(raw)?.expiresAt);
  assert.deepEqual(expiries, [10_100, 10_170, 10_240]);
  assert.equal(lease.raw(), null, 'the renewed lease is released when delivery finishes');
});

test('delivery coordinator stops when a competitor takes the lease over during renewal', async () => {
  const state = createState(seededRunning());
  let raw: string | null = null;
  const writes: string[] = [];
  const store: NotificationLeaseStore = {
    read: async () => raw,
    write: async (value) => { raw = value; writes.push(value); },
    remove: async () => { raw = null; },
  };
  const presented: LocalNotification[] = [];
  let now = 10_000;
  const coordinator = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: store,
    getPermission: async () => ({ granted: true }),
    present: async (notification) => {
      presented.push(notification);
      now += 70; // move into the renewal window before the next checkpoint
    },
    now: () => now,
    // After the renewal write (second write), a competitor claims the lease during the settle.
    wait: async () => {
      if (writes.length >= 2) raw = serializeNotificationLease({ owner: 'competitor', expiresAt: now + 10_000 });
    },
    createOwner: () => 'owner-1',
    leaseTtlMs: 100,
    renewWindowMs: 60,
  });

  const outcome = await coordinator.run({
    api: {
      runs: async () => ({ runs: [summary({ waitingNodeIds: ['a', 'b'] })] }),
    } as unknown as CompanionApi,
    isCurrent: () => true,
  });
  assert.equal(outcome, 'skipped');
  assert.deepEqual(presented.map((item) => item.nodeId), ['a'], 'only the already-posted alert is delivered');
  assert.equal(parseNotificationLease(raw)?.owner, 'competitor', 'release must not delete the competitor lease it no longer owns');
});

test('delivery coordinator stops when a competitor claims and releases the lease during renewal', async () => {
  const state = createState(seededRunning());
  let raw: string | null = null;
  const writes: string[] = [];
  let interfered = false;
  const store: NotificationLeaseStore = {
    read: async () => raw,
    write: async (value) => { raw = value; writes.push(value); },
    remove: async () => { raw = null; },
  };
  const presented: LocalNotification[] = [];
  let now = 10_000;
  const coordinator = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: store,
    getPermission: async () => ({ granted: true }),
    present: async (notification) => {
      presented.push(notification);
      now += 70;
    },
    now: () => now,
    wait: async () => {
      if (writes.length >= 2 && !interfered) {
        interfered = true;
        raw = serializeNotificationLease({ owner: 'competitor', expiresAt: now + 10_000 });
        raw = null; // the competitor claims, then releases before our confirmation
      }
    },
    createOwner: () => 'owner-1',
    leaseTtlMs: 100,
    renewWindowMs: 60,
  });

  const outcome = await coordinator.run({
    api: {
      runs: async () => ({ runs: [summary({ waitingNodeIds: ['a', 'b'] })] }),
    } as unknown as CompanionApi,
    isCurrent: () => true,
  });
  assert.equal(outcome, 'skipped');
  assert.deepEqual(presented.map((item) => item.nodeId), ['a'], 'a lost lease stops the remaining alerts');
  assert.equal(raw, null, 'the released competitor lease is not recreated or deleted');
});

test('delivery coordinator leaves an alert un-checkpointed when the lease is lost so the next owner re-delivers it', async () => {
  const state = createState(seededRunning());
  const initial = state.raw();
  let raw: string | null = null;
  const writes: string[] = [];
  const store: NotificationLeaseStore = {
    read: async () => raw,
    write: async (value) => { raw = value; writes.push(value); },
    remove: async () => { raw = null; },
  };
  const presented: LocalNotification[] = [];
  let now = 10_000;
  const first = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: store,
    getPermission: async () => ({ granted: true }),
    present: async (notification) => {
      presented.push(notification);
      now += 70;
    },
    now: () => now,
    wait: async () => {
      if (writes.length >= 2) raw = serializeNotificationLease({ owner: 'competitor', expiresAt: now + 10_000 });
    },
    createOwner: () => 'owner-1',
    leaseTtlMs: 100,
    renewWindowMs: 60,
  });

  const firstOutcome = await first.run({
    api: {
      runs: async () => ({ runs: [summary({ waitingNodeIds: ['a', 'b'] })] }),
    } as unknown as CompanionApi,
    isCurrent: () => true,
  });
  assert.equal(firstOutcome, 'skipped');
  assert.deepEqual(presented.map((item) => item.nodeId), ['a']);
  assert.equal(state.raw(), initial, 'the presented but unconfirmed alert is not checkpointed');

  const secondLease = createLease();
  const second = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: secondLease.store,
    getPermission: async () => ({ granted: true }),
    present: async (notification) => { presented.push(notification); },
    now: () => 20_000,
    wait: async () => {},
    createOwner: () => 'owner-2',
  });
  const secondOutcome = await second.run({
    api: {
      runs: async () => ({ runs: [summary({ waitingNodeIds: ['a', 'b'] })] }),
    } as unknown as CompanionApi,
    isCurrent: () => true,
  });
  assert.equal(secondOutcome, 'delivered');
  assert.deepEqual(
    presented.map((item) => item.nodeId),
    ['a', 'a', 'b'],
    'the next owner re-delivers the alert the first owner could not checkpoint (at-least-once)',
  );
});

test('delivery coordinator releases ownership when an API request fails', async () => {
  const state = createState(seededRunning());
  const lease = createLease();
  const coordinator = createNotificationDeliveryCoordinator({
    writer: state.writer,
    lease: lease.store,
    getPermission: async () => ({ granted: true }),
    present: async () => {},
    now: () => 1_000,
    wait: async () => {},
    createOwner: () => 'owner-1',
  });
  await assert.rejects(
    coordinator.run({
      api: {
        runs: async () => { throw new CompanionApiError('offline', 'offline'); },
      } as unknown as CompanionApi,
      isCurrent: () => true,
    }),
    CompanionApiError,
  );
  assert.equal(lease.raw(), null, 'a failed request does not leave the lease stuck');
});
