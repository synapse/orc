import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runWorkflow } from '../src/core/engine.ts';
import { validate } from '../src/core/graph.ts';
import { BUILTIN_LIBRARY } from '../src/core/library.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
const at = { x: 0, y: 0 };

/** The real builtin node definition, so these tests exercise the shipped code, not a copy. */
const builtinConfig = (id: string) => {
  const entry = BUILTIN_LIBRARY.find((e) => e.id === id);
  assert.ok(entry, `builtin node ${id} exists in the library`);
  return structuredClone(entry.config);
};

/** edges: "a>b", "a.exit>b" */
const flow = (nodes: any[], edges: string[], extra: any = {}) => ({
  schemaVersion: 1, id: 'wf', name: 't',
  nodes: [{ id: 'start', type: 'start', position: at, config: {} }, ...nodes, { id: 'end', type: 'end', position: at }],
  edges: edges.map((spec, k) => {
    const [from, to] = spec.split('>');
    const [source, sourceHandle] = from.split('.');
    return { id: `e${k}`, source, target: to, ...(sourceHandle ? { sourceHandle } : {}) };
  }),
  ...extra,
});
const echo = (id: string, text: string) => ({ id, type: 'script', position: at, config: { command: process.execPath, args: [FAKE, 'echo', text] } });
/** A code node carrying a real builtin's config, with optional args/env overrides. */
const guard = (id: string, builtinId: string, config: { args?: string[]; env?: Record<string, string> } = {}) => ({
  id, type: 'code', position: at,
  config: {
    ...builtinConfig(builtinId),
    ...(config.args ? { args: config.args } : {}),
    ...(config.env ? { env: { ...builtinConfig(builtinId).env, ...config.env } } : {}),
  },
});

/** Runs `builtinId` behind an echo of `input`; returns the run and the gate node result. */
const runGate = async (builtinId: string, opts: { input?: string; cwd?: string; args?: string[]; env?: Record<string, string> } = {}) => {
  const doc = flow(
    [echo('src', opts.input ?? ''), guard('gate', builtinId, { args: opts.args, env: opts.env }), echo('ok', 'passed'), echo('bad', 'failed')],
    ['start>src', 'src>gate', 'gate.pass>ok', 'gate.fail>bad', 'ok>end', 'bad>end'],
    { cwd: opts.cwd },
  );
  assert.deepEqual(validate(doc).issues, [], 'the test flow is valid');
  const run = await runWorkflow(doc, { runId: `gate-${builtinId}` });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  return { run, gate: run.nodes.gate };
};

/** A temp git repository with the given files committed as the baseline. */
const gitRepo = (files: Record<string, string>): { dir: string; head: () => string; git: (...args: string[]) => string } => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-guard-node-'));
  for (const [f, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), content);
  }
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'baseline');
  return { dir, git, head: () => git('rev-parse', 'HEAD') };
};
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-guard-plain-'));

// ---------------------------------------------------------------- severity-gate

const reviewJson = (issues: unknown[]) => `Some review prose.\n\n\`\`\`json\n${JSON.stringify({ issues, summary: 'one line' }, null, 1)}\n\`\`\`\n`;

test('severity-gate fails on a blocking issue in the reviewer JSON', async () => {
  const { gate, run } = await runGate('severity-gate', { input: reviewJson([{ severity: 'major', title: 'race in store', location: 'src/store.ts:42' }]) });
  assert.equal(gate.exit, 'fail');
  assert.equal(run.nodes.ok.status, 'skipped');
  assert.match(gate.outputs!.text, /1 blocking/);
  assert.match(gate.outputs!.text, /race in store/);
});

test('severity-gate passes when only minor and suggestion issues remain', async () => {
  const { gate, run } = await runGate('severity-gate', { input: reviewJson([{ severity: 'minor', title: 'naming' }, { severity: 'suggestion', title: 'docs' }]) });
  assert.equal(gate.exit, 'pass');
  assert.equal(run.nodes.bad.status, 'skipped');
  assert.match(gate.outputs!.text, /0 blocking/);
});

test('severity-gate treats a missing or unknown severity as major', async () => {
  const unknown = await runGate('severity-gate', { input: reviewJson([{ severity: 'blocker', title: 'not in the contract' }]) });
  assert.equal(unknown.gate.exit, 'fail', 'an unrecognised severity counts as major');
  const missing = await runGate('severity-gate', { input: reviewJson([{ title: 'no severity field' }]) });
  assert.equal(missing.gate.exit, 'fail', 'a missing severity counts as major');
});

test('severity-gate reads the last JSON block and also accepts a bare array', async () => {
  const twoBlocks = `\`\`\`json\n{"issues":[{"severity":"critical","title":"stale"}]}\n\`\`\`\nlater revision:\n\`\`\`json\n{"issues":[],"summary":"fixed"}\n\`\`\`\n`;
  const last = await runGate('severity-gate', { input: twoBlocks });
  assert.equal(last.gate.exit, 'pass', 'the last parsable block wins');
  const bare = await runGate('severity-gate', { input: '[{"severity":"critical","title":"raw"}]' });
  assert.equal(bare.gate.exit, 'fail', 'a bare JSON array is an issue list');
});

test('severity-gate fails without JSON by default, and only warns with ON_MISSING=pass', async () => {
  const strict = await runGate('severity-gate', { input: 'All good, I found nothing. VERDICT: Approve' });
  assert.equal(strict.gate.exit, 'fail', 'the missing JSON contract fails the gate by default');
  assert.match(strict.gate.outputs!.text, /no JSON issue list/);
  const lax = await runGate('severity-gate', { input: 'All good, I found nothing.', env: { ON_MISSING: 'pass' } });
  assert.equal(lax.gate.exit, 'pass', 'ON_MISSING=pass downgrades the missing contract to a warning');
  assert.match(lax.gate.outputs!.text, /no JSON issue list/);
});

test('severity-gate honours a custom BLOCK_ON list', async () => {
  const { gate } = await runGate('severity-gate', { input: reviewJson([{ severity: 'minor', title: 'small' }]), env: { BLOCK_ON: 'minor' } });
  assert.equal(gate.exit, 'fail', 'minor blocks when BLOCK_ON says so');
});

// ---------------------------------------------------------- test-integrity-guard

const CLEAN_REPO = { 'src/a.js': 'export const a = 1;', 'tests/foo.test.js': "test('a', () => { expect(a).toBe(1); });\n" };

test('test-integrity-guard passes on a clean tree and on added tests', async () => {
  const repo = gitRepo(CLEAN_REPO);
  try {
    const clean = await runGate('test-integrity-guard', { cwd: repo.dir });
    assert.equal(clean.gate.exit, 'pass');
    assert.match(clean.gate.outputs!.text, /No existing test was removed/);
    // Appending a new test to an existing file and adding a new test file are fine.
    fs.appendFileSync(path.join(repo.dir, 'tests/foo.test.js'), "test('b', () => {});\n");
    fs.writeFileSync(path.join(repo.dir, 'tests/bar.test.js'), "test('c', () => {});\n");
    const added = await runGate('test-integrity-guard', { cwd: repo.dir });
    assert.equal(added.gate.exit, 'pass', 'adding tests never trips the guard');
  } finally { fs.rmSync(repo.dir, { recursive: true, force: true }); }
});

test('test-integrity-guard fails when an existing test is changed or removed', async () => {
  const repo = gitRepo(CLEAN_REPO);
  try {
    const testFile = path.join(repo.dir, 'tests/foo.test.js');
    fs.writeFileSync(testFile, "test('a', () => { expect(a).toBe(2); });\n");
    const changed = await runGate('test-integrity-guard', { cwd: repo.dir });
    assert.equal(changed.gate.exit, 'fail');
    assert.match(changed.gate.outputs!.text, /TEST LINES REMOVED OR CHANGED/);
    fs.rmSync(testFile);
    const removed = await runGate('test-integrity-guard', { cwd: repo.dir });
    assert.equal(removed.gate.exit, 'fail');
    assert.match(removed.gate.outputs!.text, /TEST FILE REMOVED OR RENAMED/);
  } finally { fs.rmSync(repo.dir, { recursive: true, force: true }); }
});

test('test-integrity-guard fails when a skip marker is added to any test', async () => {
  const repo = gitRepo(CLEAN_REPO);
  try {
    fs.appendFileSync(path.join(repo.dir, 'tests/foo.test.js'), "test.skip('skipped', () => {});\n");
    const { gate } = await runGate('test-integrity-guard', { cwd: repo.dir });
    assert.equal(gate.exit, 'fail');
    assert.match(gate.outputs!.text, /SKIP\/XFAIL MARKER ADDED/);
    // A brand-new test file that skips is caught too.
    fs.writeFileSync(path.join(repo.dir, 'tests/new.test.js'), "test.skip('x', () => {});\n");
    const fresh = await runGate('test-integrity-guard', { cwd: repo.dir });
    assert.match(fresh.gate.outputs!.text, /SKIP\/XFAIL MARKER ADDED/);
  } finally { fs.rmSync(repo.dir, { recursive: true, force: true }); }
});

test('test-integrity-guard compares against an explicit baseline commit passed as its first arg', async () => {
  const repo = gitRepo(CLEAN_REPO);
  try {
    const baseline = repo.head();
    fs.rmSync(path.join(repo.dir, 'tests/foo.test.js'));
    repo.git('add', '-A');
    repo.git('commit', '-qm', 'remove the test');
    // Compared against HEAD the deletion is already committed and invisible; the
    // checkpoint baseline is what catches it.
    const atHead = await runGate('test-integrity-guard', { cwd: repo.dir });
    assert.equal(atHead.gate.exit, 'pass');
    const vsBaseline = await runGate('test-integrity-guard', { cwd: repo.dir, args: [baseline] });
    assert.equal(vsBaseline.gate.exit, 'fail', 'the baseline arg is received and used');
    assert.match(vsBaseline.gate.outputs!.text, /TEST FILE REMOVED/);
  } finally { fs.rmSync(repo.dir, { recursive: true, force: true }); }
});

test('test-integrity-guard fails outside a git repository', async () => {
  const dir = tmpDir();
  try {
    const { gate } = await runGate('test-integrity-guard', { cwd: dir });
    assert.equal(gate.exit, 'fail', 'exit 2 is a fail exit in gate mode');
    assert.match(gate.outputs!.stderr, /Not inside a git repository/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ------------------------------------------------------------------ secret-scan

test('secret-scan passes on a clean change and filters process.env references', async () => {
  const repo = gitRepo({ 'src/a.js': 'export const a = 1;\n' });
  try {
    const clean = await runGate('secret-scan', { cwd: repo.dir });
    assert.equal(clean.gate.exit, 'pass');
    assert.match(clean.gate.outputs!.text, /No secret patterns found/);
    fs.appendFileSync(path.join(repo.dir, 'src/a.js'), 'const token = process.env.GITHUB_TOKEN;\nconst password = "<your-password>";\n');
    const filtered = await runGate('secret-scan', { cwd: repo.dir });
    assert.equal(filtered.gate.exit, 'pass', 'env lookups and placeholders are not secrets');
  } finally { fs.rmSync(repo.dir, { recursive: true, force: true }); }
});

test('secret-scan fails on an added credential and never prints the secret', async () => {
  const repo = gitRepo({ 'src/a.js': 'export const a = 1;\n' });
  const stripe = 'sk_live_abc123DEF456ghi789xyz';
  try {
    fs.appendFileSync(path.join(repo.dir, 'src/a.js'), `const key = "${stripe}";\n`);
    const { gate } = await runGate('secret-scan', { cwd: repo.dir });
    assert.equal(gate.exit, 'fail');
    assert.match(gate.outputs!.text, /stripe-key/);
    assert.match(gate.outputs!.text, /src\/a\.js/);
    assert.ok(!gate.outputs!.text.includes(stripe), 'the matched secret itself is never echoed');
    assert.ok(!(gate.outputs!.stderr ?? '').includes(stripe), 'nor on stderr');
  } finally { fs.rmSync(repo.dir, { recursive: true, force: true }); }
});

test('secret-scan scans untracked new files and fails outside a git repository', async () => {
  const repo = gitRepo({ 'src/a.js': 'export const a = 1;\n' });
  try {
    fs.writeFileSync(path.join(repo.dir, 'notes.txt'), 'deploy key: AKIAIOSFODNN7EXAMPLE\n');
    const { gate } = await runGate('secret-scan', { cwd: repo.dir });
    assert.equal(gate.exit, 'fail');
    assert.match(gate.outputs!.text, /aws-access-key/);
  } finally { fs.rmSync(repo.dir, { recursive: true, force: true }); }
  const dir = tmpDir();
  try {
    const { gate } = await runGate('secret-scan', { cwd: dir });
    assert.equal(gate.exit, 'fail');
    assert.match(gate.outputs!.stderr, /Not inside a git repository/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- project-checks

const checksProject = (pkg: object) => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2));
  return dir;
};

test('project-checks skips honestly when the project has no checks configured', async () => {
  const dir = tmpDir();
  try {
    const { gate, run } = await runGate('project-checks', { cwd: dir });
    assert.equal(gate.exit, 'pass');
    assert.match(gate.outputs!.text, /nothing to check/);
    assert.equal(run.nodes.bad.status, 'skipped');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('project-checks fails on a failing lint script and passes when checks pass', async () => {
  const bad = checksProject({ name: 'p', scripts: { lint: 'exit 1' } });
  try {
    const { gate } = await runGate('project-checks', { cwd: bad });
    assert.equal(gate.exit, 'fail');
    assert.match(gate.outputs!.text, /CHECK FAILED: lint/);
  } finally { fs.rmSync(bad, { recursive: true, force: true }); }
  const good = checksProject({ name: 'p', scripts: { lint: 'echo ok', typecheck: 'echo ok' } });
  try {
    const { gate } = await runGate('project-checks', { cwd: good });
    assert.equal(gate.exit, 'pass');
    assert.match(gate.outputs!.text, /All checks passed/);
  } finally { fs.rmSync(good, { recursive: true, force: true }); }
});