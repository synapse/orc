import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { BUILTIN_PROVIDERS } from '../../src/core/schema.ts';
import { loadSavedProviders, parseSmokeEnv, resolveJudgeProvider, resolveSmokeProvider } from './lib.ts';
import { catalog, selectTargets, smokeArgs, targetKey, targetPassed, validateCatalog } from './tiers.ts';

function runtimeHash() {
  const hash = createHash('sha256').update(process.version).update(process.platform).update(process.arch);
  for (const root of ['src/core','scripts/smoke']) {
    for (const rel of fs.readdirSync(root,{recursive:true,encoding:'utf8'}).sort()) {
      const file = path.join(root,rel);
      // Targets already contain their resolved library instructions, skills and case data.
      if (['nodes.json','workflows.json'].includes(path.basename(file)) || rel.startsWith('fixtures' + path.sep)) continue;
      if (fs.lstatSync(file).isFile()) hash.update(file).update('\0').update(fs.readFileSync(file));
    }
  }
  return hash.update(fs.readFileSync('package-lock.json')).digest('hex');
}

function run(args:string[]) {
  const result = spawnSync(process.execPath,args,{stdio:['ignore','inherit','inherit']});
  if (result.error) throw result.error;
  return result.status === 0;
}

function main() {
  const [tier,...args] = process.argv.slice(2);
  if (tier !== 'standard' && tier !== 'quick') throw Error('Expected quick or standard');
  if (tier === 'quick' && args.length) throw Error('Quick runs offline. Use standard for --only, --dry-run or --fresh.');
  const offline = tier === 'quick' || (args.includes('--dry-run') && !fs.existsSync('.env'));
  if (!offline) {
    if (!fs.existsSync('.env')) throw Error('Standard requires .env. Use --dry-run to preview without a provider.');
    process.loadEnvFile('.env');
    if (process.env.ORC_SMOKE_CWD || process.env.ORC_MOCK) throw Error('Standard requires isolated repositories and a real provider.');
  }
  const config = offline ? undefined : parseSmokeEnv(process.env);
  const saved = offline ? [] : loadSavedProviders();
  const provider = config ? resolveSmokeProvider(config,saved) : BUILTIN_PROVIDERS.find(p => p.id === 'codex')!;
  const all = catalog(provider.id);
  const selection = tier === 'standard' ? selectTargets(all,args) : undefined;
  const judge = config && selection?.targets.some(t => t.judge) ? resolveJudgeProvider(config,saved,provider) : undefined;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'orc-preflight-'));
  try {
    const errors = validateCatalog(all,scratch,provider);
    if (errors.length) throw Error(errors.join('\n'));
  } finally { fs.rmSync(scratch,{recursive:true,force:true}); }
  const workflows = all.filter(t => t.runner === 'workflows').length;
  console.log('Validated ' + workflows + ' workflows and ' + (all.length-workflows) + ' node cases locally.');
  const root = path.resolve('smoke-reports','standard');
  const runtime = selection ? runtimeHash() : '';
  const plan = (selection?.targets ?? []).map(target => {
    const dir = path.join(root,targetKey(target,runtime,provider,judge));
    const cached = !offline && !selection?.fresh && fs.existsSync(path.join(dir,'passed')) && targetPassed(target,dir);
    console.log(cached ? 'CACHED' : 'PLANNED',target.id,target.judge ? '(with judge)' : '(independent checks only)');
    return {target,dir,cached};
  });
  if (selection?.preview) {
    console.log('Preview only. ' + plan.filter(p=>!p.cached).length + ' live targets planned. No provider called.');
    return;
  }
  for (const project of ['tsconfig.json','tsconfig.renderer.json']) {
    if (!run(['node_modules/typescript/bin/tsc','-p',project,'--noEmit'])) throw Error('Typecheck failed');
  }
  const tests = ['workspace','execution','tiers','readiness','catalogs','prompt-contracts','workflow-smoke','node-tests'];
  if (!run(['--import','tsx','--test','--test-reporter=dot',...tests.map(t=>'tests/'+t+'.test.ts')])) throw Error('Local tests failed');
  console.log('Quick checks passed. No provider calls used by local checks.');
  if (!selection) return;
  for (const {target,dir,cached} of plan) {
    if (cached) continue;
    fs.mkdirSync(dir,{recursive:true});
    const marker = path.join(dir,'passed');
    fs.rmSync(marker,{force:true});
    // A successful subprocess must produce a new report even after a previous successful run.
    fs.rmSync(path.join(dir,target.runner === 'nodes' ? target.id+'.json' : target.id+'/report.json'),{force:true});
    if (!run(smokeArgs(target,dir)) || !targetPassed(target,dir)) throw Error(target.id + ' did not pass. Stopping here. Report: ' + dir);
    fs.writeFileSync(marker,new Date().toISOString());
  }
  console.log('Standard sample passed: ' + plan.length + ' targets, ' + plan.filter(p=>p.cached).length + ' cached. Reports: ' + root);
}

try { main(); } catch (e) { console.error((e as Error).message); process.exitCode = 1; }
