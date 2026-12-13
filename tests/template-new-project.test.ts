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

function commands(testCommand = 'echo unit-ok', e2eCommand = 'echo e2e-ok'): Record<string, string> {
  return { installCommand: 'echo install-ok', typecheckCommand: 'echo typecheck-ok', lintCommand: 'echo lint-ok', testCommand, e2eCommand };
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

test('New project: an empty folder runs questions → recommendation → plan gate → scaffold → checks → gate → summary', async () => {
  const dir = emptyDir();
  try {
    // The scaffold stand-in creates README.md (the quality gate's required artifact) during the run.
    // The first unit-test run fails, the retry passes: a counter file stands in for the fixer's repair,
    // so the fail → fix → loop-back wiring is exercised without a real provider.
    const flaky = `sh -c 'n=$(cat .count 2>/dev/null || echo 0); n=$((n+1)); echo $n > .count; if [ $n -ge 2 ]; then echo unit-ok; else echo unit-failed; exit 1; fi'`;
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
    // The extract node publishes the recommender's commands as named ports.
    assert.equal(run.nodes.extract.outputs!.testCommand, flaky);
    assert.equal(run.nodes.extract.outputs!.e2eCommand, 'echo e2e-ok');
    // The plan gate reviews exactly the published commands.
    assert.equal(planTexts.length, 1);
    assert.match(planTexts[0], /## Check commands/);
    assert.match(planTexts[0], /installCommand=echo install-ok/);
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
      recommend: recommendation(commands('echo unit-ok', 'echo e2e-ok')),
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
      recommend: recommendation(commands(`sh -c "echo nope; exit 1"`)),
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
