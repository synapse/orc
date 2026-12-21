import type { NodeRun, RunRecord } from '../../core/schema.ts';

/**
 * Output tab digest: what the run *produced*, built from the RunRecord — never from the
 * event stream, so provider chunks, thinking and tool traffic cannot leak in. Pure and
 * deterministic so copy/save match the screen regardless of expanded previews.
 */

export interface OutputNodeCard {
  id: string;
  name: string;
  status: NodeRun['status'];
  text?: string;
  error?: string;
  durationMs?: number;
  /** Loop rounds: history plus the current record (same definition as buildRunSummary). */
  rounds: number;
  /** Named outputs other than `text`; counted only — values live in Node details. */
  extraOutputs: number;
}

export interface OutputDigest {
  runName: string;
  runStatus?: string;
  runError?: string;
  cards: OutputNodeCard[];
  /** Nodes that have not begun yet, collapsed behind one count line. */
  pendingCount: number;
  state: 'no-run' | 'starting' | 'running' | 'no-text' | 'ready';
}

const roundsOf = (node: NodeRun): number => (node.history?.length ?? 0) + (node.status === 'pending' ? 0 : 1);

/** A node belongs in the digest once it has begun or finished; seeded pending nodes do not. */
const hasBegun = (node: NodeRun) =>
  node.status !== 'pending' || (node.history?.length ?? 0) > 0 || Boolean(node.startedAt || node.finishedAt);

const durationOf = (node: NodeRun) =>
  node.startedAt && node.finishedAt
    ? Math.max(0, new Date(node.finishedAt).getTime() - new Date(node.startedAt).getTime())
    : undefined;

export function buildOutputDigest(run: RunRecord | null): OutputDigest {
  if (!run) {
    return { runName: 'Workflow output', cards: [], pendingCount: 0, state: 'no-run' };
  }
  const cards: OutputNodeCard[] = [];
  let pendingCount = 0;
  // Workflow order from the snapshot, matching the canvas.
  for (const def of run.snapshot.nodes) {
    const node = run.nodes[def.id];
    if (!node) continue;
    if (!hasBegun(node)) { pendingCount++; continue; }
    const text = node.outputs?.text?.trim();
    const extraOutputs = Object.keys(node.outputs ?? {}).filter((key) => key !== 'text').length;
    cards.push({
      id: def.id,
      name: def.name?.trim() || def.id,
      status: node.status,
      ...(text ? { text } : {}),
      ...(node.error ? { error: node.error } : {}),
      ...(durationOf(node) !== undefined ? { durationMs: durationOf(node) } : {}),
      rounds: roundsOf(node),
      extraOutputs,
    });
  }
  const state: OutputDigest['state'] = cards.length === 0
    ? run.status === 'running' ? 'starting' : 'no-text'
    : cards.some((card) => card.text || card.error) ? 'ready'
    : run.status === 'running' ? 'running' : 'no-text';
  return {
    runName: run.snapshot.name,
    runStatus: run.status,
    ...(run.error ? { runError: run.error } : {}),
    cards,
    pendingCount,
    state,
  };
}

/** Deterministic full text for Copy/Save — final outputs in full, never the clamped preview. */
export function formatOutputSummary(run: RunRecord | null): string {
  const digest = buildOutputDigest(run);
  if (!run) return '';
  const lines: string[] = [`${digest.runName} — ${digest.runStatus ?? 'unknown'}`];
  if (digest.runError) lines.push(`Run error: ${digest.runError}`);
  for (const card of digest.cards) {
    lines.push('', `## ${card.name} (${card.status})`);
    if (card.rounds > 1) lines.push(`${card.rounds} loop rounds`);
    if (card.error) lines.push(`Error: ${card.error}`);
    lines.push(card.text ?? '(no text output)');
  }
  if (digest.pendingCount > 0) lines.push('', `${digest.pendingCount} step${digest.pendingCount === 1 ? '' : 's'} not started`);
  return lines.join('\n');
}
