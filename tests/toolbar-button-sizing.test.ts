import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../src/renderer/components/WorkflowToolbar.tsx', import.meta.url), 'utf8');

test('run and stop buttons share the small size recipe of the adjacent actions', () => {
  const buttons = [...source.matchAll(/<Button\b[^>]*>(?:(?!<\/Button>)[\s\S])*?(Run workflow|Stop workflow)<\/Button>/g)].map((m) => m[0]);
  assert.equal(buttons.length, 2, 'the toolbar has one Run and one Stop button');
  for (const button of buttons) {
    assert.match(button, /size="sm"/, 'run and stop use the small size like Save and Validate');
    assert.doesNotMatch(button, /px-[\d.]+/, 'run and stop carry no padding overrides that make them larger');
  }
  const save = source.match(/<Button\b[^>]*>\s*<Icon name=\{dirty \? 'save' : 'check'\}[\s\S]*?Save[\s\S]*?<\/Button>/)?.[0] ?? '';
  assert.match(save, /size="sm"/, 'Save keeps the small size the run and stop buttons match');
});
