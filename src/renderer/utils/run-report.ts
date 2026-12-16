import type { NodeRun, RunRecord } from '../../core/schema.ts';
import { formatUsage } from '../../core/usage.ts';
import { buildRunSummary } from './run-summary.ts';

/** Coarse duration, mirroring the Elapsed component's formatter so the report stays free of UI imports. */
const duration = (ms?: number) => {
  if (ms === undefined) return '—';
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours ? `${hours}h ${minutes}m` : minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
};

const fenced = (text: string) => ['```', text, '```'];

/** One round's record: timing, usage, prompt, error and outputs. */
const roundLines = (round: NodeRun): string[] => {
  const lines: string[] = [];
  if (round.startedAt) lines.push(`- Started: ${round.startedAt}`);
  if (round.finishedAt) lines.push(`- Finished: ${round.finishedAt}`);
  if (round.startedAt && round.finishedAt) {
    lines.push(`- Duration: ${duration(Math.max(0, Date.parse(round.finishedAt) - Date.parse(round.startedAt)))}`);
  }
  if (round.usage) lines.push(`- Usage: ${formatUsage(round.usage)}`);
  if (round.promptVersion) lines.push('- Prompt revision: ' + round.promptVersion.id);
  if (round.bypassed) lines.push('- Optional agent bypassed. Input passed through unchanged.');
  const prompt = round.inputs?.prompt;
  if (typeof prompt === 'string' && prompt) lines.push('', 'Prompt:', '', ...fenced(prompt));
  if (round.error) lines.push('', 'Error:', '', round.error);
  const outputs = round.outputs ?? {};
  if (outputs.text) lines.push('', 'Output:', '', ...fenced(outputs.text));
  for (const [key, value] of Object.entries(outputs)) {
    if (key === 'text') continue;
    lines.push('', `${key}:`, '', ...fenced(value));
  }
  return lines;
};

/**
 * A finished run as one portable Markdown report: outcome counts, token spend per provider, and every
 * node's prompt, outputs, usage and error (each loop round separately). Pure so it is unit-testable;
 * the run summary dialog hands the text to the main process, which saves it through a file dialog.
 */
export function buildRunReport(run: RunRecord): string {
  const summary = buildRunSummary({ ...run, graph: run.snapshot.nodes });
  const lines: string[] = [];
  lines.push(`# ${run.snapshot.name} — run report`, '');
  lines.push(`- Run: ${run.id}`);
  lines.push(`- Status: ${summary.status}`);
  lines.push(`- Started: ${run.startedAt}`);
  if (run.finishedAt) lines.push(`- Finished: ${run.finishedAt}`);
  if (summary.ms !== undefined) lines.push(`- Duration: ${duration(summary.ms)}`);
  if (run.snapshot.cwd) lines.push(`- Project folder: ${run.snapshot.cwd}`);
  if (run.retryOf) lines.push(`- Retry of: ${run.retryOf.runId} (node ${run.retryOf.nodeId})`);
  if (summary.error) lines.push('', '## Error', '', summary.error);
  lines.push('', '## Summary', '', `${summary.succeeded} succeeded · ${summary.failed} failed · ${summary.skipped} skipped`);
  if (summary.usage) lines.push('', formatUsage(summary.usage));
  if (summary.providers.length) {
    lines.push('', 'Token spend by provider:', '');
    for (const provider of summary.providers) lines.push(`- ${provider.id}: ${formatUsage(provider.usage)}`);
  }
  lines.push('', '## Nodes', '');
  for (const node of run.snapshot.nodes) {
    const nodeRun = run.nodes[node.id];
    if (!nodeRun) continue; // never reached the scheduler
    lines.push(`### ${node.name?.trim() || node.id}`, '');
    lines.push(`- Type: ${node.type}`);
    lines.push(`- Status: ${nodeRun.status}`);
    if (nodeRun.exit) lines.push(`- Exit: ${nodeRun.exit}`);
    const rounds = [...(nodeRun.history ?? []), nodeRun];
    if (rounds.length === 1) lines.push(...roundLines(nodeRun));
    else rounds.forEach((round, index) => lines.push('', `#### Round ${index + 1}`, '', ...roundLines(round)));
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
export function buildDiagnostics(run: RunRecord) {
  const nodes = Object.values(run.nodes);
  return ['# Anonymous run counts', ...['succeeded','failed','skipped','cancelled','running','pending'].map(
    status => '- ' + status + ' ' + nodes.filter(n => n.status === status).length),
    '- optional bypasses ' + nodes.filter(n => n.bypassed).length,
    '- retried steps ' + nodes.filter(n => n.attempt > 1).length].join('\n');
}
