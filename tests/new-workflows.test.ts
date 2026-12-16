import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import { runWorkflow } from '../src/core/engine.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');

/** A workflow with every agent swapped for a fake CLI printing the given reply (default: echo the prompt). */
function fake(id: string, replies: Record<string, string>) {
  const doc = structuredClone(WORKFLOW_TEMPLATES.find((w) => w.id === id)!) as any;
  for (const n of doc.nodes) {
    const c = n.config as any;
    if ('prompt' in c || n.type === 'start') Object.assign(c, {
      provider: 'custom', command: process.execPath,
      args: replies[n.id] ? [FAKE, 'echo', replies[n.id]] : [FAKE, 'stdin'],
      permissionMode: undefined,
      ...(n.type === 'start' ? { text: 'the task' } : {}),
    });
  }
  return doc;
}

test('Audit project files: discover finds the files, the audit loop runs, the run finishes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orc-wf-audit-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src', 'one.ts'), 'export const one = 1;');
    fs.writeFileSync(path.join(dir, 'src', 'two.ts'), 'export const two = 2;');
    const doc = fake('template-audit-files', {});
    doc.cwd = dir;
    const run = await runWorkflow(doc, { runId: 'wf-audit' });
    assert.equal(run.status, 'succeeded', run.error ?? '');
    assert.deepEqual(run.nodes.discover.outputs!.text.split('\n'), ['src/one.ts', 'src/two.ts']);
    assert.equal(run.nodes.each.exit, 'done');
    assert.equal(run.nodes.audit.status, 'succeeded');
    assert.match(String(run.nodes.audit.outputs!.text), /two\.ts/, 'the audit agent was handed the last file');
    assert.match(String(run.nodes.audit.history?.[0]?.outputs?.text ?? ''), /one\.ts/, 'the audit agent ran once per file');
    const report = String(run.nodes.report.outputs!.text);
    assert.match(report, /^## Audit report\n/, 'the aggregate report is produced');
    assert.match(report, /one\.ts/, 'the report carries the first file');
    assert.match(report, /two\.ts/, 'the report carries the last file');
    assert.equal(run.nodes.report.status, 'succeeded');
    assert.equal(run.nodes.end.status, 'succeeded');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('Structured output gate: a valid reply continues; an endless rejection fails the run honestly', async () => {
  const good = fake('template-structured-output-gate', { produce: '{"summary": "done", "items": ["a"]}' });
  const run = await runWorkflow(good, { runId: 'wf-gate-ok' });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.check.exit, 'pass');
  assert.equal(run.nodes.fix.status, 'skipped');
  assert.equal(run.nodes.end.status, 'succeeded');

  // No summary key: the gate keeps rejecting and the run stops after the round budget.
  const never = fake('template-structured-output-gate', { produce: '{"items": ["a"]}', fix: '{"items": ["b"]}' });
  const run2 = await runWorkflow(never, { runId: 'wf-gate-bad' });
  assert.equal(run2.status, 'failed');
  assert.equal(run2.nodes.check.exit, 'fail');
  assert.match(String(run2.nodes.check.outputs!.text), /Expected a JSON object with a non-empty string summary/);
  assert.match(run2.error!, /exhausted after 3 round/);
});

test('Redact & release: the release notes are scrubbed before they are published', async () => {
  const notes = 'Release summary: updated the importer.\nLegacy key: AKIA1234567890ABCDEF should never ship.\nOwner: alice@example.com';
  const doc = fake('template-redact-release', { draft: notes });
  const sent: Array<{ title: string; message: string }> = [];
  // The release now pauses at an approve node before publishing; headless runs answer it.
  const run = await runWorkflow(doc, { runId: 'wf-release', notify: (n) => sent.push(n), onApproval: async () => ({ approved: true }) });
  assert.equal(run.status, 'succeeded', run.error ?? '');
  const report = String(run.nodes.report.outputs!.text);
  assert.match(report, /^## Release notes\n/);
  assert.doesNotMatch(report, /AKIA1234567890ABCDEF/);
  assert.doesNotMatch(report, /alice@example\.com/);
  assert.match(report, /\[redacted\]/);
  assert.equal(run.nodes.scrub.outputs!.replacements, '2');
  assert.equal(run.nodes.report.status, 'succeeded');
  assert.equal(run.nodes.publish.status, 'succeeded');
  // The engine also notifies when the approval node asks for a person; the release itself is
  // notified exactly once, with the cleaned release notes and never with a secret.
  const releases = sent.filter((n) => n.title === 'Release notes');
  assert.equal(releases.length, 1, 'the release is published once');
  assert.match(releases[0].message, /^## Release notes\n/);
  assert.doesNotMatch(releases[0].message, /AKIA1234567890ABCDEF/);
  assert.doesNotMatch(releases[0].message, /alice@example\.com/);
});
