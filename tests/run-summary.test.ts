import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EndNode, type NodeRun } from '../src/core/schema.ts';
import { buildRunSummary } from '../src/renderer/utils/run-summary.ts';

const read = (p: string) => fs.readFileSync(path.join(import.meta.dirname, '..', p), 'utf8');

const T = (offsetSeconds: number) => new Date(Date.parse('2026-01-01T00:00:00.000Z') + offsetSeconds * 1000).toISOString();

/** A two-round node: the failed first round rides in history, the passing retry is the current record. */
const loopedNode: NodeRun = {
  status: 'succeeded',
  attempt: 1,
  history: [{ status: 'succeeded', attempt: 1, startedAt: T(5), finishedAt: T(10), usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }, providerUsage: { codex: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 } } }],
  startedAt: T(15),
  finishedAt: T(20),
  usage: { input: 20, output: 10, cacheRead: 4, cacheWrite: 2, costUsd: 0.002, estimated: true },
  providerUsage: { codex: { input: 20, output: 10, cacheRead: 4, cacheWrite: 2, costUsd: 0.002, estimated: true } },
};

test('buildRunSummary sums every round, merges the provider split and counts outcomes', () => {
  const summary = buildRunSummary({
    status: 'succeeded',
    startedAt: T(0),
    finishedAt: T(150),
    nodes: {
      recommend: { status: 'succeeded', attempt: 1, startedAt: T(1), finishedAt: T(31), usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, costUsd: 0.01 }, providerUsage: { claude: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, costUsd: 0.01 } } },
      checks: loopedNode,
      gate: { status: 'skipped', attempt: 0 },
      finish: { status: 'pending', attempt: 0 },
    },
    graph: [
      { id: 'recommend', name: 'Recommend setup', type: 'agent' },
      { id: 'checks', name: 'Run checks', type: 'code' },
      { id: 'gate', type: 'quality-gate' },
    ],
  });
  // Whole-run wall time comes from the run record, node time from its rounds.
  assert.equal(summary.ms, 150_000);
  assert.equal(summary.usage?.input, 130, '100 + 10 + 20 across both nodes and both rounds');
  assert.equal(summary.usage?.output, 65);
  assert.equal(summary.usage?.cacheRead, 4);
  assert.equal(summary.usage?.costUsd, 0.012);
  assert.equal(summary.usage?.estimated, true, 'one estimated round marks the whole total estimated');
  assert.equal(summary.tokens, 201, 'input + output + cache read + cache write');
  assert.deepEqual(summary.providers.map((p) => p.id), ['claude', 'codex'], 'sorted by spend');
  assert.equal(summary.providers[1].usage.input, 30, 'the looped node merged its two rounds per provider');
  const checks = summary.nodes.find((n) => n.id === 'checks')!;
  assert.equal(checks.rounds, 2);
  assert.equal(checks.usage?.input, 30);
  assert.equal(checks.ms, 10_000, 'two rounds of 5s each');
  assert.equal(checks.name, 'Run checks');
  assert.equal(checks.type, 'code');
  assert.equal(summary.nodes.find((n) => n.id === 'recommend')!.ms, 30_000);
  // Outcome counts read the final status of each node; a graph-less node keeps its id and unknown type.
  assert.equal(summary.succeeded, 2);
  assert.equal(summary.skipped, 1);
  assert.equal(summary.failed, 0);
  assert.equal(summary.nodes.find((n) => n.id === 'gate')!.name, 'gate', 'a graph entry without a name falls back to the id');
  assert.equal(summary.nodes.find((n) => n.id === 'finish')!.rounds, 0);
  assert.equal(summary.nodes.find((n) => n.id === 'finish')!.type, 'unknown', 'a node missing from the graph keeps an unknown type');
  assert.equal(summary.nodes.find((n) => n.id === 'finish')!.ms, undefined);
  assert.equal(summary.error, undefined);
});

test('buildRunSummary carries the failure and a still-running run keeps partial numbers', () => {
  const summary = buildRunSummary({
    status: 'failed',
    startedAt: T(0),
    finishedAt: T(60),
    error: 'Run checks: exited with code 1',
    nodes: { checks: { status: 'failed', attempt: 1, startedAt: T(1), finishedAt: T(2), usage: { input: 5, output: 0, cacheRead: 0, cacheWrite: 0 } } },
  });
  assert.equal(summary.error, 'Run checks: exited with code 1');
  assert.equal(summary.failed, 1);
  assert.equal(summary.usage?.input, 5);
});

test('the End node carries an opt-in show summary flag', () => {
  const bare = EndNode.safeParse({ id: 'end', type: 'end', position: { x: 0, y: 0 } });
  assert.ok(bare.success);
  assert.equal(bare.data.config.showSummary, false, 'unchecked by default: the dialog never opens on its own');
  const on = EndNode.safeParse({ id: 'end', type: 'end', position: { x: 0, y: 0 }, config: { showSummary: true } });
  assert.ok(on.success);
  assert.equal(on.data.config.showSummary, true);
  const legacy = EndNode.safeParse({ id: 'end', type: 'end', position: { x: 0, y: 0 }, config: { output: '{{output}}' } });
  assert.ok(legacy.success);
  assert.equal(legacy.data.config.showSummary, false, 'documents saved before the flag keep parsing');
});

test('the end node settings offer the checkbox and a finished run of the open workflow opens the dialog', () => {
  const nodeFields = read('src/renderer/components/NodeFields.tsx');
  assert.match(nodeFields, /check\('end-show-summary', !!draft\.config\.showSummary/, 'the End node has a Show summary checkbox');
  assert.match(nodeFields, /' Show summary when the run finishes'/, 'the checkbox carries its label');
  const monitor = read('src/renderer/hooks/useRunMonitor.ts');
  assert.match(monitor, /n\.type === 'end' && n\.config\.showSummary/, 'only an explicitly checked End node opens the dialog');
  assert.match(monitor, /record\.status === 'succeeded' \|\| record\.status === 'failed'/, 'a finished run opens it, a cancelled one does not');
  assert.match(monitor, /record\.workflowId === workflowId/, 'background workflows only notify');
  assert.match(monitor, /setSummary\(record\)/);
  const overlays = read('src/renderer/components/AppOverlays.tsx');
  assert.match(overlays, /<RunSummaryDialog/, 'the dialog renders with the app overlays');
  const dialog = read('src/renderer/components/RunSummaryDialog.tsx');
  assert.match(dialog, /buildRunSummary\(\{ \.\.\.run, graph: run\.snapshot\.nodes \}\)/, 'the dialog reads the finished run record');
  assert.match(dialog, /formatElapsed/, 'the total time uses the shared duration format');
  assert.match(dialog, /dataTestId="run-summary-dialog"/, 'the dialog has a stable test id');
  assert.match(dialog, /buildRunReport\(run\)/, 'the export button renders the report from the pure builder');
  assert.match(dialog, /data-testid="summary-export-report"/, 'the export button has a stable test id');
  assert.match(dialog, /orc\.exportReport\(\{ name, text/, 'the export button saves through the bridge');
  assert.match(dialog,/summary-diagnostics.*exportReport\(true\)/);
  assert.match(dialog,/safe \? buildDiagnostics\(run\)/);
  const preload = read('src/main/preload.cjs');
  assert.match(preload, /exportReport: invoke\('run:export-report'\)/, 'the bridge exposes exportReport');
  const main = read('src/main/main.ts');
  assert.match(main, /handle\('run:export-report'/, 'the main process handles run:export-report');
  const api = read('src/renderer/api.ts');
  assert.match(api, /exportReport\(request: \{ name: string; text: string \}\): Promise<boolean>;/, 'the typed API declares exportReport');
});
