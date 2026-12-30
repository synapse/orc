import type { NodeRun, RunEvent, RunRecord } from '../contract';

type NodeStatus = NodeRun['status'];

export interface TimelineNode {
  id: string;
  name: string;
  type: string;
  status: NodeStatus;
  node: NodeRun | undefined;
}

/** Timeline rows in the server's execution order, defensively covering any node the server omitted. */
export function timelineNodes(run: RunRecord, order: string[]): TimelineNode[] {
  const snapshotById = new Map(run.snapshot.nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  const rows: TimelineNode[] = [];
  const push = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const snapshot = snapshotById.get(id);
    const node = run.nodes[id];
    if (!snapshot && !node) return;
    rows.push({
      id,
      name: snapshot?.name || snapshot?.type || id,
      type: snapshot?.type ?? 'node',
      status: node?.status ?? 'pending',
      node,
    });
  };
  for (const id of order) push(id);
  for (const node of run.snapshot.nodes) push(node.id);
  for (const id of Object.keys(run.nodes)) push(id);
  return rows;
}

export function isApprovalWaiting(node: NodeRun | undefined): boolean {
  return !!node?.waiting && node.waiting.kind !== 'stopped';
}

export function isStoppedWaiting(node: NodeRun | undefined): boolean {
  return node?.waiting?.kind === 'stopped';
}

/** Node-scoped event tail in seq order (the input events are already sorted by applyRunDetail). */
export function nodeLogEvents(events: RunEvent[], nodeId: string): RunEvent[] {
  return events.filter((event) => 'nodeId' in event && event.nodeId === nodeId);
}

export function formatEventLine(event: RunEvent): string {
  switch (event.type) {
    case 'stdout':
    case 'text':
      return event.text.replace(/\n$/, '');
    case 'stderr':
      return `[stderr] ${event.text.replace(/\n$/, '')}`;
    case 'acp':
      return `[acp] ${event.update.kind}`;
    case 'loop':
      return `[loop → ${event.target}${event.exhausted ? ' (exhausted)' : ''}]`;
    case 'node':
      return `[${event.status}${event.error ? `: ${event.error}` : ''}]`;
    case 'run':
      return `[run ${event.status}${event.error ? `: ${event.error}` : ''}]`;
  }
}

export function formatLogText(events: RunEvent[]): string {
  return events.map(formatEventLine).join('\n');
}

export interface RecordEntry {
  key: string;
  text: string;
}

export function formatStructuredValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return '';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function formatRecordEntries(record: Record<string, unknown> | undefined): RecordEntry[] {
  if (!record) return [];
  return Object.entries(record).map(([key, value]) => ({ key, text: formatStructuredValue(value) }));
}

/** Plain-text block for copying a node's inputs/outputs: `key: value` pairs separated by blank lines. */
export function formatRecordText(entries: RecordEntry[]): string {
  return entries.map((entry) => `${entry.key}: ${entry.text}`).join('\n\n');
}

export function snapshotNodeTitle(run: RunRecord, nodeId: string): string {
  const node = run.snapshot.nodes.find((item) => item.id === nodeId);
  return node?.name || node?.type || nodeId;
}
