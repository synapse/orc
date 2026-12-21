import type { RunEvent } from '../../core/schema.ts';

/**
 * Raw event log serialization: every retained record, in storage order, one exact JSON
 * line each — no filtering, folding, or friendly formatting. This is the single source
 * for what the raw view shows and what its copy/save actions produce.
 */
export function serializeRawEventLog(events: RunEvent[]): string {
  return events.map((event) => JSON.stringify(event)).join('\n');
}

/** Incremental serialisation state: the text for `events`, built once and appended to. */
export interface RawTextCache {
  events: RunEvent[];
  text: string;
}

/**
 * Extend a cached serialisation by reference: when `events` still starts with the cached
 * array (the normal append case), only the new lines are serialised. A head eviction (the
 * 5,000-record cap) breaks the prefix and forces a rebuild — that is the only case that
 * re-serialises, and it happens once per evicting batch, not per batch.
 */
export function extendRawText(cache: RawTextCache | null, events: RunEvent[]): RawTextCache {
  if (cache && events.length >= cache.events.length && cache.events.every((event, index) => events[index] === event)) {
    const extra = events.slice(cache.events.length).map((event) => JSON.stringify(event)).join('\n');
    return { events, text: cache.text && extra ? `${cache.text}\n${extra}` : cache.text || extra };
  }
  return { events, text: serializeRawEventLog(events) };
}

export interface RawWindow {
  start: number;
  end: number;
  hasEarlier: boolean;
  hasAfter: boolean;
}

export const RAW_WINDOW_SIZE = 300;

/**
 * Bounded raw rendering. Following shows the latest window. A paused window is centred on the
 * reader's anchor; scrolling changes the anchor, which slides the window so all retained records
 * remain reachable. No row heights are assumed: rows render at their real (wrapped) height.
 */
export function rawWindow(total: number, anchorIndex: number | null, size = RAW_WINDOW_SIZE): RawWindow {
  const width = Math.max(1, Math.floor(size));
  const hasAnchor = anchorIndex !== null && anchorIndex >= 0 && anchorIndex < total;
  const start = hasAnchor
    ? Math.max(0, anchorIndex - Math.floor(width / 2))
    : Math.max(0, total - width);
  const end = Math.min(total, start + width);
  return { start, end, hasEarlier: start > 0, hasAfter: end < total };
}

/** Find the anchor record, or the nearest retained successor if its record was evicted. */
export function rawAnchorIndex(events: RunEvent[], key: string | null | undefined): number {
  if (!key) return -1;
  const exact = events.findIndex((event, index) => rawRecordAnchor(event, index) === key);
  if (exact >= 0) return exact;
  const match = /^raw:(\d+)$/.exec(key);
  if (!match) return -1;
  const seq = Number(match[1]);
  return events.findIndex((event) => typeof event.seq === 'number' && event.seq >= seq);
}

/** Stable per-record anchor key: the event's seq when present, else its position-independent
 * identity. Eviction above the viewport keeps the same key for the same record. */
export function rawRecordAnchor(event: RunEvent, index: number): string {
  const seq = (event as { seq?: unknown }).seq;
  return typeof seq === 'number' ? `raw:${seq}` : `raw:index:${index}`;
}

export function rawEventLogScope(retained: number, maxEvents: number): string {
  return `Newest ${retained.toLocaleString()} of at most ${maxEvents.toLocaleString()} stored records — not necessarily the complete history.`;
}
