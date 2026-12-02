import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fillAsks } from '../src/core/asks.ts';

function docWithTwoAsks(): { nodes: { type: string; config: Record<string, unknown> }[]; runInputs?: Record<string, string> } {
  return {
    nodes: [
      { type: 'start', config: { text: '{{ask:First}} and {{ask:Second}}' } },
      { type: 'end', config: {} },
    ],
  };
}

test('fillAsks seeds every ask key with an empty string when no answers are provided', () => {
  const out = fillAsks(docWithTwoAsks(), {});
  assert.deepEqual(out.runInputs, { First: '', Second: '' });
});

test('fillAsks keeps provided answers and defaults unanswered asks to empty strings', () => {
  const out = fillAsks(docWithTwoAsks(), { First: 'a' });
  assert.deepEqual(out.runInputs, { First: 'a', Second: '' });
});
