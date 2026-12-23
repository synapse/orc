import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fillAsks } from '../src/core/asks.ts';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import { runWorkflow } from '../src/core/engine.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');

/** The run dialog's answers for template-new-project's questions, keyed by question title. */
const ANSWERS: Record<string, string> = {
  'Project name': 'demo-app',
  'One-line description': 'a demo app',
  'Project type': 'web',
  'Stack': 'ts',
  'Database': 'none',
  'Test types': 'unit,e2e',
  'Package manager': 'npm',
  'Extras': 'git',
  'Notes for the agent': '',
};

// The checks node enforces a command allowlist (node, npm, pytest, ...) and rejects shell
// metacharacters, so the stand-in commands must be allowlist-clean `node -e` invocations.
function commands(testCommand = `node -e "console.log('unit-ok')"`, e2eCommand = `node -e "console.log('e2e-ok')"`): Record<string, string> {
  return { installCommand: `node -e "console.log('install-ok')"`, typecheckCommand: `node -e "console.log('typecheck-ok')"`, lintCommand: `node -e "console.log('lint-ok')"`, testCommand, e2eCommand };
}

/** The fake recommender's reply: prose plus the fenced command object the extract node publishes. */
function recommendation(cmds: Record<string, string>): string {
  return `I recommend a TypeScript web app scaffold.\n\n\`\`\`json\n${JSON.stringify(cmds)}\n\`\`\`\n`;
}

/** Fill the questions, point the workflow at a temp folder and swap the agents for deterministic stand-ins.
 *  recommend/fix echo canned replies; scaffold runs a real command that creates the README the quality
 *  gate requires (the fake reply cannot write files). The preflight, extract and checks code nodes stay
 *  real: they are the deterministic spine under test. */
function projectDoc(dir: string, replies: Record<string, string>, answers = ANSWERS) {
  const doc = fillAsks(structuredClone(WORKFLOW_TEMPLATES.find((w) => w.id === 'template-new-project')!), answers) as any;
  doc.cwd = dir;
  for (const n of doc.nodes) {
    const c = n.config;
    if (!('prompt' in c)) continue;
    if (n.id === 'scaffold') {
      // A bare temp dir keeps `node -e` CJS; writeFileSync lands in the workflow cwd like a real scaffold agent.
      Object.assign(c, {
        provider: 'custom', command: process.execPath, permissionMode: undefined,
        args: ['-e', 'require("fs").writeFileSync("README.md", "# demo-app\\n"); console.log("Created README.md.")'],
      });
    } else {
      Object.assign(c, {
        provider: 'custom', command: process.execPath, permissionMode: undefined,
        args: replies[n.id] ? [FAKE, 'echo', replies[n.id]] : [FAKE, 'stdin'],
      });
    }
  }
  return doc;
}

const emptyDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-newproj-'));
const approve = (seen: string[]) => async (req: { message: string }) => { seen.push(req.message); return { approved: true }; };

// Live smoke run 2026-12-18_17-02-33: the scaffold agent ended on a bare tool call (216 output
// tokens), never wrote README.md, and the quality gate hard-blocked the run.
test('the scaffold prompt carries a completion gate so the run never ends on a tool call', () => {
  const doc = WORKFLOW_TEMPLATES.find((w) => w.id === 'template-new-project')!;
  const prompt = String((doc.nodes.find((n) => n.id === 'scaffold')!.config as { prompt?: string }).prompt);
  assert.match(prompt, /Completion gate: a tool call, a progress announcement or an inspection plan is not the final reply/);
  assert.match(prompt, /Do not reply until README\.md exists and every check command has run and passed/);
});

// Live smoke run 2026-12-18_wf-fix3: the recommender ended with the prompt's bare JSON example
// (unfenced) and extract only parsed fenced blocks, killing the run before scaffolding.
test('extract accepts a recommendation that ends with a bare JSON command object', async () => {
  const dir = emptyDir();
  try {
    const doc = projectDoc(dir, {
      recommend: `Recommend a TypeScript web app scaffold.\n${JSON.stringify(commands())}`,
      scaffold: 'Created README.md.',
      fix: 'Fixed.',
    });
    const run = await runWorkflow(doc, { runId: 'np-bare', onApproval: approve([]) });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(run.nodes.extract.status, 'succeeded');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('New project: an empty folder runs questions → recommendation → plan gate → scaffold → checks → gate → summary', async () => {
  const dir = emptyDir();
  try {
    // The scaffold stand-in creates README.md (the quality gate's required artifact) during the run.
    // The first unit-test run fails, the retry passes: a counter file stands in for the fixer's repair,
    // so the fail → fix → loop-back wiring is exercised without a real provider.
    // Fails on the first run, passes on the retry: the fix loop must bring it back green.
    // Written as one comparison-free expression because the checks allowlist rejects `;`, `|`, `$(`, `>` and `<`.
    const flaky = `node -e "const fs=require('fs'),n=(fs.existsSync('.count')?+(fs.readFileSync('.count','utf8').trim()??0):0)+1,ok=n-1,ignored=(fs.writeFileSync('.count',String(n)),console.log(ok?'unit-ok':'unit-failed'),process.exit(ok?0:1))"`;
    const doc = projectDoc(dir, {
      recommend: recommendation(commands(flaky)),
      scaffold: 'Created README.md, package.json, src/, .gitignore.',
      fix: 'Fixed the test setup.',
    });
    const planTexts: string[] = [];
    const run = await runWorkflow(doc, { runId: 'np-happy', onApproval: approve(planTexts) });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    // Preflight passes on the empty folder; the explainer path stays skipped.
    assert.equal(run.nodes.preflight.exit, 'pass');
    assert.equal(run.nodes.explainer.status, 'skipped');
    // The choice answers reach the spec node and from there the recommender's prompt.
    assert.match(run.nodes.summary.outputs!.text, /Name: demo-app/);
    assert.match(run.nodes.summary.outputs!.text, /Tests: unit, e2e/, 'multi-choice answers are stored ", "-joined');
    assert.match(String(run.nodes.recommend.inputs!.prompt), /a demo app/);
    // The recommender must scaffold into the current folder (never a named subdir) and its
    // summary must not promise tools/extras the body skips (smoke run: `create vite smoke-test-task`
    // plus a summary promising git hooks the table then skipped).
    assert.match(String(run.nodes.recommend.inputs!.prompt), /^Output contract, checked first:/, 'the reply format is stated before the body');
    assert.match(String(run.nodes.recommend.inputs!.prompt), /very first line of your reply is exactly `SUMMARY:/);
    assert.match(String(run.nodes.recommend.inputs!.prompt), /must each run a package script from package\.json/);
    assert.match(String(run.nodes.recommend.inputs!.prompt), /never a bare binary such as npx tsc or npx vitest/);
    assert.match(String(run.nodes.recommend.inputs!.prompt), /must initialize the project in the current working folder/);
    assert.match(String(run.nodes.recommend.inputs!.prompt), /SUMMARY: <stack, tools and extras actually included>/);
    assert.match(String(run.nodes.recommend.inputs!.prompt), /installCommand must embed its browser prerequisite/);
    assert.match(String(run.nodes.recommend.inputs!.prompt), /do not then claim there are no contradictions/);
    assert.match(String(run.nodes.recommend.inputs!.prompt), /never claim the current scaffold template ships any tooling/, 'template contents are added/wired, never assumed from a stale baseline');
    assert.match(String(run.nodes.recommend.inputs!.prompt), /Four hard constraints/, 'constraint list matches the number of items enumerated');
    assert.match(String(run.nodes.recommend.inputs!.prompt), /SUMMARY line must not restate any unverified template claim/, 'the SUMMARY line inherits the added/wired framing, never an unverified "template ESLint" claim');
    assert.match(String(run.nodes.recommend.inputs!.prompt), /must name every skipped chosen item instead of declaring 'none'/);
    // The Contradictions section must be one line, with no prose before or after it (smoke run:
    // it wrote a prose remark plus the one-line format, duplicating the no-skip note).
    assert.match(String(run.nodes.recommend.inputs!.prompt), /consist of exactly one line/);
    assert.match(String(run.nodes.recommend.inputs!.prompt), /no prose before or after/);
    assert.match(String(run.nodes.recommend.inputs!.prompt), /that line is literally `Skipped chosen items: none` on its own line/, 'the no-skip line has a literal standalone form');
    // The fenced JSON block is the reply's last content (smoke run: a trailing "No steps left
    // empty" remark after the fence broke the output contract the extract node parses).
    assert.match(String(run.nodes.recommend.inputs!.prompt), /The block must be the LAST content of your reply/);
    assert.match(String(run.nodes.recommend.inputs!.prompt), /name any keys you left empty in the prose BEFORE the block/);
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /smallest deviation that preserves the plan's chosen stack/, 'scaffold deviations forced by template reality are smallest-change and promoted to Deviations');
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /Quote the exact verification output/);
    // A composite `&&` check command keeps its own combined exit code (smoke run: the agent split
    // the install halves and pasted their codes, but the combined run's `$?` was never shown).
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /is ONE command: run it exactly as written/);
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /still show the combined run's exit code/);
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /re-run the affected checks on the final tree; a pass printed before that change is stale/, 'auto-fixing checks make an earlier pass stale');
    // The committed tree must equal the verified working tree (smoke run: `git status --short` left
    // `M pnpm-lock.yaml` after the "first commit", contradicting the reply).
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /Leave a clean tree/);
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /git status --short.*must be empty/, 'tree must be clean after the commit');
    // The verification contract must be evidence-based, not summary-style (smoke run: verbatim
    // commands were not pasted, and the final git status was asserted without captured bytes).
    assert.ok(String(run.nodes.scaffold.inputs!.prompt).includes('successful empty listing is {"exit":0,"paths":[]}'), 'clean status must be explicit');
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /verbatim output lines/, 'verification output pasted verbatim');
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /Re-run the exact approved-plan installCommand/, 'installCommand re-run on the final tree');
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /whether any deviation changed the installCommand or the lockfile/, 'deviations must name lockfile impact');
    // The extract node publishes the recommender's commands as named ports.
    assert.equal(run.nodes.extract.outputs!.testCommand, flaky);
    assert.equal(run.nodes.extract.outputs!.e2eCommand, `node -e "console.log('e2e-ok')"`);
    // The plan gate reviews exactly the published commands.
    assert.equal(planTexts.length, 1);
    assert.match(planTexts[0], /## Check commands/);
    assert.match(planTexts[0], /installCommand=node -e "console\.log\('install-ok'\)"/);
    assert.match(String(run.nodes.scaffold.inputs!.prompt), /## Check commands/);
    // Checks run the port-supplied commands; e2e runs because the spec selected it.
    assert.equal((run.nodes.checks.history?.length ?? 0) + 1, 2, 'the checks ran again after the fix');
    assert.equal(run.nodes.checks.history![0].exit, 'fail');
    assert.equal(run.nodes.checks.exit, 'pass');
    assert.match(run.nodes.checks.outputs!.text, /e2e-ok/);
    assert.match(run.nodes.checks.outputs!.text, /All selected checks passed\./);
    // The fix agent saw the failing output and the frozen plan; after the loop rewound, its record
    // sits in history (a skipped placeholder is not a second run).
    assert.equal(run.nodes.fix.history!.length, 1, 'the fixer ran once');
    const fixRun = run.nodes.fix.history![0];
    assert.match(String(fixRun.inputs!.prompt), /unit-failed/);
    assert.match(String(fixRun.inputs!.prompt), /CHECK FAILED: unit-tests/);
    assert.match(String(fixRun.inputs!.prompt), /## Check commands/);
    // The gate approves (scaffold ran; README exists) and the summary closes the run.
    assert.equal(run.nodes.gate.outputs!.state, 'APPROVED');
    assert.match(run.nodes.finish.outputs!.text, /demo-app is ready/);
    assert.match(run.nodes.finish.outputs!.text, /Stack: ts/);
    assert.equal(run.nodes.end.status, 'succeeded');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('New project: the e2e check is skipped when e2e was not selected', async () => {
  const dir = emptyDir();
  try {
    const doc = projectDoc(dir, {
      recommend: recommendation(commands()),
      scaffold: 'done', fix: 'done',
    }, { ...ANSWERS, 'Test types': 'unit' });
    const run = await runWorkflow(doc, { runId: 'np-noe2e', onApproval: approve([]) });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.match(run.nodes.checks.outputs!.text, /e2e: not selected - skipped/);
    assert.doesNotMatch(run.nodes.checks.outputs!.text, /e2e-ok/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('New project: a check that never passes exhausts the fix loop and fails the run', async () => {
  const dir = emptyDir();
  try {
    const doc = projectDoc(dir, {
      recommend: recommendation(commands(`node -e "process.exit(1)"`)),
      scaffold: 'done', fix: 'done',
    });
    const run = await runWorkflow(doc, { runId: 'np-exhausted', onApproval: approve([]) });
    assert.equal(run.status, 'failed');
    assert.match(run.error!, /exhausted after 3 round/);
    // Initial pass plus three loop rounds: four checks runs, four fix runs, then the run fails honestly.
    assert.equal((run.nodes.checks.history?.length ?? 0) + 1, 4);
    assert.equal((run.nodes.fix.history?.length ?? 0) + 1, 4);
    assert.equal(run.nodes.gate.status, 'skipped');
    assert.equal(run.nodes.end.status, 'skipped');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('New project: a non-empty folder stops at the explainer without scaffolding', async () => {
  const dir = emptyDir();
  try {
    fs.writeFileSync(path.join(dir, 'existing.txt'), 'x');
    const doc = projectDoc(dir, { recommend: recommendation(commands()), scaffold: 'done', fix: 'done' });
    const run = await runWorkflow(doc, { runId: 'np-full', onApproval: approve([]) });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(run.nodes.preflight.exit, 'fail');
    assert.match(run.nodes.explainer.outputs!.text, /existing\.txt/);
    for (const id of ['summary', 'recommend', 'extract', 'plan', 'scaffold', 'checks', 'gate', 'finish'])
      assert.equal(run.nodes[id].status, 'skipped', `${id} did not run`);
    assert.equal(run.nodes.end.status, 'succeeded');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('New project: rejecting the plan ends the run without scaffolding', async () => {
  const dir = emptyDir();
  try {
    const doc = projectDoc(dir, { recommend: recommendation(commands()), scaffold: 'done', fix: 'done' });
    const run = await runWorkflow(doc, {
      runId: 'np-reject',
      onApproval: async () => ({ approved: false, note: 'wrong stack' }),
    });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(run.nodes.plan.outputs!.decision, 'rejected');
    assert.equal(run.nodes.scaffold.status, 'skipped');
    assert.equal(run.nodes.checks.status, 'skipped');
    assert.equal(run.nodes.end.status, 'succeeded');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('New project: a recommendation without the command object fails the run at the extract step', async () => {
  const dir = emptyDir();
  try {
    const doc = projectDoc(dir, { recommend: 'I recommend pnpm + Vite, no commands listed.', scaffold: 'done', fix: 'done' });
    const run = await runWorkflow(doc, { runId: 'np-malformed', onApproval: approve([]) });
    assert.equal(run.status, 'failed');
    assert.match(run.error!, /JSON object of commands/);
    assert.equal(run.nodes.plan.status, 'skipped');
    assert.equal(run.nodes.scaffold.status, 'skipped');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('setup commands fail before approval and never enter a futile scaffold repair loop',async t=>{
  for (const installCommand of ['npm create vite@latest . && npm install','npm install && git init','node -e "first();second()"']) {
    const dir=emptyDir();
    t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
    const doc=projectDoc(dir,{recommend:recommendation({...commands(),installCommand})});
    const run=await runWorkflow(doc,{runId:'invalid-setup',onApproval:approve([])});
    assert.equal(run.nodes.extract.status,'failed');
    assert.equal(run.nodes.fix.status,'skipped');
    assert.equal(run.nodes.scaffold.status,'skipped');
  }
});
