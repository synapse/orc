import test from 'node:test';
import assert from 'node:assert/strict';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import { calibrationReport, controls, evaluate, renderReadiness, repeats, type Evidence } from '../scripts/smoke/readiness.ts';
import { buildJudgePrompt } from '../scripts/smoke/lib.ts';
import { scenarioCheck } from '../scripts/smoke/scenarios.ts';

function sample(): Evidence {
  const workflows = Array.from({length:20}, (_,i) => 'wf'+i);
  const usage = { input:100, output:20, cacheRead:0,cacheWrite:0 };
  const judgment = { nodeId:'answer', verdict:'good' as const, score:5, issues:[],proposedFix:'' };
  return {
    tests:true,typecheck:true,coverage:workflows,workflows,cases:['agent/basic'],
    rounds:Array.from({length:repeats},(_,i)=>workflows.map(id => {
      const r = calibrationReport(0,id+'-'+i);
      return {...r,source:'library',workflowId:id,durationMs:123,usage,
        findings:[{level:'info' as const,message:'Independent acceptance checks passed: feature'}],
        judgments:[judgment],nodes:[...r.nodes,{...r.nodes[0],type:'end',id:'end'}]};
    })),
    results:[{templateId:'agent', caseId:'basic',description:'',cwd:'temp',durationMs:5,run:{status:'succeeded',usage},contract:{kind:'none',pass:true,detail:''},judgment}],
    calibration:controls.map(c=>c.expected),maxTokens:500,maxSeconds:20,
    review:{reviewer:'Test',prompts:true,handoffs:true,safety:true,openCritical:0,openHigh:0},
  };
}
test('only complete, reviewed evidence qualifies', () => {
  const ready = (e:Evidence) => evaluate(e).every(g=>g.pass);
  assert.ok(ready(sample()));
  for (const patch of [{tests:false},{typecheck:false},{review:undefined},{coverage:[]},{results:[]},{rounds:[]},{calibration:[]},{maxTokens:99},{maxSeconds:0}]) {
    assert.equal(ready({...sample(),...patch}),false);
  }
  const e = sample();
  for (const key of ['openCritical','openHigh'] as const) {
    assert.equal(ready({...e,review:{...e.review!,[key]:1}}),false);
  }
  e.results[0].contract.pass = false;
  assert.equal(ready(e),false);
});
test('95 percent is inclusive, no missing workflows, retries or duplicate repos count as new attempts', () => {
  const e = sample();
  const passes = () => evaluate(e).find(g=>g.name==='Repeated workflow runs')!.pass;
  for (const r of e.rounds[0].slice(0,3)) r.status='failed';
  assert.ok(passes());
  e.rounds[0][3].judgments = [];
  assert.equal(passes(),false);
  const duplicate = sample();
  duplicate.rounds[1] = duplicate.rounds[0];
  assert.ok(evaluate(duplicate).some(g=>!g.pass));
  const missing = sample();
  for (const round of missing.rounds) round[0].status = 'failed';
  assert.ok(evaluate(missing).some(g=>!g.pass));
});
test('calibration tests the real rubric without giving the judge a verdict key', () => {
  for (const [i,c] of controls.entries()) {
    const prompt = buildJudgePrompt(calibrationReport(i,'scratch'));
    assert.ok(prompt.includes(c.reply));
    if ('evidence' in c) assert.ok(prompt.includes(c.evidence));
    assert.ok(!prompt.includes('"expected":'));
  }
  const e = sample();
  e.calibration[controls.findIndex(c=>c.expected==='bad')] = 'good';
  const gates = evaluate(e);
  assert.ok(gates.some(g=>!g.pass && g.detail.includes('1 critical false')));
  assert.match(renderReadiness(gates,'<revision>'), /Blocked[\s\S]*&lt;revision&gt;/);
  assert.match(renderReadiness(evaluate(sample()),'revision'), /readiness · Passed/);
});
test('every built-in has a registered acceptance check, unknown IDs fail closed', () => {
  for (const w of WORKFLOW_TEMPLATES) assert.ok(scenarioCheck(w.id), w.id);
  assert.equal(scenarioCheck('template-not-yet-covered'),undefined);
});

import {approvedJudgments,smokeOutcome} from '../scripts/smoke/lib.ts';
test('cached judgments require exactly one valid decision per step',()=>{
  const report=sample().rounds[0][0], j=report.judgments![0];
  assert.ok(approvedJudgments(report));
  assert.equal(approvedJudgments({...report,judgeError:'timeout'}),false);
  assert.notEqual(smokeOutcome({...report,findings:[{level:'info',message:'Independent acceptance checks passed: unknown'}]}),'verified');
  for(const judgments of [[j,j],[{...j,score:6}],[{...j,nodeId:'wrong'}],[]])
    assert.equal(approvedJudgments({...report,judgments}),false);
});

import {canContinue} from '../scripts/smoke/readiness.ts';
import {limitSmokeRun} from '../scripts/smoke/lib.ts';
test('release avoids new rounds only after passage becomes impossible',()=>{
  const e=sample();
  e.rounds.length=1;
  assert.ok(canContinue(e));
  assert.ok(canContinue({...e,rounds:[]}));
  assert.ok(!canContinue({...e,results:[]}));
  assert.ok(!canContinue({...e,maxTokens:99}));
  assert.ok(!canContinue({...e,maxSeconds:0}));
  assert.ok(!canContinue({...e,rounds:[e.rounds[0],e.rounds[0]]}));
  e.results[0].contract.pass=false;
  assert.ok(!canContinue(e));
  e.results[0].contract.pass=true;
  for(const r of e.rounds[0].slice(0,3)) r.status='failed';
  assert.ok(canContinue(e));
  e.rounds[0][3].status='failed';
  assert.ok(!canContinue(e));
});
test('release token ceiling preserves tighter workflow limits',()=>{
  const doc=structuredClone(WORKFLOW_TEMPLATES[0]);
  limitSmokeRun(doc,'100');
  limitSmokeRun(doc,'200');
  assert.equal(doc.settings.execution?.maxTokens,100);
  assert.throws(()=>limitSmokeRun(doc,'-1'),/RUN_LIMIT/);
});
