/**
 * Small pure decisions shared by the Live views, kept out of the components so the
 * transitions (error opening, provider status wording, bounded windows) are unit-tested
 * without a DOM.
 */

/** The statuses the Live UI badges. Provider wording is normalised here, once. */
export type ToolStatus = 'running' | 'completed' | 'failed' | 'cancelled';

const STATUS_BY_WORD: Record<string, ToolStatus> = {
  running: 'running',
  in_progress: 'running',
  'in-progress': 'running',
  pending: 'running',
  completed: 'completed',
  complete: 'completed',
  success: 'completed',
  succeeded: 'completed',
  done: 'completed',
  failed: 'failed',
  failure: 'failed',
  error: 'failed',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  aborted: 'cancelled',
};

/**
 * Normalise a provider-supplied tool status (Codex item status, OpenCode tool state, …).
 * An explicit status wins; otherwise a non-zero exit code means failed and a zero exit
 * means completed. Returns undefined when the provider said nothing usable.
 */
export function normalizeToolStatus(raw: unknown, exitCode?: number): ToolStatus | undefined {
  if (typeof raw === 'string' && STATUS_BY_WORD[raw.toLowerCase()]) return STATUS_BY_WORD[raw.toLowerCase()];
  if (typeof exitCode === 'number') return exitCode === 0 ? 'completed' : 'failed';
  return undefined;
}

/**
 * Whether an error/stderr flat block should open. A block mounted while its node is still
 * running must open on the running→failed transition; a deliberate user toggle always wins.
 */
export function shouldAutoOpenError(failed: boolean, userTouched: boolean): boolean {
  return failed && !userTouched;
}

/**
 * The bounded Live render window. Following shows the latest `visibleCount` groups. A paused
 * window is centred on the reader's visible anchor; as the anchor moves through scrolling, the
 * window slides, so earlier groups remain reachable without a separate paging control. The
 * window never rolls past a paused anchor when new groups arrive.
 */
export function liveWindow<T>(
  groups: readonly T[],
  visibleCount: number,
  anchorIndex: number | null = null,
): { groups: T[]; hasEarlier: boolean; hiddenCount: number; hasAfter: boolean } {
  const width = Math.max(0, Math.floor(visibleCount));
  const hasAnchor = anchorIndex !== null && anchorIndex >= 0 && anchorIndex < groups.length;
  const start = hasAnchor
    ? Math.max(0, anchorIndex - Math.floor(width / 2))
    : Math.max(0, groups.length - width);
  const end = Math.min(groups.length, start + width);
  return { groups: groups.slice(start, end), hasEarlier: start > 0, hiddenCount: start, hasAfter: end < groups.length };
}
