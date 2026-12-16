import type { NodeRun, RunRecord } from '../../core/schema.ts';
import { totalTokens } from '../../core/usage.ts';

export interface PerformanceRow {
  nodeId: string;
  name: string;
  version?: NodeRun['promptVersion'];
  calls: number;
  failures: number;
  bypassed: number;
  repeats: number;
  ms: number;
  tokens: number;
  estimated: boolean;
  usd?: number;
}

/** Compare actual executions of each prompt revision. Restored checkpoints aren't new work. */
export function runPerformance(runs:RunRecord[]) {
  const rows = new Map<string, PerformanceRow>();
  for (const run of runs) {
    const names = new Map(run.snapshot.nodes.map(n => [n.id,n.name || n.id]));
    for (const [nodeId,node] of Object.entries(run.nodes)) {
      if (node.reusedFromRunId) continue;
      const history = node.history ?? [];
      const rounds = [...history,node];
      for (const [i,r] of rounds.entries()) {
        if (!r.startedAt || !r.finishedAt || r.reusedFromRunId) continue;
        if (run.retryOf && i < history.length && r.startedAt < run.startedAt) continue;
        const key = nodeId + '/' + (r.promptVersion?.id ?? '');
        const row: PerformanceRow = rows.get(key) ?? {
          nodeId, name:names.get(nodeId) ?? nodeId, version:r.promptVersion,
          calls:0, failures:0, bypassed:0, repeats:0, ms:0, tokens:0, estimated:false,
        };
        row.calls++;
        if (r.bypassed) row.bypassed++;
        if (i > 0) row.repeats++;
        if (r.status === 'failed' || ['fail','bad','needs-refinement'].includes(r.exit ?? '')) row.failures++;
        row.ms += Math.max(0, Date.parse(r.finishedAt)-Date.parse(r.startedAt)) || 0;
        if (r.usage) {
          row.tokens += totalTokens(r.usage);
          row.estimated ||= !!r.usage.estimated;
          if (r.usage.costUsd !== undefined) row.usd = (row.usd ?? 0) + r.usage.costUsd;
        }
        rows.set(key,row);
      }
    }
  }
  return [...rows.values()].sort((a,b)=>b.tokens-a.tokens || b.ms-a.ms);
}
