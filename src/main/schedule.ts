import type { Workflow } from '../core/schema.ts';
import {
  CATCH_UP_WINDOW_MS,
  TICK_MS,
  advanceAutomation,
  isOneShot,
  nextOccurrence,
  type Automation,
} from '../core/schedule.ts';

export interface SchedulerDeps {
  listAutomations: () => Automation[];
  saveAutomation: (automation: Automation) => unknown;
  /** The current saved workflow a schedule points at; null means the project/workflow is gone. */
  findWorkflow: (workflowId: string) => { projectId: string; workflow: Workflow } | null;
  /** A run of this workflow is already active (manual or scheduled). */
  isWorkflowActive: (workflowId: string) => boolean;
  /** Start the workflow through the normal run pipeline; returns the new run id. */
  startWorkflow: (workflow: Workflow, automation: Automation) => string;
  now?: () => Date;
  tickMs?: number;
  onError?: (error: unknown, automation?: Automation) => void;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

/**
 * In-app scheduler: main-process timer, one-minute ticks, latest-only catch-up.
 * A tick fires at most one run per due automation, so a wake-up after a long sleep never queues a burst.
 * The clock, timers and run starter are injected so the whole loop is testable without Electron.
 */
export function createScheduler(deps: SchedulerDeps) {
  const now = deps.now ?? (() => new Date());
  const setTimer = deps.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  const clearTimer = deps.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const report = (error: unknown, automation?: Automation) => {
    try { deps.onError?.(error, automation); } catch { /* a reporting failure never stops the tick */ }
  };

  const fire = (automation: Automation, at: Date) => {
    const found = deps.findWorkflow(automation.workflowId);
    if (!found) {
      deps.saveAutomation({
        ...automation,
        active: false,
        updatedAt: at.toISOString(),
        lastSkippedAt: at.toISOString(),
        skipReason: 'Workflow unavailable',
      });
      return;
    }
    let runId: string;
    try {
      runId = deps.startWorkflow(found.workflow, automation);
    } catch (error) {
      // A workflow that cannot even start must not stay due: otherwise every tick would retry it forever.
      const message = error instanceof Error ? error.message : String(error);
      deps.saveAutomation({
        ...advanceAutomation(automation, at),
        lastSkippedAt: at.toISOString(),
        skipReason: `Could not start: ${message}`.slice(0, 300),
      });
      throw error;
    }
    deps.saveAutomation({
      ...advanceAutomation(automation, at),
      lastRun: { runId, status: 'running', startedAt: at.toISOString() },
      deliveryCount: automation.deliveryCount + 1,
      lastSkippedAt: undefined,
      skipReason: undefined,
    });
  };

  const tick = (at: Date = now()) => {
    for (const automation of deps.listAutomations()) {
      if (!automation.active) continue;
      const due = new Date(automation.nextOccurrence);
      if (Number.isNaN(due.getTime()) || due.getTime() > at.getTime()) continue;

      const late = at.getTime() - due.getTime();
      if (!isOneShot(automation.timing) && late > CATCH_UP_WINDOW_MS) {
        // The app was closed too long to replay this one; move straight to the next future occurrence.
        deps.saveAutomation({
          ...automation,
          nextOccurrence: nextOccurrence(automation.timing, at).toISOString(),
          updatedAt: at.toISOString(),
        });
        continue;
      }

      if (deps.isWorkflowActive(automation.workflowId)) {
        deps.saveAutomation({
          ...advanceAutomation(automation, at),
          lastSkippedAt: at.toISOString(),
          skipReason: 'The workflow was already running',
        });
        continue;
      }

      try { fire(automation, at); }
      catch (error) { report(error, automation); }
    }
  };

  let running = false;
  let timer: unknown;

  const arm = () => {
    if (!running) return;
    timer = setTimer(() => { tick(); arm(); }, deps.tickMs ?? TICK_MS);
  };

  return {
    /** Arm the timer and run the startup catch-up immediately. */
    start() {
      if (running) return;
      running = true;
      try { tick(); } catch (error) { report(error); }
      arm();
    },
    stop() {
      running = false;
      if (timer !== undefined) { clearTimer(timer); timer = undefined; }
    },
    /** Exposed for tests and for a manual "check now". */
    tick,
  };
}

export type Scheduler = ReturnType<typeof createScheduler>;
