import { z } from 'zod';

/**
 * Automations: a host-wide list of schedules that start a saved workflow without the user pressing Run.
 * This module is pure (no Electron, no filesystem): timing maths, validation, and the persisted shape.
 * The main process owns the timer; the renderer only previews.
 */

/** A repeating task never fires more than once a minute, and `every` cannot ask for more often than that. */
export const MIN_INTERVAL_SECONDS = 60;
/** Missed repeating occurrences older than this are skipped instead of replayed on startup. */
export const CATCH_UP_WINDOW_MS = 24 * 60 * 60_000;
export const TICK_MS = MIN_INTERVAL_SECONDS * 1000;

/** Validated at parse time; parse never guesses a zone for the user. */
const isTimeZone = (zone: string) => {
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }); return true; } catch { return false; }
};
const isInstant = (value: string) => !Number.isNaN(Date.parse(value));
const stamp = z.string().refine(isInstant, 'not a valid date');
const clockTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/, 'use HH:mm (24-hour)');
const weekdays = z.array(z.number().int().min(1).max(7)).min(1)
  .refine((days) => new Set(days).size === days.length, 'weekdays must be unique');

export const Timing = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('after'), afterSeconds: z.number().int().min(1) }),
  z.object({ kind: z.literal('at'), at: z.string().refine(isInstant, 'not a valid date') }),
  z.object({ kind: z.literal('every'), everySeconds: z.number().int().min(MIN_INTERVAL_SECONDS) }),
  z.object({ kind: z.literal('daily'), time: clockTime, timeZone: z.string().refine(isTimeZone, 'unknown time zone') }),
  z.object({ kind: z.literal('weekly'), time: clockTime, timeZone: z.string().refine(isTimeZone, 'unknown time zone'), weekdays }),
]);
export type TimingKind = z.infer<typeof Timing>;

/** The save request from an editor: everything except the server-owned record fields. */
export const AutomationDraft = z.object({
  id: z.string().regex(/^[\w-]+$/).optional(),
  title: z.string().trim().min(1).max(120),
  workflowId: z.string().regex(/^[\w-]+$/),
  projectId: z.string().regex(/^[\w-]+$/),
  timing: Timing,
  answers: z.record(z.string(), z.string()).default({}),
  answersKinds: z.record(z.string(), z.enum(['text', 'fileRead', 'filePath'])).optional(), // kind each answer was collected for; refills refuse a kind swap under one title
  active: z.boolean().default(true),
});
export type AutomationDraft = z.infer<typeof AutomationDraft>;

export const Automation = z.object({
  id: z.string().regex(/^[\w-]+$/),
  title: z.string().trim().min(1).max(120),
  workflowId: z.string().regex(/^[\w-]+$/),
  projectId: z.string().regex(/^[\w-]+$/),
  timing: Timing,
  answers: z.record(z.string(), z.string()),
  answersKinds: z.record(z.string(), z.enum(['text', 'fileRead', 'filePath'])).optional(),
  active: z.boolean(),
  createdAt: stamp,
  updatedAt: stamp,
  nextOccurrence: stamp,
  lastRun: z.object({ runId: z.string(), status: z.string(), startedAt: stamp }).optional(),
  lastSkippedAt: stamp.optional(),
  skipReason: z.string().optional(),
  deliveryCount: z.number().int().min(0),
});
export type Automation = z.infer<typeof Automation>;

export const isOneShot = (timing: TimingKind) => timing.kind === 'after' || timing.kind === 'at';

/** The first error in a timing rule, or null when it is valid (used by the editor before saving). */
export function validateTiming(timing: TimingKind): string | null {
  const parsed = Timing.safeParse(timing);
  if (parsed.success) return null;
  return parsed.error.issues[0]?.message ?? 'Invalid schedule';
}

// ── Time-zone arithmetic ────────────────────────────────────────────────────────────────────────────
// Local wall-clock rules (daily/weekly) resolve through the rule's explicit IANA zone. Never the machine's.

interface ZonedParts { year: number; month: number; day: number; hour: number; minute: number; second: number; weekday: number }

const formatters = new Map<string, Intl.DateTimeFormat>();
const formatterFor = (timeZone: string) => {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
};

const WEEKDAY_INDEX: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function partsIn(date: Date, timeZone: string): ZonedParts {
  const values: Record<string, string> = {};
  for (const part of formatterFor(timeZone).formatToParts(date)) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return {
    year: Number(values.year), month: Number(values.month), day: Number(values.day),
    hour: Number(values.hour), minute: Number(values.minute), second: Number(values.second),
    weekday: WEEKDAY_INDEX[values.weekday] ?? 1,
  };
}

/** Milliseconds the zone is ahead of UTC at this instant. */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const p = partsIn(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - (date.getTime() - date.getMilliseconds());
}

/** The UTC instant of a wall-clock time in a zone (two passes resolve the DST offset). */
function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, second: number, timeZone: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  let instant = guess - zoneOffsetMs(new Date(guess), timeZone);
  instant = guess - zoneOffsetMs(new Date(instant), timeZone);
  return new Date(instant);
}

const parseClock = (time: string): [number, number, number] => {
  const [h, m, s = '0'] = time.split(':');
  return [Number(h), Number(m), Number(s)];
};

/** The local calendar date shifted by `days`, avoiding the instant-based add that DST breaks. */
const shiftLocalDate = (p: { year: number; month: number; day: number }, days: number) => {
  const shifted = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
};

const nextDaily = (from: Date, time: string, timeZone: string): Date => {
  const [hour, minute, second] = parseClock(time);
  const p = partsIn(from, timeZone);
  for (let delta = 0; delta <= 2; delta++) {
    const date = shiftLocalDate(p, delta);
    const candidate = zonedTimeToUtc(date.year, date.month, date.day, hour, minute, second, timeZone);
    if (candidate.getTime() > from.getTime()) return candidate;
  }
  // Every candidate was swallowed by a DST transition; fall back a day and try once more.
  const date = shiftLocalDate(p, 3);
  return zonedTimeToUtc(date.year, date.month, date.day, hour, minute, second, timeZone);
};

const nextWeekly = (from: Date, time: string, timeZone: string, days: number[]): Date => {
  const [hour, minute, second] = parseClock(time);
  const p = partsIn(from, timeZone);
  const wanted = new Set(days);
  for (let delta = 0; delta <= 7; delta++) {
    const date = shiftLocalDate(p, delta);
    const weekday = ((p.weekday - 1 + delta) % 7) + 1;
    if (!wanted.has(weekday)) continue;
    const candidate = zonedTimeToUtc(date.year, date.month, date.day, hour, minute, second, timeZone);
    if (candidate.getTime() > from.getTime()) return candidate;
  }
  // A full week always contains the chosen weekday; this only trips on a broken zone.
  return nextDaily(from, time, timeZone);
};

/**
 * The next instant this rule would fire strictly after `from`.
 * Repeating rules always return a future instant. One-shots (`after`/`at`) return their fixed instant,
 * which may already be in the past — the caller decides whether to fire or retire it.
 */
export function nextOccurrence(timing: TimingKind, from: Date): Date {
  switch (timing.kind) {
    case 'after': return new Date(from.getTime() + timing.afterSeconds * 1000);
    case 'at': return new Date(timing.at);
    case 'every': return new Date(from.getTime() + timing.everySeconds * 1000);
    case 'daily': return nextDaily(from, timing.time, timing.timeZone);
    case 'weekly': return nextWeekly(from, timing.time, timing.timeZone, timing.weekdays);
  }
}

/**
 * The schedule's state after a fire (or a skipped overlap): one-shots retire, repeating rules advance
 * from `now` (not from the missed instant), so a late wake-up never queues a burst of runs.
 */
export function advanceAutomation(automation: Automation, now: Date): Automation {
  const updatedAt = now.toISOString();
  if (isOneShot(automation.timing)) return { ...automation, active: false, updatedAt };
  return { ...automation, nextOccurrence: nextOccurrence(automation.timing, now).toISOString(), updatedAt };
}

/**
 * Build the persisted record from an editor draft. A changed rule (or a resume) re-arms from now;
 * editing only the title or answers keeps the committed occurrence.
 */
export function buildAutomation(input: unknown, existing: Automation | undefined, now: Date): Automation {
  const draft = AutomationDraft.parse(input);
  const timingChanged = !existing || JSON.stringify(existing.timing) !== JSON.stringify(draft.timing);
  const resuming = !!existing && !existing.active && draft.active;
  const occurrence = existing && !timingChanged && !resuming
    ? existing.nextOccurrence
    : nextOccurrence(draft.timing, now).toISOString();
  const updatedAt = now.toISOString();
  return Automation.parse({
    id: existing?.id ?? draft.id ?? `auto-${crypto.randomUUID()}`,
    title: draft.title,
    workflowId: draft.workflowId,
    projectId: draft.projectId,
    timing: draft.timing,
    answers: draft.answers,
    ...(draft.answersKinds ? { answersKinds: draft.answersKinds } : {}),
    active: draft.active,
    createdAt: existing?.createdAt ?? updatedAt,
    updatedAt,
    nextOccurrence: occurrence,
    deliveryCount: existing?.deliveryCount ?? 0,
    ...(existing?.lastRun ? { lastRun: existing.lastRun } : {}),
    ...(resuming || !existing?.lastSkippedAt ? {} : { lastSkippedAt: existing.lastSkippedAt }),
    ...(resuming || !existing?.skipReason ? {} : { skipReason: existing.skipReason }),
  });
}

/** A short human description of the rule, for lists and the preview line. */
export function describeTiming(timing: TimingKind): string {
  const time = (value: string) => value.slice(0, 5);
  switch (timing.kind) {
    case 'after': return `Once, ${Math.round(timing.afterSeconds / 60)} min after saving`;
    case 'at': return `Once, ${new Date(timing.at).toLocaleString()}`;
    case 'every': return timing.everySeconds % 3600 === 0
      ? `Every ${timing.everySeconds / 3600} h`
      : `Every ${Math.round(timing.everySeconds / 60)} min`;
    case 'daily': return `Daily at ${time(timing.time)} (${timing.timeZone})`;
    case 'weekly': {
      const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      return `${timing.weekdays.map((day) => names[day - 1]).join(', ')} at ${time(timing.time)} (${timing.timeZone})`;
    }
  }
}
