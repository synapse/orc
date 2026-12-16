import type { Workflow, RunEvent } from '../../src/core/schema.ts';
import { paint } from './lib.ts';

/**
 * Streams per-node progress during a run: the pending plan, a line per status transition
 * (running / succeeded / failed / skipped, plus loop-back edges), and a per-node elapsed-time
 * table at the end. Elapsed numbers come from wall-clock times around each node event — the
 * engine's own startedAt/finishedAt are only known once a node settles, so the live tracker
 * covers both.
 *
 * Pure and injectable: `now` and `write` are parameters so tests can drive it deterministically.
 */
export function createNodeProgress(
  label: string,
  doc: Workflow,
  order: string[] | undefined,
  options: { now?: () => number; write?: (line: string) => void } = {},
) {
  const now = options.now ?? (() => Date.now());
  const write = options.write ?? ((line: string) => console.log(line));
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));
  const at = order ?? doc.nodes.map((n) => n.id);
  const pending = new Set(at);
  const started = new Map<string, number>();
  const timings = new Map<string, { status: string; durationMs: number }>();
  const fmt = (ms: number) => (ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`);
  const name = (id: string) => byId.get(id)?.name || id;
  const withType = (id: string) => byId.get(id)?.type ?? '?';

  return {
    pending(): string[] {
      return [...pending];
    },
    timings(): { id: string; status: string; durationMs: number }[] {
      return [...timings.entries()].map(([id, t]) => ({ id, ...t }));
    },
    printPlan() {
      write(`  ${label} — plan (${at.length} node(s)):`);
      at.forEach((id, i) => {
        write(`    ${i + 1}. ${paint(name(id), 'dim')} (${withType(id)}) — ${paint('pending', 'dim')}`);
      });
    },
    handle(event: RunEvent) {
      if (event.type === 'node') {
        const id = event.nodeId;
        if (event.status === 'running') {
          started.set(id, now());
          pending.delete(id);
          write(`  ${label} ▶ ${name(id)}${event.attempt > 1 ? ` (attempt ${event.attempt})` : ''}`);
        } else if (event.status === 'succeeded' || event.status === 'failed') {
          const start = started.get(id);
          const durationMs = start !== undefined ? Math.max(0, now() - start) : 0;
          timings.set(id, { status: event.status, durationMs });
          pending.delete(id);
          const icon = event.status === 'succeeded' ? '✓' : '✗';
          const color = event.status === 'succeeded' ? 'green' : 'red';
          write(`  ${label} ${paint(icon, color)} ${name(id)} ${paint(fmt(durationMs), 'dim')}${event.error ? ` — ${String(event.error).slice(0, 200)}` : ''}`);
        } else {
          // skipped / cancelled / stopped — no timing record, but the node is no longer pending
          pending.delete(id);
          write(`  ${label} ${paint('○', 'dim')} ${name(id)} — ${event.status}`);
        }
      } else if (event.type === 'loop') {
        write(`  ${label} ${paint('⟳', 'dim')} ${name(event.nodeId)} loop back → ${name(event.target)} (cycle ${event.cycle}/${event.maxCycles})${event.exhausted ? ' — exhausted' : ''}`);
      }
    },
    printTimingTable() {
      if (pending.size) {
        write(`  ${label} ${paint('○', 'dim')} never ran: ${[...pending].map(name).join(', ')}`);
      }
      if (!timings.size) return;
      const total = [...timings.values()].reduce((sum, t) => sum + t.durationMs, 0);
      const width = Math.max('node'.length, ...[...timings.keys()].map((id) => Math.min(name(id).length, 24)));
      write(`  ${label} — per-node timing:`);
      for (const [id, t] of timings) {
        const statusColor = t.status === 'succeeded' ? 'green' : 'red';
        const icon = t.status === 'succeeded' ? '✓' : '✗';
        write(`    ${name(id).padEnd(width)}  ${paint(icon, statusColor)}  ${paint(fmt(t.durationMs), 'dim')}`);
      }
      write(`    ${'total'.padEnd(width)}  ${paint('=', 'dim')}  ${paint(fmt(total), 'dim')}`);
    },
  };
}
