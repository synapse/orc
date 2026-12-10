import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../src/renderer/components/RunDialog.tsx', import.meta.url), 'utf8');

test('the Run button is never gated on answers being provided', () => {
  assert.doesNotMatch(source, /missingAnswers/, 'the required-gate is removed');
  assert.match(source, /className="primary"[^>]*disabled=\{busy\}/, 'the primary button is disabled only while busy');
  assert.match(source, /await onRun\(workflow, answers\)/, 'unfilled fields go straight to the run, which defaults them');
});

test('the modal description advertises optional run inputs', () => {
  assert.match(source, /description="Optionally provide the run inputs\."/);
});

test('each ask field advertises itself as optional', () => {
  assert.notEqual(source.indexOf('function AskHint'), -1, 'the hint text lives in a named component');
  const hint = source.slice(source.indexOf('function AskHint'), source.indexOf('export function'));
  assert.match(hint, /Optional\./, 'the per-ask hint leads with "Optional."');
  assert.doesNotMatch(hint, /Optional\. $/ms, 'no dangling space when the ask has no saved variable');
  assert.match(hint, /Saved for this run as/, 'the per-ask hint keeps the var-name note');
  assert.match(hint, /\{\{vars\.\$\{ask\.varName\}\}/, 'the var note names the exact variable');
});
