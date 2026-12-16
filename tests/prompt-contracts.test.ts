import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import { fullPrompt } from '../src/core/graph.ts';
import { nodeTemplates } from '../scripts/smoke/node-runner.ts';

const library = nodeTemplates();
test('shared gates preserve downstream contracts on exceptional inputs', () => {
  assert.match(String(library.clarifier.config.prompt), /retain all three sections.*preserve agreed R- ids/);
  assert.match(String(library.reviewer.config.routingPrompt), /missing-material gate fired.*VERDICT: BAD and omit JSON/);
  assert.match(String(library.planner.config.prompt), /Intended outputs to create are never missing inputs/);
  assert.match(String(library.planner.config.prompt), /specialized deliverable.*required terminal array/);
  assert.match(String(library.fixer.config.prompt), /only failures attributable to this task/);
});

const contracts = {
  'new-project': { recommend: 'proposed Git identity', scaffold: 'successful empty listing' },
  'security': { fix: 'regression check' },
  'devils-advocate-demo': { 'devils-advocate': 'missing procedure' },
  'audit-files': { audit: 'No findings' },
  'factory': { review: 'unrelated edits' },
  'review': { fix: 'severity conflicts' },
  'debug': { 'step-1': 'inconclusive diagnosis' },
  'triage': { review: 'secondary requirements' },
  'explore': { build: 'chosen proposal', 'review-3': 'retained constraints' },
  'green': { fix: 'failure signature', 'fix-4': 'failure signature' },
  'design': { 'step-2': 'fresh browser evidence' },
  'preship': { review: 'unverified manual cases' },
  'refactor': { review: 'error types' },
  'migration': { plan: 'unknown external consumers' },
  'verify': { verify: 'fresh evidence' },
  'cicd': { review: 'unobserved executions' },
  'performance': { review: 'repeated baseline' },
  'release': { notes: 'stale reports', report: 'content digest' },
  'redact-release': { draft: 'private names' },
  'premium-website': { qa: 'mobile and desktop' },
  'website-redesign': { qa: 'key journeys' },
  'visual-polish': { builder: 'keyboard behavior' },
  'frontend-quality-audit': { scope: 'coverage gaps' },
  'design-system-architect': { critic: 'rendered examples' },
  'amplified': { planner: 'unconfirmed inferred goals' },
  'resume-work': { continue: 'stop on drift' },
  'investigate': { hypotheses: 'Preserve ties' },
  'cross-repo-change': { matrix: 'revision tuples' },
  'compare-implementations': { candidates: 'fixture fingerprints' },
  'verify-migration': { gate: 'populated rollback' },
  'bounded-fix-loop': { fix: 'failure signature' },
  'observability-check': { instrumentation: 'removed methods' },
  'bug-triage': { triage: 'choose migrate' },
  'review-pr': { verify: 'base and head revisions' },
  'legacy-tests': { write: 'observed quirks' },
  'structured-output-gate': { produce: 'summary.trim().length > 0', fix: 'summary.trim().length > 0' },
  'feature': { 'step-1': 'compact specification only', 'test-fixer': 'Leave unrelated failures untouched' },
  'requirements': { 'requirements-review': 'dropped agreed IDs' },
  'build': { 'step-1': 'unique task IDs', 'review-1': 'duplicate IDs' },
  'each': { plan: 'inside each task string' },
  'verify-deployment': { gate: 'failure takes precedence' },
  'idea-to-spec': { spec: 'match the prior draft from this run' },
  'parallel-review': { reconcile: 'missing role is incomplete coverage' },
  'repro-first-bugfix': { 'repro-review': 'new test ID and expected failing assertion' },
  'dependency-upgrade': { bump: 'transitive lockfile changes', review: 'dependency chain' },
};
for (const [workflow, nodes] of Object.entries(contracts)) {
  test(`resolved prompt contracts for ${workflow}`, () => {
    const doc = WORKFLOW_TEMPLATES.find(w => w.id === workflow || w.id === 'template-' + workflow)!;
    for (const [id, instruction] of Object.entries(nodes)) {
      const node = doc.nodes.find(n => n.id === id)!;
      assert.ok(fullPrompt(node.config as { prompt: string }).includes(instruction), id);
    }
  });
}

test('live review regressions have explicit prompt constraints',()=>{
  for(const [id,phrase] of Object.entries({
    'manual-tests':'observable pass condition',reviewer:'zero separately',planner:'label the conflict explicitly',
    clarifier:'only after confirmation','task-implementer':'distinct current item',agent:'side complaints',
    'adversarial-reviewer':'no reviewable material',unslop:'unchanged file for context',
    'task-amplifier':'original request unchanged','release-notes':'even in a disclaimer',
  })) assert.ok(String(library[id].config.prompt).includes(phrase),id);
  assert.match(String(library['best-of-n'].config.routingPrompt),/testability explicitly/);
  const project=WORKFLOW_TEMPLATES.find(w=>w.id==='template-new-project')!;
  const node=(id:string)=>project.nodes.find(n=>n.id===id)!.config as {prompt:string;code:string};
  assert.match(node('recommend').prompt,/No project generators/);
  assert.match(node('fix').prompt,/Never change the workflow/);
  assert.doesNotMatch(node('checks').code,/cargo\|git/);
});
