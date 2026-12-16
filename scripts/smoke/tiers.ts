import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { WORKFLOW_TEMPLATES } from '../../src/core/catalogs.ts';
import { fillAsks } from '../../src/core/asks.ts';
import { validate } from '../../src/core/graph.ts';
import type { ProviderDef, Workflow } from '../../src/core/schema.ts';
import { loadFixtureDir } from './fixtures.ts';
import { applySmokeProvider, autoAnswers, judgeableNodes, approvedJudgments, smokeOutcome, type RunReport } from './lib.ts';
import { buildNodeTestDoc, casePassed, nodeTemplates, type CaseRunRecord } from './node-runner.ts';
import { scenarioCheck } from './scenarios.ts';

export const standardSample = [
  'template-feature', 'template-green', 'template-structured-output-gate',
  'template-bug-triage', 'template-parallel-review', 'template-verify-deployment',
  'clarifier/unambiguous-task-no-padding', 'reviewer/missing-material-names-and-stops',
  'router/crash-task-routes-bug',
];
export interface Target {
  id: string;
  runner: 'nodes' | 'workflows';
  judge: boolean;
  doc: Workflow;
  fixture?: unknown;
}
export function catalog(providerId = 'codex'): Target[] {
  const targets: Target[] = WORKFLOW_TEMPLATES.map(doc => ({
    id: doc.id, runner: 'workflows', doc,
    judge: !['feature','bug','repair','json'].includes(scenarioCheck(doc.id) ?? ''),
  }));
  const templates = nodeTemplates();
  for (const file of loadFixtureDir(path.join(import.meta.dirname, 'fixtures'))) {
    for (const fixture of file.cases) {
      const doc = buildNodeTestDoc(file, fixture, templates[file.templateId], providerId);
      targets.push({id: file.templateId + '/' + fixture.id, runner:'nodes', judge:true, doc, fixture});
    }
  }
  return targets;
}

export function selectTargets(all: Target[], args: string[]) {
  const flags = new Set(['--only','--dry-run','--fresh']);
  let ids = standardSample;
  const seen = new Set<string>();
  for (let i=0;i<args.length;i++) {
    const flag = args[i];
    if (!flags.has(flag) || seen.has(flag)) throw Error('Unknown or repeated option: ' + flag);
    seen.add(flag);
    if (flag === '--only') {
      ids = (args[++i] ?? '').split(',').map(id => id.trim());
      if (ids.some(id => !id)) throw Error('--only needs comma-separated workflow or node case IDs');
    }
  }
  const selected = new Set<Target>();
  for (const id of ids) {
    const matches = all.filter(t => t.id === id || (t.runner === 'nodes' && t.id.startsWith(id + '/')));
    if (!matches.length) throw Error('Unknown readiness target: ' + id);
    for (const target of matches) selected.add(target);
  }
  return { targets:[...selected], fresh:seen.has('--fresh'), preview:seen.has('--dry-run') };
}

/** Exercise the same graph validator without a provider process or a checkout per case. */
export function validateCatalog(all: Target[], cwd: string, provider: ProviderDef): string[] {
  const errors: string[] = [];
  for (const target of all) {
    let doc = target.doc;
    if (target.runner === 'workflows') {
      if (!scenarioCheck(target.id)) errors.push(target.id + ': no acceptance check');
      doc = applySmokeProvider(doc, provider.id, {keepPermissions:true});
      doc.cwd = cwd;
      doc = fillAsks(doc,autoAnswers(doc,cwd).answers);
    }
    for (const issue of validate(doc, [provider]).issues) {
      if (issue.severity === 'error') errors.push(target.id + ': ' + issue.message);
    }
  }
  return errors;
}

export function targetKey(target: Target, runtime: string, provider: unknown, judge: unknown): string {
  // Include expanded prompts and skills, without serializing provider settings into the reports.
  return createHash('sha256').update(JSON.stringify([runtime,provider,target.judge ? judge : null,target])).digest('hex');
}

export function smokeArgs(target: Target, dir: string): string[] {
  return ['--import','tsx','scripts/smoke/' + target.runner + '.ts','--only',target.id,'--report-dir',dir,
    '--retries','0',...(target.runner === 'workflows' ? ['--no-examples','--keep-permissions'] : []),
    ...(target.judge ? [] : ['--no-judge'])];
}

export function targetPassed(target: Target, dir: string): boolean {
  const filename = target.runner === 'nodes' ? target.id + '.json' : target.id + '/report.json';
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dir,filename),'utf8'));
    if (target.runner === 'nodes') {
      const r: CaseRunRecord = data.result;
      return r.templateId + '/' + r.caseId === target.id && r.run.status === 'succeeded' &&
        casePassed(r) && r.judgment?.verdict === 'good' && [4,5].includes(r.judgment.score);
    }
    const r: RunReport = data;
    const agents = judgeableNodes(r);
    return r.workflowId === target.id && r.source === 'library' && smokeOutcome(r) === 'verified' &&
      r.nodes.some(n => n.type === 'end' && n.status === 'succeeded') && agents.length > 0 &&
      (!target.judge || approvedJudgments(r));
  } catch { return false; }
}
