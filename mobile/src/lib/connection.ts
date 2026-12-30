export type ConnectionKind = 'connecting' | 'connected' | 'disconnected';

export interface ConnectionSnapshot {
  kind: ConnectionKind;
  /** Human "last seen" text once at least one poll succeeded, otherwise null. */
  lastSeen: string | null;
}

/** Compact relative timestamp for the Runs tab connection line. */
export function formatLastSeen(lastUpdatedAt: number | null, now: number): string {
  if (lastUpdatedAt === null) return 'never';
  const seconds = Math.max(0, Math.floor((now - lastUpdatedAt) / 1000));
  if (seconds < 2) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.floor(minutes / 60)}h ago`;
}

/**
 * Derive the Runs tab connection indicator. A poll error wins over an older successful
 * timestamp so an unreachable desktop shows as disconnected while keeping when it last answered.
 */
export function connectionState(input: {
  error: string | null;
  lastUpdatedAt: number | null;
  now: number;
}): ConnectionSnapshot {
  if (input.error) {
    return {
      kind: 'disconnected',
      lastSeen: input.lastUpdatedAt === null ? null : formatLastSeen(input.lastUpdatedAt, input.now),
    };
  }
  if (input.lastUpdatedAt === null) return { kind: 'connecting', lastSeen: null };
  return { kind: 'connected', lastSeen: formatLastSeen(input.lastUpdatedAt, input.now) };
}
