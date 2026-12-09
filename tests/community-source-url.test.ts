import { test } from 'node:test';
import assert from 'node:assert/strict';
import { communitySourceUrl } from '../src/renderer/utils/community.ts';

type Source = Parameters<typeof communitySourceUrl>[0];
const source = (repo: string) => ({ repo, subpath: 'nodes.json', sha: 'a'.repeat(40) }) as Source;

test('GitHub-shaped owner/repo sources link to the entry source file', () => {
  assert.equal(communitySourceUrl(source('acme/orc-catalog')), 'https://github.com/acme/orc-catalog/blob/main/nodes.json');
  assert.equal(communitySourceUrl(source('acme_catalog.orc/catalog-v2')), 'https://github.com/acme_catalog.orc/catalog-v2/blob/main/nodes.json');
});

test('skill sources link to the skill markdown file', () => {
  assert.equal(
    communitySourceUrl({ repo: 'acme/orc-catalog', subpath: 'skills/brainstorming.md', sha: 'b'.repeat(40) }),
    'https://github.com/acme/orc-catalog/blob/main/skills/brainstorming.md',
  );
});

test('unsafe subpaths are not linked', () => {
  assert.equal(communitySourceUrl({ repo: 'acme/orc-catalog', subpath: '../x', sha: 'b'.repeat(40) }), undefined);
  assert.equal(communitySourceUrl({ repo: 'acme/orc-catalog', subpath: 'evil?x=1', sha: 'b'.repeat(40) }), undefined);
});

test('local fixture feeds have no public page', () => {
  assert.equal(communitySourceUrl(source('local/fixtures')), undefined);
});

test('mirror URLs and malformed repo strings are not linked', () => {
  assert.equal(communitySourceUrl(source('https://example.com/acme/catalog')), undefined);
  assert.equal(communitySourceUrl(source('acme/catalog/extra')), undefined);
  assert.equal(communitySourceUrl(source('')), undefined);
  assert.equal(communitySourceUrl(source('acme catalog')), undefined);
});
