/**
 * Pure tail-following rules for the transcript views (Output digest, Live, Raw event log).
 * No DOM or React: geometry helpers plus the follow/pause state machine, keyed by run + view
 * so one tab's paused reading never leaks into another's. DOM measurement and user-gesture
 * detection live in TranscriptViewport; this module only decides what the state *means*.
 */

export const TAIL_TOLERANCE_PX = 2;

export type TranscriptView = 'output' | 'live' | 'raw';
export type FollowMode = 'following' | 'paused';

/** Where the reader was looking when they took control: first visible row key and its offset
 * (row top minus viewport top, CSS px). Restoring uses the key; scrollTop is a fallback. */
export interface ReadingAnchor {
  key: string | null;
  offset: number;
  scrollTop: number;
}

export interface FollowState {
  mode: FollowMode;
  anchor: ReadingAnchor | null;
}

export function initialFollowState(): FollowState {
  return { mode: 'following', anchor: null };
}

export const viewKey = (runId: string | null, view: TranscriptView) => `${runId ?? 'none'}:${view}`;

/** True when the viewport is within rounding tolerance of its true bottom. */
export function isAtTail(scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= TAIL_TOLERANCE_PX;
}

export function hasContentBelow(scrollTop: number, scrollHeight: number, clientHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight > TAIL_TOLERANCE_PX;
}

/** The Jump button is requested only for a paused view with real content below it. A bounded
 * window may know that newer records exist beyond its DOM even when the viewport is already
 * at the end of what it rendered. */
export function showJumpButton(
  state: FollowState,
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  hasContentAfter = false,
): boolean {
  return state.mode === 'paused' && (hasContentAfter || hasContentBelow(scrollTop, scrollHeight, clientHeight));
}

/** A user-origin scroll away from the tail pauses; reaching the tail resumes. Callers must
 * only invoke this for gestures (wheel/touch/key/scrollbar), never for programmatic writes
 * or layout shifts — geometry alone must not flip the mode. */
export function onUserScroll(state: FollowState, scrollTop: number, scrollHeight: number, clientHeight: number): FollowState {
  if (isAtTail(scrollTop, scrollHeight, clientHeight)) {
    return state.mode === 'following' ? state : initialFollowState();
  }
  return state.mode === 'paused' ? state : { mode: 'paused', anchor: state.anchor };
}

/** Jump to latest: resume following and drop any remembered anchor. */
export function onJump(state: FollowState): FollowState {
  return state.mode === 'following' && !state.anchor ? state : initialFollowState();
}

/** Record the reading anchor while paused (layout shifts must not move a paused reader). */
export function withAnchor(state: FollowState, anchor: ReadingAnchor): FollowState {
  if (state.mode !== 'paused') return state;
  return { ...state, anchor };
}

/** New immutable map with one view's state replaced; other views keep theirs. */
export function setViewState(states: ReadonlyMap<string, FollowState>, key: string, state: FollowState): Map<string, FollowState> {
  const next = new Map(states);
  next.set(key, state);
  return next;
}

export function stateFor(states: ReadonlyMap<string, FollowState>, key: string): FollowState {
  return states.get(key) ?? initialFollowState();
}
