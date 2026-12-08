import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCommunityFetcher } from '../src/main/community.ts';
import type { CommunityKnownIds } from '../src/core/community.ts';

// ── Fixtures ────────────────────────────────────────────────────────────────

const startEntry = {
  id: 'start', name: 'Start', type: 'start', icon: 'play', color: 'slate', description: '',
  builtin: true, config: { text: '{{ask:Task}}', args: [], retries: 0, inputs: {} }, skillIds: [],
};
const endEntry = {
  id: 'end', name: 'End', type: 'end', icon: 'flag', color: 'slate', description: '',
  builtin: true, config: {}, skillIds: [],
};

const knownIds = (): CommunityKnownIds => ({
  nodes: [startEntry, endEntry] as never,
  skills: [],
  builtinNodeIds: new Set(['start', 'end']),
  builtinSkillIds: new Set(),
  builtinWorkflowIds: new Set(['wf-builtin']),
});

const fixtureFiles = (contentsSha = 'sha-1') => ({
  'manifest.json': JSON.stringify({ version: 1, generatedAt: '2026-12-01T00:00:00Z', contentsSha }),
  'nodes.json': JSON.stringify([
    { id: 'node-demo', name: 'Demo node', type: 'agent', icon: 'bot', color: 'teal', description: '', builtin: false, config: { prompt: 'Do the thing', args: [], retries: 0 }, skillIds: ['skill-demo'] },
  ]),
  'skills.json': JSON.stringify([
    { id: 'skill-demo', name: 'Demo skill', description: '', icon: 'braces', color: 'teal', builtin: false, instructionsFile: 'demo.md' },
  ]),
  'workflows.json': JSON.stringify([
    { schemaVersion: 1, id: 'wf-demo', name: 'Demo workflow', description: '', nodes: [
      { templateId: 'start', id: 'start', position: { x: 0, y: 0 } },
      { templateId: 'node-demo', id: 'step', position: { x: 300, y: 0 } },
      { templateId: 'end', id: 'end', position: { x: 600, y: 0 } },
    ], edges: [
      { id: 'a', source: 'start', target: 'step' },
      { id: 'b', source: 'step', target: 'end' },
    ] },
  ]),
  'skills/demo.md': '# Demo skill\n\nDemo instructions.',
});

const writeFixture = (root: string, contentsSha = 'sha-1') => {
  const files = fixtureFiles(contentsSha);
  fs.mkdirSync(path.join(root, 'skills'), { recursive: true });
  for (const [relative, text] of Object.entries(files)) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
};

const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-community-test-'));

/** A fetch stub serving `files` (map of full URL → body). Counts calls per URL. */
const fakeFetch = (files: Record<string, string>) => {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    const body = files[url];
    return body === undefined ? new Response('not found', { status: 404 }) : new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
};

const remoteFiles = (base: string, contentsSha = 'sha-1') => {
  const files = fixtureFiles(contentsSha);
  return Object.fromEntries(Object.entries(files).map(([relative, text]) => [`${base}/${relative}`, text]));
};

// ── Fixture source (local) ───────────────────────────────────────────────────

test('local fixture: valid snapshot loads with provenance, stale: false', async () => {
  const userDataDir = tmpdir();
  const fixtureDir = path.join(tmpdir(), 'fixture');
  writeFixture(fixtureDir);
  const fetcher = createCommunityFetcher({ userDataDir, env: { ORC_COMMUNITY_DIR: fixtureDir } });

  const result = await fetcher.list(knownIds());
  assert.equal(result.error, undefined);
  assert.equal(result.stale, false);
  assert.ok(result.fetchedAt);
  assert.deepEqual(result.nodes.map((n) => n.id), ['node-demo']);
  assert.deepEqual(result.skills.map((s) => s.id), ['skill-demo']);
  assert.deepEqual(result.workflows.map((w) => w.id), ['wf-demo']);
  assert.equal(result.nodes[0].source.repo, 'local/fixture');
  assert.equal(result.skills[0].instructions, '# Demo skill\n\nDemo instructions.');
  // The workflow embeds the community node's resolved data (including its entry-default skillIds).
  const step = result.workflows[0].nodes.find((n) => n.id === 'step')!;
  assert.equal(step.type, 'agent');
  assert.deepEqual(step.skillIds, ['skill-demo']);

  // The snapshot is cached under userData for offline fallback.
  assert.ok(fs.existsSync(path.join(userDataDir, 'community', 'meta.json')));
});

test('local fixture: a broken manifest is an explicit error, never a crash', async () => {
  const userDataDir = tmpdir();
  const fixtureDir = path.join(tmpdir(), 'fixture');
  writeFixture(fixtureDir);
  fs.writeFileSync(path.join(fixtureDir, 'manifest.json'), JSON.stringify({ version: 'not-a-number', contentsSha: '' }));
  const fetcher = createCommunityFetcher({ userDataDir, env: { ORC_COMMUNITY_DIR: fixtureDir } });

  const result = await fetcher.list(knownIds());
  assert.deepEqual(result.nodes, []);
  assert.equal(typeof result.error, 'string');
  assert.equal(result.stale, false);
});

test('local fixture: cache fallback when the fixture becomes unreadable (stale: true)', async () => {
  const userDataDir = tmpdir();
  const fixtureDir = path.join(tmpdir(), 'fixture');
  writeFixture(fixtureDir);
  const fetcher = createCommunityFetcher({ userDataDir, env: { ORC_COMMUNITY_DIR: fixtureDir } });

  const first = await fetcher.list(knownIds());
  assert.equal(first.error, undefined);

  fs.writeFileSync(path.join(fixtureDir, 'manifest.json'), '{not json');
  const second = await fetcher.list(knownIds());
  assert.equal(second.stale, true);
  assert.ok((second.error ?? '').length > 0);
  assert.deepEqual(second.nodes.map((n) => n.id), ['node-demo']);
  assert.deepEqual(second.skills.map((s) => s.id), ['skill-demo']);
});

// ── Remote source (fake fetch) ───────────────────────────────────────────────

const baseUrl = 'https://example.test/owner/repo';

test('remote: full fetch caches the snapshot; a unchanged-sha reload reuses the cache', async () => {
  const userDataDir = tmpdir();
  const { fetchImpl, calls } = fakeFetch(remoteFiles(baseUrl));
  const fetcher = createCommunityFetcher({ userDataDir, env: { ORC_COMMUNITY_URL: baseUrl }, fetchImpl });

  const first = await fetcher.list(knownIds());
  assert.equal(first.error, undefined);
  assert.equal(first.stale, false);
  // manifest + 3 catalogs + 1 skill file
  assert.equal(calls.filter((url) => url.endsWith('manifest.json')).length, 1);
  assert.equal(calls.length, 5);

  const second = await fetcher.list(knownIds());
  assert.equal(second.error, undefined);
  // Only the manifest is re-fetched; the cached snapshot is re-validated instead.
  assert.equal(calls.length, 6);
  assert.equal(calls.filter((url) => url.endsWith('manifest.json')).length, 2);
  assert.deepEqual(second.nodes.map((n) => n.id), ['node-demo']);
  assert.equal(second.fetchedAt, first.fetchedAt);
});

test('remote: a changed contentsSha triggers a full refetch', async () => {
  const userDataDir = tmpdir();
  const files = remoteFiles(baseUrl);
  const { fetchImpl, calls } = fakeFetch(files);
  const fetcher = createCommunityFetcher({ userDataDir, env: { ORC_COMMUNITY_URL: baseUrl }, fetchImpl });

  await fetcher.list(knownIds());
  assert.equal(calls.length, 5);

  files[`${baseUrl}/manifest.json`] = JSON.stringify({ version: 1, generatedAt: '2026-12-02T00:00:00Z', contentsSha: 'sha-2' });
  const second = await fetcher.list(knownIds());
  assert.equal(calls.length, 10);
  assert.equal(second.error, undefined);
});

test('remote: force:true refetches even when the contentsSha is unchanged', async () => {
  const userDataDir = tmpdir();
  const { fetchImpl, calls } = fakeFetch(remoteFiles(baseUrl));
  const fetcher = createCommunityFetcher({ userDataDir, env: { ORC_COMMUNITY_URL: baseUrl }, fetchImpl });

  await fetcher.list(knownIds());
  assert.equal(calls.length, 5);

  const second = await fetcher.list(knownIds(), { force: true });
  assert.equal(calls.length, 10);
  assert.ok(second.fetchedAt);
});

test('remote: offline with a cache falls back to stale content; no cache → empty + error', async () => {
  const userDataDir = tmpdir();
  const files = remoteFiles(baseUrl);
  const { fetchImpl, calls } = fakeFetch(files);
  const fetcher = createCommunityFetcher({ userDataDir, env: { ORC_COMMUNITY_URL: baseUrl }, fetchImpl });

  const fresh = await fetcher.list(knownIds());
  assert.equal(fresh.stale, false);
  assert.deepEqual(fresh.nodes.map((n) => n.id), ['node-demo']);

  // Simulate the network going down.
  const callsBefore = calls.length;
  const offline = createCommunityFetcher({
    userDataDir,
    env: { ORC_COMMUNITY_URL: baseUrl },
    fetchImpl: (async () => { throw new Error('socket hang up'); }) as typeof fetch,
  });
  const stale = await offline.list(knownIds());
  assert.equal(stale.stale, true);
  assert.match(stale.error ?? '', /socket hang up/);
  assert.deepEqual(stale.nodes.map((n) => n.id), ['node-demo']);
  assert.deepEqual(stale.skills.map((s) => s.id), ['skill-demo']);

  // No cache + network down → empty listing with the error, never a throw.
  const empty = await createCommunityFetcher({
    userDataDir: tmpdir(),
    env: { ORC_COMMUNITY_URL: baseUrl },
    fetchImpl: (async () => { throw new Error('socket hang up'); }) as typeof fetch,
  }).list(knownIds());
  assert.equal(empty.stale, false);
  assert.match(empty.error ?? '', /socket hang up/);
  assert.deepEqual(empty.nodes, []);
  assert.deepEqual(empty.skills, []);
  assert.deepEqual(empty.workflows, []);
  assert.ok(callsBefore >= 5);
});

test('remote: manifest fetch failure with no cache → empty + error', async () => {
  const userDataDir = tmpdir();
  const files = remoteFiles(baseUrl);
  delete files[`${baseUrl}/manifest.json`]; // manifest 404s; everything else would work
  const { fetchImpl } = fakeFetch(files);
  const result = await createCommunityFetcher({ userDataDir, env: { ORC_COMMUNITY_URL: baseUrl }, fetchImpl }).list(knownIds());
  assert.equal(result.stale, false);
  assert.match(result.error ?? '', /HTTP 404/);
  assert.deepEqual(result.nodes, []);
});

test('unconfigured feed (no env, no baked URL) → empty + clear error, never a throw', async () => {
  const result = await createCommunityFetcher({ userDataDir: tmpdir(), env: {}, communityUrl: '' }).list(knownIds());
  assert.match(result.error ?? '', /not configured/);
  assert.deepEqual(result.nodes, []);
  assert.deepEqual(result.workflows, []);
});
