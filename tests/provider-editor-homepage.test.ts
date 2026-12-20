import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const editor = read('../src/renderer/components/providers/ProviderEditor.tsx');

test('ProviderEditor renders the home page as a link Button in the actions row, right-aligned with an external-link icon', () => {
  assert.match(editor, /import\s+\{[^}]*\bproviderHomepage\b[^}]*\}\s*from\s*['"]\.\/homepages\.ts['"]/, 'imports the home-page lookup');
  assert.match(editor, /const\s+homepage\s*=\s*providerHomepage\(provider\.kind\)/, 'derives the home page from provider.kind');
  assert.match(editor, /import\s+\{[^}]*\bExternalLinkIcon\b[^}]*\}\s*from\s*['"]lucide-react['"]/, 'imports the external-link icon');

  const actions = editor.match(/data-testid="provider-row-actions"[\s\S]*?<\/div>/);
  assert.ok(actions, 'the provider-row-actions div exists');
  const bar = actions[0];
  for (const label of ['Duplicate', 'Restore defaults', 'Remove provider']) {
    assert.ok(bar.includes(`>${label}</Button>`), `${label} button stays in the actions row`);
  }
  assert.ok(!editor.includes('Reset to defaults'), 'the old reset label is gone');
  assert.match(bar, /<CopyIcon[^>]*\/>Duplicate/, 'Duplicate carries a copy icon');
  assert.match(bar, /<RotateCcwIcon[^>]*\/>Restore defaults/, 'Restore defaults carries a restore icon');
  assert.match(bar, /<Trash2Icon[^>]*\/>Remove provider/, 'Remove provider carries a trash icon');

  const homepageIndex = bar.indexOf('data-testid="provider-homepage"');
  assert.ok(homepageIndex > bar.indexOf('>Remove provider</Button>'), 'the home page button comes after the three named buttons');
  assert.match(bar, /<Button[^>]*variant="link"[^>]*className="ml-auto"[^>]*data-testid="provider-homepage"/, 'home page uses the link variant and is pushed to the right');
  assert.match(bar, /<ExternalLinkIcon/, 'the home page button carries an external-link icon');
  assert.match(bar, /<a[^>]*href=\{homepage\}[^>]*target="_blank"[^>]*rel="noreferrer"[^>]*aria-label=\{`Visit \$\{KIND_LABEL\[provider\.kind\]\} home page`\}/, 'the anchor keeps the lookup href, opens externally, and names the provider');
  assert.match(bar, /\{homepage\s*&&\s*\(/, 'the button renders only when a home page is known');

  const row = editor.match(/data-testid="provider-row"[\s\S]*?<\/div>/);
  assert.ok(row, 'the provider-row div exists');
  assert.ok(!row[0].includes('provider-homepage'), 'the home page link no longer sits in the Executable row');
});

test('ProviderEditor keeps the Test button behavior and the home page button is never disabled', () => {
  const testButton = editor.match(/<Button[^>]*onClick=\{onTest\}[^>]*disabled=\{provider\.enabled === false \|\| testing\}[^>]*>/);
  assert.ok(testButton, 'Test button keeps onClick={onTest} and its disabled expression');
  const buttonTag = editor.match(/<Button[^>]*data-testid="provider-homepage"[^>]*>/);
  assert.ok(buttonTag, 'home page button exists');
  assert.doesNotMatch(buttonTag[0], /disabled/, 'the home page button is never disabled');
});
