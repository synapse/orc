import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertAnswerKinds, fillAsks, findAskDefinitions, keptAnswersForKinds, restoreTemplateData } from '../src/core/asks.ts';
import { resolveRunInput } from '../src/core/fileInputs.ts';

/** A start node whose task text carries one choice tag (plus whatever else a test needs). */
function docWithStart(tag: string, extra = ''): {
  nodes: { type: string; config: Record<string, unknown> }[];
  runInputs?: Record<string, string>;
  runInputKinds?: Record<string, 'text' | 'fileRead' | 'filePath' | 'singleChoice' | 'multiChoice'>;
  runVars?: Record<string, string>;
} {
  return { nodes: [{ type: 'start', config: { text: `${tag} ${extra}`.trim() } }, { type: 'end', config: {} }] };
}

test('chooseOne parses its label, [var] name, and value=Label options', () => {
  const asks = findAskDefinitions(docWithStart('{{chooseOne[stack]:Stack|ts=TypeScript web,py=Python service}}'));
  assert.deepEqual(asks, [{
    key: 'Stack', title: 'Stack', kind: 'singleChoice', varName: 'stack',
    options: [{ value: 'ts', label: 'TypeScript web' }, { value: 'py', label: 'Python service' }],
  }]);
});

test('chooseMany parses as a multiChoice ask', () => {
  const asks = findAskDefinitions(docWithStart('{{chooseMany[tests]:Test types|unit,e2e}}'));
  assert.deepEqual(asks, [{
    key: 'Test types', title: 'Test types', kind: 'multiChoice', varName: 'tests',
    options: [{ value: 'unit', label: 'unit' }, { value: 'e2e', label: 'e2e' }],
  }]);
});

test('pickOne/pickMany are aliases: same parser, same stored kind as the canonical tags', () => {
  const canonical = findAskDefinitions(docWithStart('{{chooseOne:Stack|a,A}}'));
  const aliased = findAskDefinitions(docWithStart('{{pickOne:Stack|a,A}}'));
  assert.deepEqual(aliased, canonical);
  assert.equal(aliased[0].kind, 'singleChoice');
  const multi = findAskDefinitions(docWithStart('{{pickMany:T|a,A}}'))[0];
  assert.equal(multi.kind, 'multiChoice');
});

test('repeated choice titles are numbered exactly like plain asks, and share the counter', () => {
  const asks = findAskDefinitions(docWithStart('{{ask:Stack}} {{chooseOne:Stack|a,A}} {{chooseMany:Stack|b,B}}'));
  assert.deepEqual(asks.map((a) => a.key), ['Stack', 'Stack (2)', 'Stack (3)']);
});

test('a plain {{ask}} title containing "|" stays a text question', () => {
  const asks = findAskDefinitions(docWithStart('{{ask:A|B}}'));
  assert.deepEqual(asks, [{ key: 'A|B', title: 'A|B', kind: 'text' }]);
});

test('a choice tag with an empty label falls back to "Input", like asks', () => {
  const asks = findAskDefinitions(docWithStart('{{chooseOne:|a,A}}'));
  assert.equal(asks[0].title, 'Input');
  assert.equal(asks[0].key, 'Input');
});

test('parse errors name the question: missing options, duplicate values, empty value or label, bad characters', () => {
  assert.throws(() => findAskDefinitions(docWithStart('{{chooseOne:Stack}}')), /Choice question "Stack" needs options after "\|"/);
  assert.throws(() => findAskDefinitions(docWithStart('{{chooseOne:Stack|}}')), /Choice question "Stack" needs (options|at least one option)/);
  assert.throws(() => findAskDefinitions(docWithStart('{{chooseMany:T|a,A,a=Another}}')), /Choice question "T" lists the option value "a" twice/);
  assert.throws(() => findAskDefinitions(docWithStart('{{chooseOne:T|=no value}}')), /option with an empty value or label/);
  assert.throws(() => findAskDefinitions(docWithStart('{{chooseOne:T|a=}}')), /option with an empty value or label/);
  // Only the FIRST "=" splits: everything after it is a verbatim label, so "a=b=c" is legal.
  const split = findAskDefinitions(docWithStart('{{chooseOne:T|a=b=c}}'));
  assert.deepEqual(split[0].options, [{ value: 'a', label: 'b=c' }]);
});

test('fillAsks stores the chosen VALUE verbatim for a single choice (labels are display-only)', () => {
  const out = fillAsks(docWithStart('{{chooseOne[stack]:Stack|ts=TypeScript web,py=Python service}}'), { Stack: 'py' });
  assert.equal(out.runInputs!.Stack, 'py');
  assert.equal(out.runVars!.stack, 'py');
  assert.match(out.nodes[0].config.text as string, /py/);
});

test('fillAsks normalizes multi-choice answers: dedupe, ", " join, stored values', () => {
  const out = fillAsks(docWithStart('{{chooseMany[tests]:T|unit,e2e,integration}}'), { T: 'e2e, unit ,e2e' });
  assert.equal(out.runInputs!.T, 'e2e, unit');
  assert.equal(out.runVars!.tests, 'e2e, unit');
});

test('an unanswered choice ask fills "" like every other ask', () => {
  const out = fillAsks(docWithStart('{{chooseOne[stack]:Stack|ts=TypeScript}}'), {});
  assert.equal(out.runInputs!.Stack, '');
  assert.equal(out.runVars!.stack, '');
});

test('fillAsks refuses answers outside the option set — including answers given by label, both kinds', () => {
  const single = docWithStart('{{chooseOne[stack]:Stack|ts=TypeScript web,py=Python service}}');
  assert.throws(() => fillAsks(single, { Stack: 'rust' }), /must be one of: ts, py/);
  assert.throws(() => fillAsks(single, { Stack: 'TypeScript web' }), /must be one of: ts, py/, 'a label is not a value');
  const multi = docWithStart('{{chooseMany:T|unit,e2e}}');
  assert.throws(() => fillAsks(multi, { T: 'unit,e2e,snap' }), /must only use: unit, e2e/);
  assert.throws(() => fillAsks(multi, { T: 'Unit' }), /must only use: unit, e2e/);
});

test('runInputKinds records the choice kinds so a refill can refuse a kind swap', () => {
  const out = fillAsks(docWithStart('{{chooseOne[stack]:Stack|a,A}} {{ask:Name}}'), { Stack: 'a', Name: 'x' });
  assert.deepEqual(out.runInputKinds, { Stack: 'singleChoice', Name: 'text' });
});

test('assertAnswerKinds refuses text↔choice and one↔many swaps, but not alias swaps', () => {
  const original = fillAsks(docWithStart('{{chooseOne[stack]:Stack|a,A}}'), { Stack: 'a' });
  const kinds = original.runInputKinds!;
  // Alias spelling is the same kind: chooseOne ↔ pickOne must not trip the check.
  assert.doesNotThrow(() => assertAnswerKinds(findAskDefinitions(docWithStart('{{pickOne[stack]:Stack|a,A}}')), kinds));
  // Text → choice under the same title is a swap.
  assert.throws(
    () => assertAnswerKinds(findAskDefinitions(docWithStart('{{ask:Stack}}')), kinds),
    /"Stack" was answered as \{\{chooseOne\}\} but the workflow now asks for \{\{ask\}\}/,
  );
  // Choice → text under the same title is a swap too.
  const asText = fillAsks(docWithStart('{{ask:Stack}}'), { Stack: 'a' });
  assert.throws(() => assertAnswerKinds(findAskDefinitions(docWithStart('{{chooseOne:Stack|a,A}}')), asText.runInputKinds), /re-answer it/);
  // one ↔ many is a swap.
  assert.throws(
    () => assertAnswerKinds(findAskDefinitions(docWithStart('{{chooseMany:Stack|a,A}}')), kinds),
    /"Stack" was answered as \{\{chooseOne\}\} but the workflow now asks for \{\{chooseMany\}\}/,
  );
  // Records saved before kinds were tracked stay permissive.
  assert.doesNotThrow(() => assertAnswerKinds(findAskDefinitions(docWithStart('{{ask:Stack}}')), undefined));
});

test('keptAnswersForKinds drops choice-swapped answers and keeps alias-spelled and matching ones', () => {
  const kinds = { Stack: 'singleChoice' as const, Notes: 'multiChoice' as const };
  const defs = findAskDefinitions(docWithStart('{{pickOne:Stack|a,A}} {{chooseMany:Notes|b,B}}'));
  const result = keptAnswersForKinds({ Stack: 'a', Notes: 'b, c' }, kinds, defs);
  assert.deepEqual(result.answers, { Stack: 'a', Notes: 'b, c' }, 'alias spelling maps to the same kind, nothing dropped');
  assert.deepEqual(result.dropped, []);
  const swapped = findAskDefinitions(docWithStart('{{ask:Stack}} {{chooseMany:Notes|b,B}}'));
  const dropped = keptAnswersForKinds({ Stack: 'a', Notes: 'b' }, kinds, swapped);
  assert.deepEqual(dropped.dropped, ['Stack']);
  assert.deepEqual(dropped.answers, { Notes: 'b' });
});

test('a chosen option value containing {{ cannot become a live template reference after fillAsks', () => {
  // Option values cannot contain "}" at all (the scanner forbids it), so this is the worst case: a value with "{{" in it.
  const out = fillAsks(docWithStart('{{chooseOne[evil]:Stack|x{{y=looks dangerous}}'), { Stack: 'x{{y' });
  const text = out.nodes[0].config.text as string;
  // The raw value sits escaped in the spliced text; restoring data yields the literal option, not a reference.
  assert.doesNotMatch(text, /\{\{y/);
  assert.match(restoreTemplateData(text), /x\{\{y/);
});

test('resolveRunInput passes choice answers through untouched (path handling is for file kinds only)', () => {
  assert.equal(resolveRunInput('singleChoice', ' ts ', '/tmp'), ' ts ');
  assert.equal(resolveRunInput('multiChoice', 'unit, e2e', '/tmp'), 'unit, e2e');
});
