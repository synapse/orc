import type { RunEvent } from '../../core/schema.ts';

export function eventText(event: RunEvent) {
  if (event.type === 'run') return `Workflow ${event.status}${event.error ? `: ${event.error}` : ''}`;
  if (event.type === 'node') return `${event.nodeId} · ${event.status}${event.error ? `: ${event.error}` : ''}`;
  if (event.type === 'loop') return `${event.nodeId} → ${event.target} · round ${event.cycle}/${event.maxCycles}${event.exhausted ? ' · exhausted' : ''}`;
  if (event.type === 'acp') {
    const update = event.update;
    if (update.kind === 'message') return `${event.nodeId} · ${update.text}`;
    if (update.kind === 'thought') return `${event.nodeId} · thinking: ${update.text}`;
    if (update.kind === 'tool') return `${event.nodeId} · tool ${update.title}${update.status ? ` (${update.status})` : ''}`;
    if (update.kind === 'plan') return `${event.nodeId} · plan: ${update.entries.map((entry) => `[${entry.status}] ${entry.content}`).join('; ')}`;
    return `${event.nodeId} · ${update.title}${update.description ? `: ${update.description}` : ''}`;
  }
  return `${event.nodeId} · ${event.text}`;
}

/** Fold consecutive decoded `text` events from the same node into one row: providers that stream deltas
 * (Hermes emits one `text` record per chunk) would otherwise render the reply as one fragment per line.
 * Chunks are concatenated verbatim — they carry their own whitespace. */
export function outputLines(events: RunEvent[]): RunEvent[] {
  const rows: RunEvent[] = [];
  for (const event of events) {
    const tail = rows[rows.length - 1];
    if (event.type === 'text' && tail?.type === 'text' && tail.nodeId === event.nodeId) {
      rows[rows.length - 1] = { ...tail, text: tail.text + event.text };
      continue;
    }
    rows.push(event);
  }
  return rows;
}

export const statusIcon = (status?: string) => status === 'succeeded' ? 'circle-check'
  : status === 'failed' ? 'circle-alert'
  : status === 'running' ? 'refresh-cw'
  : status === 'cancelled' ? 'square'
  : 'circle-dashed';

/** Run and event timestamps, shown in the activity panel. */
export const formatTime = (value: string | number | Date) => new Date(value).toLocaleTimeString();

export const formatDateTime = (value: string | number | Date) => new Date(value).toLocaleString();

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
