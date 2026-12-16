import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { WORKFLOW_TEMPLATES } from '../../src/core/catalogs.ts';
import { loadFixtureDir } from './fixtures.ts';
import { nodeTemplates, type CaseRunRecord } from './node-runner.ts';
import type { RunReport } from './lib.ts';
import { canContinue, evaluate, renderReadiness, repeats, type Evidence } from './readiness.ts';
import { scenarioCheck } from './scenarios.ts';

const live = process.argv.slice(2).includes('--live');
if (process.argv.slice(2).some(arg => arg !== '--live')) throw Error('Use npm run readiness or npm run readiness:live');
const root = path.resolve('smoke-reports','readiness');
fs.mkdirSync(root, {recursive:true});
const revisionHash = createHash('sha256');
for (const folder of ['src','tests','scripts']) {
  for (const file of fs.readdirSync(folder,{recursive:true,encoding:'utf8'}).sort()) {
    const name = path.join(folder,file);
    if (fs.lstatSync(name).isFile()) revisionHash.update(name).update('\0').update(fs.readFileSync(name));
  }
}
for (const name of ['package.json','package-lock.json','tsconfig.json','tsconfig.renderer.json']) revisionHash.update(fs.readFileSync(name));
const revision = revisionHash.digest('hex');
const output = path.join(root,revision);
fs.mkdirSync(output,{recursive:true});
const workflows = WORKFLOW_TEMPLATES.map(w => w.id);
const templates = nodeTemplates();
const fixtures = loadFixtureDir(path.join(import.meta.dirname,'fixtures'));
const cases = fixtures.flatMap(f => f.cases.map(c => f.templateId + '/' + c.id));
for (const [id,t] of Object.entries(templates)) {
  if (t.config.prompt && !fixtures.some(f => f.templateId === id && f.cases.length)) cases.push(id + '/missing-fixtures');
}
function read<T>(name:string, fallback:T):T {
  if (!fs.existsSync(name)) return fallback;
  return JSON.parse(fs.readFileSync(name,'utf8')) as T;
}
function execute(args:string[], log:string):boolean {
  const fd = fs.openSync(path.join(output,log),'w');
  try {
    const result = spawnSync(process.execPath,args,{stdio:['ignore',fd,fd]});
    console.log(log, result.status === 0 ? 'passed' : 'failed');
    return result.status === 0;
  } finally { fs.closeSync(fd); }
}
const tests = fs.readdirSync('tests').filter(f => f.endsWith('.test.ts')).sort().map(f => path.join('tests',f));
const typecheck = ['tsconfig.json','tsconfig.renderer.json'].every(config =>
  execute(['node_modules/typescript/bin/tsc','-p',config,'--noEmit'],config + '.log'));
const suite = tests.length > 0 && execute(['--import','tsx','--test',...tests],'tests.log');
const maxSeconds = Number(process.env.ORC_RELEASE_SECONDS ?? '900');
const maxTokens = Number(process.env.ORC_RELEASE_TOKENS ?? '500000');
if (![maxSeconds,maxTokens].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('Release budgets require positive integers.');
const latest = path.join(output,'latest.json');
if (live && suite && typecheck) {
  if (fs.existsSync('.env')) process.loadEnvFile('.env');
  if (process.env.ORC_SMOKE_CWD || process.env.ORC_MOCK) throw Error('Live readiness needs fresh isolated workspaces and a real provider.');
  if (!process.env.ORC_SMOKE_MODEL || !process.env.ORC_SMOKE_PROVIDER) throw Error('Missing smoke provider or model');
  process.env.ORC_SMOKE_RUN_LIMIT=String(maxTokens);
  const batch = fs.mkdtempSync(path.join(output,'live-'));
  fs.writeFileSync(latest,JSON.stringify(path.basename(batch)));
  const run = (which:string, name:string, args:string[]) => execute(['--import','tsx','scripts/smoke/' + which + '.ts',
    '--retries','0','--timeout-ms',String(maxSeconds*1000),'--report-dir',path.join(batch,name),...args],path.join(path.basename(batch),name+'.log'));
  // Do not pay for a full batch with a judge that cannot recognize the controls.
  if (run('workflows','controls',['--calibrate'])) {
    run('nodes','nodes',[]);
    const results=cases.flatMap(id=>read<{result:CaseRunRecord} | null>(path.join(batch,'nodes',id+'.json'),null)?.result ?? []);
    const rounds:RunReport[][]=[];
    for (let i=1;i<=repeats;i++) {
      if (!canContinue({cases,results,workflows,rounds,maxTokens,maxSeconds})) {
        console.log('Stopping before workflow round '+i+' because this batch cannot pass the release gates.');
        break;
      }
      run('workflows','round-'+i,['--no-examples','--keep-permissions']);
      rounds.push(workflows.flatMap(id=>read<RunReport | null>(path.join(batch,'round-'+i,id,'report.json'),null) ?? []));
    }
  }
}
const batch = path.join(output,read(latest,'no-live-evidence'));
const rounds = Array.from({length:repeats},(_,i) => workflows.flatMap(id => {
  const record = read<RunReport | null>(path.join(batch,'round-'+(i+1),id,'report.json'),null);
  return record ? [record] : [];
}));
const results = cases.flatMap(id => {
  const record = read<{result:CaseRunRecord} | null>(path.join(batch,'nodes',id+'.json'),null);
  return record ? [record.result] : [];
});
const evidence: Evidence = {
  workflows,cases,rounds,results,coverage:workflows.filter(scenarioCheck),tests:suite,typecheck,maxTokens,maxSeconds,
  calibration:read(path.join(batch,'controls','calibration.json'),[]),
  review:read<Evidence['review']>(path.join(output,'review.json'),undefined),
};
const gates = evaluate(evidence);
const log = fs.readFileSync(path.join(output,'tests.log'),'utf8');
const counts = [...log.matchAll(/^(?:ℹ|#) (tests|pass|fail|skipped|cancelled) (\d+)$/gm)].map(m => m[1] + ' ' + m[2]);
if (counts.length) gates[0].detail = counts.join(', ') + (log.includes('listen EPERM') ? '. Local socket binding denied.' : '');
if (counts.some(c => /^(skipped|cancelled) [1-9]/.test(c))) gates[0].pass = false;
fs.writeFileSync(path.join(output,'review.example.json'),JSON.stringify({
  reviewer:'',openCritical:null,openHigh:null,prompts:false,handoffs:false,safety:false,
},null,2));
fs.writeFileSync(path.join(root,'index.html'),renderReadiness(gates,revision));
fs.writeFileSync(path.join(root,'readiness.json'),JSON.stringify({revision,batch,gates},null,2));
for (const g of gates) console.log(g.pass ? 'PASS' : 'BLOCKED',g.name,g.detail);
console.log('Report:',path.join(root,'index.html'));
if (gates.some(g => !g.pass)) process.exitCode = 1;
