import type { RunDetailResponse, RunEvent, RunSummary } from '../contract';

export const ACTIVE_RUNS_POLL_MS = 2000;
export const RECENT_RUNS_POLL_MS = 10000;
export const RUN_DETAIL_POLL_MS = 2000;
export const MAX_LOCAL_TAIL_EVENTS = 5000;

/** Tracks the newest async load so stale responses from earlier polls are ignored. */
export interface RequestGate {
  next: () => number;
  isCurrent: (token: number) => boolean;
  invalidate: () => void;
}

export function createRequestGate(): RequestGate {
  let current = 0;
  return {
    next: () => ++current,
    isCurrent: (token) => token === current,
    invalidate: () => { current += 1; },
  };
}

export interface RunTailState {
  runId: string | null;
  events: RunEvent[];
  /** Highest seq merged locally; sent as `sinceSeq` on the next poll. */
  cursor: number | null;
  /** Start of the server-returned tail when the server truncated history. */
  earliestSeq: number | null;
  /** Whether the most recent response was a truncated tail. */
  truncated: boolean;
  /** Sticky while this screen watches the run: earlier events were dropped (server tail gap or local cap). */
  historyTruncated: boolean;
}

export const EMPTY_RUN_TAIL: RunTailState = {
  runId: null,
  events: [],
  cursor: null,
  earliestSeq: null,
  truncated: false,
  historyTruncated: false,
};

export function nextSinceSeq(state: RunTailState): number | undefined {
  return state.runId !== null && state.cursor !== null ? state.cursor : undefined;
}

export function sortUniqueEvents(events: RunEvent[]): RunEvent[] {
  const bySeq = new Map<number, RunEvent>();
  for (const event of events) bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq);
}

/** Whether a poll response skipped events the caller expected to receive after `cursor`. */
export function isEventGap(previous: RunTailState, detail: RunDetailResponse): boolean {
  if (previous.runId !== detail.run.id) return false;
  if (detail.truncated) return true;
  if (previous.cursor !== null && detail.events.length > 0 && detail.events[0].seq > previous.cursor + 1) return true;
  return false;
}

/**
 * Fold one `GET /v1/runs/:id` response into the local event tail.
 *
 * - First response for a run replaces any previous state; a truncated initial tail becomes the local tail.
 * - Normal polls append events with seq > cursor, de-duplicated and ordered.
 * - A truncated/gapped response reloads the returned tail verbatim and resets the cursor to the last
 *   returned seq (or `earliestSeq` if a malformed response ever carried no events) so the next poll does
 *   not skip ahead of what the phone actually holds.
 */
export function applyRunDetail(previous: RunTailState, detail: RunDetailResponse): RunTailState {
  const sameRun = previous.runId === detail.run.id;
  const gap = isEventGap(previous, detail);
  const reloadTail = !sameRun || detail.truncated || gap;

  let merged: RunEvent[];
  if (reloadTail) {
    merged = sortUniqueEvents(detail.events);
  } else {
    const incoming = detail.events.filter((event) => previous.cursor === null || event.seq > previous.cursor);
    merged = sortUniqueEvents([...previous.events, ...incoming]);
  }

  let droppedForCap = false;
  if (merged.length > MAX_LOCAL_TAIL_EVENTS) {
    merged = merged.slice(-MAX_LOCAL_TAIL_EVENTS);
    droppedForCap = true;
  }

  const lastSeq = merged.length ? merged[merged.length - 1].seq : null;
  const fallbackCursor = sameRun ? previous.cursor : null;
  const cursor = lastSeq
    ?? (detail.truncated && detail.earliestSeq !== undefined ? detail.earliestSeq : null)
    ?? fallbackCursor;

  const earliestSeq = detail.truncated
    ? detail.earliestSeq ?? (merged.length ? merged[0].seq : null)
    : previous.earliestSeq;

  return {
    runId: detail.run.id,
    events: merged,
    cursor,
    earliestSeq,
    truncated: detail.truncated,
    historyTruncated: (sameRun ? previous.historyTruncated : false) || detail.truncated || gap || droppedForCap,
  };
}

/** The poll query path for a run: initial fetches the tail, later fetches everything after cursor. */
export function runDetailPath(runId: string, state: RunTailState): string {
  const since = nextSinceSeq(state);
  const base = `/v1/runs/${encodeURIComponent(runId)}`;
  return since === undefined ? base : `${base}?sinceSeq=${since}`;
}

export interface ApprovalBanner {
  runId: string;
  nodeId: string;
  workflowName: string;
  projectName: string;
  startedAt: string;
}

/** One banner per waiting node (defensive: the engine normally leaves at most one per run). */
export function approvalBanners(runs: RunSummary[]): ApprovalBanner[] {
  const banners: ApprovalBanner[] = [];
  const seen = new Set<string>();
  for (const run of runs) {
    if (run.status !== 'running') continue;
    for (const nodeId of run.waitingNodeIds) {
      const key = `${run.id}/${nodeId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      banners.push({
        runId: run.id,
        nodeId,
        workflowName: run.workflowName,
        projectName: run.projectName,
        startedAt: run.startedAt,
      });
    }
  }
  return banners;
}

/** Recent list excludes runs already shown in the active section. */
export function recentRuns(allRuns: RunSummary[], limit = 30): RunSummary[] {
  return allRuns.filter((run) => run.status !== 'running').slice(0, limit);
}
