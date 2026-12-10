import type { NodeRun, TokenUsage } from './schema.ts';

/** Billable tokens across input, output, and cache traffic. Provider counts, never a guess unless marked estimated. */
export const totalTokens = (usage: TokenUsage): number =>
  usage.input + usage.output + usage.cacheRead + usage.cacheWrite;

/** Sum usage across stream events, retries, or child workflow nodes. */
export function addUsage(total: TokenUsage | undefined, next: TokenUsage | undefined): TokenUsage | undefined {
  if (!next) return total;
  if (!total) return { ...next };
  return {
    input: total.input + next.input,
    output: total.output + next.output,
    cacheRead: total.cacheRead + next.cacheRead,
    cacheWrite: total.cacheWrite + next.cacheWrite,
    ...(total.costUsd !== undefined || next.costUsd !== undefined ? { costUsd: (total.costUsd ?? 0) + (next.costUsd ?? 0) } : {}),
    ...(total.estimated || next.estimated ? { estimated: true } : {}),
  };
}

/** Merge per-provider totals, e.g. from a node's attempts or a child workflow. */
export function addUsageByProvider(
  total: Record<string, TokenUsage> | undefined,
  next: Record<string, TokenUsage> | undefined,
): Record<string, TokenUsage> | undefined {
  if (!next) return total;
  const merged = { ...total };
  for (const [providerId, usage] of Object.entries(next)) merged[providerId] = addUsage(merged[providerId], usage)!;
  return merged;
}

/** A whole run's usage: every node's rounds — loop history plus the current round, which are
 * disjoint (a rewind moves the finished round into history and starts a fresh node run). */
export function runUsage(nodes: Record<string, NodeRun>): TokenUsage | undefined {
  let total: TokenUsage | undefined;
  for (const node of Object.values(nodes)) {
    for (const round of [...(node.history ?? []), node]) {
      total = addUsage(total, round.usage);
    }
  }
  return total;
}

/** Fallback for CLIs that report no usage (custom adapters) or die before their final usage event. */
export function estimateUsage(input: string, output: string): TokenUsage {
  const tokens = (text: string) => Math.ceil(text.length / 4);
  return { input: tokens(input), output: tokens(output), cacheRead: 0, cacheWrite: 0, estimated: true };
}

const count = (n: number) => n.toLocaleString('en-US');

export function formatUsage(usage: TokenUsage): string {
  const parts = [`${usage.estimated ? '≈' : ''}${count(totalTokens(usage))} tokens`, `${count(usage.input)} in · ${count(usage.output)} out`];
  if (usage.cacheRead) parts.push(`${count(usage.cacheRead)} cache read`);
  if (usage.cacheWrite) parts.push(`${count(usage.cacheWrite)} cache write`);
  if (usage.costUsd !== undefined) parts.push(`$${usage.costUsd.toFixed(4)}${usage.estimated ? ' est.' : ''}`);
  return parts.join(' · ');
}
