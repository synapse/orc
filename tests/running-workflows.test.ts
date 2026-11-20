import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runningWorkflows } from '../src/core/running-workflows.ts';

test('running workflow entries span projects, retain repeated runs, and exclude finished runs', () => {
  const projects = [
    { id: 'project-a', name: 'Website', workflows: [{ id: 'workflow-a', name: 'Build' }] },
    { id: 'project-b', name: 'Service', workflows: [{ id: 'workflow-b', name: 'Review' }] },
  ];
  const entries = runningWorkflows(projects, [
    { id: 'one', workflowId: 'workflow-a', status: 'running', startedAt: '2026-11-17T10:00:00Z' },
    { id: 'two', workflowId: 'workflow-b', status: 'running', startedAt: '2026-11-17T10:01:00Z' },
    { id: 'three', workflowId: 'workflow-a', status: 'running', startedAt: '2026-11-17T10:02:00Z' },
    { id: 'done', workflowId: 'workflow-b', status: 'succeeded', startedAt: '2026-11-17T09:00:00Z' },
  ]);
  assert.equal(entries.length, 3);
  assert.deepEqual(entries.map((item) => item.runId), ['one', 'two', 'three']);
  assert.equal(entries[0].projectName, 'Website');
  assert.equal(entries[1].projectId, 'project-b');
  assert.equal(entries[1].workflowName, 'Review');
});

test('unmapped active runs remain visible while finished runs disappear', () => {
  const run = { id: 'one', workflowId: 'missing', status: 'running' as const, startedAt: '2026-11-17T10:00:00Z' };
  assert.equal(runningWorkflows([], [run])[0].projectName, 'Project unavailable');
  assert.equal(runningWorkflows([], [{ ...run, status: 'cancelled' }]).length, 0);
});
