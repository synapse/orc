import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebhookTrigger } from '../src/core/webhook.ts';
import { createStore } from '../src/core/store.ts';
import { Workflow } from '../src/core/schema.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-store-hooks-'));

const draft = (overrides: Record<string, unknown> = {}) => WebhookTrigger.parse({
  id: 'hook-one',
  token: 'a'.repeat(48),
  workflowId: 'wf-review',
  projectId: 'project-demo',
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const demoProject = () => {
  const workflow = Workflow.parse({
    schemaVersion: 1, id: 'wf-review', name: 'Review', cwd: '/tmp/demo',
    nodes: [{ id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} }, { id: 'end', type: 'end', position: { x: 0, y: 0 }, config: {} }],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  });
  return { id: 'project-demo', name: 'Demo', cwd: '/tmp/demo', workflows: [workflow] };
};

test('webhook CRUD: save, list, get and delete round-trip through the store', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    assert.deepEqual(store.listWebhooks(), []);
    const saved = store.saveWebhook(draft());
    assert.equal(saved.id, 'hook-one');
    assert.deepEqual(store.listWebhooks().map((w) => w.id), ['hook-one']);
    assert.equal(store.getWebhook('hook-one').token, 'a'.repeat(48));

    // Saving the same id again replaces the record instead of duplicating it.
    store.saveWebhook(draft({ active: false, updatedAt: '2026-02-02T00:00:00.000Z' }));
    assert.equal(store.listWebhooks().length, 1);
    assert.equal(store.getWebhook('hook-one').active, false);

    // A second trigger coexists; deleting one leaves the other.
    store.saveWebhook(draft({ id: 'hook-two', token: 'b'.repeat(48) }));
    store.deleteWebhook('hook-one');
    assert.deepEqual(store.listWebhooks().map((w) => w.id), ['hook-two']);
    assert.throws(() => store.getWebhook('hook-one'), /not found/i);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('webhook records survive a store reopen', () => {
  const dir = tmp();
  try {
    createStore(dir).saveWebhook(draft({ lastRun: { runId: 'run-1', startedAt: '2026-03-03T00:00:00.000Z' } }));
    const reopened = createStore(dir);
    const [trigger] = reopened.listWebhooks();
    assert.equal(trigger?.id, 'hook-one');
    assert.equal(trigger?.lastRun?.runId, 'run-1');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('deleting a workflow or project disables its webhooks instead of deleting them', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    store.saveProject(demoProject());
    store.saveWebhook(draft());
    assert.equal(store.findWorkflow('wf-review')?.projectId, 'project-demo');

    // A workflow removed from the project disables its triggers, with the reason kept for inspection.
    store.saveProject({ ...demoProject(), workflows: [] });
    let [disabled] = store.listWebhooks();
    assert.equal(disabled?.active, false);
    assert.equal(disabled?.skipReason, 'workflow removed');

    // Re-arm and delete the whole workflow: same policy.
    store.saveProject(demoProject());
    store.saveWebhook(draft({ active: true, skipReason: undefined }));
    store.deleteWorkflow('wf-review');
    [disabled] = store.listWebhooks();
    assert.equal(disabled?.active, false);
    assert.equal(disabled?.skipReason, 'workflow removed');

    // And a deleted project disables its triggers; the record is kept, never silently removed.
    store.saveProject(demoProject());
    store.saveWebhook(draft({ active: true, skipReason: undefined }));
    store.deleteProject('project-demo');
    [disabled] = store.listWebhooks();
    assert.equal(disabled?.active, false);
    assert.equal(disabled?.skipReason, 'project removed');
    assert.equal(store.listWebhooks().length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a corrupt webhooks.json degrades to an empty list instead of breaking the store', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    store.saveWebhook(draft());
    fs.writeFileSync(path.join(dir, 'webhooks.json'), '{ not json');
    assert.deepEqual(store.listWebhooks(), []);
    // The next save replaces the corrupt file, exactly like the automations file does.
    store.saveWebhook(draft({ id: 'hook-two', token: 'b'.repeat(48) }));
    assert.deepEqual(store.listWebhooks().map((w) => w.id), ['hook-two']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('webhook ids are path-safe: traversal-style ids are rejected', () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    store.saveWebhook(draft());
    assert.throws(() => store.getWebhook('../evil'), /invalid id/);
    assert.throws(() => store.deleteWebhook('../evil'), /invalid id/);
    // The record schema is the first gate for saves: a traversal id never parses, let alone persists.
    assert.throws(() => WebhookTrigger.parse({ ...draft(), id: '../evil' }));
    // The rejected traversal delete left the real record untouched.
    assert.deepEqual(store.listWebhooks().map((w) => w.id), ['hook-one']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('webhooks.json — the file that holds plaintext tokens — is written owner-only', { skip: process.platform === 'win32' && 'chmod modes are POSIX-only' }, () => {
  const dir = tmp();
  try {
    const store = createStore(dir);
    store.saveWebhook(draft());
    const mode = fs.statSync(path.join(dir, 'webhooks.json')).mode & 0o777;
    assert.equal(mode, 0o600, 'the token file must not be group/world readable');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});