import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { confirmWorkflowStop, STOP_WORKFLOW_CONFIRM_OPTIONS } from '../src/renderer/utils/workflow-stop.ts';

test('the stop confirmation copy is destructive and asks to stop the run', () => {
  assert.equal(STOP_WORKFLOW_CONFIRM_OPTIONS.destructive, true);
  assert.equal(STOP_WORKFLOW_CONFIRM_OPTIONS.confirmLabel, 'Stop');
  assert.equal(STOP_WORKFLOW_CONFIRM_OPTIONS.cancelLabel, 'Cancel');
  assert.match(STOP_WORKFLOW_CONFIRM_OPTIONS.title, /stop/i);
  assert.match(STOP_WORKFLOW_CONFIRM_OPTIONS.description ?? '', /cancel/i);
});

test('confirmWorkflowStop invokes onStop only when the user confirms', async () => {
  let calls = 0;
  const onStop = () => { calls += 1; };
  await confirmWorkflowStop(async () => true, onStop);
  assert.equal(calls, 1);
});

test('confirmWorkflowStop does not invoke onStop when the user cancels', async () => {
  let calls = 0;
  await confirmWorkflowStop(async () => false, () => { calls += 1; });
  assert.equal(calls, 0);
});

test('the stop button handler gates on the confirm dialog, not onClick={onCancel}', () => {
  const source = fs.readFileSync(new URL('../src/renderer/components/WorkflowToolbar.tsx', import.meta.url), 'utf8');
  assert.match(source, /handleStop/, 'the stop button goes through a handleStop gate');
  assert.match(source, /onClick=\{handleStop\}/, 'the stop button click is routed through the gate');
  assert.doesNotMatch(source, /stop-button[^>]*onClick=\{onCancel\}/, 'the stop button must not cancel directly');
  assert.match(source, /confirmWorkflowStop|useConfirm/, 'the gate awaits the confirm dialog');
  assert.match(source, /currentRunningRef/, 'the gate no-ops when the run is gone');
});

test('the keyboard stop path goes through the same confirmation gate', () => {
  const source = fs.readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
  const stopStart = source.indexOf('onStop:');
  const stopBlock = source.slice(stopStart, source.indexOf('onOpenPreferences:'));
  assert.match(stopBlock, /confirmWorkflowStop/, 'the onStop path routes through the stop confirmation gate');
});
