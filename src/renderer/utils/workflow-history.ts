/**
 * Snapshot stack for canvas undo/redo.
 *
 * `push` records the state before an edit and clears the redo stack. A push with
 * a named key within a short window of the step on top collapses into it (a drag
 * plus its collision fix): the oldest snapshot survives, so undo returns to the
 * state before the whole gesture. The window is anchored when the step is created
 * and never slides, so a chain of gestures further apart than the window stays as
 * separate steps. Pushes without a key are always their own step — inspector
 * keystrokes stay individually undoable. Identical snapshots never create a
 * distinct step, so a no-op edit is not recorded.
 * `undo`/`redo` hand back the state to restore and keep the traversed state in the
 * opposite stack. Redo re-enters the past without a key: the re-applied state is
 * the result of the old gesture, so an edit right after redo is its own step
 * instead of merging with the re-applied entry.
 */
export interface History<T> {
  push(snapshot: T, key?: string): void;
  undo(current: T): T | undefined;
  redo(current: T): T | undefined;
  reset(): void;
  canUndo(): boolean;
  canRedo(): boolean;
}

interface Entry<T> { snapshot: T; key: string; time: number }

/** Strip transient canvas flags (React Flow adds `selected`/`dragging` during interaction and on
 *  restore) so snapshots are canonical and a post-restore capture compares equal to the one
 *  taken before the restore. Callers pass the flag names per item type. */
export function withoutFlags<T extends object>(item: T, keys: readonly (keyof T)[]): T {
  const copy: Partial<T> = { ...item };
  for (const key of keys) delete copy[key];
  return copy as T;
}

/** Snapshots are plain serializable canvas state; key order can vary (restores append
 *  transient flags), so equality sorts object keys before comparing. */
const stable = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stable);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, stable((value as Record<string, unknown>)[k])]));
  }
  return value;
};
const same = (a: unknown, b: unknown) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));

/**
 * A bounded past/future stack. `limit` drops the oldest past entry once exceeded.
 * `window` is how long a named-key push keeps coalescing with the step on top;
 * `now` is injectable so tests control the clock.
 */
export function createHistory<T>(limit = 50, now: () => number = Date.now, window = 400): History<T> {
  const past: Entry<T>[] = [];
  const future: Entry<T>[] = [];

  return {
    push(snapshot, key) {
      future.length = 0;
      const top = past[past.length - 1];
      // A named key within the window of the step on top collapses into it; the oldest
      // snapshot stays and the window stays anchored at the step's creation.
      if (key && top && top.key === key && now() - top.time < window) return;
      // An identical state is not a new step (a no-op edit, or a cascade that re-captures the same canvas).
      if (top && same(top.snapshot, snapshot)) return;
      past.push({ snapshot, key: key ?? '', time: now() });
      if (past.length > limit) past.shift();
    },
    undo(current) {
      const entry = past.pop();
      if (entry === undefined) return undefined;
      future.push({ snapshot: current, key: entry.key, time: now() });
      return entry.snapshot;
    },
    redo(current) {
      const entry = future.pop();
      if (entry === undefined) return undefined;
      // Keyless: the re-applied state is the old gesture's result, not a new gesture.
      past.push({ snapshot: current, key: '', time: now() });
      return entry.snapshot;
    },
    reset() {
      past.length = 0;
      future.length = 0;
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
  };
}