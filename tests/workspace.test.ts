import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import {claimWorkspace,workspaceDigest,isolatedCheckout} from '../src/core/workspace.ts';
import {runProject,runWorkflow} from '../src/core/engine.ts';
import {writerRoot,createBudget} from '../src/core/execution.ts';
import {createStore} from '../src/core/store.ts';
import {Workflow} from '../src/core/schema.ts';
import {calibrationStats,controls} from '../scripts/smoke/readiness.ts';

function temp(t:TestContext) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'orc-safety-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
const git=(cwd:string,...args:string[])=>execFileSync('git',['-c','user.name=Test','-c','user.email=test@localhost',...args],{cwd,encoding:'utf8'}).trim();
function repo(t:TestContext) {
  const cwd=temp(t);
  git(cwd,'init','-q');
  fs.writeFileSync(path.join(cwd,'source'),'original');
  git(cwd,'add','source');
  git(cwd,'commit','-qm','initial');
  return cwd;
}
const script=(id:string,code:string)=>({id,type:'script',config:{command:process.execPath,args:['-e',code]}});
function flow(cwd:string,steps:unknown[],execution={}) {
  const nodes=[{id:'start',type:'start',config:{text:'go'}},...steps,{id:'end',type:'end'}] as {id:string}[];
  return Workflow.parse({schemaVersion:1,id:'safety',name:'test',cwd,settings:{execution},
    nodes:nodes.map(n=>({...n,position:{x:0,y:0}})),
    edges:nodes.slice(1).map((n,i)=>({source:nodes[i].id,target:n.id,id:'e'+i}))});
}
const write="require('fs').writeFileSync('source','modified')";
test('isolated failure and retry retain edits only in a detached checkout',async t=>{
  const cwd=repo(t);
  const doc=flow(cwd,[script('edit',write),script('fail','process.exit(1)')],{isolate:true});
  const first=await runProject(doc,{runId:'one'});
  const checkout=first.snapshot.cwd!;
  assert.notEqual(checkout,cwd,first.error ?? '');
  t.after(()=>fs.rmSync(checkout,{recursive:true,force:true}));
  assert.equal(first.status,'failed');
  assert.equal(first.originalCwd,cwd);
  assert.equal(git(checkout,'branch','--show-current'),'');
  assert.equal(fs.readFileSync(path.join(cwd,'source'),'utf8'),'original');
  assert.equal(fs.readFileSync(path.join(checkout,'source'),'utf8'),'modified');
  const retry={run:first,nodeId:'fail'};
  const release=claimWorkspace(checkout);
  try {
    const conflict=await runProject(doc,{runId:'conflict',retry});
    assert.match(conflict.error!,/overlapping/);
  } finally { release(); }
  const fixed=flow(cwd,[script('edit',write),script('fail','console.log("ok")')],{isolate:true});
  const second=await runProject(fixed,{runId:'two',retry});
  assert.equal(second.status,'succeeded',second.error ?? '');
  assert.equal(second.snapshot.cwd,checkout);
  fixed.settings.execution!.isolate=false;
  await assert.rejects(runWorkflow(fixed,{runId:'unsafe',retry}),/isolation changed/);
  fs.writeFileSync(path.join(cwd,'other'),'local');
  assert.throws(()=>isolatedCheckout(cwd),/clean repository/);
});
test('Git checkpoint detects unstaged, untracked and staged changes and ignores mtime',t=>{
  const cwd=repo(t), original=workspaceDigest(cwd), file=path.join(cwd,'source');
  fs.utimesSync(file,new Date(),new Date());
  assert.equal(workspaceDigest(cwd),original);
  fs.writeFileSync(file,'modified');
  const dirty=workspaceDigest(cwd);
  assert.notEqual(dirty,original);
  git(cwd,'add','source');
  const staged=workspaceDigest(cwd);
  assert.notEqual(staged,dirty);
  fs.writeFileSync(path.join(cwd,'added'),'new');
  assert.notEqual(workspaceDigest(cwd),staged);
});
test('a retry that fails preflight keeps a reusable checkpoint', async t=>{
  const cwd=repo(t);
  const broken=flow(cwd,[{id:'check',type:'script',config:{command:'orc-missing-command-xyz'}}],{checkTools:true});
  const first=await runWorkflow(broken,{runId:'preflight-first'});
  assert.match(first.error!,/Preflight failed.*Missing executable/);
  assert.ok(first.checkpointDigest,'a failed fresh run fingerprints the unchanged workspace');
  const failed=Object.entries(first.nodes).find(([,node])=>node.status==='failed')![0];
  const fixed=flow(cwd,[script('check','console.log("ok")')],{checkTools:true});
  const retry=await runWorkflow(fixed,{runId:'preflight-retry',retry:{run:first,nodeId:failed}});
  assert.equal(retry.status,'succeeded',retry.error??'');
});
test('a retry blocked by a changed workspace keeps the checkpoint it compared', async t=>{
  const cwd=repo(t);
  const doc=flow(cwd,[script('fail','process.exit(1)')]);
  const first=await runWorkflow(doc,{runId:'blocked-first'});
  assert.equal(first.status,'failed');
  assert.ok(first.checkpointDigest);
  fs.writeFileSync(path.join(cwd,'source'),'modified');
  const blocked=await runWorkflow(doc,{runId:'blocked-second',retry:{run:first,nodeId:'fail'}});
  assert.match(blocked.error!,/Workspace changed or the checkpoint was interrupted/);
  assert.equal(blocked.checkpointDigest,first.checkpointDigest,'the blocked retry keeps the digest it checked');
  fs.writeFileSync(path.join(cwd,'source'),'original');
  const third=await runWorkflow(doc,{runId:'blocked-third',retry:{run:blocked,nodeId:'fail'}});
  assert.match(third.error!,/exited with code 1/);
  assert.doesNotMatch(third.error??'',/Preflight failed/);
});
test('final verification fails after edits and succeeds with the check last',async t=>{
  const check=script('check','console.log("ok")'), edit=script('edit',write);
  const policy={verifyNodes:['check']};
  const before=await runWorkflow(flow(temp(t),[check,edit],policy),{runId:'early'});
  assert.match(before.error!,/changed since check/);
  const during=await runWorkflow(flow(temp(t),[script('check',write)],policy),{runId:'during'});
  assert.match(during.error!,/changed during check/);
  const after=await runWorkflow(flow(temp(t),[edit,check],policy),{runId:'late'});
  assert.equal(after.status,'succeeded',after.error ?? '');
});
test('CLI respects an active desktop project claim and releases it on completion',async t=>{
  const cwd=temp(t), file=path.join(temp(t),'flow.json');
  const doc=flow(cwd,[script('edit',write)]);
  fs.writeFileSync(file,JSON.stringify(doc));
  const cli=()=>spawnSync(process.execPath,['--import','tsx','src/cli.ts',file],{encoding:'utf8',timeout:15000});
  const active=runProject(doc,{runId:'desktop'});
  const blocked=cli();
  assert.match(blocked.stderr,/overlapping/);
  await active;
  const ok=cli();
  assert.equal(ok.status,0,ok.stderr);
});
test('process death leaves recoverable history and releases the project for fresh runs',async t=>{
  const cwd=temp(t), storeDir=temp(t);
  const doc=flow(cwd,[script('edit',write)]);
  const child=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',`
    import {runProject} from './src/core/engine.ts';
    import {createStore} from './src/core/store.ts';
    const store=createStore(${JSON.stringify(storeDir)});
    await runProject(${JSON.stringify(doc)},{runId:'crash',onUpdate(run){
      store.saveRun(run);
      if(run.nodes.edit.status==='running') process.kill(process.pid,'SIGKILL');
    }});
  `],{timeout:15000,encoding:'utf8'});
  assert.equal(child.signal,'SIGKILL',child.stderr);
  const store=createStore(storeDir);
  store.recoverStaleRuns();
  const run=store.getRun('crash');
  assert.equal(run.status,'failed');
  assert.equal(run.nodes.edit.status,'cancelled');
  const retry=await runProject(doc,{runId:'unsafe',retry:{run,nodeId:'edit'}});
  assert.match(retry.error!,/interrupted/);
  assert.equal(fs.existsSync(path.join(cwd,'source')),false);
  assert.equal((await runProject(doc,{runId:'fresh'})).status,'succeeded');
  claimWorkspace(cwd)();
});
test('strict spending is inherited, blocks unsupported providers and requires measured cost',async t=>{
  const parent=createBudget({strictBudget:true,maxUsd:1,usdPerMillion:1});
  const child=createBudget({},parent);
  assert.equal(child.cap('claude','cli',10),1);
  child.charge({input:1,output:0,cacheRead:0,cacheWrite:0,costUsd:0.25});
  assert.equal(child.cap('claude','cli',10),0.75);
  assert.throws(()=>child.cap('claude','acp',10),/Strict/);
  child.charge({input:1,output:0,cacheRead:0,cacheWrite:0});
  assert.throws(()=>child.check(),/valid cost/);
  for(const execution of [{strictBudget:true,maxUsd:1},{reserveTokens:10,maxTokens:10}]) {
    const cwd=temp(t);
    const doc=flow(cwd,[{id:'agent',type:'agent',config:{provider:'custom',command:process.execPath,args:['-e',write],prompt:'go'}}],execution);
    const run=await runProject(doc,{runId:'strict'});
    assert.match(run.error!,/Strict spending|headroom/);
    assert.ok(!fs.existsSync(path.join(cwd,'source')));
  }
});
test('Claude CLI receives a decreasing enforced allowance across calls',async t=>{
  const cwd=temp(t), cmd=path.join(cwd,'fake-claude');
  fs.writeFileSync(cmd,`#!/usr/bin/env node
console.log(JSON.stringify({type:'result',result:'ok',usage:{input_tokens:1,output_tokens:1},total_cost_usd:0.25}));
`,{mode:0o755});
  const step=(id:string)=>({id,type:'agent',config:{provider:'claude',command:cmd,prompt:'go'}});
  const run=await runProject(flow(cwd,[step('one'),step('two')],{strictBudget:true,maxUsd:1}),{runId:'cap'});
  assert.equal(run.status,'succeeded',run.error ?? '');
  for(const [id,amount] of [['one','1'],['two','0.75']])
    assert.deepEqual((run.nodes[id].inputs?.command as string[]).slice(1,3),['--max-budget-usd',amount]);
});
test('known controls distinguish false approvals, false rejections and missing evidence',()=>{
  const good=controls.map(c=>String(c.expected));
  assert.ok(calibrationStats(good).pass);
  assert.equal(calibrationStats([...good,'good']).pass,false);
  assert.equal(calibrationStats(good.slice(1)).pass,false);
  const flipped=calibrationStats(good.map(x=>x==='good'?'bad':'good'));
  assert.equal(flipped.unsafe,flipped.negatives);
  assert.equal(flipped.rejected,flipped.positives);
});
test('a CLI document with implicit End defaults can be classified before parsing',()=>{
  assert.equal(writerRoot({cwd:process.cwd(),nodes:[{id:'end',type:'end'}]} as Workflow),undefined);
});
test('desktop exposes safeguards and retained checkout',()=>{
  const settings=fs.readFileSync('src/renderer/components/ExecutionSettings.tsx','utf8');
  for(const key of ['strictBudget','isolate','reserveTokens']) assert.ok(settings.includes(key));
  assert.match(fs.readFileSync('src/renderer/components/activity/NodeDetailsTab.tsx','utf8'),/Retained Git worktree.*run.snapshot.cwd/);
  assert.match(fs.readFileSync('src/renderer/components/RunSummaryDialog.tsx','utf8'),/Retained Git worktree.*run.snapshot.cwd/);
});

import {completedJudgeReply} from '../scripts/smoke/lib.ts';
test('a crashed judge cannot certify a run using output printed before termination',async t=>{
  const reply='[{"nodeId":"answer","verdict":"good","score":5,"issues":[],"proposedFix":""}]';
  const judge=(crash:boolean)=>flow(temp(t),[{id:'judge',type:'agent',config:{
    provider:'custom',command:process.execPath,prompt:'judge',
    args:['-e',"require('fs').writeSync(1,"+JSON.stringify(reply)+")"+(crash?";process.kill(process.pid,'SIGKILL')":"")],
  }}]);
  const bad=await runWorkflow(judge(true),{runId:'crashed'});
  assert.equal(bad.status,'failed');
  assert.throws(()=>completedJudgeReply(bad),/discarded/);
  const ok=await runWorkflow(judge(false),{runId:'valid'});
  assert.equal(completedJudgeReply(ok),reply);
  assert.throws(()=>completedJudgeReply({...ok,status:'cancelled'}),/discarded/);
});
