#!/usr/bin/env node
// Per-node prompt tests: run every fixture scenario of every library node template through the
// real agent provider, check the mechanical output contract (verdict / route / best answer), and
// have a judge model score the reply against the scenario's expectations with a proposed prompt
// fix. This is the fast regression loop for prompt design: tweak a prompt, re-run its node, see
// every scenario's outcome in minutes.
//
// This only ever runs on an explicit command (npm run smoke:nodes) — never part of `npm test` or
// CI — and refuses to start without a .env (or --env-file) naming the provider, exactly like the
// workflow smoke harness. Nodes run through the engine's real adapter path, so prompts, tools,
// sessions and output parsing are the app's own. Case working directories are fresh temp folders
// (materialised from the fixture: files, git baseline, uncommitted changes).
//
// Usage:
//   npm run smoke:nodes -- [--list] [--only id1,id2 | template/case] [--from n] [--validate-only] [--repeats n]
//                         [--retries n] [--env-file .env] [--report-dir dir] [--timeout-ms n]
//                         [--providers providers.json] [--no-judge] [--ablate-skills]
//   --from n start at the nth selected case (1-based); earlier cases are skipped.
//   --retries n extra attempts (default 3) for below-bar cases only, so a provider flake (429,
//   truncated reply) does not read as a prompt defect — deterministic failures fail every attempt.
//   --ablate-skills re-runs each skill-bearing node's cases without its skills (mechanical checks only, no judge)
//   and reports whether the skill changed the outcome. ORC_SMOKE_JUDGE_MODEL / _PROVIDER pick a separate judge.
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';
import { runWorkflow } from '../../src/core/engine.ts';
import { validate } from '../../src/core/graph.ts';
import { ProviderDef } from '../../src/core/schema.ts';
import { loadFixtureDir, type FixtureCase, type FixtureFile } from './fixtures.ts';
import {
  casePassed, buildNodeJudgePrompt, buildNodeTestDoc, captureWorkspace, checkContract, checkReplyExpectations, checkWorkspaceExpectations, hasValidationFailure, mergeCaseResults, rerunCandidateIds, runCommandChecks, skillEffect, judgeReplyText, nodeTemplates, prepareCaseCwd, readOnlyViolation, selectCases, sliceCasesFrom, snapshotCaseCwd,
  type CaseRunRecord, type NodeTemplate,
} from './node-runner.ts';
import { flakySummary, renderNodeTestsHtml, renderNodeTestsIndex, type NodeTestsIndexRow } from './node-report.ts';
import { smokePermission, limitSmokeRun, completedJudgeReply, judgeReplyRetryable, liveRunWarnings, loadSavedProviders, paint, parseJudgeReply, parseSmokeEnv, providerUsesPermissionMode, resolveJudgeProvider, resolveSmokeProvider, reportPathDisplay, unknownFlags, parseFrom } from './lib.ts';

interface Options {
  list: boolean;
  only?: string[];
  from: number;
  validateOnly: boolean;
  repeats: number;
  retries: number;
  envFile: string;
  reportDir?: string;
  timeoutMs: number;
  providersFile?: string;
  noJudge: boolean;
  keepCwd: boolean;
  ablateSkills: boolean;
}

function parseArgs(argv: string[]): Options {
  const options: Options = { list: false, from: 1, validateOnly: false, repeats: 1, retries: 3, envFile: '.env', timeoutMs: 10 * 60_000, noJudge: false, keepCwd: false, ablateSkills: false };
  const value = (flag: string): string => {
    const i = argv.indexOf(flag);
    const next = i >= 0 ? argv[i + 1] : undefined;
    if (i < 0 || !next || next.startsWith('--')) throw new Error(`${flag} needs a value`);
    return next;
  };
  if (argv.includes('--list')) options.list = true;
  if (argv.includes('--validate-only')) options.validateOnly = true;
  if (argv.includes('--no-judge')) options.noJudge = true;
  if (argv.includes('--keep-cwd')) options.keepCwd = true;
  if (argv.includes('--ablate-skills')) options.ablateSkills = true;
  if (argv.includes('--only')) options.only = value('--only').split(',').map((id) => id.trim()).filter(Boolean);
  if (argv.includes('--from')) options.from = parseFrom(value('--from'));
  if (argv.includes('--env-file')) options.envFile = value('--env-file');
  if (argv.includes('--report-dir')) options.reportDir = value('--report-dir');
  if (argv.includes('--providers')) options.providersFile = value('--providers');
  if (argv.includes('--repeats')) {
    const n = Number(value('--repeats'));
    if (!Number.isInteger(n) || n < 1) throw new Error('--repeats needs a positive integer');
    options.repeats = n;
  }
  if (argv.includes('--retries')) {
    const n = Number(value('--retries'));
    if (!Number.isInteger(n) || n < 0) throw new Error('--retries needs a non-negative integer (extra attempts for transient errors in cases; 0 disables)');
    options.retries = n;
  }
  if (argv.includes('--timeout-ms')) {
    const n = Number(value('--timeout-ms'));
    if (!Number.isInteger(n) || n <= 0) throw new Error('--timeout-ms needs a positive integer (milliseconds)');
    options.timeoutMs = n;
  }
  const unknown = unknownFlags(argv, ['--list', '--validate-only', '--no-judge', '--keep-cwd', '--ablate-skills'], ['--only', '--from', '--env-file', '--report-dir', '--providers', '--repeats', '--retries', '--timeout-ms']);
  if (unknown.length) throw new Error(`unknown option(s): ${unknown.join(', ')} — see the usage comment at the top of scripts/smoke/nodes.ts`);
  return options;
}

/** One judge call through the real adapter path; resolves to the judge's raw reply. */
async function judgeOnce(provider: ProviderDef, prompt: string, cwd: string, artifactDir: string, timeoutMs: number): Promise<string> {
  const at = { x: 0, y: 0 };
  const doc = {
    schemaVersion: 1,
    id: `node-judge-${randomUUID()}`,
    name: 'Node judge',
    cwd,
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: prompt } },
      { id: 'judge', type: 'agent', position: at, config: { provider: provider.id, prompt: '{{start}}', permissionMode: smokePermission(provider.kind, 'plan') } }, // the judge only reads
      { id: 'end', type: 'end', position: at, config: {} },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'judge' },
      { id: 'e2', source: 'judge', target: 'end' },
    ],
  } as never;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const run = await runWorkflow(doc, {
      runId: randomUUID(),
      signal: ac.signal,
      providers: [provider],
      onApproval: async () => ({ approved: true }),
      artifactDir,
    });
    return completedJudgeReply(run);
  } finally {
    clearTimeout(timer);
  }
}

async function runCase(
  file: FixtureFile, testCase: FixtureCase, template: NodeTemplate, provider: ProviderDef, judgeProvider: ProviderDef,
  reportRoot: string, options: Options, repeat: number, noSkills = false,
): Promise<CaseRunRecord> {
  const caseId = `${options.repeats > 1 ? `${testCase.id}#${repeat}` : testCase.id}${noSkills ? '~noskill' : ''}`;
  const cwd = prepareCaseCwd(testCase);
  const cleanupCwd = () => { if (!options.keepCwd) fs.rmSync(cwd, { recursive: true, force: true }); };
  const startedAt = Date.now();
  const base = { templateId: file.templateId, caseId, description: testCase.description, cwd };
  const doc = buildNodeTestDoc(file, testCase, template, provider.id, cwd, { withSkills: !noSkills });
  const { issues } = validate(doc as never, [provider]);
  const errors = issues.filter((i) => i.severity === 'error');
  if (errors.length) {
    cleanupCwd();
    return {
      ...base, durationMs: 0,
      run: { status: 'failed', error: errors.map((i) => i.message).join('; ') },
      contract: { kind: testCase.expect.contract, pass: false, detail: 'the test document does not validate' },
    };
  }
  if (options.validateOnly) {
    cleanupCwd();
    return {
      ...base, durationMs: 0, run: { status: 'skipped' },
      contract: { kind: testCase.expect.contract, pass: true, detail: 'validate-only: the document validates against the provider' },
    };
  }
  const beforeCapture = captureWorkspace(cwd);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), options.timeoutMs);
  let approvals = 0;
  let record: CaseRunRecord;
  try {
    limitSmokeRun(doc);
    const run = await runWorkflow(doc as never, {
      runId: randomUUID(),
      signal: ac.signal,
      providers: [provider],
      onApproval: async () => {
        approvals++;
        return testCase.context.feedback !== undefined && approvals === 1
          ? { approved: false, note: testCase.context.feedback }
          : { approved: true };
      },
      artifactDir: path.join(reportRoot, file.templateId, caseId, 'artifacts'),
    });
    const nr = run.nodes.node;
    const inputs = (nr?.inputs ?? {}) as Record<string, unknown>;
    const outputs = (nr?.outputs ?? {}) as Record<string, string>;
    record = {
      ...base,
      durationMs: Date.now() - startedAt,
      run: {
        status: nr?.status ?? 'skipped',
        ...(nr?.exit ? { exit: nr.exit } : {}),
        ...(nr?.error ? { error: nr.error } : {}),
        ...(typeof inputs.prompt === 'string' ? { prompt: inputs.prompt } : {}),
        ...(Array.isArray(inputs.command) ? { command: inputs.command as string[] } : {}),
        ...(typeof outputs.text === 'string' ? { output: outputs.text } : {}),
        ...(nr?.usage ? { usage: nr.usage } : {}),
        outputs,
      },
      contract: checkContract(testCase, { status: nr?.status ?? 'skipped', ...(nr?.exit ? { exit: nr.exit } : {}), ...(nr?.error ? { error: nr.error } : {}), outputs }, template),
    };
  } catch (error) {
    record = {
      ...base, durationMs: Date.now() - startedAt,
      run: { status: 'failed', error: (error as Error).message },
      contract: { kind: testCase.expect.contract, pass: false, detail: 'the run threw' },
    };
  } finally {
    clearTimeout(timer);
  }
  // Evidence before judging: what the node left behind, captured before the judge runs anywhere near the case directory.
  if (record.run.status !== 'skipped') {
    record.workspace = snapshotCaseCwd(cwd);
    const afterCapture = captureWorkspace(cwd);
    // Compare full captures (every file's whole content + git HEAD), not the clipped judge snapshot.
    const violation = readOnlyViolation(JSON.stringify(beforeCapture), JSON.stringify(afterCapture), template.config.permissionMode, template.type);
    if (violation) record.contract = { ...record.contract, pass: false, detail: `${record.contract.detail}; ${violation}` };
    const wsFailures = checkWorkspaceExpectations(testCase.expect.workspace, beforeCapture, afterCapture);
    if (wsFailures.length) record.contract = { ...record.contract, pass: false, detail: `${record.contract.detail}; workspace assertions failed: ${wsFailures.join('; ')}` };
    const replyFailures = checkReplyExpectations(testCase.expect.reply, judgeReplyText(record.run.outputs, record.run.output));
    if (replyFailures.length) record.contract = { ...record.contract, pass: false, detail: `${record.contract.detail}; reply assertions failed: ${replyFailures.join('; ')}` };
    const commandFailures = runCommandChecks(cwd, testCase.expect.commandsPass);
    if (commandFailures.length) record.contract = { ...record.contract, pass: false, detail: `${record.contract.detail}; ground-truth commands failed: ${commandFailures.join('; ')}` };
  }
  if (!options.noJudge && !noSkills && record.run.status === 'succeeded') {
    try {
      const judgeCwd = path.join(reportRoot, file.templateId, caseId, 'judge-cwd');
      fs.mkdirSync(judgeCwd, { recursive: true });
      // One retry when the judge's reply does not parse: a non-JSON judge answer is a judge
      // flake, not a node verdict, and a reminder re-ask is cheaper than losing the case.
      for (let attempt = 1; attempt <= 2; attempt++) {
        // Vote nodes record the candidate-generation prompt as inputs.prompt; the prompt the
        // voter actually judged from is outputs.judgePrompt — judge that one when present.
        const judgePrompt = buildNodeJudgePrompt(file, testCase, record.run.outputs?.judgePrompt ?? record.run.prompt ?? '', judgeReplyText(record.run.outputs, record.run.output), record.run.status, record.run.exit, record.workspace,record.contract)
          + (attempt > 1 ? '\n\nReminder: the previous response was invalid. The only accepted nodeId is "node". Answer with ONLY the JSON array described above, nothing else.' : '');
        const text = await judgeOnce(judgeProvider, judgePrompt, judgeCwd, path.join(reportRoot, file.templateId, caseId, 'judge'), options.timeoutMs);
        if (!judgeReplyRetryable(text)) { record.judgeError = 'the judge returned no reply (timed out or was cancelled)'; break; }
        const { judgments, error } = parseJudgeReply(text, ['node']);
        if (!error) { record.judgment = judgments[0]; break; }
        if (attempt === 2) record.judgeError = error;
      }
    } catch (error) {
      record.judgeError = (error as Error).message;
    }
  }
  cleanupCwd();
  return record;
}

async function main(): Promise<number> {
  const options = parseArgs(process.argv.slice(2));
  const fixtures = loadFixtureDir(path.join(import.meta.dirname, 'fixtures'));
  const templates = nodeTemplates();
  const unknownTemplates = fixtures.filter((f) => !templates[f.templateId]);
  if (unknownTemplates.length) {
    throw new Error(`fixture(s) for unknown node template(s): ${unknownTemplates.map((f) => f.templateId).join(', ')}`);
  }

  if (options.list) {
    for (const file of sliceCasesFrom(fixtures, options.from)) {
      console.log(`${file.templateId}  —  ${templates[file.templateId].name}  (${file.cases.length} case(s)${file.description ? `, ${file.description}` : ''})`);
      for (const c of file.cases) console.log(`    ${c.id}  —  ${c.description}  [${c.expect.contract}]`);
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
  if (process.env.ORC_MOCK) throw new Error('ORC_MOCK is set in the environment; unset it — mock markers would leak into test prompts');
  const saved = loadSavedProviders(options.providersFile);
  const provider = resolveSmokeProvider(config, saved);
  const judgeProvider = options.noJudge ? provider : resolveJudgeProvider(config, saved, provider);

  const selected = options.only?.length ? selectCases(fixtures, options.only) : fixtures;
  const targets = sliceCasesFrom(selected, options.from);
  if (!targets.length) {
    console.error('no fixtures to run (check --only/--from, or --list)');
    return 1;
  }

  if (!options.validateOnly && !providerUsesPermissionMode(provider) && targets.some((f) => templates[f.templateId].config.permissionMode)) {
    console.error(`smoke:nodes: ${paint('WARNING', 'yellow')} — provider "` + provider.id + '" never substitutes {{permissionMode}}; node charters (plan/acceptEdits) are prompt compliance only and the CLI is not restricted.');
  }
  if (!options.validateOnly) for (const w of liveRunWarnings(provider)) console.error(`smoke:nodes: ${paint('WARNING', 'yellow')} — ${w}`);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const reportRoot = path.resolve(process.cwd(), options.reportDir ?? path.join('smoke-reports', stamp));
  fs.mkdirSync(reportRoot, { recursive: true });

  console.log(`smoke:nodes: ${judgeProvider === provider ? '' : `judge ${judgeProvider.id} (${judgeProvider.models?.[0] ?? '?'}); `}${targets.length} template(s), ${targets.reduce((n, f) => n + f.cases.length * options.repeats, 0)} case run(s) → provider "${provider.name}" (${provider.id}, execution ${provider.execution ?? 'cli'}), model ${config.model}`);
  console.log(`smoke:nodes: reports ${reportPathDisplay(reportRoot)}`);

  const runAll = async (list: FixtureFile[]): Promise<{ results: CaseRunRecord[]; ablations: CaseRunRecord[] }> => {
    const results: CaseRunRecord[] = [];
    const ablations: CaseRunRecord[] = [];
    let index = 0;
    const total = list.reduce((n, f) => n + f.cases.length * options.repeats, 0);
    for (const file of list) {
      const template = templates[file.templateId];
      for (const testCase of file.cases) {
        for (let repeat = 1; repeat <= options.repeats; repeat++) {
          index++;
          const record = await runCase(file, testCase, template, provider, judgeProvider, reportRoot, options, repeat);
          results.push(record);
          if (options.ablateSkills && template.skillIds?.length && !options.validateOnly) {
            const ablated = await runCase(file, testCase, template, provider, judgeProvider, reportRoot, options, repeat, true);
            ablations.push(ablated);
            fs.writeFileSync(path.join(reportRoot, file.templateId, `${ablated.caseId}.json`), JSON.stringify({ fixture: { templateId: file.templateId, testCase }, result: ablated }, null, 2));
          }
          // Keep the fixture next to the result so a report explains itself without the source tree.
          const dir = path.join(reportRoot, file.templateId);
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(path.join(dir, `${record.caseId}.json`), JSON.stringify({ fixture: { templateId: file.templateId, description: file.description, testCase }, result: record }, null, 2));
          const verdictColor = record.judgment?.verdict === 'bad' ? 'red' : record.judgment?.verdict === 'needs-improvement' ? 'yellow' : 'green';
          const verdict = record.judgment ? ` · judge ${paint(`${record.judgment.verdict} ${record.judgment.score}/5`, verdictColor)}` : '';
          const judgeFail = record.judgeError ? ` · ${paint(`judge FAILED: ${record.judgeError}`, 'red')}` : '';
          console.log(`[${index}/${total}] ${file.templateId}/${record.caseId} — contract ${record.contract.pass ? paint('✓', 'green') : paint('✗', 'red')}${verdict}${judgeFail} · ${(record.durationMs / 1000).toFixed(1)} s`);
        }
      }
    }

    return { results, ablations };
  };

  const renderReports = (all: CaseRunRecord[]) => {
    const rows: NodeTestsIndexRow[] = targets.map((file) => ({
      templateId: file.templateId,
      templateName: templates[file.templateId].name,
      description: file.description,
      results: all.filter((r) => r.templateId === file.templateId),
    }));
    for (const row of rows) {
      fs.writeFileSync(path.join(reportRoot, `${row.templateId}.html`), renderNodeTestsHtml(row.templateId, row.templateName, row.description, row.results));
    }
    fs.writeFileSync(path.join(reportRoot, 'index.html'), renderNodeTestsIndex(rows));
  };
  const summarize = (list: CaseRunRecord[], label: string) => {
    const needsWork = list.filter((r) => r.run.status==='succeeded' && r.contract.pass && !r.judgeError && r.judgment?.verdict === 'needs-improvement');
    const broken = list.filter((r) => !casePassed(r) && !needsWork.includes(r));
    const cleanText = `${list.length - broken.length - needsWork.length}/${list.length} case(s) clean`;
    console.log(`\nsmoke:nodes: ${label}${paint(cleanText, broken.length || needsWork.length ? 'yellow' : 'green')}; ${paint(`${needsWork.length} need prompt work`, needsWork.length ? 'yellow' : 'dim')}; ${paint(`${broken.length} broken`, broken.length ? 'red' : 'dim')}; reports in ${reportPathDisplay(reportRoot)} (open index.html)`);
    return broken;
  };

  let { results, ablations } = await runAll(targets);
  if (options.ablateSkills && !options.validateOnly) {
    for (const line of skillEffect(results, ablations)) console.log(`smoke:nodes: skill ${line}`);
  }
  for (const line of flakySummary(results)) console.log(`smoke:nodes: flaky ${line}`);
  renderReports(results);

  if (options.validateOnly) {
    const invalid = results.filter((r) => !r.contract.pass);
    console.log(`\nsmoke:nodes: ${results.length} case(s) validated (no model ran; nothing is scored clean)${invalid.length ? `; ${invalid.length} FAILED validation: ${invalid.map((r) => `${r.templateId}/${r.caseId}`).join(', ')}` : ''}`);
    return hasValidationFailure(results) ? 1 : 0;
  }
  // Retry transient errors only. Preserve genuine contract and judgment failures.
  for (let attempt = 1; attempt <= options.retries; attempt++) {
    const retryIds = rerunCandidateIds(results, true);
    if (!retryIds.length) break;
    console.log(`\nsmoke:nodes: retry attempt ${attempt}/${options.retries} — rerunning ${retryIds.length} below-bar case(s):`);
    for (const id of retryIds) console.log(`  ${id}`);
    const rerun = await runAll(selectCases(fixtures, retryIds));
    results = mergeCaseResults(results, rerun.results);
    renderReports(results);
  }
  let broken = summarize(results, '');
  const candidates = rerunCandidateIds(results);
  if (candidates.length) {
    console.log(`\nsmoke:nodes: ${candidates.length} case(s) below the clean 5/5 bar (a rerun often clears provider flakes such as upstream 429s):`);
    for (const id of candidates) console.log(`  ${id}`);
    console.log(`Re-run with: npm run smoke:nodes -- --only ${candidates.join(',')}`);
    if (process.stdin.isTTY) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      let answer = '';
      try {
        answer = await rl.question(`Re-run these ${candidates.length} case(s) now? [y/N] `);
      } finally {
        rl.close();
      }
      if (/^y(es)?$/i.test(answer.trim())) {
        const rerun = await runAll(selectCases(fixtures, candidates));
        results = mergeCaseResults(results, rerun.results);
        renderReports(results);
        broken = summarize(rerun.results, 'rerun: ');
      }
    }
  }
  return broken.length ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => { console.error(`smoke:nodes: ${paint((error as Error).message, 'red')}`); process.exit(2); });
