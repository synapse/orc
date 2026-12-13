import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RunRecord } from '../src/core/schema.ts';
import { buildRunReport } from '../src/renderer/utils/run-report.ts';

const T = (offsetSeconds: number) => new Date(Date.parse('2026-01-01T00:00:00.000Z') + offsetSeconds * 1000).toISOString();
const at = { x: 0, y: 0 };

/** A minimal finished run: start → agent (with prompt/output/usage) → end, plus a failed script node. */
function reportRun(): RunRecord {
  return {
    id: 'run-1',
    workflowId: 'wf-1',
    status: 'failed',
    startedAt: T(0),
    finishedAt: T(150),
    error: 'script boom failed',
    snapshot: {
      schemaVersion: 1, id: 'wf-1', name: 'Demo flow', cwd: '/tmp/demo',
      nodes: [
        { id: 'start', name: 'Start', type: 'start', position: at, config: { inputs: {} } },
        { id: 'agent', name: 'Write code', type: 'agent', position: at, config: {} },
        { id: 'script', name: 'Run checks', type: 'script', position: at, config: { command: 'x' } },
        { id: 'end', name: 'End', type: 'end', position: at, config: {} },
      ],
      edges: [],
      skills: [],
      settings: { defaultTimeoutMs: 30 * 60_000 },
    } as unknown as RunRecord['snapshot'],
    nodes: {
      start: { status: 'succeeded', attempt: 1, startedAt: T(0), finishedAt: T(1) },
      agent: {
        status: 'succeeded', attempt: 1, startedAt: T(1), finishedAt: T(61),
        inputs: { prompt: 'implement the feature' },
        outputs: { text: 'done here', note: 'extra port' },
        usage: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, costUsd: 0.01 },
        providerUsage: { claude: { input: 100, output: 50, cacheRead: 0, cacheWrite: 0, costUsd: 0.01 } },
      },
      script: { status: 'failed', attempt: 2, startedAt: T(61), finishedAt: T(150), error: 'script boom', exitCode: 1 },
      end: { status: 'skipped', attempt: 0 },
    },
  };
}

test('buildRunReport renders header, summary, providers and per-node detail', () => {
  const report = buildRunReport(reportRun());
  // Header from the run record and snapshot.
  assert.match(report, /^# Demo flow — run report\n/);
  assert.match(report, /- Run: run-1/);
  assert.match(report, /- Status: failed/);
  assert.match(report, /- Started: 2026-01-01T00:00:00\.000Z/);
  assert.match(report, /- Duration: 2m 30s/);
  assert.match(report, /- Project folder: \/tmp\/demo/);
  // Run-level error and outcome counts.
  assert.match(report, /## Error\n\nscript boom failed/);
  assert.match(report, /2 succeeded · 1 failed · 1 skipped/);
  // Token spend: total line plus the provider split via formatUsage.
  assert.match(report, /150 tokens · 100 in · 50 out · \$0\.0100/);
  assert.match(report, /- claude: /);
  // Per-node sections carry type, status and the agent's prompt/outputs/usage.
  assert.match(report, /### Write code\n\n- Type: agent\n- Status: succeeded/);
  assert.match(report, /Prompt:\n\n```\nimplement the feature\n```/);
  assert.match(report, /Output:\n\n```\ndone here\n```/);
  assert.match(report, /note:\n\n```\nextra port\n```/);
  assert.match(report, /- Usage: 150 tokens/);
  // Failed node keeps its error; skipped/pending nodes still get a section with their status.
  assert.match(report, /### Run checks\n\n- Type: script\n- Status: failed/);
  assert.match(report, /Error:\n\nscript boom/);
  assert.match(report, /### End\n\n- Type: end\n- Status: skipped/);
  // Ends with a single trailing newline.
  assert.ok(report.endsWith('\n') && !report.endsWith('\n\n'));
});

test('buildRunReport splits loop rounds and omits never-scheduled nodes', () => {
  const run = reportRun();
  run.nodes.agent.history = [{ status: 'failed', attempt: 1, startedAt: T(1), finishedAt: T(10), error: 'first round died', inputs: { prompt: 'first prompt' } }];
  run.nodes.never = { status: 'pending', attempt: 0 }; // not in the snapshot: must not appear
  const report = buildRunReport(run);
  assert.match(report, /#### Round 1\n\n- Started: 2026-01-01T00:00:0[12]/);
  assert.match(report, /#### Round 2/);
  assert.match(report, /Error:\n\nfirst round died/);
  assert.match(report, /Prompt:\n\n```\nfirst prompt\n```/);
  // The current (succeeded) round still shows its output; no single-round detail lines leak in.
  assert.match(report, /Output:\n\n```\ndone here\n```/);
  assert.doesNotMatch(report, /never/);
});

test('buildRunReport notes a retry origin and stays minimal for a clean run', () => {
  const run = reportRun();
  run.status = 'succeeded';
  delete run.error;
  run.retryOf = { runId: 'run-0', nodeId: 'script' };
  const report = buildRunReport(run);
  assert.match(report, /- Retry of: run-0 \(node script\)/);
  assert.doesNotMatch(report, /## Error/);
});