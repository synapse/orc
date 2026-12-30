import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RunSummary } from '../src/contract.ts';
import { CompanionApiError } from '../src/lib/api.ts';
import {
  EMPTY_ALERT_STATE,
  IOS_NOTIFICATION_AUTHORIZED,
  IOS_NOTIFICATION_PROVISIONAL,
  MAX_ALERT_STATE_ENTRIES,
  NOTIFICATION_LEASE_TTL_MS,
  claimNotificationLease,
  createNotificationStateWriter,
  deliverNotifications,
  hasNotificationPermission,
  hasRunningRuns,
  isExpectedBackgroundError,
  nextNotifications,
  notificationLeaseOwner,
  notificationRunId,
  parseAlertState,
  parseNotificationLease,
  parseNotificationSettings,
  planNotifications,
  releaseNotificationLease,
  renewNotificationLease,
  serializeAlertState,
  serializeNotificationLease,
  serializeNotificationSettings,
  type AlertRunState,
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

test('notification settings parse defensively and serialize strictly', () => {
  assert.deepEqual(parseNotificationSettings(null), { enabled: false });
  assert.deepEqual(parseNotificationSettings('not json'), { enabled: false });
  assert.deepEqual(parseNotificationSettings(JSON.stringify({ enabled: 'yes' })), { enabled: false });
  assert.deepEqual(parseNotificationSettings(JSON.stringify({ enabled: true, extra: 1 })), { enabled: false });
  assert.deepEqual(parseNotificationSettings(serializeNotificationSettings({ enabled: true })), { enabled: true });
});

test('alert state parsing is advisory and round-trips valid snapshots', () => {
  assert.equal(parseAlertState(null), null);
  assert.equal(parseAlertState('{'), null);
  assert.equal(parseAlertState(JSON.stringify({ waiting: {}, running: 'no' })), null);
  const state: AlertRunState = { waiting: { 'run-1': ['approval'] }, running: ['run-1'] };
  assert.deepEqual(parseAlertState(serializeAlertState(state)), state);
  assert.deepEqual(parseAlertState(serializeAlertState(EMPTY_ALERT_STATE)), EMPTY_ALERT_STATE);
});

test('first snapshot seeds state silently without replaying existing approvals or finished runs', () => {
  const runs = [
    summary({ id: 'run-1', waitingNodeIds: ['approval'] }),
    summary({ id: 'run-2', status: 'succeeded' }),
  ];
  const result = nextNotifications(null, runs);
  assert.deepEqual(result.notifications, []);
  assert.deepEqual(result.state, { waiting: { 'run-1': ['approval'] }, running: ['run-1'] });
});

test('new waiting approvals notify once and a second waiting node notifies again', () => {
  const seeded = nextNotifications(null, [summary({ id: 'run-1' })]).state;
  const waiting = nextNotifications(seeded, [summary({ id: 'run-1', waitingNodeIds: ['approval'] })]);
  assert.equal(waiting.notifications.length, 1);
  assert.deepEqual(waiting.notifications[0], {
    key: 'approval:run-1:approval',
    kind: 'approval',
    runId: 'run-1',
    nodeId: 'approval',
    title: 'Approval needed: Release check',
    body: 'Orc demo is waiting for your approval',
  });
  const repeat = nextNotifications(waiting.state, [summary({ id: 'run-1', waitingNodeIds: ['approval'] })]);
  assert.deepEqual(repeat.notifications, []);
  const second = nextNotifications(repeat.state, [summary({ id: 'run-1', waitingNodeIds: ['approval', 'publish'] })]);
  assert.deepEqual(second.notifications.map((item) => item.key), ['approval:run-1:publish']);
});

test('runs that finish after being seen running notify with status-specific copy', () => {
  const runningState = nextNotifications(null, [
    summary({ id: 'run-ok' }),
    summary({ id: 'run-fail' }),
    summary({ id: 'run-cancel' }),
  ]).state;
  const result = nextNotifications(runningState, [
    summary({ id: 'run-ok', status: 'succeeded' }),
    summary({ id: 'run-fail', status: 'failed', error: 'x'.repeat(300) }),
    summary({ id: 'run-cancel', status: 'cancelled' }),
  ]);
  assert.deepEqual(result.state, EMPTY_ALERT_STATE);
  const byKey = Object.fromEntries(result.notifications.map((item) => [item.key, item]));
  assert.equal(byKey['finished:run-ok'].title, 'Run finished: Release check');
  assert.equal(byKey['finished:run-ok'].body, 'Orc demo · Succeeded');
  assert.equal(byKey['finished:run-fail'].title, 'Run failed: Release check');
  assert.equal(byKey['finished:run-fail'].body.length, 'Orc demo · '.length + 160);
  assert.equal(byKey['finished:run-cancel'].title, 'Run canceled: Release check');
  assert.equal(byKey['finished:run-cancel'].body, 'Orc demo · Canceled');
});

test('finished runs not seen running do not notify', () => {
  const current = nextNotifications(null, [summary({ id: 'run-old', status: 'succeeded' })]);
  assert.deepEqual(current.notifications, []);
  assert.deepEqual(current.state, EMPTY_ALERT_STATE);
  const next = nextNotifications(current.state, [summary({ id: 'run-old', status: 'failed', error: 'boom' })]);
  assert.deepEqual(next.notifications, []);
});

test('alert state is capped so SecureStore values stay small', () => {
  const runs = Array.from({ length: MAX_ALERT_STATE_ENTRIES + 10 }, (_, index) => summary({
    id: `run-${index}`,
    waitingNodeIds: [`node-${index}`],
  }));
  const seeded = nextNotifications(null, runs);
  assert.equal(seeded.state.running.length, MAX_ALERT_STATE_ENTRIES);
  assert.equal(Object.keys(seeded.state.waiting).length, MAX_ALERT_STATE_ENTRIES);
  assert.equal(parseAlertState(serializeAlertState(seeded.state))?.running.length, MAX_ALERT_STATE_ENTRIES);
});

test('alert state tracks every running run the 200-run snapshot can return', () => {
  assert.ok(MAX_ALERT_STATE_ENTRIES >= 200, 'one API snapshot of 200 runs cannot overflow the running history');
  const running = Array.from({ length: 200 }, (_, index) => summary({ id: `run-${index}` }));
  const seeded = nextNotifications(null, running);
  assert.equal(seeded.state.running.length, 200);
  const finished = nextNotifications(
    seeded.state,
    [...running.slice(0, 199), summary({ id: 'run-199', status: 'succeeded' })],
  );
  assert.deepEqual(finished.notifications.map((item) => item.key), ['finished:run-199']);
});

test('delivery checkpoints let a partial failure retry only the undelivered notifications', async () => {
  const previous = nextNotifications(null, [
    summary({ id: 'run-a' }),
    summary({ id: 'run-b' }),
  ]).state;
  const runs = [
    summary({ id: 'run-a', waitingNodeIds: ['approval', 'publish'] }),
    summary({ id: 'run-b', status: 'succeeded' }),
  ];
  const plan = planNotifications(previous, runs);
  assert.deepEqual(plan.notifications.map((item) => item.key), [
    'approval:run-a:approval',
    'approval:run-a:publish',
    'finished:run-b',
  ]);
  assert.deepEqual(plan.checkpoints[plan.checkpoints.length - 1], plan.state);
  assert.deepEqual(plan.checkpoints[0].waiting, {}, 'before posting, new approvals are not marked delivered yet');
  assert.deepEqual(plan.checkpoints[1].waiting, { 'run-a': ['approval'] }, 'after the first approval, only it is recorded');
  assert.ok(plan.checkpoints[0].running.includes('run-b'), 'a finished run stays running until its finish notification posts');
  assert.ok(plan.checkpoints[2].running.includes('run-b'));

  let raw: string | null = serializeAlertState(previous);
  const presented: string[] = [];
  await assert.rejects(
    () => deliverNotifications(raw, runs, {
      present: async (notification) => {
        presented.push(notification.key);
        if (presented.length === 2) throw new Error('notifications blocked');
      },
      saveRawState: async (next) => { raw = next; },
    }),
    /notifications blocked/,
  );
  assert.deepEqual(presented, ['approval:run-a:approval', 'approval:run-a:publish']);
  const checkpoint = parseAlertState(raw)!;
  assert.deepEqual(checkpoint.waiting, { 'run-a': ['approval'] });
  assert.ok(checkpoint.running.includes('run-b'));

  const retried: string[] = [];
  const result = await deliverNotifications(raw, runs, {
    present: async (notification) => { retried.push(notification.key); },
    saveRawState: async (next) => { raw = next; },
  });
  assert.deepEqual(retried, ['approval:run-a:publish', 'finished:run-b'], 'the already posted notification is not duplicated');
  assert.equal(result.complete, true);
  assert.deepEqual(parseAlertState(raw), plan.state);
});

test('notification delivery stops without persisting when the caller cannot continue before posting', async () => {
  const raw = serializeAlertState(nextNotifications(null, [summary({ id: 'run-1' })]).state);
  const runs = [summary({ id: 'run-1', waitingNodeIds: ['approval'] })];
  let presented = 0;
  let saves = 0;
  const result = await deliverNotifications(raw, runs, {
    present: async () => { presented += 1; },
    saveRawState: async () => { saves += 1; },
  }, { shouldContinue: () => false });
  assert.deepEqual({ presented, saves, complete: result.complete }, { presented: 0, saves: 0, complete: false });
});

test('notification delivery checkpoints a successful post even if shouldContinue flips false', async () => {
  const raw = serializeAlertState(nextNotifications(null, [summary({ id: 'run-1' })]).state);
  const runs = [summary({ id: 'run-1', waitingNodeIds: ['approval', 'publish'] })];
  let active = true;
  const presented: string[] = [];
  let savedRaw: string | null = null;
  let saves = 0;
  const result = await deliverNotifications(raw, runs, {
    present: async (notification) => {
      presented.push(notification.key);
      active = false;
    },
    saveRawState: async (next) => {
      saves += 1;
      savedRaw = next;
    },
  }, { shouldContinue: () => active });
  assert.deepEqual(presented, ['approval:run-1:approval']);
  assert.equal(saves, 1);
  assert.ok(savedRaw);
  assert.deepEqual(parseAlertState(savedRaw)?.waiting, { 'run-1': ['approval'] });
  assert.equal(result.delivered, 1);
  assert.equal(result.complete, false);
});

test('notification delivery skips the late checkpoint when its generation is invalidated', async () => {
  const raw = serializeAlertState(nextNotifications(null, [summary({ id: 'run-1' })]).state);
  const runs = [summary({ id: 'run-1', waitingNodeIds: ['approval'] })];
  let current = true;
  let presented = 0;
  let saves = 0;
  const result = await deliverNotifications(raw, runs, {
    present: async () => {
      presented += 1;
      current = false;
    },
    saveRawState: async () => { saves += 1; },
  }, { canWrite: () => current });
  assert.deepEqual({ presented, saves, complete: result.complete }, { presented: 1, saves: 0, complete: false });
});

test('notification state writer serializes writes and clears and blocks stale-generation writes', async () => {
  let stored: string | null = null;
  let releaseFirstWrite!: () => void;
  let markWriteStarted!: () => void;
  const writeStarted = new Promise<void>((resolve) => { markWriteStarted = resolve; });
  const firstWriteGate = new Promise<void>((resolve) => { releaseFirstWrite = resolve; });
  const writer = createNotificationStateWriter({
    read: async () => stored,
    write: async (raw) => {
      markWriteStarted();
      await firstWriteGate;
      stored = raw;
    },
    remove: async () => { stored = null; },
  });

  const oldGeneration = writer.generation();
  const first = writer.write('old', oldGeneration);
  await writeStarted;
  const cleared = writer.clear();
  const stale = writer.write('stale', oldGeneration);
  releaseFirstWrite();
  assert.equal(await first, true);
  await cleared;
  assert.equal(await stale, false, 'a write from before the clear cannot resurrect state');
  assert.equal(await writer.read(), null);

  const nextGeneration = writer.generation();
  assert.equal(await writer.write('fresh', nextGeneration), true);
  assert.equal(await writer.read(), 'fresh');
});

test('cleared notification state stays cleared when a delivery loses its generation after present()', async () => {
  let stored: string | null = serializeAlertState(nextNotifications(null, [summary({ id: 'run-1' })]).state);
  const writer = createNotificationStateWriter({
    read: async () => stored,
    write: async (raw) => { stored = raw; },
    remove: async () => { stored = null; },
  });
  const generation = writer.generation();
  const runs = [summary({ id: 'run-1', waitingNodeIds: ['approval'] })];
  let presented = 0;
  const result = await deliverNotifications(stored, runs, {
    present: async () => {
      presented += 1;
      await writer.clear();
    },
    saveRawState: (next) => writer.write(next, generation),
  }, { canWrite: () => writer.generation() === generation });
  assert.equal(presented, 1);
  assert.equal(result.complete, false);
  assert.equal(await writer.read(), null);
  assert.equal(await writer.write('{"waiting":{},"running":[]}', generation), false);
  assert.equal(await writer.read(), null);
});

test('notification permission helper accepts granted and iOS authorized/provisional statuses', () => {
  assert.equal(hasNotificationPermission({ granted: true }), true);
  assert.equal(hasNotificationPermission({ granted: false, ios: { status: IOS_NOTIFICATION_AUTHORIZED } }), true);
  assert.equal(hasNotificationPermission({ granted: false, ios: { status: IOS_NOTIFICATION_PROVISIONAL } }), true);
  assert.equal(hasNotificationPermission({ granted: false, ios: { status: 1 } }), false);
  assert.equal(hasNotificationPermission({ granted: false, ios: { status: 0 } }), false);
  assert.equal(hasNotificationPermission({ granted: false }), false);
});

test('persisted notification lease claims, rejects contention, takes over expiry, and releases its owner', () => {
  const now = 1_000_000;
  assert.equal(parseNotificationLease('{'), null);
  assert.equal(parseNotificationLease(JSON.stringify({ owner: '', expiresAt: now })), null);
  const first = claimNotificationLease(null, 'foreground', now);
  assert.ok(first);
  assert.equal(notificationLeaseOwner(first, now), 'foreground');
  assert.equal(notificationLeaseOwner(first, now + NOTIFICATION_LEASE_TTL_MS), null, 'lease expires at the boundary');
  assert.equal(claimNotificationLease(first, 'background', now + 1), null, 'another owner cannot take a live lease');
  assert.ok(claimNotificationLease(first, 'foreground', now + 1), 'same owner can renew its claim');
  assert.equal(
    serializeNotificationLease(parseNotificationLease(first)!),
    first,
  );

  const renewed = renewNotificationLease(first, 'foreground', now + 1, NOTIFICATION_LEASE_TTL_MS);
  assert.ok(renewed, 'the live owner can renew its lease');
  assert.equal(notificationLeaseOwner(renewed, now + 1), 'foreground');
  assert.equal(notificationLeaseOwner(renewed, now + NOTIFICATION_LEASE_TTL_MS), 'foreground');
  assert.equal(notificationLeaseOwner(renewed, now + NOTIFICATION_LEASE_TTL_MS + 1), null, 'the renewed lease expires');
  assert.equal(renewNotificationLease(first, 'background', now + 1), null, 'another owner cannot renew it');
  assert.equal(renewNotificationLease(first, 'foreground', now + NOTIFICATION_LEASE_TTL_MS), null, 'an expired lease cannot be renewed');
  assert.equal(renewNotificationLease('{', 'foreground', now), null, 'a malformed lease cannot be renewed');

  const expiredAt = now + NOTIFICATION_LEASE_TTL_MS;
  const takeover = claimNotificationLease(first, 'background', expiredAt);
  assert.ok(takeover, 'an expired lease can be taken over');
  assert.equal(notificationLeaseOwner(takeover, expiredAt), 'background');
  assert.equal(releaseNotificationLease(takeover, 'foreground', expiredAt), false);
  assert.equal(releaseNotificationLease(takeover, 'background', expiredAt), true);
  assert.equal(releaseNotificationLease(takeover, 'background', expiredAt + NOTIFICATION_LEASE_TTL_MS), false);
  assert.ok(claimNotificationLease('{', 'foreground', expiredAt), 'malformed lease data is replaceable');
});

test('background notification errors are classified as expected network/API outcomes vs local failures', () => {
  for (const kind of ['offline', 'unauthorized', 'http', 'invalid-response'] as const) {
    assert.equal(isExpectedBackgroundError(new CompanionApiError('expected', kind)), true, `${kind} is expected`);
  }
  assert.equal(isExpectedBackgroundError(new Error('SecureStore unavailable')), false);
  assert.equal(isExpectedBackgroundError('unexpected'), false);
});

test('notificationRunId reads only non-empty string run ids and hasRunningRuns detects active work', () => {
  assert.equal(notificationRunId({ runId: 'run-1' }), 'run-1');
  assert.equal(notificationRunId({ runId: '' }), null);
  assert.equal(notificationRunId({ runId: 42 }), null);
  assert.equal(notificationRunId(null), null);
  assert.equal(notificationRunId('run-1'), null);
  assert.equal(hasRunningRuns([summary({ status: 'succeeded' })]), false);
  assert.equal(hasRunningRuns([summary({ status: 'succeeded' }), summary()]), true);
});
