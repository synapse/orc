import type { RunEvent } from '../../core/schema.ts';

export function eventText(event: RunEvent) {
  if (event.type === 'run') return `Workflow ${event.status}${event.error ? `: ${event.error}` : ''}`;
  if (event.type === 'node') return `${event.nodeId} · ${event.status}${event.error ? `: ${event.error}` : ''}`;
  if (event.type === 'loop') return `${event.nodeId} → ${event.target} · round ${event.cycle}/${event.maxCycles}${event.exhausted ? ' · exhausted' : ''}`;
  if (event.type === 'acp') {
    const update = event.update;
    if (update.kind === 'message') return `${event.nodeId} · ${update.text}`;
    if (update.kind === 'thought') return `${event.nodeId} · thinking: ${update.text}`;
    if (update.kind === 'tool') {
      const status = update.status ? ` (${update.status})` : '';
      const content = update.content ? `\n${update.content}` : '';
      return `${event.nodeId} · tool ${update.title}${status}${content}`;
    }
    if (update.kind === 'plan') return `${event.nodeId} · plan: ${update.entries.map((entry) => `[${entry.status}] ${entry.content}`).join('; ')}`;
    return `${event.nodeId} · ${update.title}${update.description ? `: ${update.description}` : ''}`;
  }
  return `${event.nodeId} · ${event.text}`;
}

/** Identity of a streamable event run: events sharing a key that arrive consecutively are chunks of
 * the same output and fold into one row. `undefined` keys never fold (they are not streamable). */
function foldKey(event: RunEvent): string | undefined {
  if (event.type === 'text') return `text:${event.nodeId}`;
  if (event.type === 'acp' && (event.update.kind === 'message' || event.update.kind === 'thought')) {
    return `acp:${event.update.kind}:${event.nodeId}:${event.update.messageId ?? ''}`;
  }
  return undefined;
}

/** Concatenate two same-key stream events, or null when their shapes diverge. */
function mergeStreamed(tail: RunEvent, event: RunEvent): RunEvent | null {
  if (event.type === 'text' && tail.type === 'text') {
    return { ...tail, text: tail.text + event.text };
  }
  if (event.type === 'acp' && tail.type === 'acp' && tail.update.kind === event.update.kind
    && 'text' in tail.update && 'text' in event.update) {
    return { ...tail, update: { ...tail.update, text: tail.update.text + event.update.text } };
  }
  return null;
}

/** Fold consecutive deltas of the same stream into one row: providers that stream token chunks
 * (Hermes emits one `text` record per chunk, ACP agents one `message`/`thought` update per chunk)
 * would otherwise render the reply as one fragment per line.
 * Chunks are concatenated verbatim — they carry their own whitespace. */
export function outputLines(events: RunEvent[]): RunEvent[] {
  const rows: RunEvent[] = [];
  for (const event of events) {
    const tail = rows[rows.length - 1];
    const key = foldKey(event);
    if (key && tail && foldKey(tail) === key) {
      const merged = mergeStreamed(tail, event);
      if (merged) {
        rows[rows.length - 1] = merged;
        continue;
      }
    }
    rows.push(event);
  }
  return rows;
}

/** Events the Output tab shows. Raw mode shows the unparsed stream: the stdout/stderr lines of a
 * CLI provider, or the (already normalized) ACP updates for an ACP provider — those emit no
 * stdout at all, so a stdout-only raw filter would show nothing for them. */
export function outputEvents(events: RunEvent[], raw: boolean): RunEvent[] {
  return events.filter((event) => raw
    ? event.type === 'stdout' || event.type === 'stderr' || event.type === 'acp'
    : event.type !== 'stdout');
}

export const statusIcon = (status?: string) => status === 'succeeded' ? 'circle-check'
  : status === 'failed' ? 'circle-alert'
  : status === 'running' ? 'refresh-cw'
  : status === 'cancelled' ? 'square'
  : 'circle-dashed';

/** Run and event timestamps, shown in the activity panel. */
export const formatTime = (value: string | number | Date) => new Date(value).toLocaleTimeString();

export const formatDateTime = (value: string | number | Date) => new Date(value).toLocaleString();

/** A run's total reported cost: cents normally, 4 decimals under a cent (decided on the rounded value). */
export const formatRunCost = (costUsd: number): string => {
  const cents = costUsd.toFixed(2);
  const roundsToZeroCents = cents === '0.00' || cents === '-0.00';
  return `$${roundsToZeroCents ? costUsd.toFixed(4) : cents}`;
};

/** Whether a scroller is pinned to its bottom edge (within `threshold` px of it). */
export const isAtBottom = (scrollTop: number, scrollHeight: number, clientHeight: number, threshold = 24): boolean =>
  scrollHeight - scrollTop - clientHeight <= threshold;

/** Milliseconds until the next follow scroll: none once the throttle window has elapsed, otherwise
 * the remainder. A batch that arrives inside the window still gets a positive delay, so the
 * trailing scroll is never starved. */
export const followDelay = (elapsed: number, throttle = 250): number => Math.max(0, throttle - elapsed);

export type LivePlaceholder = 'messages' | 'pending' | 'empty';

/** The Live tab's content state: messages whenever any exist, `pending` while a starting/running
 * run may still stream its first one, and `empty` only once the view is settled (no run, or a
 * finished run with nothing live). */
export const livePlaceholder = (groupCount: number, pending: boolean): LivePlaceholder => {
  if (groupCount > 0) return 'messages';
  return pending ? 'pending' : 'empty';
};
