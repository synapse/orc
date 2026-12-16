import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { BUILTIN_PROVIDERS } from '../src/core/schema.ts';
import { catalog, selectTargets, smokeArgs, targetKey, targetPassed, validateCatalog } from '../scripts/smoke/tiers.ts';

const all = catalog();
const feature = all.find(t => t.id === 'template-feature')!;
const judged = all.find(t => t.id === 'template-parallel-review')!;
const router = all.find(t => t.id === 'router/crash-task-routes-bug')!;

test('standard sample limits live work and only skips judging for executable checks', () => {
  const plan = selectTargets(all,[]);
  assert.equal(plan.targets.filter(t => t.runner === 'workflows').length,6);
  assert.equal(plan.targets.filter(t => t.runner === 'nodes').length,3);
  assert.equal(plan.targets.filter(t => !t.judge).length,4);
  assert.deepEqual(smokeArgs(feature,'dir').slice(-5),['--retries','0','--no-examples','--keep-permissions','--no-judge']);
  assert.ok(!smokeArgs(judged,'dir').includes('--no-judge'));
  assert.ok(!smokeArgs(router,'dir').includes('--no-judge'));
});

test('target selection rejects malformed requests instead of accidentally running a larger batch', () => {
  const plan = selectTargets(all,['--fresh','--only',feature.id+','+router.id+','+feature.id,'--dry-run']);
  assert.deepEqual(plan,{targets:[feature,router],fresh:true,preview:true});
  const group = selectTargets(all,['--only','router']);
  assert.ok(group.targets.length > 1 && group.targets.every(t => t.id.startsWith('router/')));
  for (const args of [['--unknown'],['--only'],['--only','template-typo'],['--only','router,'],['--fresh','--fresh']]) {
    assert.throws(()=>selectTargets(all,args));
  }
});

test('all cases validate offline and missing acceptance checks block a run', t => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(),'tier-catalog-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  const provider = BUILTIN_PROVIDERS.find(p=>p.id==='codex')!;
  assert.deepEqual(validateCatalog(all,cwd,provider),[]);
  assert.match(validateCatalog([{...feature,id:'unknown'}],cwd,provider)[0], /no acceptance/);
});

test('cache keys track selected content, execution settings and applicable judge', () => {
  const key = targetKey(judged,'v1','main','judge');
  assert.equal(targetKey(structuredClone(judged),'v1','main','judge'),key);
  const changed = structuredClone(judged);
  const agent = changed.doc.nodes.find(n=>n.type==='agent')!;
  assert.ok('prompt' in agent.config);
  agent.config.prompt = 'Changed';
  assert.notEqual(targetKey(changed,'v1','main','judge'),key);
  assert.notEqual(targetKey(judged,'v2','main','judge'),key);
  assert.notEqual(targetKey(judged,'v1','other','judge'),key);
  assert.notEqual(targetKey(judged,'v1','main','other'),key);
  assert.equal(targetKey(feature,'v1','main','a'),targetKey(feature,'v1','main','b'));
});

test('reuse only verified workflows and complete passing node judgments', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'tier-cache-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const write = (name:string,value:unknown) => {
    fs.mkdirSync(path.dirname(path.join(dir,name)),{recursive:true});
    fs.writeFileSync(path.join(dir,name),JSON.stringify(value));
  };
  const report = {source:'library',status:'succeeded',findings:[{level:'info',message:'Independent acceptance checks passed: feature'}],
    nodes:[{id:'agent',type:'agent',output:'done'},{type:'end',status:'succeeded'}]};
  for (const target of [feature,judged]) {
    const file = target.id+'/report.json';
    assert.equal(targetPassed(target,dir),false);
    write(file,{...report,workflowId:target.id});
    assert.equal(targetPassed(target,dir),!target.judge);
    write(file,{...report,workflowId:target.id,judgments:[{nodeId:'agent',verdict:'good',score:5}]});
    assert.ok(targetPassed(target,dir));
    write(file,{...report,workflowId:target.id,findings:[]});
    assert.equal(targetPassed(target,dir),false);
  }
  const [templateId,caseId] = router.id.split('/');
  for (const pass of [true,false]) {
    write(router.id+'.json',{result:{templateId,caseId,run:{status:'succeeded'},contract:{pass},judgment:{verdict:'good',score:5}}});
    assert.equal(targetPassed(router,dir),pass);
  }
});

test('standard dry run never invokes the configured command', () => {
  const child = spawnSync(process.execPath,['--import','tsx','scripts/smoke/tier-runner.ts','standard','--only',feature.id,'--dry-run'],{
    env:{...process.env,ORC_SMOKE_PROVIDER:'custom',ORC_SMOKE_MODEL:'offline',ORC_SMOKE_COMMAND:'missing-command'},
    encoding:'utf8',timeout:20000,
  });
  assert.equal(child.status,0,child.stderr);
  assert.match(child.stdout,/1 live targets planned. No provider called/);
});
