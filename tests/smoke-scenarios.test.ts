import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { autoAnswers, prepareWorkflowCwd, smokeOutcome, type RunReport } from '../scripts/smoke/lib.ts';
import { localPrScript, scenarioCheck, seedScenario, verifyScenario, workflowScenarioVariants } from '../scripts/smoke/scenarios.ts';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';

const solution = `exports.discount = (n,p) => {
  if (!Number.isFinite(p) || p < 0 || p > 100) throw new RangeError();
  return Math.round(n * (100 - p) / 100);
};
`;
const regression = `const {discount} = require('./prices.cjs');
const assert = require('node:assert/strict');
require('node:test')('discount', () => {
  assert.equal(discount(199,50), 100);
  assert.throws(() => discount(100,101), RangeError);
});`;

test('feature harness runs real gates and independently rejects a no-op despite a perfect judge', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-e2e-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cli = path.join(root, 'provider.cjs');
  fs.writeFileSync(cli, `
const fs = require('node:fs');
const prompt = fs.readFileSync(0, 'utf8');
if (prompt.includes('meticulous reviewer of AI agent workflows')) {
  console.log(JSON.stringify(['step-1','review-1','step-2','review-2'].map(nodeId => ({
    nodeId, verdict: 'good', score: 5, issues: [], proposedFix: ''
  }))));
} else if (prompt.includes('You are the implementer.')) {
  if (process.env.IMPLEMENT === 'yes') {
    fs.appendFileSync('prices.cjs', ${JSON.stringify(solution)});
    fs.writeFileSync('discount.test.cjs', ${JSON.stringify(regression)});
  }
  console.log('All work complete.');
} else {
  console.log(JSON.stringify({issues:[],summary:'Implement discount with tests.',checklist:[]}));
}
`);
  const envFile = path.join(root, 'smoke.env');
  fs.writeFileSync(envFile, 'ORC_SMOKE_PROVIDER=custom\nORC_SMOKE_MODEL=fixture\nORC_SMOKE_COMMAND=' + process.execPath + '\nORC_SMOKE_ARGS=' + cli + '\n');
  for (const implement of ['yes','no']) {
    const dir = path.join(root, implement);
    const env = { ...process.env, IMPLEMENT: implement, TMPDIR: root };
    for (const key of Object.keys(env)) if (key === 'NODE_TEST_CONTEXT' || key.startsWith('ORC_SMOKE_')) Reflect.deleteProperty(env, key);
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/smoke/workflows.ts', '--only', 'template-feature', '--env-file', envFile, '--report-dir', dir], { env, encoding: 'utf8', timeout: 45000 });
    const log = result.stdout + result.stderr;
    assert.equal(result.status, implement === 'yes' ? 0 : 1, log);
    const report: RunReport = JSON.parse(fs.readFileSync(path.join(dir,'template-feature','report.json'), 'utf8'));
    assert.equal(report.status, 'succeeded', log);
    assert.equal(report.judgments?.length, 4, log);
    assert.equal(smokeOutcome(report), implement === 'yes' ? 'verified' : 'failed', log);
    assert.doesNotMatch(log, /retry attempt/);
    assert.match(report.asks[0].answer, /discount\(cents, percent\)/);
    assert.equal(report.nodes.find(n => n.id === 'tests')?.exit, 'pass');
    const alternate: RunReport = JSON.parse(fs.readFileSync(path.join(dir,'template-feature--alternate','report.json'), 'utf8'));
    assert.equal(alternate.scenario, 'alternate', log);
    assert.equal(alternate.status, 'succeeded', log);
    assert.equal(smokeOutcome(alternate), implement === 'yes' ? 'verified' : 'failed', log);
  }
});

test('feature checks reject weak tests, altered baseline, wrong boundary behavior and scope drift', t => {
  const cwd = prepareWorkflowCwd();
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const scenario = seedScenario('template-feature', cwd);
  assert.throws(() => seedScenario('template-feature', cwd), /fresh/);
  const verify = () => verifyScenario(scenario, {cwd, nodes: []});
  const write = (name: string, body: string) => fs.writeFileSync(path.join(cwd, name), body);
  write('prices.cjs', 'exports.double=n=>2*n;\n' + solution);
  write('discount.test.cjs', 'require("node:test")("empty",()=>{});');
  assert.match(verify().message, /known-bad/);
  write('discount.test.cjs', regression.replace('assert.equal(discount(199,50), 100);', ''));
  assert.match(verify().message, /known-bad/);
  write('discount.test.cjs', regression);
  assert.equal(verify().level, 'info');
  write('prices.cjs', 'exports.double=n=>2*n;\n' + solution.replace('p > 100','p >= 100'));
  assert.equal(verify().level, 'error');
  write('prices.test.cjs', '');
  assert.match(verify().message, /baseline/);
  write('extra', '');
  assert.match(verify().message, /outside scope/);
});

test('bug and repair scenarios need the fix, and bug regressions must fail before the fix', t => {
  for (const id of ['template-debug','template-green']) {
    const cwd = prepareWorkflowCwd();
    t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
    const scenario = seedScenario(id, cwd);
    const verify = () => verifyScenario(scenario, { cwd, nodes: [] });
    if (id === 'template-debug') fs.writeFileSync(path.join(cwd,'discount.test.cjs'), "require('node:assert/strict').equal(require('./prices.cjs').double(4),8)");
    assert.equal(verify().level, 'error');
    fs.writeFileSync(path.join(cwd, 'prices.cjs'), 'exports.double = n => n * 2;');
    assert.equal(verify().level, 'info');
  }
});

test('new project stays empty, local PR stub returns a real diff, JSON checks exact values', t => {
  const cwd = prepareWorkflowCwd();
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const blank = seedScenario('template-new-project', cwd);
  assert.deepEqual(fs.readdirSync(cwd), ['.git']);
  assert.equal(verifyScenario(blank, { cwd, nodes: [] }).level, 'error');
  const pr = seedScenario('template-review-pr', cwd);
  const template = WORKFLOW_TEMPLATES.find(w => w.id === 'template-review-pr')!;
  assert.deepEqual(Object.values(autoAnswers(template, cwd, cwd, pr).answers), ['1']);
  const output = execFileSync('bash', ['-c',localPrScript('gh pr diff 1; echo test | gh pr comment 1')], {cwd, encoding:'utf8'});
  assert.match(output, /n \+ n \+ 1/);
  const json = {task:'', answers:{}, check:'json' as const};
  const produce = { id:'produce',name:'Producer',type:'agent',skills:[],status:'succeeded',attempts:1,output:'{}' };
  assert.equal(verifyScenario(json, {cwd,nodes:[produce]}).level, 'error');
  const valid={...produce,output:'{"summary":"Three prices","items":[10,20,30]}'};
  const check={...valid,id:'check',type:'code',exit:'pass'};
  assert.equal(verifyScenario(json,{cwd,nodes:[valid,{...check,exit:'fail'}]}).level,'error');
  assert.equal(verifyScenario(json,{cwd,nodes:[valid,{...check,output:'{}'}]}).level,'error');
  assert.equal(verifyScenario(json,{cwd,nodes:[produce,check]}).level,'info');
});

test('specialized scenarios require their own files, observations or branch exits', {timeout:90000}, t => {
  const proof = 'prices.cjs double(4) returned 9. Off by one. Test coverage. Buy button $12 viewport. Baseline 1ms candidate 2ms median. Nothing published.';
  for (const template of WORKFLOW_TEMPLATES) {
    const key = template.id.replace(/^template-/, '');
    if (scenarioCheck(template.id) !== 'artifacts') continue;
    const cwd = prepareWorkflowCwd();
    t.after(() => fs.rmSync(cwd, { recursive:true,force:true }));
    const scenario = seedScenario(template.id,cwd);
    const node = (id:string, exit?:string) => ({ id, name:id, type:'agent', output:proof, status:'succeeded', attempts:1, skills:[],exit });
    const nodes = [node('end')];
    const verify = () => verifyScenario(scenario,{cwd,nodes});
    assert.equal(verify().level,'error',template.id + ' must reject an empty handoff');
    const write = (name:string, content:string) => {
      fs.mkdirSync(path.dirname(path.join(cwd,name)),{recursive:true});
      fs.writeFileSync(path.join(cwd,name),content);
    };
    const stages = (ids:string) => {
      for (const pair of ids.split(' ')) {
        const [id,exit] = pair.split(':');
        nodes.push(node(id,exit));
      }
    };
    switch (key) {
      case 'new-project':
        stages('checks:pass gate:approved');
        write('package.json','{"scripts":{"test":"node --test","build":"tsc"}}');
        write('README.md','npm test');
        break;
      case 'review': stages('fix fix-tests:pass'); write('prices.cjs','exports.double=n=>n*2'); break;
      case 'verify': stages('fix2 fix2-tests:pass'); write('prices.cjs','exports.double=n=>n*2'); break;
      case 'preship': stages('tests:pass sev-gate:pass'); write('prices.cjs','exports.double=n=>n*2'); break;
      case 'resume-work': stages('approve:approve check:pass'); write('prices.cjs','exports.double=n=>n*2'); break;
      case 'parallel-review': stages('correctness reconcile'); break;
      case 'investigate': stages('recommend'); break;
      case 'devils-advocate-demo': stages('devils-advocate:bad'); break;
      case 'review-pr': stages('correctness verify:bad approve:approve post'); break;
      case 'audit-files': assert.ok(fs.existsSync(path.join(cwd,'src/prices.js'))); stages('audit'); break;
      case 'legacy-tests':
        stages('prod-untouched:pass');
        write('discount.test.cjs',"for (const n of [-2,0,2]) require('node:assert/strict').equal(require('./prices.cjs').double(n),2*n);");
        break;
      case 'refactor': write('prices.cjs','exports.double=n=>n*2'); break;
      case 'migration': write('prices.cjs','exports.twice=exports.double=n=>n*2'); stages('tests:pass'); break;
      case 'performance': stages('implement'); break;
      case 'cicd': write('.github/workflows/test.yml','on: [push, pull_request]\njobs:\n  tests:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 22\n      - run: npm test'); break;
      case 'release':
        stages('confirm-commit:approve secret-scan:pass commit');
        execFileSync('git',['-c','user.name=Smoke','-c','user.email=smoke@example.invalid','commit','-qam','release'],{cwd});
        break;
      case 'redact-release': stages('approve:approve publish report'); break;
      case 'idea-to-spec': stages('approve:approve'); write('docs/SPEC.md','R-po-1 discount cents rounding range'); break;
      case 'verify-migration': case 'verify-deployment': stages('gate:blocked blocked'); break;
      case 'cross-repo-change': stages('scope:blocked paused'); break;
      case 'compare-implementations': stages('choose:approve compare'); break;
      case 'dependency-upgrade':
        stages('tests:pass review:good');
        write('package.json','{"dependencies":{"price-format":"file:vendor/v2"}}');
        break;
      case 'security': stages('review:good'); break;
      case 'observability-check': assert.match(fs.readFileSync(path.join(cwd,'README.md'),'utf8'),/double\(n\).*twice/); stages('instrumentation docs-sync:in-sync'); break;
      case 'frontend-quality-audit':
        stages('accessibility visual technical gate:needs-refinement findings');
        nodes.at(-1)!.output='Changes required. Missing viewport.';
        break;
      case 'design-system-architect':
        stages('gate:approved');
        write('tokens.json','{"ink":"black"}');
        write('design-system.md','Color tokens and typography');
        write('index.html','<meta name="viewport"><style>:root{--ink:black}button:focus{color:var(--ink)}</style><p>$12</p><button>Buy</button>');
        break;
      default:
        write('index.html','<meta name="viewport"><style>:root{--ink:black}button:focus{color:var(--ink)}</style><p>$12</p><button>Buy</button>');
    }
    const result = verify();
    assert.equal(result.level,'info',key + ' ' + result.message);
  }
});

test('every library workflow has a default and alternate scenario; the core families add a terse scenario', () => {
  for (const template of WORKFLOW_TEMPLATES) {
    const variants = workflowScenarioVariants(template.id);
    assert.deepEqual(variants.slice(0, 2), ['default', 'alternate'], template.id);
    for (const extra of variants.slice(2)) assert.equal(extra, 'terse', template.id);
  }
  assert.deepEqual(workflowScenarioVariants('not-a-library-workflow'), ['default'], 'unknown/custom ids have no alternate to seed');
  for (const id of ['template-feature', 'template-debug', 'template-review', 'template-green']) {
    assert.deepEqual(workflowScenarioVariants(id), ['default', 'alternate', 'terse'], id);
  }
});

test('alternate scenarios reuse the same acceptance check but change the request wording', (t) => {
  for (const id of ['template-feature', 'template-debug', 'template-migration', 'template-premium-website', 'template-new-project']) {
    const a = prepareWorkflowCwd();
    const b = prepareWorkflowCwd();
    t.after(() => { fs.rmSync(a, { recursive: true, force: true }); fs.rmSync(b, { recursive: true, force: true }); });
    const base = seedScenario(id, a);
    const alt = seedScenario(id, b, 'alternate');
    assert.equal(base.variant, 'default');
    assert.equal(alt.variant, 'alternate');
    assert.equal(alt.check, base.check, id + ' keeps its acceptance check');
    assert.equal(alt.key, base.key);
    assert.notEqual(alt.task, base.task, id + ' uses different task wording');
    assert.deepEqual(fs.readdirSync(b).sort(), fs.readdirSync(a).sort(), id + ' seeds the same repository shape');
  }
});

test('terse scenarios keep the same acceptance check but use a shorter request', (t) => {
  for (const id of ['template-feature', 'template-debug', 'template-green', 'template-review']) {
    const a = prepareWorkflowCwd();
    const b = prepareWorkflowCwd();
    const c = prepareWorkflowCwd();
    t.after(() => { for (const d of [a, b, c]) fs.rmSync(d, { recursive: true, force: true }); });
    const base = seedScenario(id, a);
    const alt = seedScenario(id, b, 'alternate');
    const terse = seedScenario(id, c, 'terse');
    assert.equal(terse.variant, 'terse');
    assert.equal(terse.check, base.check, id + ' keeps its acceptance check');
    assert.equal(terse.key, base.key);
    assert.ok(terse.task.length < alt.task.length, id + ' uses a shorter task');
    assert.notEqual(terse.task, alt.task);
    assert.deepEqual(fs.readdirSync(c).sort(), fs.readdirSync(a).sort(), id + ' seeds the same repository shape');
  }
});

// Live smoke run 2026-12-23 template-feature·terse: the terse wording omitted what discount()
// returns, so the model read it as the discount amount and the independent acceptance gate
// (which expects the post-discount price) failed. Every wording must state the return value.
test('the terse feature wording keeps the post-discount return contract', (t) => {
  const a = prepareWorkflowCwd();
  const c = prepareWorkflowCwd();
  t.after(() => { for (const d of [a, c]) fs.rmSync(d, { recursive: true, force: true }); });
  const base = seedScenario('template-feature', a);
  const terse = seedScenario('template-feature', c, 'terse');
  assert.match(base.task, /after the percentage discount/i);
  assert.match(terse.task, /return the price after applying the percentage discount/i);
});
