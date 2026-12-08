import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const library = read('../src/renderer/components/Library.tsx');
const banner = read('../src/renderer/components/CommunityBadge.tsx');

test('empty branch lives in a full-height flex region so the slate centers in the pane body', () => {
  const emptyBranch = library.match(/entries\.length === 0 \? \([\s\S]*?\) : \(/);
  assert.ok(emptyBranch, 'empty branch not found');
  assert.match(emptyBranch[0], /flex min-h-0 flex-1 flex-col/, 'empty branch is a full-height flex column');
  assert.match(emptyBranch[0], /<Empty className="[^"]*flex-1/, 'empty block grows to fill the region (Empty base classes center its content)');
});

test('non-empty rows keep the top-aligned list inside the ScrollArea', () => {
  const area = library.match(/<ScrollArea className="library-scroll[\s\S]*?<\/ScrollArea>/);
  assert.ok(area, 'ScrollArea branch not found');
  assert.match(area[0], /library-nodes/, 'rows path keeps the list markup');
  assert.match(area[0], /space-y-1/, 'rows path keeps the vertical spacing rhythm');
  assert.doesNotMatch(area[0], /<Empty/, 'rows path renders no empty state');
});

test('community banner has no mx margins — the px-3 wrapper owns horizontal padding', () => {
  const bannerRoot = banner.match(/<div className="([^"]*)" data-testid="community-banner"/);
  assert.ok(bannerRoot, 'community banner root not found');
  assert.doesNotMatch(bannerRoot[1], /\bmx-/, 'banner root must not have mx margins');
});
