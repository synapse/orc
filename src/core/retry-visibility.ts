import type { NodeRun, RunRecord } from './schema.ts';

/**
 * A node is retryable when it actually ran and then failed or was cancelled.
 * Nodes never started have no startedAt and must not offer a retry — retrying them
 * would fail with a usage error. A human-stopped (F1) node pauses for "Start again"
 * instead, so it is excluded too.
 */
export function retryableNode(node: NodeRun | undefined): boolean {
  if (!node) return false;
  if (node.status !== 'failed' && node.status !== 'cancelled') return false;
  if (!node.startedAt) return false;
  if (node.waiting?.kind === 'stopped') return false;
  return true;
}

/** The single node a failed/cancelled run offers to retry, or undefined when none qualifies. */
export function retryTargetNodeId(run: RunRecord | null | undefined): string | undefined {
  if (!run) return undefined;
  if (run.status !== 'failed' && run.status !== 'cancelled') return undefined;
  return Object.keys(run.nodes).find((id) => retryableNode(run.nodes[id]));
}
