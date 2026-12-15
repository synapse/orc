/**
 * Reports for the per-node prompt tests (scripts/smoke/nodes.ts): one HTML page per node template
 * with all its scenarios, plus an index across templates. Self-contained and escaped, same look as
 * the workflow smoke reports.
 */
import { formatUsage } from '../../src/core/usage.ts';
import { casePassed, type CaseRunRecord } from './node-runner.ts';
import { escapeHtml } from './lib.ts';

const CSS = `
:root { --bg: #f6f8fa; --panel: #ffffff; --border: #d0d7de; --text: #1f2328; --muted: #59636e; --code: #f6f8fa; --ok: #1a7f37; --bad: #cf222e; --warn: #9a6700; --info: #0969da; }
@media (prefers-color-scheme: dark) { :root { --bg: #0d1117; --panel: #151b23; --border: #3d444d; --text: #e6edf3; --muted: #9198a1; --ok: #3fb950; --bad: #f85149; --warn: #d29922; --info: #4493f8; } }
* { box-sizing: border-box; }
body { font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; margin: 0; background: var(--bg); color: var(--text); }
main { max-width: 1000px; margin: 0 auto; padding: 28px 20px 72px; }
h1 { font-size: 1.45em; margin: 0 0 4px; }
h2 { font-size: 1.1em; margin: 24px 0 8px; }
h3 { font-size: 1em; margin: 0 0 6px; }
a { color: var(--info); }
.sub { color: var(--muted); margin: 0 0 18px; overflow-wrap: anywhere; }
.badge { display: inline-block; font-size: 0.78em; font-weight: 700; padding: 2px 9px; border-radius: 999px; border: 1px solid currentColor; vertical-align: middle; }
.badge.ok { color: var(--ok); } .badge.bad { color: var(--bad); } .badge.warn { color: var(--warn); } .badge.muted { color: var(--muted); }
ul { margin: 6px 0; padding-left: 22px; }
li { margin: 3px 0; overflow-wrap: anywhere; }
.finding-error { color: var(--bad); font-weight: 600; } .finding-warning { color: var(--warn); font-weight: 600; } .finding-info { color: var(--info); }
details { background: var(--panel); border: 1px solid var(--border); border-radius: 8px; padding: 8px 14px; margin: 10px 0; }
summary { cursor: pointer; font-weight: 600; }
pre { background: var(--code); border: 1px solid var(--border); border-radius: 6px; padding: 12px; overflow-x: auto; white-space: pre-wrap; overflow-wrap: anywhere; font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
code { font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; overflow-wrap: anywhere; }
table { border-collapse: collapse; width: 100%; background: var(--panel); border: 1px solid var(--border); border-radius: 8px; }
th, td { text-align: left; padding: 8px 12px; border-bottom: 1px solid var(--border); font-size: 14px; vertical-align: top; }
th { color: var(--muted); font-weight: 600; }
tr:last-child td { border-bottom: none; }
.case { border: 1px solid var(--border); border-radius: 8px; background: var(--panel); padding: 4px 16px 12px; margin: 14px 0; }
`;

const page = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;

const VERDICT_CLASS = { good: 'ok', 'needs-improvement': 'warn', bad: 'bad' } as const;

const caseCard = (r: CaseRunRecord) => {
  const passed = r.contract.pass && !r.judgeError && (!r.judgment || r.judgment.verdict === 'good');
  const parts: string[] = [];
  parts.push(`<div class="case">
<h3>${escapeHtml(r.caseId)} ${passed ? '<span class="badge ok">clean</span>' : r.judgeError || !r.contract.pass ? '<span class="badge bad">broken</span>' : '<span class="badge warn">review</span>'} <span class="sub">contract ${r.contract.kind} ${r.contract.pass ? '✓' : '✗'}</span></h3>
<p class="sub">${escapeHtml(r.description)} · ${escapeHtml(r.run.status)}${r.run.exit ? ` · exit ${escapeHtml(r.run.exit)}` : ''} · ${(r.durationMs / 1000).toFixed(1)} s${r.run.usage ? ` · ${escapeHtml(formatUsage(r.run.usage))}` : ''}</p>
<ul>
<li>Contract (${escapeHtml(r.contract.kind)}): ${r.contract.pass ? '✓' : '<span class="finding-error">✗</span>'} ${escapeHtml(r.contract.detail)}</li>
${r.judgment ? `<li>Judge: <span class="badge ${VERDICT_CLASS[r.judgment.verdict]}">${escapeHtml(r.judgment.verdict)}</span> ${r.judgment.score}/5</li>
${r.judgment.issues.map((issue) => `<li class="finding-warning">issue: ${escapeHtml(issue)}</li>`).join('')}
<li><b>Proposed fix:</b> ${escapeHtml(r.judgment.proposedFix || '(none — output is just right)')}</li>` : ''}
${r.judgeError ? `<li class="finding-error">judge failed: ${escapeHtml(r.judgeError)}</li>` : ''}
${r.run.error ? `<li class="finding-error">run error: ${escapeHtml(r.run.error)}</li>` : ''}
</ul>`);
  const extra = Object.entries(r.run.outputs ?? {}).filter(([key]) => !['text', 'stdout', 'stderr'].includes(key));
  for (const [key, value] of extra) parts.push(`<details><summary>Output <code>${escapeHtml(key)}</code></summary><pre>${escapeHtml(value)}</pre></details>`);
  if (r.run.prompt !== undefined) parts.push(`<details><summary>Prompt</summary><pre>${escapeHtml(r.run.prompt)}</pre></details>`);
  if (r.run.command?.length) parts.push(`<p class="sub">Started as: <code>${escapeHtml(r.run.command.map((part) => (/\s/.test(part) ? JSON.stringify(part) : part)).join(' '))}</code></p>`);
  if (r.run.output !== undefined) parts.push(`<details open><summary>Reply</summary><pre>${escapeHtml(r.run.output)}</pre></details>`);
  if (r.workspace !== undefined) parts.push(`<details><summary>Workspace after run</summary><pre>${escapeHtml(r.workspace)}</pre></details>`);
  parts.push(`<p class="sub">cwd: <code>${escapeHtml(r.cwd)}</code></p>`);
  parts.push('</div>');
  return parts.join('\n');
};

/** One page per node template: every scenario of that template's prompt, with contract + judgment. */
export function renderNodeTestsHtml(templateId: string, templateName: string | undefined, fileDescription: string | undefined, results: CaseRunRecord[]): string {
  const clean = results.filter((r) => r.contract.pass && !r.judgeError && (!r.judgment || r.judgment.verdict === 'good')).length;
  const body = `
<h1>Node tests: <code>${escapeHtml(templateId)}</code> ${clean === results.length ? '<span class="badge ok">all clean</span>' : `<span class="badge ${clean === 0 ? 'bad' : 'warn'}">${clean}/${results.length} clean</span>`}</h1>
<p class="sub">${escapeHtml(templateName ?? templateId)}${fileDescription ? ` — ${escapeHtml(fileDescription)}` : ''}</p>
${results.map(caseCard).join('\n')}`;
  return page(`Node tests: ${templateId}`, body);
}

/** Cases that were not clean in every repeat, e.g. `reviewer/x — 2/3 clean`. Empty when nothing repeated or nothing flaked. */
export function flakySummary(results: CaseRunRecord[]): string[] {
  const byCase = new Map<string, boolean[]>();
  for (const r of results) {
    const id = `${r.templateId}/${r.caseId.replace(/#\d+$/, '')}`;
    byCase.set(id, [...(byCase.get(id) ?? []), casePassed(r)]);
  }
  return [...byCase].filter(([, runs]) => runs.length > 1 && runs.some(Boolean) && !runs.every(Boolean)).map(([id, runs]) => `${id} — ${runs.filter(Boolean).length}/${runs.length} clean`);
}

export interface NodeTestsIndexRow {
  templateId: string;
  templateName?: string;
  description?: string;
  results: CaseRunRecord[];
}

/** The index.html of a node-test report folder: one row per template, linking to its page. */
export function renderNodeTestsIndex(rows: NodeTestsIndexRow[]): string {
  const total = rows.reduce((sum, r) => sum + r.results.length, 0);
  const clean = rows.reduce((sum, r) => sum + r.results.filter((x) => x.contract.pass && !x.judgeError && (!x.judgment || x.judgment.verdict === 'good')).length, 0);
  const table = rows.map((row) => {
    const rowClean = row.results.filter((x) => x.contract.pass && !x.judgeError && (!x.judgment || x.judgment.verdict === 'good')).length;
    const scores = row.results.map((x) => x.judgment?.score).filter((s): s is number => typeof s === 'number');
    const avg = scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : '—';
    return `<tr>
<td><a href="${escapeHtml(`${row.templateId}.html`)}"><code>${escapeHtml(row.templateId)}</code></a></td>
<td>${escapeHtml(row.templateName ?? '')}</td>
<td>${escapeHtml(row.description ?? '')}</td>
<td>${rowClean}/${row.results.length} ${rowClean === row.results.length ? '<span class="badge ok">clean</span>' : rowClean === 0 ? '<span class="badge bad">broken</span>' : '<span class="badge warn">mixed</span>'}</td>
<td>${escapeHtml(avg)}</td>
<td>${escapeHtml(flakySummary(row.results).join('; '))}</td>
</tr>`;
  }).join('\n');
  const body = `
<h1>Node prompt tests</h1>
<p class="sub">${clean}/${total} case(s) clean across ${rows.length} node template(s)</p>
<table>
<thead><tr><th>Template</th><th>Name</th><th>Fixtures</th><th>Cases</th><th>Avg score</th><th>Flaky</th></tr></thead>
<tbody>
${table}
</tbody>
</table>`;
  return page('Node prompt tests', body);
}