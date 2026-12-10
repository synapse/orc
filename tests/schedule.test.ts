import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  Automation, advanceAutomation, buildAutomation, describeTiming, isOneShot, nextOccurrence, validateTiming,
  type Automation as AutomationRecord, type TimingKind,
} from '../src/core/schedule.ts';
import { createScheduler } from '../src/main/schedule.ts';
import { createStore } from '../src/core/store.ts';
import { Workflow } from '../src/core/schema.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-schedule-'));
const iso = (value: string) => new Date(value);

const draft = (timing: TimingKind, overrides: Record<string, unknown> = {}) => ({
  title: 'Nightly review',
  workflowId: 'wf-review',
  projectId: 'project-demo',
  timing,
  answers: {},
  active: true,
  ...overrides,
});

const record = (timing: TimingKind, nextOccurrence: string, overrides: Partial<AutomationRecord> = {}): AutomationRecord => Automation.parse({
  id: 'auto-test',
  title: 'Nightly review',
  workflowId: 'wf-review',
  projectId: 'project-demo',
  timing,
  answers: {},
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  nextOccurrence,
  deliveryCount: 0,
  ...overrides,
});

test('repeating intervals advance by their configured step', () => {
  const from = iso('2026-06-01T12:00:00.000Z');
  assert.equal(nextOccurrence({ kind: 'every', everySeconds: 90 }, from).toISOString(), '2026-06-01T12:01:30.000Z');
  assert.equal(nextOccurrence({ kind: 'after', afterSeconds: 3600 }, from).toISOString(), '2026-06-01T13:00:00.000Z');
  assert.equal(nextOccurrence({ kind: 'at', at: '2026-07-04T09:30:00.000Z' }, from).toISOString(), '2026-07-04T09:30:00.000Z');
});

test('daily rules resolve through the explicit zone, not the machine zone', () => {
  // 2026-06-01T12:00Z is 08:00 in New York (EDT); 09:00 local is 13:00Z the same day.
  assert.equal(
    nextOccurrence({ kind: 'daily', time: '09:00', timeZone: 'America/New_York' }, iso('2026-06-01T12:00:00Z')).toISOString(),
    '2026-06-01T13:00:00.000Z',
  );
  // 10:00 local: today's 09:00 has passed, so the next one is tomorrow.
  assert.equal(
    nextOccurrence({ kind: 'daily', time: '09:00', timeZone: 'America/New_York' }, iso('2026-06-01T14:00:00Z')).toISOString(),
    '2026-06-02T13:00:00.000Z',
  );
  // Exactly at the occurrence is not 'after' it.
  assert.equal(
    nextOccurrence({ kind: 'daily', time: '09:00', timeZone: 'America/New_York' }, iso('2026-06-01T13:00:00Z')).toISOString(),
    '2026-06-02T13:00:00.000Z',
  );
});

test('daily rules keep the wall clock across DST', () => {
  // 2026-03-07 10:00 EST; 09:00 has passed. The next day is 09:00 EDT (13:00Z), not 14:00Z.
  assert.equal(
    nextOccurrence({ kind: 'daily', time: '09:00', timeZone: 'America/New_York' }, iso('2026-03-07T15:00:00Z')).toISOString(),
    '2026-03-08T13:00:00.000Z',
  );
});

test('weekly rules pick the next selected weekday in its zone', () => {
  // Monday 2026-06-01 08:00 EDT; Wednesday 09:00 EDT is 13:00Z.
  assert.equal(
    nextOccurrence({ kind: 'weekly', time: '09:00', timeZone: 'America/New_York', weekdays: [3] }, iso('2026-06-01T12:00:00Z')).toISOString(),
    '2026-06-03T13:00:00.000Z',
  );
  // From Wednesday after the time, the next Wednesday is a week later.
  assert.equal(
    nextOccurrence({ kind: 'weekly', time: '09:00', timeZone: 'America/New_York', weekdays: [3] }, iso('2026-06-03T14:00:00Z')).toISOString(),
    '2026-06-10T13:00:00.000Z',
  );
});

test('validation rejects impossible or too-frequent rules', () => {
  assert.match(validateTiming({ kind: 'every', everySeconds: 30 }) ?? '', /60|greater/);
  assert.match(validateTiming({ kind: 'daily', time: '25:00', timeZone: 'UTC' }) ?? '', /HH:mm/);
  assert.match(validateTiming({ kind: 'daily', time: '09:00', timeZone: 'Mars/Olympus' }) ?? '', /time zone/);
  assert.match(validateTiming({ kind: 'weekly', time: '09:00', timeZone: 'UTC', weekdays: [] }) ?? '', /too small|at least/i);
  assert.equal(validateTiming({ kind: 'daily', time: '09:00', timeZone: 'Europe/Berlin' }), null);
});

test('editing only the title keeps the committed occurrence; a changed rule re-arms', () => {
  const now = iso('2026-06-01T12:00:00Z');
  const timing: TimingKind = { kind: 'daily', time: '09:00', timeZone: 'Europe/Berlin' };
  const created = buildAutomation(draft(timing), undefined, now);
  assert.equal(created.nextOccurrence, '2026-06-02T07:00:00.000Z'); // 09:00 CEST
  const renamed = buildAutomation({ ...draft(timing), id: created.id, title: 'Renamed' }, created, iso('2026-06-01T18:00:00Z'));
  assert.equal(renamed.nextOccurrence, created.nextOccurrence);
  assert.equal(renamed.createdAt, created.createdAt);
  const retimed = buildAutomation({ ...draft({ kind: 'every', everySeconds: 3600 }), id: created.id }, created, now);
  assert.equal(retimed.nextOccurrence, '2026-06-01T13:00:00.000Z');
});

test('automation records carry the kind each saved answer was collected for', () => {
  const now = iso('2026-06-01T12:00:00Z');
  const timing: TimingKind = { kind: 'daily', time: '09:00', timeZone: 'Europe/Berlin' };
  const kinded = buildAutomation(draft(timing, { answers: { Spec: 'typed' }, answersKinds: { Spec: 'fileRead' } }), undefined, now);
  assert.deepEqual(kinded.answersKinds, { Spec: 'fileRead' });
  // A draft saved without kinds (an older editor) stays untracked, so its refills stay permissive.
  const legacy = buildAutomation(draft(timing, { answers: { Spec: 'typed' } }), undefined, now);
  assert.equal(legacy.answersKinds, undefined);
});

test('one-shots retire after firing; repeating rules advance from now', () => {
  const now = iso('2026-06-01T12:00:00Z');
  const once = record({ kind: 'at', at: '2026-06-01T11:00:00Z' }, '2026-06-01T11:00:00Z');
  assert.equal(isOneShot(once.timing), true);
  assert.equal(advanceAutomation(once, now).active, false);

  const every = record({ kind: 'every', everySeconds: 3600 }, '2026-06-01T09:00:00Z');
  const advanced = advanceAutomation(every, now);
  assert.equal(advanced.active, true);
  assert.equal(advanced.nextOccurrence, '2026-06-01T13:00:00.000Z');
  assert.equal(describeTiming(every.timing), 'Every 1 h');
});

test('automations persist through the store and round-trip a fresh instance', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    const automation = buildAutomation(draft({ kind: 'every', everySeconds: 120 }), undefined, iso('2026-06-01T12:00:00Z'));
    store.saveAutomation(automation);
    assert.equal(store.listAutomations().length, 1);
    const reopened = createStore(dir);
    const [loaded] = reopened.listAutomations();
    assert.equal(loaded?.id, automation.id);
    assert.deepEqual(loaded?.timing, { kind: 'every', everySeconds: 120 });
    reopened.deleteAutomation(automation.id);
    assert.equal(reopened.listAutomations().length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('deleting a workflow or project disables its schedules instead of deleting them', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    const workflow = Workflow.parse({
      schemaVersion: 1, id: 'wf-review', name: 'Review', cwd: '/tmp/demo',
      nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} }, { id: 'end', type: 'end', position: { x: 0, y: 0 }, config: {} }],
      edges: [{ id: 'e1', source: 'start', target: 'end' }],
    });
    store.saveProject({ id: 'project-demo', name: 'Demo', cwd: '/tmp/demo', workflows: [workflow] });
    const automation = buildAutomation(draft({ kind: 'every', everySeconds: 120 }), undefined, new Date());
    store.saveAutomation(automation);
    assert.equal(store.findWorkflow('wf-review')?.projectId, 'project-demo');

    store.saveProject({ id: 'project-demo', name: 'Demo', cwd: '/tmp/demo', workflows: [] });
    const [disabled] = store.listAutomations();
    assert.equal(disabled?.active, false);
    assert.equal(disabled?.skipReason, 'workflow removed');

    store.deleteProject('project-demo');
    assert.equal(store.listAutomations().length, 1); // kept for inspection
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── Scheduler loop ─────────────────────────────────────────────────────────────────────────────────

const schedulerFixture = (initial: AutomationRecord, options: { active?: boolean; workflow?: Workflow | null; fail?: string } = {}) => {
  const starts: AutomationRecord[] = [];
  let items = [structuredClone(initial)];
  const workflow = options.workflow === undefined ? Workflow.parse({
    schemaVersion: 1, id: 'wf-review', name: 'Review', cwd: '/tmp/demo',
    nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} }, { id: 'end', type: 'end', position: { x: 0, y: 0 }, config: {} }],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  }) : options.workflow;
  const scheduler = createScheduler({
    listAutomations: () => items.map((item) => structuredClone(item)),
    saveAutomation: (automation) => { items = [...items.filter((item) => item.id !== automation.id), structuredClone(automation)]; },
    findWorkflow: () => workflow ? { projectId: 'project-demo', workflow } : null,
    isWorkflowActive: () => options.active === true,
    startWorkflow: (_workflow, automation) => {
      if (options.fail) throw new Error(options.fail);
      starts.push(automation); return `run-${starts.length}`;
    },
    setTimer: () => ({}),
    clearTimer: () => {},
  });
  return { scheduler, starts, automation: () => items[0]!, set: (next: AutomationRecord) => { items = [next]; } };
};

test('a due repeating task fires once, then advances past the missed window', () => {
  const now = iso('2026-06-01T12:00:00Z');
  const fixture = schedulerFixture(record({ kind: 'every', everySeconds: 3600 }, '2026-06-01T09:00:00Z'));
  fixture.scheduler.tick(now);
  assert.equal(fixture.starts.length, 1);
  assert.equal(fixture.automation().deliveryCount, 1);
  assert.equal(fixture.automation().lastRun?.status, 'running');
  assert.equal(fixture.automation().nextOccurrence, '2026-06-01T13:00:00.000Z');

  // A second tick before the next occurrence does nothing: no burst.
  fixture.scheduler.tick(iso('2026-06-01T12:30:00Z'));
  assert.equal(fixture.starts.length, 1);
});

test('a missed occurrence older than 24h is skipped, not replayed', () => {
  const fixture = schedulerFixture(record({ kind: 'every', everySeconds: 3600 }, '2026-05-30T09:00:00Z'));
  fixture.scheduler.tick(iso('2026-06-01T12:00:00Z'));
  assert.equal(fixture.starts.length, 0);
  assert.equal(fixture.automation().nextOccurrence, '2026-06-01T13:00:00.000Z');
  assert.equal(fixture.automation().deliveryCount, 0);
});

test('a one-shot in the past fires exactly once and retires', () => {
  const fixture = schedulerFixture(record({ kind: 'at', at: '2026-05-30T09:00:00Z' }, '2026-05-30T09:00:00Z'));
  fixture.scheduler.tick(iso('2026-06-01T12:00:00Z'));
  assert.equal(fixture.starts.length, 1);
  assert.equal(fixture.automation().active, false);
  fixture.scheduler.tick(iso('2026-06-01T12:01:00Z'));
  assert.equal(fixture.starts.length, 1);
});

test('an already-running workflow is skipped with a reason', () => {
  const fixture = schedulerFixture(record({ kind: 'every', everySeconds: 3600 }, '2026-06-01T09:00:00Z'), { active: true });
  fixture.scheduler.tick(iso('2026-06-01T12:00:00Z'));
  assert.equal(fixture.starts.length, 0);
  assert.equal(fixture.automation().skipReason, 'The workflow was already running');
  assert.equal(fixture.automation().nextOccurrence, '2026-06-01T13:00:00.000Z');
});

test('a task whose run cannot start advances with a reason instead of retrying every tick', () => {
  const fixture = schedulerFixture(record({ kind: 'every', everySeconds: 3600 }, '2026-06-01T09:00:00Z'), { fail: 'provider missing' });
  fixture.scheduler.tick(iso('2026-06-01T12:00:00Z'));
  assert.equal(fixture.starts.length, 0);
  assert.match(fixture.automation().skipReason ?? '', /Could not start: provider missing/);
  assert.equal(fixture.automation().nextOccurrence, '2026-06-01T13:00:00.000Z');
  fixture.scheduler.tick(iso('2026-06-01T12:01:00Z'));
  assert.equal(fixture.starts.length, 0); // still not due again
});

test('paused tasks and missing workflows do not start runs', () => {
  const paused = schedulerFixture(record({ kind: 'every', everySeconds: 3600 }, '2026-06-01T09:00:00Z', { active: false }));
  paused.scheduler.tick(iso('2026-06-01T12:00:00Z'));
  assert.equal(paused.starts.length, 0);

  const orphan = schedulerFixture(record({ kind: 'every', everySeconds: 3600 }, '2026-06-01T09:00:00Z'), { workflow: null });
  orphan.scheduler.tick(iso('2026-06-01T12:00:00Z'));
  assert.equal(orphan.starts.length, 0);
  assert.equal(orphan.automation().active, false);
  assert.equal(orphan.automation().skipReason, 'Workflow unavailable');
});

test('start() runs the initial catch-up tick and arms a timer', () => {
  const fixture = schedulerFixture(record({ kind: 'every', everySeconds: 3600 }, '2026-06-01T11:30:00Z'));
  let armed = 0;
  const scheduler = createScheduler({
    listAutomations: () => [fixture.automation()],
    saveAutomation: (automation) => fixture.set(automation),
    findWorkflow: () => ({ projectId: 'project-demo', workflow: Workflow.parse({
      schemaVersion: 1, id: 'wf-review', name: 'Review', cwd: '/tmp/demo',
      nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} }, { id: 'end', type: 'end', position: { x: 0, y: 0 }, config: {} }],
      edges: [{ id: 'e1', source: 'start', target: 'end' }],
    }) }),
    isWorkflowActive: () => false,
    startWorkflow: () => 'run-1',
    now: () => iso('2026-06-01T12:00:00Z'),
    setTimer: () => { armed += 1; return armed; },
    clearTimer: () => {},
  });
  scheduler.start();
  assert.equal(armed, 1);
  assert.equal(fixture.automation().deliveryCount, 1);
  scheduler.stop();
});
