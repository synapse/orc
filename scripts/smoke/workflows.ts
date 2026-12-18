#!/usr/bin/env node
// Workflow smoke test: run every workflow headlessly through a real agent provider and write an
// evaluation report (rendered prompts, replies, exits, usage, findings) per workflow.
//
// This only ever runs on an explicit command (npm run smoke:workflows) — it is never part of
// `npm test` or CI — and it refuses to start without a .env (or --env-file) naming the provider.
// .env names a provider (claude, codex, pi, …, or one of the app's saved providers), a model, and
// optional extra CLI args; nodes then run through the engine's real adapter path — the same CLI,
// invocation template, tools and output parsing they use in the app. The agent CAN modify the run
// cwd, which defaults to a fresh temp folder; pass --cwd to run against a real project instead.
// Run-input questions are answered deterministically and approval gates are auto-approved;
// nothing waits for a person.
//
// Usage:
//   npm run smoke:workflows -- [--list] [--only id1,id2] [--from n] [--validate-only] [--no-examples]
//                              [--cwd dir] [--env-file .env] [--report-dir dir] [--timeout-ms n]
//                              [--providers providers.json] [--no-judge] [--keep-permissions] [--record-expectations]
//                              [--retries n] [--progress]
//   --from n start at the nth selected workflow (1-based); earlier workflows are skipped.
//   --progress  print the pending plan, live per-node transitions and the per-node timing
//   table (silent by default — the report already carries the same numbers)
//   --retries n extra attempts (default 3) for transient provider errors only.
//
// --record-expectations writes the exits each succeeded run took into workflow-expectations.json
// (review the diff before committing: it records what happened, not what should happen).
//
// Retain template permissions by default. --keep-permissions remains accepted. Optional route
// assertions live in scripts/smoke/workflow-expectations.json: {"<workflowId>": {"<nodeId>": "<exit>"}}.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';
import { runProject, runWorkflow } from '../../src/core/engine.ts';
import { validate } from '../../src/core/graph.ts';
import { fillAsks } from '../../src/core/asks.ts';
import { WORKFLOW_TEMPLATES } from '../../src/core/catalogs.ts';
import { snapshotCaseCwd } from './node-runner.ts';
import { formatUsage } from '../../src/core/usage.ts';
import { ProviderDef, Workflow } from '../../src/core/schema.ts';
import { createNodeProgress } from './node-progress.ts';
import { calibrationStats, calibrationReport, controls } from './readiness.ts';
import { localPrScript, seedScenario, verifyScenario, workflowScenarioVariants } from './scenarios.ts';
import { smokeOutcome, smokePermission, applySmokeProvider, autoAnswers, buildJudgePrompt, buildReport, checkExpectedExits, judgeableNodes, limitSmokeRun, completedJudgeReply, judgeReplyRetryable, liveRunWarnings, loadExpectations, loadSavedProviders, observedExits, resolveJudgeProvider, parseJudgeReply, parseSmokeEnv, renderHtml, renderIndexHtml, prepareWorkflowCwd, renderMarkdown, paint, reportFailed, mergeWorkflowReports, workflowRerunIds, resolveSmokeProvider, savedProvidersFile, type RunReport, reportPathDisplay, unknownFlags, parseFrom, sliceFrom, reportKey } from './lib.ts';

interface Options {
  list: boolean;
  calibrate?: boolean;
  only?: string[];
  from: number;
  validateOnly: boolean;
  noExamples: boolean;
  cwd?: string;
  envFile: string;
  reportDir?: string;
  timeoutMs: number;
  providersFile?: string;
  noJudge: boolean;
  keepPermissions: boolean;
  recordExpectations: boolean;
  retries: number;
  progress: boolean;
}

function parseArgs(argv: string[]): Options {
  const options: Options = { list: false, from: 1, validateOnly: false, noExamples: false, envFile: '.env', timeoutMs: 15 * 60_000, noJudge: false, keepPermissions: true, recordExpectations: false, retries: 3, progress: false };
  const value = (flag: string): string => {
    const i = argv.indexOf(flag);
    const next = i >= 0 ? argv[i + 1] : undefined;
    if (i < 0 || !next || next.startsWith('--')) throw new Error(`${flag} needs a value`);
    return next;
  };
  if (argv.includes('--calibrate')) options.calibrate = true;
  if (argv.includes('--list')) options.list = true;
  if (argv.includes('--validate-only')) options.validateOnly = true;
  if (argv.includes('--no-examples')) options.noExamples = true;
  if (argv.includes('--only')) options.only = value('--only').split(',').map((id) => id.trim()).filter(Boolean);
  if (argv.includes('--from')) options.from = parseFrom(value('--from'));
  if (argv.includes('--cwd')) options.cwd = value('--cwd');
  if (argv.includes('--env-file')) options.envFile = value('--env-file');
  if (argv.includes('--report-dir')) options.reportDir = value('--report-dir');
  if (argv.includes('--providers')) options.providersFile = value('--providers');
  if (argv.includes('--no-judge')) options.noJudge = true;
  if (argv.includes('--keep-permissions')) options.keepPermissions = true;
  if (argv.includes('--record-expectations')) options.recordExpectations = true;
  if (argv.includes('--timeout-ms')) {
    const n = Number(value('--timeout-ms'));
    if (!Number.isInteger(n) || n <= 0) throw new Error('--timeout-ms needs a positive integer (milliseconds)');
    options.timeoutMs = n;
  }
  if (argv.includes('--progress')) options.progress = true;
  if (argv.includes('--retries')) {
    const n = Number(value('--retries'));
    if (!Number.isInteger(n) || n < 0) throw new Error('--retries needs a non-negative integer (extra attempts for transient errors in workflows; 0 disables)');
    options.retries = n;
  }
  const unknown = unknownFlags(argv, ['--calibrate', '--list', '--validate-only', '--no-examples', '--no-judge', '--keep-permissions', '--record-expectations', '--progress'], ['--only', '--from', '--cwd', '--env-file', '--report-dir', '--timeout-ms', '--providers', '--retries']);
  if (unknown.length) throw new Error(`unknown option(s): ${unknown.join(', ')} — see the usage comment at the top of scripts/smoke/workflows.ts`);
  return options;
}

interface Discovered { id: string; name: string; source: string; doc: Workflow }

/** Every workflow the harness knows: the built-in library plus the example files. */
function discover(options: Options, providerId: string): Discovered[] {
  const out: Discovered[] = [];
  for (const template of WORKFLOW_TEMPLATES) {
    out.push({ id: template.id, name: template.name, source: 'library', doc: applySmokeProvider(template, providerId, { keepPermissions: options.keepPermissions }) });
  }
  if (!options.noExamples) {
    const dir = path.join(process.cwd(), 'examples');
    if (fs.existsSync(dir)) {
      for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        const doc = Workflow.parse(raw);
        out.push({ id: doc.id, name: doc.name, source: `examples/${file}`, doc: applySmokeProvider(doc, providerId, { keepPermissions: options.keepPermissions }) });
      }
    }
  }
  return options.only ? out.filter((w) => options.only!.includes(w.id)) : out;
}

/**
 * The quality-review pass: one judge call per workflow through the same provider, asking for a
 * verdict, score, issues and a concrete prompt fix per agent node. The judge is itself a tiny
 * workflow run through the real adapter path, so it works for any provider the harness can run.
 * A judge that misbehaves is recorded as judgeError, never as a silent pass.
 */
async function judgeRun(provider: ProviderDef, report: RunReport, reportRoot: string, timeoutMs: number, progressEnabled: boolean): Promise<void> {
  const nodeIds = judgeableNodes(report).map((n) => n.id);
  if (!nodeIds.length) return;
  // Evidence of what the run left behind, captured before the judge starts.
  report.workspace = snapshotCaseCwd(report.cwd);
  // The judge only reads, in its own empty directory — never in the workspace under test.
  const judgeCwd = path.join(reportRoot, reportKey(report), 'judge-cwd');
  fs.mkdirSync(judgeCwd, { recursive: true });
  const at = { x: 0, y: 0 };
  const judgeOnce = async (prompt: string): Promise<string> => {
    const doc = {
      schemaVersion: 1,
      id: `judge-${report.workflowId}`,
      name: `Judge ${report.workflowId}`,
      cwd: judgeCwd,
      nodes: [
        { id: 'start', type: 'start', position: at, config: { text: prompt } },
        { id: 'judge', type: 'agent', position: at, config: { provider: provider.id, prompt: '{{start}}', permissionMode: smokePermission(provider.kind, 'plan') } },
        { id: 'end', type: 'end', position: at, config: {} },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'judge' },
        { id: 'e2', source: 'judge', target: 'end' },
      ],
    } as never;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    // Live per-node progress for the judge chain too: three tiny nodes, same tracker.
    const progress = progressEnabled ? createNodeProgress(`[judge] ${report.workflowId}`, doc as Workflow, undefined) : undefined;
    progress?.printPlan();
    try {
      const run = await runWorkflow(doc, {
        runId: randomUUID(),
        signal: ac.signal,
        providers: [provider],
        onApproval: async () => ({ approved: true }),
        onEvent: progress ? (event) => progress.handle(event) : undefined,
        artifactDir: path.join(reportRoot, reportKey(report), 'judge'),
      });
      progress?.printTimingTable();
      return completedJudgeReply(run);
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    // One retry when the reply does not parse: a non-JSON judge answer is a judge flake, not a verdict.
    for (let attempt = 1; attempt <= 2; attempt++) {
      const reminder = attempt > 1 ? '\n\nReminder: your previous reply was not a parseable JSON array. Answer with ONLY the JSON array described above, nothing else.' : '';
      const text = await judgeOnce(buildJudgePrompt(report) + reminder);
      if (!judgeReplyRetryable(text)) { report.judgeError = 'the judge returned no reply (timed out or was cancelled)'; break; }
      const { judgments, error } = parseJudgeReply(text, nodeIds);
      if (!error) { report.judgments = judgments; delete report.judgeError; break; }
      report.judgeError = error;
    }
  } catch (error) {
    report.judgeError = (error as Error).message;
  }
}


const issueText = (issues: { code: string; nodeId?: string; message: string }[]) =>
  issues.map((i) => `${i.code}${i.nodeId ? ` [${i.nodeId}]` : ''}: ${i.message}`).join('; ');

async function main() {
  const options = parseArgs(process.argv.slice(2));

  // Listing never touches a model, so it works without a .env.
  if (options.list) {
    for (const w of sliceFrom(discover(options, 'smoke'), options.from)) {
      const agents = w.doc.nodes.filter((n) => ['agent', 'review', 'router', 'vote'].includes(n.type)).length;
      const scenarioCount = workflowScenarioVariants(w.id).length;
      console.log(`${w.id}  —  ${w.name}  (${w.source}, ${w.doc.nodes.length} nodes, ${agents} agent nodes, ${scenarioCount} scenario${scenarioCount === 1 ? '' : 's'})`);
    }
    return 0;
  }

  // Config comes from the environment file; nothing here may ever reach a model without it.
  const envFile = path.resolve(process.cwd(), options.envFile);
  if (fs.existsSync(envFile)) {
    if (typeof process.loadEnvFile !== 'function') throw new Error('this script needs Node >= 20.16 (process.loadEnvFile)');
    process.loadEnvFile(envFile);
  }
  const config = parseSmokeEnv(process.env, options.envFile);
  if (process.env.ORC_MOCK) throw new Error('ORC_MOCK is set in the environment; unset it — mock markers would leak into smoke prompts');

  // A saved provider id resolves to the app's own stored settings (invocation, execution mode,
  // ACP included), so nodes run exactly as they would in the app; a built-in kind resolves to the
  // catalog definition. Either way the engine's real adapter path drives the CLI.
  const savedSource = options.providersFile ?? savedProvidersFile();
  const saved = loadSavedProviders(options.providersFile);
  const provider = resolveSmokeProvider(config, saved);
  const judgeProvider = options.noJudge ? provider : resolveJudgeProvider(config, saved, provider);

  const allDiscovered = discover(options, provider.id);
  if (options.only?.length) {
    const known = new Set(allDiscovered.map((w) => w.id));
    const unknown = options.only.filter((id) => !known.has(id));
    if (unknown.length) throw new Error(`unknown workflow id(s): ${unknown.join(', ')} — run with --list to see ids`);
  }
  const discovered = sliceFrom(allDiscovered, options.from);

  if (!discovered.length) {
    console.error('no workflows to run (check --only/--from, or --list)');
    return 1;
  }

  // An explicit cwd is shared by every workflow (it is the caller's own project); otherwise each workflow gets its own fresh git repo.
  const explicitCwd = options.cwd ?? (process.env.ORC_SMOKE_CWD?.trim() || undefined);
  const variantsFor = (workflow: { id: string; source: string }) =>
    !explicitCwd && workflow.source === 'library' ? workflowScenarioVariants(workflow.id) : ['default' as const];
  // One human-readable datetime folder per invocation: <workflow-id>.html reports plus an index.html.
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const reportRoot = path.resolve(process.cwd(), options.reportDir ?? path.join('smoke-reports', stamp));
  fs.mkdirSync(reportRoot, { recursive: true });

  if (options.calibrate) {
    if (options.validateOnly || options.noJudge) throw Error('Calibration requires a live judge.');
    const results: string[] = [];
    for (const [i, control] of controls.entries()) {
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-control-'));
      try {
        const report = calibrationReport(i, cwd);
        await judgeRun(judgeProvider, report, reportRoot, options.timeoutMs, false);
        const verdict = report.judgments?.[0]?.verdict ?? 'missing';
        results.push(verdict);
        console.log('Judge control', i + 1, 'expected', control.expected, 'observed', verdict);
        fs.writeFileSync(path.join(reportRoot, 'control-' + i + '.json'), JSON.stringify(report, null, 2));
      } finally {
        fs.rmSync(cwd, {recursive:true,force:true});
      }
    }
    fs.writeFileSync(path.join(reportRoot, 'calibration.json'), JSON.stringify(results));
    const stats=calibrationStats(results);
    console.log(stats.detail);
    fs.writeFileSync(path.join(reportRoot,'calibration-summary.json'),JSON.stringify(stats,null,2));
    return stats.pass ? 0 : 1;
  }

  console.log(`smoke: ${discovered.length} workflow(s) · ${discovered.reduce((n, w) => n + variantsFor(w).length, 0)} scenario run(s) → provider "${provider.name}" (${provider.id}, kind ${provider.kind}, execution ${provider.execution ?? 'cli'})${savedSource ? ` — saved providers from ${savedSource}` : ''}`);
  console.log(`smoke: model ${config.model}${config.args.length ? `, args ${config.args.map((a) => JSON.stringify(a)).join(' ')}` : ''}; cwd ${explicitCwd ?? '(fresh git repo per workflow)'}; reports ${reportPathDisplay(reportRoot)}`);
  console.log('smoke: nodes run through the real CLI with its tools — the agent can modify the cwd');

  if (!options.validateOnly) for (const w of liveRunWarnings(provider)) console.error(`smoke: WARNING — ${w}`);
  const expectations = loadExpectations(path.join(import.meta.dirname, 'workflow-expectations.json'));
  const runWorkflows = async (list: typeof discovered): Promise<RunReport[]> => {
    const reports: RunReport[] = [];
    const targets = list.flatMap((workflow) => variantsFor(workflow).map((variant) => ({ workflow, variant })));
    for (const [index, { workflow, variant }] of targets.entries()) {
      const label = `[${index + 1}/${targets.length}] ${workflow.id}${variant === 'default' ? '' : ` · ${variant}`}`;
      const startedAt = new Date().toISOString();
      const cwd = prepareWorkflowCwd(explicitCwd);
      const scenario = !explicitCwd && workflow.source === 'library' ? seedScenario(workflow.id, cwd, variant) : undefined;
      const doc = { ...structuredClone(workflow.doc), cwd }; // every node of this workflow runs in its own cwd
      // Exercise the real PR scripts against local data. Never publish smoke feedback.
      if (workflow.id === 'template-review-pr' && workflow.source === 'library') {
        for (const node of doc.nodes) {
          if (node.type === 'code' && ['fetch', 'post'].includes(node.id)) {
            node.config.code = localPrScript(node.config.code);
          }
        }
      }
      // Generated answer fixtures go to a scratch dir, never the (possibly caller's own) run cwd.
      const answers = autoAnswers(doc, cwd, fs.mkdtempSync(path.join(os.tmpdir(), 'orc-smoke-fixtures-')), scenario);
      const filled = fillAsks(doc, answers.answers);
      const { issues, order: topoOrder } = validate(filled, [provider]);
      const errors = issues.filter((i) => i.severity === 'error');
      const warnings = issues.filter((i) => i.severity === 'warning').map((i) => ({ code: i.code, nodeId: i.nodeId, message: i.message }));

      let report: RunReport;
      if (options.validateOnly) {
        // Preflight without a model: the filled document must validate against the smoke provider.
        report = {
          workflowId: workflow.id, name: workflow.name, source: workflow.source,
          status: errors.length ? 'failed' : 'succeeded',
          ...(errors.length ? { error: issueText(errors) } : {}),
          startedAt, finishedAt: new Date().toISOString(), durationMs: 0, cwd, provider: provider.id, model: config.model,
          asks: answers.resolved, warnings, nodes: [],
          findings: errors.length ? [{ level: 'error' as const, message: issueText(errors) }] : [],
        };
      } else {
        const ac = new AbortController();
        const timer = setTimeout(() => ac.abort(), options.timeoutMs);
        let approvals = 0;
        let run;
        let thrown: Error | undefined;
        const progress = options.progress ? createNodeProgress(label, filled, topoOrder) : undefined;
        progress?.printPlan();
        try {
          limitSmokeRun(filled);
          run = await runProject(filled, {
            runId: randomUUID(),
            signal: ac.signal,
            providers: [provider],
            notify: ({ title, message }) => console.error(`🔔 ${title}: ${message.slice(0, 200)}`),
            // Smoke runs decide for themselves: every approval and plan gate is approved.
            onApproval: async () => { approvals++; return { approved: true }; },
            onEvent: progress ? (event) => progress.handle(event) : undefined,
            artifactDir: path.join(reportRoot, reportKey({ workflowId: workflow.id, scenario: variant }), 'artifacts'),
          });
        } catch (error) {
          thrown = error as Error;
        } finally {
          clearTimeout(timer);
        }
        progress?.printTimingTable();
        const finishedAt = new Date().toISOString();
        if (thrown || !run) {
          report = {
            workflowId: workflow.id, name: workflow.name, source: workflow.source, status: 'failed',
            error: thrown?.message ?? 'the run threw before completing (see the console output above)',
            startedAt, finishedAt, durationMs: Date.parse(finishedAt) - Date.parse(startedAt), cwd, provider: provider.id, model: config.model,
            asks: answers.resolved, warnings, nodes: [], findings: [{ level: 'error', message: 'run threw' }],
          };
        } else {
          report = buildReport(workflow.doc, run, { source: workflow.source, cwd, provider: provider.id, model: config.model, startedAt, finishedAt }, answers.resolved, warnings);
          report.findings.push(...checkExpectedExits(report, expectations[workflow.id]));
          if (report.status === 'succeeded' && !report.findings.some(f => f.level === 'error')) {
            const result = scenario ? verifyScenario(scenario, report) : { level: 'warning' as const, message: 'Outcome unverified: custom workspace or example.' };
            report.findings.push(result);
            console.log(label + ' — ' + result.message);
          }
          if (approvals) report.findings.unshift({ level: 'info', message: `${approvals} approval/plan gate(s) auto-approved` });
        }
      }
      report.scenario = variant;
      if (!options.validateOnly && !options.noJudge && judgeableNodes(report).some(n => n.output?.trim())) {
        await judgeRun(judgeProvider, report, reportRoot, options.timeoutMs, options.progress);
        if (report.judgeError) console.log(`${label} — ${paint(`judge failed: ${report.judgeError}`, 'red')}`);
        else if (report.judgments) {
          const count = (v: string) => report.judgments!.filter((j) => j.verdict === v).length;
          console.log(`${label} — node feedback only: ${paint(`${count('good')} good`, 'green')} · ${paint(`${count('needs-improvement')} needs-improvement`, count('needs-improvement') ? 'yellow' : 'dim')} · ${paint(`${count('bad')} bad`, count('bad') ? 'red' : 'dim')}`);
        }
      }
      reports.push(report);

      // Write the report even when the run failed: a broken reply contract is the point of the smoke test.
      const key = reportKey(report);
      const dir = path.join(reportRoot, key);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));
      fs.writeFileSync(path.join(dir, 'report.md'), renderMarkdown(report));
      fs.writeFileSync(path.join(reportRoot, `${key}.html`), renderHtml(report));

      const errorsFound = report.findings.filter((f) => f.level === 'error').length;
      const warns = report.findings.filter((f) => f.level === 'warning').length;
        console.log(`${label} — ${paint(smokeOutcome(report), reportFailed(report) ? 'red' : smokeOutcome(report) === 'unverified' ? 'yellow' : 'green')}${report.usage ? ` · ${formatUsage(report.usage)}` : ''} · ${paint(`${errorsFound} error(s)`, errorsFound ? 'red' : 'dim')}, ${paint(`${warns} warning(s)`, warns ? 'yellow' : 'dim')}`);
      for (const f of report.findings.filter((f) => f.level !== 'info')) console.log(`    ${paint(f.level, f.level === 'error' ? 'red' : 'yellow')}: ${f.message}`);
      // Validate-only never runs a node, so its scratch repo goes straight away (real runs keep theirs: the report links the cwd).
      if (options.validateOnly && !explicitCwd) fs.rmSync(cwd, { recursive: true, force: true });
    }

    return reports;
  };

  const summarize = (list: RunReport[], label: string) => {
    const failed = list.filter(reportFailed).length;
    const unverified = list.filter(r => smokeOutcome(r) === 'unverified').length;
    if (unverified) console.log('smoke: ' + unverified + ' run(s) have no independent outcome check.');
    console.log(`\nsmoke: ${label}${paint(`${list.length - failed}/${list.length} run(s) succeeded`, failed ? 'yellow' : 'green')}${failed ? `; ${paint(`${failed} failed`, 'red')}` : ''}; reports in ${reportPathDisplay(reportRoot)} (open index.html)`);
    return failed;
  };

  let reports = await runWorkflows(discovered);
  // Only retry transient infrastructure failures automatically.
  // Runs before --record-expectations so recorded routes come from the final attempts.
  for (let attempt = 1; attempt <= options.retries && !options.validateOnly; attempt++) {
    const retryIds = workflowRerunIds(reports, true);
    if (!retryIds.length) break;
    console.log(`\nsmoke: retry attempt ${attempt}/${options.retries} — rerunning ${retryIds.length} below-bar workflow(s):`);
    for (const id of retryIds) console.log(`  ${id}`);
    const rerun = await runWorkflows(discovered.filter((w) => retryIds.includes(w.id)));
    reports = mergeWorkflowReports(reports, rerun);
  }
  if (options.recordExpectations && !options.validateOnly) {
    const file = path.join(import.meta.dirname, 'workflow-expectations.json');
    const merged = { ...expectations };
    for (const r of reports) { const exits = observedExits(r); if (Object.keys(exits).length) merged[r.workflowId] = exits; }
    fs.writeFileSync(file, `${JSON.stringify(merged, null, 2)}\n`);
    console.log(`smoke: recorded route expectations for ${Object.keys(merged).length} workflow(s) in ${path.relative(process.cwd(), file)} \u2014 review before committing`);
  }
  const renderIndex = () => fs.writeFileSync(path.join(reportRoot, 'index.html'), renderIndexHtml(reports));
  renderIndex();
  let failed = summarize(reports, '');
  const candidates = options.validateOnly ? [] : workflowRerunIds(reports);
  if (candidates.length) {
    console.log(`\nsmoke: ${candidates.length} workflow(s) below the clean bar:`);
    for (const id of candidates) console.log(`  ${id}`);
    console.log(`Re-run with: npm run smoke:workflows -- --only ${candidates.join(',')}`);
    if (process.stdin.isTTY) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      let answer = '';
      try {
        answer = await rl.question(`Re-run these ${candidates.length} workflow(s) now? [y/N] `);
      } finally {
        rl.close();
      }
      if (/^y(es)?$/i.test(answer.trim())) {
        const rerun = await runWorkflows(discovered.filter((w) => candidates.includes(w.id)));
        reports = mergeWorkflowReports(reports, rerun);
        renderIndex();
        failed = summarize(reports, 'rerun: ');
      }
    }
  }
  return failed ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => { console.error(`smoke: ${(error as Error).message}`); process.exit(2); });
