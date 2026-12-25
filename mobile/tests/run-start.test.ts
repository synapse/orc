import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AskDefinition } from '../src/contract.ts';
import {
  askHint,
  buildStartRunRequest,
  initialRunAnswers,
  isFileAsk,
  selectedMultiChoice,
  setRunAnswer,
  toggleMultiChoice,
} from '../src/lib/run-start.ts';

const asks = [
  { key: 'Spec', title: 'Spec', kind: 'text' },
  { key: 'Env', title: 'Env', kind: 'singleChoice', options: [{ value: 'dev', label: 'Dev' }, { value: 'prod', label: 'Prod' }] },
  { key: 'Checks', title: 'Checks', kind: 'multiChoice', options: [{ value: 'lint', label: 'Lint' }, { value: 'test', label: 'Test' }, { value: 'docs', label: 'Docs' }] },
  { key: 'Guide', title: 'Guide', kind: 'fileRead' },
  { key: 'Data', title: 'Data', kind: 'filePath' },
].map((ask) => AskDefinition.parse(ask));

test('answers start empty with no defaults', () => {
  assert.deepEqual(initialRunAnswers(asks), { Spec: '', Env: '', Checks: '', Guide: '', Data: '' });
  assert.deepEqual(initialRunAnswers([]), {});
});

test('file asks are identified as desktop-only hints', () => {
  assert.equal(isFileAsk(asks[3]), true);
  assert.equal(isFileAsk(asks[4]), true);
  assert.equal(isFileAsk(asks[0]), false);
  assert.match(askHint(asks[3]), /Set on desktop/);
  assert.match(askHint(asks[4]), /Set on desktop/);
  assert.equal(askHint(asks[1]), 'Pick one option.');
  assert.equal(askHint(asks[2]), 'Pick any that apply.');
  assert.equal(askHint(asks[0]), '');
});

test('toggleMultiChoice stores declared option order and selectedMultiChoice ignores stale values', () => {
  let answers = initialRunAnswers(asks);
  answers = toggleMultiChoice(asks[2], answers, 'docs');
  answers = toggleMultiChoice(asks[2], answers, 'lint');
  assert.equal(answers.Checks, 'lint, docs');
  assert.deepEqual(selectedMultiChoice(asks[2], answers), ['lint', 'docs']);
  answers = toggleMultiChoice(asks[2], answers, 'lint');
  assert.equal(answers.Checks, 'docs');
  assert.deepEqual(selectedMultiChoice(asks[2], { Checks: 'bogus, docs' }), ['docs']);
});

test('buildStartRunRequest omits file answers and unknown keys', () => {
  let answers = initialRunAnswers(asks);
  answers = setRunAnswer(answers, 'Spec', 'ship the release');
  answers = setRunAnswer(answers, 'Env', 'prod');
  answers = toggleMultiChoice(asks[2], answers, 'test');
  answers = setRunAnswer(answers, 'Guide', 'should-never-be-sent');
  answers = setRunAnswer(answers, 'Data', 'also-not');
  answers = setRunAnswer(answers, 'Unknown', 'drop me');
  assert.deepEqual(buildStartRunRequest(asks, answers), {
    answers: { Spec: 'ship the release', Env: 'prod', Checks: 'test' },
  });
});

test('buildStartRunRequest keeps an explicit empty string for a cleared text/choice ask', () => {
  const answers = initialRunAnswers(asks);
  assert.deepEqual(buildStartRunRequest([asks[0]], answers), { answers: { Spec: '' } });
});
