import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runWorkflow } from '../src/core/engine.ts';
import { Workflow, type RunRecord } from '../src/core/schema.ts';
import { boundedContext, captureBaseline, createBudget, handoff, preflight, promptVersion, repeatedFailure, selection, testTool, verifyCompletion, type Execution } from '../src/core/execution.ts';
import { buildRunReport } from '../src/renderer/utils/run-report.ts';
import { runPerformance } from '../src/renderer/utils/run-performance.ts';

const fake = path.join(import.meta.dirname,'fixtures/fake-cli.mjs');
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(),'orc-policy-'));
const agent = (id:string, prompt='{{input}}', extra:Record<string,unknown>={}) =>
  ({id,type:'agent',config:{command:process.execPath,provider:'custom',args:[fake,'stdin'],prompt,...extra}});
function flow(middle:{id:string;type:string;config:unknown}[], execution:Execution={}, cwd=temp()) {
  const nodes = [{id:'start',type:'start',config:{text:'small'}},...middle,{id:'end',type:'end'}];
  return Workflow.parse({schemaVersion:1,id:'w',name:'Run',cwd,settings:{execution,provider:'custom'},nodes:nodes.map(n=>({...n,position:{x:0,y:0}})),
    edges:nodes.slice(1).map((n,i)=>({id:'e'+i,source:nodes[i].id,target:n.id}))});
}
const run = (doc:Workflow) => runWorkflow(doc,{runId:'example'});

test('preflight catches missing dependencies and inputs before executing anything', async () => {
  const doc = flow([agent('first'),agent('later','x',{command:'missing-exe-orc-xyz'})],{checkTools:true});
  const result = await run(doc);
  assert.match(result.error!,/Preflight failed.*missing-exe/);
  assert.equal(result.nodes.first.status,'skipped');
  const cwd = doc.cwd!;
  assert.equal(testTool(cwd),undefined);
  const tests = flow([agent('task')],{requireTests:true},cwd);
  assert.throws(()=>preflight(tests,[]),/No project test/);
  fs.writeFileSync(path.join(cwd,'package.json'),'{"scripts":{"test":"node --test"}}');
  assert.equal(testTool(cwd),'npm');
  tests.settings.execution!.requiredFiles = ['package.json'];
  preflight(tests,[]);
  tests.settings.execution!.requiredFiles = ['missing'];
  assert.throws(()=>preflight(tests,[]),/missing/);
  fs.rmSync(path.join(cwd,'package.json'));
  fs.mkdirSync(path.join(cwd,'nested'));
  fs.writeFileSync(path.join(cwd,'nested','a.test.mjs'),'');
  assert.equal(testTool(cwd),'node');
});

test('budget counts cache traffic, nested work, provider costs and fallback estimates', () => {
  const usage = {input:10,output:2,cacheRead:4,cacheWrite:1};
  const outer = createBudget({maxTokens:17});
  const child = createBudget({},outer);
  child.charge(usage);
  assert.throws(()=>outer.check(),/Token limit/);
  assert.throws(()=>child.check(),/Token limit/);
  for (const rate of [undefined,1000]) {
    const b = createBudget({maxUsd:0.01,usdPerMillion:rate});
    b.charge(usage);
    assert.throws(()=>b.check(),rate ? /Cost limit/ : /did not report/);
  }
  const known = createBudget({maxUsd:2});
  known.charge({...usage,costUsd:1});
  known.check();
  known.charge({...usage,costUsd:1.1});
  assert.throws(()=>known.check(),/Cost limit/);
});

test('budget overrun cannot be retried or bypassed through a failure exit', async () => {
  const doc = flow([agent('first','hello',{retries:3,errorExit:true}),agent('second')],{maxTokens:1});
  doc.edges.push({id:'err',source:'first',target:'second',sourceHandle:'error'});
  const result = await run(doc);
  assert.match(result.error!,/Token limit/);
  assert.equal(result.nodes.first.attempt,1);
  assert.equal(result.nodes.second.status,'skipped');
  assert.ok(result.nodes.first.usage?.estimated);
});

test('plain upstream context is bounded only at rendering, with complete source records and JSON', async () => {
  const long = 'FIRST'+ 'x'.repeat(500)+'LAST';
  const json = JSON.stringify({long});
  assert.equal(boundedContext(undefined,128),undefined);
  assert.equal(boundedContext(json,128),json);
  assert.equal(boundedContext(long),long);
  const doc = flow([{id:'source',type:'text',config:{template:long}},agent('read')],{contextChars:128});
  const result = await run(doc);
  assert.equal(result.nodes.source.outputs?.text,long);
  const reply = result.nodes.read.outputs!.text;
  assert.match(reply,/^FIRST[\s\S]*omitted[\s\S]*LAST$/);
  assert.ok(reply.length<=128);
});

test('short task routing preserves pinned models and only bypasses explicit read-only helpers', async () => {
  const options = {shortTaskChars:10,lightModel:'cheap',lightAgents:['writer'],optionalAgents:['writer','helper']};
  const doc = flow([agent('helper','extra',{permissionMode:'plan'}),agent('writer')],options);
  const helper = doc.nodes[1];
  assert.equal(selection(helper,options,'',false).bypass,false);
  assert.equal(selection(helper,options,'long task for testing',false).bypass,false);
  assert.equal(selection(helper,options,'small',true).bypass,false);
  assert.equal(selection(helper,{...options,handoffs:{helper:['x']}},'small',false).bypass,false);
  const result = await run(doc);
  assert.equal(result.nodes.helper.bypassed,true);
  assert.equal(result.nodes.helper.usage,undefined);
  assert.equal(result.nodes.writer.outputs?.text,'small');
  assert.equal(result.nodes.writer.inputs?.model,'cheap');
  const pinned = await run(flow([agent('writer','ok',{model:'pinned'})],options));
  assert.equal(pinned.nodes.writer.inputs?.model,'pinned');
});

test('handoffs require nonempty JSON fields and publish named outputs for downstream references', async () => {
  assert.deepEqual(handoff('```json\n{"n":0,"ok":false,"items":["a"]}\n```',['n','ok','items']),{n:'0',ok:'false',items:'["a"]'});
  for (const text of ['{}','x','[]','{"n":null}','{"n":" "}']) assert.throws(()=>handoff(text,['n']));
  const options = {handoffs:{source:['summary']}};
  const doc = flow([agent('source','task',{args:[fake,'echo','{"summary":"approved"}']}),agent('reader','{{nodes.source.outputs.summary}}')],options);
  const result = await run(doc);
  assert.equal(result.status,'succeeded',result.error ?? '');
  assert.match(String(result.nodes.source.inputs?.prompt),/Required nonempty fields: summary/);
  assert.equal(result.nodes.reader.outputs?.text,'approved');
  const bad = await run(flow([agent('source','x',{args:[fake,'echo','{}']})],options));
  assert.match(bad.error!,/Missing handoff field/);
  assert.ok(bad.nodes.source.usage);
  assert.throws(()=>preflight(flow([agent('source')],{handoffs:{source:['stdout']}}),[]),/conflicting/);
});

test('an unchanged negative gate stops the loop early, preserving distinct evidence and bounded iterations', async () => {
  const current = {status:'succeeded' as const,attempt:1,outputs:{text:'same'},exit:'bad'};
  const repeated = {...current,history:[current]};
  assert.equal(repeatedFailure(repeated,2,0),false);
  assert.equal(repeatedFailure(repeated,2,1),true);
  assert.equal(repeatedFailure({...repeated,outputs:{text:'different'}},2,1),false);
  assert.equal(repeatedFailure({...repeated,exit:'good'},2,1),false);
  const doc = flow([{...agent('review','review',{args:[fake,'echo','VERDICT: BAD']}),type:'review'},agent('fix')],{repeatLimit:2});
  doc.edges = [{id:'in',source:'start',target:'review'},{id:'yes',source:'review',target:'end',sourceHandle:'good'},
    {id:'no',source:'review',target:'fix',sourceHandle:'bad'},{id:'back',source:'fix',target:'review',loop:{maxCycles:5,onExhausted:'fail'}}];
  const result = await run(doc);
  assert.match(result.error!,/2 identical failures/);
  assert.equal(result.nodes.fix.history?.length,1);
});

test('completion requires nonempty local artifacts and actual successful verification steps', async () => {
  const doc = flow([{id:'check',type:'script',config:{command:process.execPath,args:[fake,'echo','ok']}}],{verifyNodes:['check'],verifyFiles:['answer.md']});
  const file = path.join(doc.cwd!,'answer.md');
  fs.writeFileSync(file,'');
  const missing = await run(doc);
  assert.match(missing.error!,/nonempty/);
  fs.writeFileSync(file,'ok');
  const passed = await run(doc);
  assert.equal(passed.status,'succeeded',passed.error ?? '');
  passed.nodes.check.status = 'skipped';
  assert.throws(()=>verifyCompletion(passed),/Required check/);
  doc.settings.execution!.verifyFiles = [file];
  assert.throws(()=>verifyCompletion({...passed,snapshot:doc}),/project file/);
  assert.throws(()=>preflight(flow([agent('a')],{verifyNodes:['a']}),[]),/Invalid verification/);
});

test('retry restores runtime variables without replaying upstream nodes and uses repaired controls', async () => {
  const doc = flow([{id:'save',type:'variable',config:{name:'answer',value:'forty-two'}},agent('read','{{vars.answer}}',{permissionMode:'read-only'})],{maxTokens:1});
  const failed = await run(doc);
  assert.equal(failed.nodes.read.status,'failed');
  doc.settings.execution = {maxTokens:500,optionalAgents:['read'],shortTaskChars:50};
  const retried = await runWorkflow(doc,{runId:'retry',retry:{run:failed,nodeId:'read'}});
  assert.equal(retried.status,'succeeded',retried.error ?? '');
  assert.equal(retried.nodes.read.outputs?.text,'forty-two');
  assert.equal(retried.nodes.save.reusedFromRunId,failed.id);
});

test('performance groups prompts by revision across runs, excluding reused work',async () => {
  const doc = flow([agent('a','v1')]);
  assert.equal(promptVersion(doc.nodes[0]),undefined);
  const first = await run(doc);
  const second = await run(flow([agent('a','v2')]));
  const copy:RunRecord = structuredClone(first);
  copy.nodes.a.reusedFromRunId = first.id;
  assert.notEqual(first.nodes.a.promptVersion?.id,second.nodes.a.promptVersion?.id);
  const failed = structuredClone(first.nodes.a);
  failed.status='failed';
  failed.usage = {input:200,output:0,cacheRead:0,cacheWrite:0,costUsd:0.02};
  first.nodes.a.history=[failed];
  const rows = runPerformance([first,second,copy]).filter(r=>r.nodeId==='a');
  assert.equal(rows.length,2);
  assert.equal(rows[0].calls,2);
  assert.equal(rows[0].failures,1);
  assert.equal(rows[0].repeats,1);
  assert.equal(rows[0].usd,0.02);
  assert.equal(rows[0].estimated,true);
});

test('required changes use content hashes and reject manual changes across retry', async () => {
  const cwd = temp();
  const file = path.join(cwd,'delivery.txt');
  fs.writeFileSync(file,'before');
  const doc = flow([agent('work')],{verifyFiles:['delivery.txt'],requireChanges:true},cwd);
  const initial = await run(doc);
  assert.match(initial.error!,/No verified content change/);
  fs.writeFileSync(file,'edited');
  const resumed = await runWorkflow(doc,{runId:'next',retry:{run:initial,nodeId:'end'}});
  assert.equal(resumed.status,'failed');
  assert.match(resumed.error!,/Workspace changed/);
  fs.writeFileSync(file,'before');
  const unchanged=await runWorkflow(doc,{runId:'same',retry:{run:initial,nodeId:'end'}});
  assert.deepEqual(unchanged.fileBaseline,initial.fileBaseline);
  assert.match(unchanged.error!,/No verified content change/);
  const created = await run(flow([{type:'script',id:'generate',config:{command:process.execPath,args:[fake,'touch','created']}}],
    {verifyFiles:['created'],requireChanges:true},cwd));
  assert.equal(created.status,'succeeded',created.error ?? '');
  assert.equal(created.fileBaseline?.created,null);
  assert.throws(()=>captureBaseline(flow([],{requireChanges:true,verifyFiles:['../outside']},cwd)),/project-relative/);
});

test('handoff fields can feed named graph wires and appear in exported revision evidence',async () => {
  const doc = flow([agent('write','x',{args:[fake,'echo','{"payload":"message"}']}),agent('consume','{{in.payload}}')],
    {handoffs:{write:['payload']}});
  doc.edges[1].targetPort='payload';
  const result = await run(doc);
  assert.equal(result.nodes.consume.outputs?.text,'message');
  assert.ok(buildRunReport(result).includes('Prompt revision: '+result.nodes.write.promptVersion!.id));
  const round = await run(flow([agent('optional','x',{permissionMode:'plan'})],{optionalAgents:['optional'],shortTaskChars:20}));
  assert.match(buildRunReport(round),/Optional agent bypassed/);
});

test('router model selection leaves complex work on the workflow model',async () => {
  const doc = flow([{...agent('route','task',{args:[fake,'echo','ROUTE: go'],routes:['go','stop']}),type:'router'},agent('work')],
    {lightModel:'small',shortTaskChars:2,lightAgents:['work']});
  doc.settings.model='large';
  doc.edges[1].sourceHandle='go';
  doc.edges.push({id:'stop',source:'route',sourceHandle:'stop',target:'end'});
  const result = await run(doc);
  assert.equal(result.status,'succeeded',result.error ?? '');
  assert.equal(result.nodes.route.inputs?.model,'small');
  assert.equal(result.nodes.work.inputs?.model,'large');
});

test('test timing noise does not cause another repair attempt',()=>{
  const r = {status:'succeeded' as const,attempt:1,exit:'fail',outputs:{text:'failure (45.3ms)\n# duration_ms 10.9'}};
  assert.ok(repeatedFailure({...r,history:[{...r,outputs:{text:'failure (11ms)\n# duration_ms 6'}}]},2,1));
});

test('preflight and budget failures cannot run later commands',async ()=>{
  const cwd = temp();
  const doc = flow([agent('a','expensive',{args:[fake,'fail','1'],retries:2,errorExit:true}),
    {type:'script',id:'later',config:{command:process.execPath,args:[fake,'touch','unsafe']}}],{maxTokens:1},cwd);
  doc.edges.push({id:'catch',source:'a',sourceHandle:'error',target:'later'});
  const result = await run(doc);
  assert.match(result.error!,/Token limit/);
  assert.equal(result.nodes.a.attempt,1);
  assert.equal(fs.existsSync(path.join(cwd,'unsafe')),false);
});

import { writerRoot, assertAvailable } from '../src/core/execution.ts';
import { buildDiagnostics } from '../src/renderer/utils/run-report.ts';

test('canonical project writers conflict across nested paths and aliases only',()=>{
  const dir=temp(), sub=path.join(dir,'sub'), alias=path.join(dir,'alias');
  fs.mkdirSync(sub); fs.symlinkSync(sub,alias);
  const root=writerRoot(flow([agent('a')],{},dir));
  const child=writerRoot(flow([agent('a')],{},alias));
  assert.equal(child,fs.realpathSync(sub));
  assert.throws(()=>assertAvailable(root,[{root:child}]),/overlapping/);
  assert.throws(()=>assertAvailable(child,[{root}]),/overlapping/);
  assert.throws(()=>assertAvailable(root,[{root}]),/overlapping/);
  assertAvailable(temp(),[{root}]);
  assert.equal(writerRoot(flow([agent('a','ok',{permissionMode:'read-only'})])),undefined);
});
test('parallel vote accounts for the first call and blocks further spending',async()=>{
  const result=await run(flow([{...agent('panel','vote',{count:3}),type:'vote'}],{maxTokens:1}));
  assert.match(result.error ?? '',/Token limit/);
  assert.ok(result.nodes.panel.usage?.input);
});
test('child budgets wait for parent charges and recover after rejection',async()=>{
  const parent=createBudget({maxTokens:1}), child=createBudget({},parent);
  const jobs=[parent,child].map(b=>b.admit(async()=>{
    b.check(); await Promise.resolve(); b.charge({input:1,output:0,cacheRead:0,cacheWrite:0});
  }));
  await jobs[0]; await assert.rejects(jobs[1],/Token limit/);
  await assert.rejects(child.admit(async()=>parent.check()),/Token limit/);
});
test('protect embedded JSON contracts and bound small excerpts',()=>{
  const contract='plan\n\x60\x60\x60json\n{"task":"example"}\n\x60\x60\x60';
  assert.equal(boundedContext(contract,10),contract);
  assert.equal(boundedContext('abcdef',3),'abc');
});
test('diagnostics exclude run content and names',async()=>{
  const result=await run(flow([agent('privateIdentifier','privatePrompt')]));
  const out=buildDiagnostics(result);
  assert.match(out,/succeeded 3/);
  assert.doesNotMatch(out,/private|example|Run|orc-policy/);
  assert.match(fs.readFileSync('src/renderer/components/activity/NodeDetailsTab.tsx','utf8'),/node.bypassed && .*short task/);
});

test('performance loads saved records without fetching event streams',()=>{
  const read=(file:string)=>fs.readFileSync(file,'utf8');
  assert.match(read('src/main/main.ts'),/handle\('run:record'.*=> store.getRun\(id\)\);/);
  assert.match(read('src/main/preload.cjs'),/getRunRecord: invoke\('run:record'\)/);
  assert.match(read('src/renderer/components/RunPerformance.tsx'),/await orc.getRunRecord\(r.id\)/);
});
