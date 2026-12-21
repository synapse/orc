import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const library = read('../src/renderer/components/Library.tsx');
const banner = read('../src/renderer/components/CommunityBadge.tsx');

test('empty branch lives in a full-height flex region so the slate centers in the pane body', () => {
  // The full-height column now sits outside the ternary (it also pins the section title),
  // so assert the wiring that keeps the empty branch inside it — and the padded wrapper
  // that replaces the region's old horizontal padding, since the empty branch has no
  // ScrollArea of its own to carry it.
  const region = library.match(/<div className="flex min-h-0 flex-1 flex-col">\s*\{sectionTitle\}\s*\{entries\.length === 0 \? \(\s*<div className="flex min-h-0 flex-1 flex-col px-3 pb-3\.5">\s*<Empty className="[^"]*flex-1/);
  assert.ok(region, 'empty branch not found inside a full-height flex column with a padded wrapper');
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
