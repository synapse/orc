import { useSyncExternalStore } from 'react';
import type { RunEvent } from '../core/schema.ts';
import { LiveBuilder, type LiveGroup } from './live.ts';

/**
 * The events the activity panel shows for the run on screen. They live outside the
 * React tree: the main process pushes one batch per ~100ms IPC message, the log caps
 * the result at the newest entries, and the panel subscribes to that capped array.
 * Nothing else in the app re-renders per event — the canvas stays out of the event path.
 *
 * The Live projection is fed the same batches *before* capping, so its derived groups
 * survive raw eviction: dropping a tool start or earlier text from the raw window must
 * not rewrite groups already built from it.
 */
export const MAX_EVENTS = 5000;

type Listener = () => void;

let listeners = new Set<Listener>();
let focusKey: string | null = null;
let events: RunEvent[] = [];
let liveBuilder = new LiveBuilder();
let liveSnapshot: { groups: LiveGroup[]; activeKeys: ReadonlySet<string> } = { groups: [], activeKeys: new Set() };

const cap = (next: RunEvent[]) => (next.length > MAX_EVENTS ? next.slice(next.length - MAX_EVENTS) : next);

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function feedLive(batch: RunEvent[]) {
  if (!batch.length) return;
  liveBuilder.feed(batch);
  liveSnapshot = liveBuilder.snapshot();
}

function refreshLive() {
  liveSnapshot = liveBuilder.snapshot();
  notify();
}

export const eventLog = {
  /** Focus the run the panel follows. The same focus is kept as-is; every other focus clears the log. */
  setFocus(runId: string | null) {
    if (focusKey === runId) return;
    focusKey = runId;
    events = [];
    liveBuilder = new LiveBuilder();
    liveSnapshot = { groups: [], activeKeys: new Set() };
    notify();
  },
  /** Replace the whole log with a loaded run's events (a historical run opened from the run list). */
  seed(next: RunEvent[]) {
    liveBuilder = new LiveBuilder();
    feedLive(next);
    // A seeded run is historical: nothing is still streaming, so no group stays active.
    liveBuilder.finalize();
    refreshLive();
    events = cap(next);
    notify();
  },
  /** Seal the Live projection: the focused run has settled, so no group may pulse as active. */
  finalizeLive() {
    liveBuilder.finalize();
    refreshLive();
  },
  /** Append a batch of events for the focused run (one IPC batch, at a time). */
  push(batch: RunEvent[]) {
    if (!focusKey) return;
    const inFocus = batch.filter((event) => event.runId === focusKey);
    if (!inFocus.length) return;
    feedLive(inFocus);
    events = cap([...events, ...inFocus]);
    notify();
  },
};

/** The latest capped events, re-rendered at most once per batch. */
export function useEventLogEvents(): RunEvent[] {
  return useSyncExternalStore(subscribe, () => events);
}

/** The Live projection: groups built incrementally from every batch, plus still-open keys. */
export function useLiveProjection() {
  return useSyncExternalStore(subscribe, () => liveSnapshot);
}
