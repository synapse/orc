import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import { fillAsks, findAsks } from '../src/core/asks.ts';
import { runWorkflow } from '../src/core/engine.ts';
import { BUILTIN_LIBRARY } from '../src/core/library.ts';
import type { Workflow } from '../src/core/schema.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');

/** Swap every agent for a fake CLI printing `replies[id]` (default: echo the prompt), and every
 *  code node for a snippet: branching gates exit `exits[id]` (default 0 = pass), others echo. */
function fake(idOrDoc: string | Workflow, replies: Record<string, string> = {}, exits: Record<string, number> = {}): Workflow {
  const doc = structuredClone(typeof idOrDoc === 'string' ? WORKFLOW_TEMPLATES.find((w) => w.id === idOrDoc)! : idOrDoc) as any;
  for (const n of doc.nodes) {
    const c = n.config as any;
    if (n.type === 'code') { c.language = 'bash'; c.code = c.branch ? `exit ${exits[n.id] ?? 0}` : `echo ran ${n.id}`; }
    else if ('prompt' in c || n.type === 'start') Object.assign(c, {
      provider: 'custom', command: process.execPath,
      args: replies[n.id] ? [FAKE, 'echo', replies[n.id]] : [FAKE, 'stdin'],
      permissionMode: undefined,
      ...(n.type === 'start' ? { text: 'the task' } : {}),
    });
  }
  return doc;
}

// ------------------------------------------------------- Repro-first bug fix flow

test('Repro-first bug fix: a red test that fails for the right reason is fixed, guarded and reviewed', async () => {
  const run = await runWorkflow(fake('template-repro-first-bugfix', {
    repro: 'wrote a failing test', 'repro-review': 'VERDICT: GOOD', fix: 'fixed the bug', review: 'VERDICT: GOOD',
  }, { red: 1 }), { runId: 'repro-ok' }); // the repro test fails (red), which is what the flow wants before fixing
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.red.exit, 'fail');
  assert.equal(run.nodes['repro-review'].outputs!.verdict, 'good');
  assert.equal(run.nodes.green.exit, 'pass');
  assert.equal(run.nodes.checks.exit, 'pass');
  assert.equal(run.nodes.guard.exit, 'pass', 'the real integrity-guard node sits between checks and the final review');
  assert.equal(run.nodes.review.outputs!.verdict, 'good');
  assert.equal(run.nodes['red-error'].status, 'skipped');
  assert.equal(run.nodes.end.status, 'succeeded');
});

test('Repro-first bug fix: a repro test that passes never gets fixed — the loop runs out honestly', async () => {
  const run = await runWorkflow(fake('template-repro-first-bugfix', {}, { red: 0 }), { runId: 'repro-stuck' });
  // red pass means the "failing" test passed, so the flow loops back to write it again; with no
  // real agent the loop exhausts its budget, and the run ends on the honest "could not run tests"
  // path instead of fabricating a fix or a review.
  assert.equal(run.nodes.repro.history?.length, 3, 'the repro node ran the full loop budget');
  assert.equal(run.nodes.red.exit, 'error', 'an exhausted loop fails its source node');
  assert.equal(run.nodes['red-error'].status, 'succeeded', 'the run reports the stuck state');
  assert.equal(run.nodes['repro-review'].status, 'skipped', 'the review is never reached without a red test');
  assert.equal(run.nodes.fix.status, 'skipped', 'nothing is fixed without a failing test');
  assert.equal(run.nodes.end.status, 'succeeded');
});

// ------------------------------------------------------------ Review a pull request

/** The PR template asks for the PR number/URL; the answer lands in runVars as `pr`. Fill the ask
 *  on the raw template before faking, since faking replaces the start node's ask text. */
function withPr(id: string, pr: string) {
  const doc = structuredClone(WORKFLOW_TEMPLATES.find((w) => w.id === id)!) as Workflow;
  const askKey = findAsks(doc)[0];
  assert.ok(askKey, 'the template asks for the PR');
  return fillAsks(doc, { [askKey]: pr });
}

test('Review a PR: parallel reviews merge, reconcile and verify, then a person approves the post', async () => {
  const approvals: string[] = [];
  const run = await runWorkflow(fake(withPr('template-review-pr', 'https://github.com/o/r/pull/42'), {
    correctness: 'one correctness note', security: 'no security note', simplicity: 'simpler loop possible',
    reconcile: 'merged findings', verify: 'VERDICT: GOOD',
  }), { runId: 'pr1', onApproval: async ({ message }) => { approvals.push(message); return { approved: true }; } });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.join.status, 'succeeded');
  assert.equal(run.nodes.verify.outputs!.verdict, 'good');
  assert.equal(run.nodes.approve.exit, 'approve');
  assert.equal(approvals.length, 1, 'posting to the PR waits for a person');
  assert.equal(run.nodes.post.status, 'succeeded');
  assert.equal(run.nodes.end.status, 'succeeded');
});

test('Review a PR: rejecting the approval skips the post without touching the PR', async () => {
  const run = await runWorkflow(fake(withPr('template-review-pr', '42'), {
    correctness: 'x', security: 'x', simplicity: 'x', reconcile: 'x', verify: 'VERDICT: BAD',
  }), { runId: 'pr2', onApproval: async () => ({ approved: false }) });
  assert.equal(run.nodes.verify.outputs!.verdict, 'bad', 'a bad verdict still reaches the approval, which reads it');
  assert.equal(run.nodes.approve.exit, 'reject');
  assert.equal(run.nodes.post.status, 'skipped');
  assert.equal(run.nodes.end.status, 'succeeded');
});

// ------------------------------------------------------------- Dependency upgrade

test('Dependency upgrade: an approved plan is applied, checked and reviewed; rollback stays skipped', async () => {
  const run = await runWorkflow(fake('template-dependency-upgrade', {
    audit: 'upgrade foo to 2.0', bump: 'applied the upgrade', review: 'VERDICT: GOOD',
  }), { runId: 'dep1', onApproval: async () => ({ approved: true }) });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.tests.exit, 'pass');
  assert.equal(run.nodes.checks.exit, 'pass');
  assert.equal(run.nodes.fixer.status, 'skipped');
  assert.equal(run.nodes.review.outputs!.verdict, 'good');
  assert.equal(run.nodes['confirm-rollback'].status, 'skipped', 'a clean run never asks to roll back');
  assert.equal(run.nodes.rollback.status, 'skipped');
  assert.equal(run.nodes['gave-up'].status, 'skipped');
  assert.equal(run.nodes.end.status, 'succeeded');
});

// ---------------------------------------------------------- Legacy characterization

test('Add tests to legacy code: characterization tests are checked, proven untouched-in-prod and reviewed', async () => {
  const run = await runWorkflow(fake('template-legacy-tests', {
    plan: 'pin the parser behaviours', 'plan-review': 'VERDICT: GOOD', write: 'wrote characterization tests', review: 'VERDICT: GOOD',
  }, { 'prod-untouched': 0 }), { runId: 'legacy1' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.tests.exit, 'pass');
  assert.equal(run.nodes['prod-untouched'].exit, 'pass', 'the guard that only tests changed sits before the review');
  assert.equal(run.nodes.review.outputs!.verdict, 'good');
  assert.equal(run.nodes['test-fixer'].status, 'skipped');
  assert.equal(run.nodes.end.status, 'succeeded');
});

// --------------------------------------- Fix-until-green: the real integrity guard in the loop

/** A temp git repository with one committed test file, for the real-guard runs. */
const greenRepo = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-green-'));
  fs.mkdirSync(path.join(dir, 'tests'));
  fs.writeFileSync(path.join(dir, 'tests/foo.test.js'), "test('a', () => {});\n");
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'baseline');
  return dir;
};

/** template-green with the real git-checkpoint and test-integrity-guard code; the rest faked.
 *  `testsCode` decides what the test gate sees; the fixer either does nothing or deletes the test file.
 *  The caller owns `doc.cwd`: it must be a git repo with a committed tests/foo.test.js. */
function greenWithRealGuard(testsCode: string, fixer: 'none' | 'deletes-test') {
  const doc = fake('template-green', {}) as any;
  const node = (id: string) => doc.nodes.find((n: any) => n.id === id);
  /** Replace a faked template node with its real builtin node code. */
  const real = (nodeId: string, builtinId: string) => {
    const cfg = structuredClone(BUILTIN_LIBRARY.find((e) => e.id === builtinId)!.config);
    Object.assign(node(nodeId).config, { language: cfg.language, code: cfg.code, branch: cfg.branch });
  };
  real('checkpoint', 'git-checkpoint');
  real('test-guard', 'test-integrity-guard');
  node('tests').config.code = testsCode;
  if (fixer === 'deletes-test') Object.assign(node('fix').config, {
    provider: 'custom', command: '/bin/sh', args: ['-c', 'rm -f tests/foo.test.js && echo removed'], permissionMode: undefined,
  });
  return doc;
}

test('Fix until tests pass: success is only declared after the test-integrity guard passes', async () => {
  const doc = greenWithRealGuard('test -f tests/foo.test.js && exit 0 || exit 1', 'none');
  doc.cwd = greenRepo();
  try {
    const asked: string[] = [];
    const run = await runWorkflow(doc, { runId: 'green-ok', onApproval: async ({ message }) => { asked.push(message); return { approved: true }; } });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.equal(run.nodes.checkpoint.outputs!.text.length, 40, 'the checkpoint recorded the HEAD sha');
    assert.equal(run.nodes.tests.exit, 'pass');
    assert.equal(run.nodes['test-guard'].exit, 'pass', 'the real guard validated the checkpoint-to-worktree diff');
    assert.equal(asked.length, 0, 'a clean, guarded run needs no approval');
    assert.equal(run.nodes['confirm-rollback'].status, 'skipped');
    assert.equal(run.nodes.end.status, 'succeeded');
  } finally { fs.rmSync(doc.cwd as string, { recursive: true, force: true }); }
});

test('Fix until tests pass: a fixer that deletes a test is stopped by the guard, and rollback waits for approval', async () => {
  const doc = greenWithRealGuard('test -f tests/foo.test.js && exit 1 || exit 0', 'deletes-test');
  doc.cwd = greenRepo();
  try {
    const asked: string[] = [];
    const run = await runWorkflow(doc, {
      runId: 'green-guard', onApproval: async ({ message }) => { asked.push(message); return { approved: false }; },
    });
    assert.equal(run.nodes.tests.exit, 'fail', 'the test file was there at first');
    assert.equal(run.nodes.fix.status, 'succeeded', 'the fixer ran — and deleted the test');
    assert.equal(run.nodes['tests-1'].exit, 'pass', 'the re-run round passes now the fixer is done');
    assert.equal(run.nodes['test-guard'].exit, 'fail', 'the real guard caught the removed test');
    assert.match(run.nodes['test-guard'].outputs!.text, /TEST FILE REMOVED/);
    assert.equal(asked.length, 1, 'the rollback asks a person before doing anything');
    assert.equal(run.nodes.rollback.status, 'skipped', 'a rejected confirmation rolls nothing back');
    assert.equal(run.nodes['gave-up'].status, 'skipped');
    assert.equal(run.nodes.end.status, 'succeeded');
  } finally { fs.rmSync(doc.cwd as string, { recursive: true, force: true }); }
});
