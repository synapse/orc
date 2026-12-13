import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenTooltip } from '../src/renderer/utils/token-tooltips.ts';

/** Narrows a known token's tooltip to string so the comparisons below type-check. */
const tip = (token: string) => {
  const value = tokenTooltip(token);
  assert.ok(value, `expected a tooltip for ${token}`);
  return value;
};

test('every run-input tag family gets a short description, aliases included', () => {
  assert.equal(tip('{{ask:Task}}'), 'Ask a text question when the run starts');
  assert.equal(tip('{{fileRead:Spec}}'), 'Ask by picking a file; its contents are inserted');
  assert.equal(tip('{{filePath:Notes}}'), 'Ask by picking a file; its path is inserted');
  assert.equal(tip('{{chooseOne[stack]:Stack|ts,py,go}}'), 'Ask the person to choose one option, saved as {{vars.stack}}');
  assert.equal(tip('{{chooseMany[tests]:Tests|unit,e2e}}'), 'Ask the person to choose any number of options, saved as {{vars.tests}}');
  // The accepted aliases describe the same question as their canonical tag.
  assert.equal(tip('{{pickOne[a]:A|x,y}}'), tip('{{chooseOne[a]:A|x,y}}'));
  assert.equal(tip('{{pickMany[a]:A|x,y}}'), tip('{{chooseMany[a]:A|x,y}}'));
});

test('a plain ask and a saved ask differ by their [var] segment', () => {
  assert.equal(tip('{{ask[task]:Task}}'), 'Ask a text question when the run starts, saved as {{vars.task}}');
  assert.match(tip('{{ask:Task}}'), /^Ask a text question/);
  assert.doesNotMatch(tip('{{ask:Task}}'), /saved as/);
});

test('reference tokens describe what they carry', () => {
  assert.equal(tip('{{start}}'), "The Start node's task text");
  assert.equal(tip('{{input}}'), "The previous step's output");
  assert.equal(tip('{{output}}'), "This node's own output");
  assert.equal(tip('{{vars.name}}'), 'An answer saved as a run variable');
  assert.equal(tip('{{item}}'), 'The current For each item');
  assert.equal(tip('{{project.cwd}}'), 'The project folder');
  assert.equal(tip('{{loop.feedback}}'), 'The feedback from the loop round');
  assert.equal(tip('{{nodes.<id>.output}}'), "Another node's output");
  assert.equal(tip('{{in.<port>}}'), 'A value wired into this node under a port name');
});

test('an unknown token gets no tooltip instead of a wrong one', () => {
  assert.equal(tokenTooltip('{{bogus:Thing}}'), undefined);
  assert.equal(tokenTooltip('not a token'), undefined);
  assert.equal(tokenTooltip('{{}}'), undefined);
});
