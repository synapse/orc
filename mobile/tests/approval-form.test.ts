import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApprovalWaitingForm } from '../src/contract.ts';
import {
  approvalFieldProblems,
  approvalFileHint,
  approvalValidationProblems,
  blockingFileFields,
  buildApprovalDecision,
  canApproveApproval,
  coerceApprovalPrefill,
  type ApprovalAnswers,
  initialApprovalAnswers,
  isApprovalFieldVisible,
  setApprovalAnswer,
  toggleMultiSelect,
  visibleApprovalFields,
} from '../src/lib/approval-form.ts';

function form(overrides: Partial<ApprovalWaitingForm> = {}): ApprovalWaitingForm {
  return ApprovalWaitingForm.parse({
    title: 'Release approval',
    fields: [
      { key: 'env', label: 'Environment', type: 'enum', options: ['staging', 'prod'], required: true, description: '' },
      { key: 'date', label: 'Date', type: 'date', required: true, description: '' },
      { key: 'count', label: 'Count', type: 'number', required: true, min: 1, max: 5, description: '' },
      { key: 'checks', label: 'Checks', type: 'multiselect', options: ['lint', 'test'], required: true, description: '' },
      { key: 'confirm', label: 'Confirm', type: 'boolean', required: true, description: '' },
      { key: 'file', label: 'Report', type: 'file', required: true, description: '' },
      { key: 'note', label: 'Read me', type: 'note', description: 'Context text' },
      { key: 'reason', label: 'Reason', type: 'string', required: false, description: '' },
      { key: 'extra', label: 'Prod only', type: 'string', required: true, description: '', showWhen: { key: 'env', equals: 'prod' } },
    ],
    values: {
      env: '',
      date: '',
      count: '',
      checks: '',
      confirm: '',
      file: '',
      reason: '',
      extra: '',
    },
    ...overrides,
  });
}

test('prefill coercion mirrors the desktop approval dialog', () => {
  const f = form().fields;
  assert.equal(coerceApprovalPrefill(f[0], 'staging'), 'staging');
  assert.deepEqual(coerceApprovalPrefill(f[3], 'lint, test'), ['lint', 'test']);
  assert.equal(coerceApprovalPrefill(f[4], 'true'), true);
  assert.equal(coerceApprovalPrefill(f[4], ''), false);
  assert.equal(coerceApprovalPrefill(f[2], '3'), 3);
  assert.equal(coerceApprovalPrefill(f[2], 'oops'), 'oops');
  assert.equal(coerceApprovalPrefill(f[5], '/tmp/report.pdf'), '/tmp/report.pdf');
  assert.equal(coerceApprovalPrefill({ ...f[0], type: 'slider', min: 2, max: 9 }, ''), 2);
});

test('initial answers convert prefills and skip note fields', () => {
  const f = form({ values: { env: 'prod', date: '2026-12-25', count: '4', checks: 'lint,test', confirm: 'true', file: '/tmp/a.txt', reason: 'ok', extra: 'yes' } });
  const answers = initialApprovalAnswers(f);
  assert.deepEqual(answers, {
    env: 'prod',
    date: '2026-12-25',
    count: 4,
    checks: ['lint', 'test'],
    confirm: true,
    file: '/tmp/a.txt',
    reason: 'ok',
    extra: 'yes',
  });
  assert.equal('note' in answers, false);
});

test('showWhen hides fields unless another answer matches (including multiselect membership)', () => {
  const f = form();
  const answers = initialApprovalAnswers(f);
  assert.equal(isApprovalFieldVisible(f.fields[8], answers), false);
  assert.equal(isApprovalFieldVisible(f.fields[8], { ...answers, env: 'prod' }), true);
  const withShow = f.fields[8];
  assert.equal(isApprovalFieldVisible({ ...withShow, showWhen: { key: 'checks', equals: 'test' } }, { checks: ['lint', 'test'] }), true);
  assert.equal(isApprovalFieldVisible({ ...withShow, showWhen: { key: 'checks', equals: 'test' } }, { checks: ['lint'] }), false);
  assert.equal(visibleApprovalFields(f, { ...answers, env: 'staging', note: 'x' }).some((field) => field.key === 'note'), false);
});

test('client validation mirrors validateFormAnswers for required and typed fields', () => {
  const f = form();
  const answers = initialApprovalAnswers(f);
  const problems = approvalFieldProblems(f, answers);
  assert.ok(problems.some((problem) => problem.key === 'env' && /Environment is required/.test(problem.message)));
  assert.ok(problems.some((problem) => problem.key === 'file' && /Report is required/.test(problem.message)));
  assert.equal(problems.some((problem) => problem.key === 'extra'), false, 'hidden showWhen field is not required');

  answers.env = 'staging';
  answers.date = '2020-02-30';
  answers.count = 9;
  answers.checks = ['lint', 'other'];
  answers.confirm = 'maybe';
  answers.file = '/tmp/a.txt';
  answers.reason = 'fine';
  const typed = approvalValidationProblems(f, answers);
  assert.ok(typed.includes('Date must be a date'));
  assert.ok(typed.includes('Count must be at most 5'));
  assert.ok(typed.includes('Checks must only use lint, test'));
  assert.ok(typed.includes('Confirm must be true or false'));
  assert.equal(typed.some((message) => message.startsWith('Report')), false);

  const prod = { ...initialApprovalAnswers(f), env: 'prod', date: '2026-12-25', count: 2, checks: ['lint'], confirm: true, file: '/tmp/a.txt' };
  assert.ok(approvalValidationProblems(f, prod).includes('Prod only is required'));
});

test('required empty file fields are surfaced as desktop-only blocks while deny stays possible', () => {
  const f = form();
  const answers: ApprovalAnswers = { ...initialApprovalAnswers(f), env: 'staging', date: '2026-12-25', count: 2, checks: ['test'], confirm: true };
  assert.deepEqual(blockingFileFields(f, answers).map((field) => field.key), ['file']);
  assert.equal(canApproveApproval(f, answers), false);
  assert.equal(approvalFileHint(f.fields[5], ''), 'Required — set this file on the desktop to approve.');
  assert.equal(approvalFileHint({ ...f.fields[5], required: false }, ''), 'Optional — files can only be set on the desktop.');
  assert.equal(approvalFileHint(f.fields[5], '/tmp/report.pdf'), 'Set on desktop: /tmp/report.pdf');
  answers.file = '/tmp/report.pdf';
  assert.equal(blockingFileFields(f, answers).length, 0);
  assert.equal(canApproveApproval(f, answers), true);
});

test('approval decision payload filters hidden fields and notes; deny never sends a form', () => {
  const f = form();
  const answers = {
    ...initialApprovalAnswers(f),
    env: 'prod',
    date: '2026-12-25',
    count: 2,
    checks: ['lint'],
    confirm: true,
    file: '/tmp/a.txt',
    reason: 'looks good',
    extra: 'secret',
  };
  assert.deepEqual(buildApprovalDecision(true, f, answers), {
    approved: true,
    form: {
      env: 'prod',
      date: '2026-12-25',
      count: 2,
      checks: ['lint'],
      confirm: true,
      file: '/tmp/a.txt',
      reason: 'looks good',
      extra: 'secret',
    },
  });
  const hidden = buildApprovalDecision(true, f, { ...answers, env: 'staging' });
  assert.equal(hidden.form && 'extra' in hidden.form, false, 'hidden prefilled values never leave the phone');
  assert.equal(hidden.form && 'note' in hidden.form, false);
  assert.deepEqual(buildApprovalDecision(false, f, answers), { approved: false });
  assert.deepEqual(buildApprovalDecision(true, undefined, {}), { approved: true });
});

test('helpers update answers immutably and toggle multiselect values', () => {
  const answers = { flag: false, picks: ['b'] };
  assert.deepEqual(setApprovalAnswer(answers, 'flag', true), { flag: true, picks: ['b'] });
  assert.deepEqual(answers, { flag: false, picks: ['b'] });
  assert.deepEqual(toggleMultiSelect(answers, 'picks', 'a').picks, ['b', 'a']);
  assert.deepEqual(toggleMultiSelect(answers, 'picks', 'b').picks, []);
});
