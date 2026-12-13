import type { NodeRun, TokenUsage } from '../../core/schema.ts';
import { addUsage, addUsageByProvider, totalTokens } from '../../core/usage.ts';

/**
 * What the run summary dialog shows, computed from a finished run record. Pure so it is unit-testable:
 * every loop round counts (history plus the current record), tokens and time are summed per node, and
 * the provider split merges whatever each node's CLI reported. Node names and types come from the run's
 * graph; ids missing there fall back to the id itself.
 */

export interface NodeSummary {
  id: string;
  name: string;
  type: string;
  status: string;
  rounds: number;
  ms?: number;
  usage?: TokenUsage;
}

export interface ProviderSummary { id: string; usage: TokenUsage; tokens: number }

export interface RunSummaryData {
  status: string;
  error?: string;
  startedAt: string;
  finishedAt?: string;
  ms?: number;
  usage?: TokenUsage;
  tokens: number;
  providers: ProviderSummary[];
  nodes: NodeSummary[];
  succeeded: number;
  failed: number;
  skipped: number;
}

export interface RunSummaryInput {
  status: string;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  nodes: Record<string, NodeRun>;
  /** The run's workflow graph (node name/type by id). */
  graph?: { id: string; name?: string; type: string }[];
}

const roundMs = (round: NodeRun) =>
  round.startedAt && round.finishedAt ? Math.max(0, new Date(round.finishedAt).getTime() - new Date(round.startedAt).getTime()) : undefined;

/** The rounds of a node that ran: its finished loop rounds in history plus the current record.
 *  A node reset for a later round that never came (pending, with history) only counts its past rounds. */
const roundsOf = (node: NodeRun): NodeRun[] => {
  const past = node.history ?? [];
  return node.status === 'pending' ? past : [...past, node];
};

export function buildRunSummary(input: RunSummaryInput): RunSummaryData {
  const nodes: NodeSummary[] = [];
  let usage: TokenUsage | undefined;
  let providers: Record<string, TokenUsage> | undefined;
  let succeeded = 0;
  let failed = 0;
  let skipped = 0;
  for (const [id, node] of Object.entries(input.nodes)) {
    const rounds = roundsOf(node);
    const nodeUsage = rounds.reduce<TokenUsage | undefined>((total, round) => addUsage(total, round.usage), undefined);
    for (const round of rounds) providers = addUsageByProvider(providers, round.providerUsage);
    const ms = rounds.reduce<number | undefined>((total, round) => {
      const value = roundMs(round);
      return value === undefined ? total : (total ?? 0) + value;
    }, undefined);
    if (node.status === 'succeeded') succeeded++;
    if (node.status === 'failed') failed++;
    if (node.status === 'skipped') skipped++;
    const def = input.graph?.find((g) => g.id === id);
    nodes.push({
      id,
      name: def?.name?.trim() || id,
      type: def?.type ?? 'unknown',
      status: node.status,
      rounds: rounds.length,
      ...(ms === undefined ? {} : { ms }),
      ...(nodeUsage ? { usage: nodeUsage } : {}),
    });
    usage = addUsage(usage, nodeUsage);
  }
  return {
    status: input.status,
    ...(input.error ? { error: input.error } : {}),
    startedAt: input.startedAt,
    ...(input.finishedAt ? { finishedAt: input.finishedAt } : {}),
    ...(input.finishedAt ? { ms: Math.max(0, new Date(input.finishedAt).getTime() - new Date(input.startedAt).getTime()) } : {}),
    ...(usage ? { usage } : {}),
    tokens: usage ? totalTokens(usage) : 0,
    providers: Object.entries(providers ?? {})
      .map(([providerId, providerUsage]) => ({ id: providerId, usage: providerUsage, tokens: totalTokens(providerUsage) }))
      .sort((a, b) => b.tokens - a.tokens),
    nodes,
    succeeded,
    failed,
    skipped,
  };
}
