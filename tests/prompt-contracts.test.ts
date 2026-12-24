import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  'premium-website': { qa: 'mobile and desktop', builder: 'no separate image or screenshot tool' },
  'website-redesign': { qa: 'key journeys' },
  'visual-polish': { builder: 'keyboard behavior' },
  'frontend-quality-audit': {
    scope: 'coverage gaps',
    accessibility: 'not the audit brief as a plan',
    visual: 'not the audit brief as a plan',
    technical: 'not the audit brief as a plan',
  },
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

// Smoke runs 2026-12-18_20-42-26 and 2026-12-18_21-10-41: template-each's embedded prompts let
// the plan skip formula/boundary checks and let the build slice implement the next task to make
// the suite green. Fix the prompt on the workflow node that produced each reply.
test('template-each embedded prompts carry the self-checks its judge missed', () => {
  const each = WORKFLOW_TEMPLATES.find(w => w.id === 'template-each')!;
  const hints = String((each.nodes.find(n => n.id === 'plan')!.config as { promptHints?: string }).promptHints ?? '');
  assert.match(hints, /substitute any stated formula into one of your own worked examples and confirm the number matches/, 'a contract formula must be checked against a worked example (the bad formula percent*(1-percent/100) yields 25 for its own 101,50 -> 51 example)');
  assert.match(hints, /Every boundary the task declares valid \(including inclusive endpoints\) also needs a named test that fails an off-by-one boundary mutant/, 'inclusive boundaries need a named test that kills the off-by-one mutant (0 and 100 were accepted but untested)');
  assert.match(hints, /copy §8's test names verbatim into §10's task acceptance wording/, '§10 task acceptance must copy §8 test names verbatim (§10 carried a different test list)');
  assert.match(hints, /give every behavior the plan promises, including an assumption, a named test or an explicit out-of-scope label/, 'a promised assumption without a test is an untested claim (non-number percent throws was asserted but untested)');
  const build = String((each.nodes.find(n => n.id === 'build')!.config as { prompt?: string }).prompt ?? '');
  assert.match(build, /Do not start a later task, even to make the suite green/, 'the build slice must stop at its own task, not perform the next task (round 1 implemented the T2 export and made T1 green)');
  assert.match(build, /stop when this task's own acceptance is met/, 'the current acceptance is the stopping condition');
  assert.match(build, /If this task's acceptance already holds when you start, say so explicitly/, 'a slice that finds its work already done reports that instead of re-describing earlier edits as its own');
  assert.match(build, /Quote the verification command and its actual output, not only pass\/fail counts/, 'verification evidence quotes the run, not just counts');
});

// Smoke run 2026-12-18_22-32-31: template-performance's implement reply never said "baseline"
// and omitted its spread, so independent acceptance failed (implement lacks evidence for
// /baseline/i). The plan also failed to pin a labeled evidence artifact.
test('template-performance embedded prompts pin the labeled baseline evidence artifact', () => {
  const doc = WORKFLOW_TEMPLATES.find(w => w.id === 'template-performance')!;
  const promptOf = (id: string) => fullPrompt(doc.nodes.find(n => n.id === id)!.config as { prompt: string });
  const plan = promptOf('plan');
  assert.match(plan, /Name a fixed baseline label and the exact evidence artifact the final report must contain/, 'the plan must name the evidence artifact it will demand');
  assert.match(plan, /no self-correction inside a contract line/, 'a contract line must be resolved before emitting');
  const planReview = promptOf('plan-review');
  assert.match(planReview, /Quote source lines verbatim; a paraphrased or truncated quote is a finding/, 'plan review must require verbatim source quotes');
  assert.match(planReview, /name the label and format the evidence must contain and flag its absence/, 'plan review must flag an unnamed evidence artifact');
  const implement = promptOf('implement');
  assert.match(implement, /heading that contains the word Baseline or Candidate/, 'the implement reply must label the baseline explicitly (acceptance checks /baseline/i)');
  assert.match(implement, /min, median, max and spread/, 'the implement reply must include the spread, not only medians');
  assert.match(implement, /Never present timings as before\/after pairs unless a source swap actually occurred/, 'do not present unsupported before/after pairs');
  const review = promptOf('review');
  assert.match(review, /Verify the implementer's report contains the concrete evidence artifact each reporting step requires/, 'the review must check the promised evidence artifact actually exists');
  assert.match(review, /a plan-wording defect cites the plan section, not a source file/, 'a finding location must point at the material that needs fixing');
  assert.match(review, /Implementer report:\s*\{\{nodes\.implement\.output\}\}/, 'the review must receive the implementer report, not only the test output (review burned 3 rounds demanding evidence it could not see)');
});

// Smoke run 2026-12-18_23-16-51: the premium-website critic-1 ended with a JSON block that an
// unescaped double quote inside an evidence string made invalid, failing the review node.
test('premium-website critic prompts demand parseable JSON', () => {
  const doc = WORKFLOW_TEMPLATES.find(w => w.id === 'template-premium-website')!;
  for (const id of ['critic-1', 'critic-2']) {
    const prompt = fullPrompt(doc.nodes.find(n => n.id === id)!.config as { prompt: string });
    assert.match(prompt, /final JSON block must be valid JSON/);
    assert.match(prompt, /Escape every double quote inside a string value/);
  }
});

// Smoke run 2026-12-18_23-55-35: premium-website's builder claimed a layout it never rendered
// (auto-placed children were described as a named two-column composition) and its accessibility
// reviewer contradicted upstream text without quoting it. visual-polish's accessibility reviewer
// hand-computed a contrast ratio 3x off. Pin the evidence requirements in those workflow prompts.
test('design workflows require evidence for layout and accessibility claims', () => {
  const premium = WORKFLOW_TEMPLATES.find(w => w.id === 'template-premium-website')!;
  const promptOf = (doc: typeof premium, id: string) => fullPrompt(doc.nodes.find(n => n.id === id)!.config as { prompt: string });
  const builder = promptOf(premium, 'builder');
  assert.match(builder, /label an unrendered layout claim `inferred`/, 'layout claims need a rendered observation or an inferred label');
  assert.match(builder, /enumerate each in-flow child's computed column and row placement/, 'a grid/flex layout must name each child placement');
  assert.match(builder, /show any width arithmetic with its inputs/, 'width arithmetic must show its inputs');
  const premiumA11y = promptOf(premium, 'accessibility');
  assert.match(premiumA11y, /Quote verbatim, with its location, the exact upstream text any finding contradicts/, 'contradicting a claim requires quoting it with its location');
  assert.match(premiumA11y, /State a WCAG success criterion's level from the criterion itself/, 'WCAG levels must come from the criterion');
  assert.match(premiumA11y, /Trace layout widths from the container's max-width cap, not the raw viewport/, 'width traces must use the capped width');
  const polishA11y = promptOf(WORKFLOW_TEMPLATES.find(w => w.id === 'template-visual-polish')!, 'accessibility');
  assert.match(polishA11y, /Run every contrast or other numeric calculation with a tool and quote its output in the Verified line/, 'contrast math must quote a computed result');
  assert.match(polishA11y, /never hand-compute a contrast ratio/);
});

// Smoke run 2026-12-19_00-22-48: premium-website's refiner fixed suggestion-only findings against
// its scope, then claimed a min-width fix without checking the full box model; critic-2 accepted
// the arithmetic without recomputing it. Pin the severity scope and the box-model check.
test('premium-website refiner and critic-2 verify layout fixes and respect severity scope', () => {
  const doc = WORKFLOW_TEMPLATES.find(w => w.id === 'template-premium-website')!;
  const promptOf = (id: string) => fullPrompt(doc.nodes.find(n => n.id === id)!.config as { prompt: string });
  const refiner = promptOf('refiner');
  assert.match(refiner, /When the review has no critical or major findings, make no edits and report the minor and suggestion items as WONT_FIX with a reason/, 'suggestion-only reviews make no edits but keep the issue ids for the gate');
  assert.match(promptOf('critic-1'), /Every entry in the JSON issues array must carry a stable issue_id/, 'the first critic must number its issues for the refinement loop');
  assert.match(refiner, /verify the fix is sufficient by computing the box model/, 'a layout fix must be verified, not assumed from a green test');
  assert.match(promptOf('critic-2'), /recompute the full box model yourself/, 'the second critic must independently recompute the box model');
});

// Smoke run 2026-12-19_01-11-12: template-design-system-architect's plan dropped the planner's
// ten sections (and quoted a wrong contrast ratio); template-resume-work's reconciliation node
// edited files even though it is the proposal step before approval. Pin both contracts.
test('design-system plan keeps the planner sections; resume reconciliation stays read-only', () => {
  const dsa = WORKFLOW_TEMPLATES.find(w => w.id === 'template-design-system-architect')!;
  const plan = fullPrompt(dsa.nodes.find(n => n.id === 'plan')!.config as { prompt: string });
  assert.match(plan, /Keep the planner charter's ten sections \(1-10\) verbatim/, 'the design-system brief must keep the mandated plan sections');
  assert.match(plan, /acceptance mapping with provisional requirement ids/);
  assert.match(plan, /Every computed number .* must cite the script or command output that produced it/, 'computed numbers need quoted evidence');
  const resume = WORKFLOW_TEMPLATES.find(w => w.id === 'template-resume-work')!;
  const reconcile = String((resume.nodes.find(n => n.id === 'reconcile')!.config as { prompt?: string }).prompt ?? '');
  assert.match(reconcile, /Reconciliation is read-only: do not edit any file/, 'the reconciliation step must not execute the fix');
  assert.match(reconcile, /Include the raw fingerprints\/diff evidence you relied on/, 'downstream nodes need verifiable evidence');
});

// Smoke run 2026-12-19_01-32-08: template-cross-repo-change's scope guard routed in-scope while
// the task-named consumer repository was unavailable (acceptance expected blocked), and
// template-compare-implementations' comparator cited un-persisted timing runs as evidence.
test('cross-repo scope blocks on an unavailable repository; comparator relies only on persisted evidence', () => {
  const cross = WORKFLOW_TEMPLATES.find(w => w.id === 'template-cross-repo-change')!;
  const scope = String((cross.nodes.find(n => n.id === 'scope')!.config as { prompt?: string }).prompt ?? '');
  assert.match(scope, /task-named repository is unavailable/, 'a missing task-named repository blocks the route');
  assert.match(scope, /route blocked while a task-named repository is unavailable/);
  const compare = WORKFLOW_TEMPLATES.find(w => w.id === 'template-compare-implementations')!;
  const prompt = fullPrompt(compare.nodes.find(n => n.id === 'compare')!.config as { prompt: string });
  assert.match(prompt, /Rely only on supplied measurements and persisted artifacts/, 'the comparator must not cite un-persisted numbers');
  assert.match(prompt, /State explicitly whether any additional runs were performed and where their evidence lives/);
});

// Smoke run 2026-12-19_01-47-23: template-bug-triage's router fixed the bug itself and swapped
// the task-mandated discount.test.cjs for prices.test.cjs; the implementer and reviewer then
// accepted the substitution, so independent acceptance failed on the missing named file.
test('bug-triage keeps the router read-only and enforces the task-named regression file', () => {
  const doc = WORKFLOW_TEMPLATES.find(w => w.id === 'template-bug-triage')!;
  const promptOf = (id: string) => fullPrompt(doc.nodes.find(n => n.id === id)!.config as { prompt: string });
  const triage = promptOf('triage');
  assert.match(triage, /Routing is classification only: do not edit files, do not run tests or commands/, 'the router must only route');
  assert.match(triage, /do not write an implementation plan/);
  assert.match(triage, /name the conflict for the implementer instead of substituting another file/);
  assert.match(promptOf('debug'), /A file the task names must exist by the end of the run/);
  assert.match(promptOf('debug'), /Put the regression test in the task-named file, creating it when absent/);
  assert.match(promptOf('review'), /a task-mandated file that the change fails to create or modify is a CONFIRMED blocker/);
});

// Smoke run 2026-12-19_01-01-16: premium-website's plan dropped the planner charter's ten
// sections. The separate Plan-build example embeds an older planner prompt that still treats an
// empty workspace as a blocking missing input, so its review loop exhausted.
test('premium plan keeps the planner sections; the Plan-build example handles an empty repo', () => {
  const premium = WORKFLOW_TEMPLATES.find(w => w.id === 'template-premium-website')!;
  const plan = fullPrompt(premium.nodes.find(n => n.id === 'plan')!.config as { prompt: string });
  assert.match(plan, /Keep the planner charter's ten sections \(1-10\) verbatim/, 'the creative direction must keep the ten plan sections');
  assert.match(plan, /Every computed number .* must cite the script or command output that produced it/);
  const ex = JSON.parse(fs.readFileSync(new URL('../examples/Plan-build.json', import.meta.url), 'utf8'));
  const p = String(ex.nodes.find((n: { id: string }) => n.id === 'step-1').config.prompt);
  assert.match(p, /An empty repository \(only `\.git`, zero tracked files\) is NOT a missing referenced input/, 'the embedded example planner must treat the smoke workspace as greenfield');
});

// Smoke run 2026-12-19_13-37-15: template-each planned a standalone red-first test task; the
// test-fixer then implemented the next task to make the suite green, so the following build
// slice found its work already done and was judged a silent scope substitution.
test('template-each tasks must leave the suite green, with tests in the same slice', () => {
  const doc = WORKFLOW_TEMPLATES.find(w => w.id === 'template-each')!;
  const promptOf = (id: string) => fullPrompt(doc.nodes.find(n => n.id === id)!.config as { prompt: string });
  assert.match(promptOf('plan'), /Every task must leave the suite green: keep a new test and the implementation it exercises in the same vertical slice/);
  assert.match(promptOf('plan'), /never plan a standalone red-first test-only task/);
  assert.match(promptOf('plan-review'), /Reject a task whose acceptance expects the suite to fail/);
  assert.match(promptOf('build'), /every task should leave the suite green/);
});

// A Feature development specification-review loop kept finding a new blocker every round: the
// reviewer put only a summary in <plan>, so the planner (which receives the review as its loop
// feedback) cold-replanned from scratch instead of revising the plan it had just written.
test('a plan review carries the complete reviewed plan into the planner loop', () => {
  const reviewer = String(library.reviewer.config.prompt);
  assert.match(reviewer, /For a plan review, reproduce the complete plan you were given verbatim inside <plan>\.\.\.<\/plan>/);
  assert.match(reviewer, /the next planning round receives only your reply, so a summary is not a substitute/);
  assert.match(reviewer, /Outside that block, and in every diff or task review, do not restate the material under review/);
  const revise = String((library.planner.config.modeDirectives as { revise?: string }).revise);
  assert.match(revise, /The reviewed plan is in <plan>\.\.\.<\/plan>, its blockers in <blocking-problems>\.\.\.<\/blocking-problems>/);
  assert.match(revise, /cold re-plan/);
  const feature = WORKFLOW_TEMPLATES.find(w => w.id === 'template-feature')!;
  for (const id of ['review-1', 'review-2']) {
    const node = feature.nodes.find(n => n.id === id)!;
    assert.match(String((node.config as { prompt: string }).prompt), /reproduce the complete plan you were given verbatim/, `Feature development ${id}`);
  }
});

test('every built-in plan-review loop asks its reviewer for the complete plan back', () => {
  const config = (n: (typeof WORKFLOW_TEMPLATES)[number]['nodes'][number]) =>
    n.config as { prompt?: string; promptHints?: string; modeDirectives?: { revise?: string } };
  for (const w of WORKFLOW_TEMPLATES) {
    const byId = new Map(w.nodes.map(n => [n.id, n]));
    for (const edge of w.edges.filter(e => e.loop)) {
      const source = byId.get(edge.source);
      const target = byId.get(edge.target);
      if (source?.type !== 'review' || !target) continue;
      // A revision directive that consumes <plan> needs the reviewer to carry it; requirements
      // revisions use their own <requirements> contract instead.
      if (!String(config(target).modeDirectives?.revise).includes('<plan>')) continue;
      assert.match(
        String(config(source).prompt),
        /reproduce the complete plan you were given verbatim inside <plan>\.\.\.<\/plan>/,
        `${w.id}/${source.id} must carry the plan into ${target.id}`,
      );
    }
  }
  const example = JSON.parse(fs.readFileSync(new URL('../examples/Plan-build.json', import.meta.url), 'utf8'));
  assert.match(
    String(example.nodes.find((n: { name?: string }) => n.name === 'Plan Reviewer').config.prompt),
    /reproduce the complete plan you were given verbatim inside <plan>\.\.\.<\/plan>/,
    'examples/Plan-build.json carries its own prompt copy',
  );
});

test('approval retries keep the previous draft for the revise round', () => {
  const build = WORKFLOW_TEMPLATES.find(w => w.id === 'template-build')!;
  const planner = build.nodes.find(n => n.id === 'step-1')!.config as { promptHints?: string; modeDirectives: { revise: string } };
  assert.match(String(planner.promptHints), /\{\{nodes\.review-1\.output\}\}/, 'Plan & build rejection can read the last reviewed plan');
  assert.doesNotMatch(String(planner.modeDirectives.revise), /\{\{/, 'mode directives are not template-rendered, so they must not contain references');
  for (const [workflowId, nodeId, ref] of [
    ['template-each', 'plan', 'nodes.plan.output'],
    ['template-requirements', 'clarifier', 'nodes.clarifier.output'],
  ] as const) {
    const doc = WORKFLOW_TEMPLATES.find(w => w.id === workflowId)!;
    const node = doc.nodes.find(n => n.id === nodeId)!.config as { promptHints?: string };
    assert.match(String(node.promptHints), new RegExp(`\\{\\{${ref.replaceAll('.', '\\.')}\\}\\}`), `${workflowId}/${nodeId} rejection can read its previous draft`);
  }
});
