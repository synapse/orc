import type { NodeRun, RunRecord } from '../contract';

type RunStatus = RunRecord['status'];
type NodeStatus = NodeRun['status'];

function parseIso(value: string | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/** Compact elapsed/duration text: `0s`, `45s`, `2m 5s`, `1h 3m`, `2d 4h`. */
export function formatDurationMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  if (minutes < 60) return `${minutes}m ${totalSeconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export function formatElapsed(startedAt: string, finishedAt?: string, now = Date.now()): string {
  const start = parseIso(startedAt);
  if (start === null) return '—';
  const end = finishedAt ? parseIso(finishedAt) : now;
  if (end === null) return '—';
  return formatDurationMs(end - start);
}

export function formatNodeDuration(node: NodeRun | undefined, now = Date.now()): string {
  if (!node?.startedAt) return '';
  if (node.status === 'running') return formatElapsed(node.startedAt, undefined, now);
  if (node.finishedAt) return formatElapsed(node.startedAt, node.finishedAt, now);
  return '';
}

export function formatClock(iso: string | undefined): string {
  const time = parseIso(iso);
  if (time === null) return '—';
  return new Date(time).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export function runStatusLabel(status: RunStatus): string {
  return status === 'succeeded' ? 'Succeeded'
    : status === 'failed' ? 'Failed'
      : status === 'cancelled' ? 'Canceled'
        : 'Running';
}

export function nodeStatusLabel(status: NodeStatus): string {
  return status === 'succeeded' ? 'Succeeded'
    : status === 'failed' ? 'Failed'
      : status === 'skipped' ? 'Skipped'
        : status === 'cancelled' ? 'Canceled'
          : status === 'running' ? 'Running'
            : 'Pending';
}
