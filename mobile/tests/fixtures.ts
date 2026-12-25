import { RunDetailResponse, RunRecord, type RunDetailResponse as RunDetail, type RunRecord as RunRecordType } from '../src/contract';

export function runRecord(overrides: Partial<RunRecordType> = {}): RunRecordType {
  return RunRecord.parse({
    id: 'run-1',
    workflowId: 'wf-1',
    status: 'running',
    startedAt: '2026-12-25T12:00:00.000Z',
    snapshot: {
      schemaVersion: 1,
      id: 'wf-1',
      name: 'Release check',
      nodes: [
        { id: 'start', type: 'start', name: 'Start', position: { x: 0, y: 0 } },
        { id: 'approval', type: 'approval', name: 'Approve release', position: { x: 100, y: 0 } },
        { id: 'end', type: 'end', name: 'End', position: { x: 200, y: 0 } },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'approval' },
        { id: 'e2', source: 'approval', target: 'end' },
      ],
    },
    nodes: {
      start: { status: 'succeeded', startedAt: '2026-12-25T12:00:00.000Z', finishedAt: '2026-12-25T12:00:01.000Z' },
      approval: { status: 'running', startedAt: '2026-12-25T12:00:01.000Z', waiting: { message: 'Please approve', text: 'Full text', kind: 'approval' } },
    },
    ...overrides,
  });
}

export function runDetail(overrides: Partial<RunDetail> = {}): RunDetail {
  return RunDetailResponse.parse({
    run: runRecord(),
    events: [],
    truncated: false,
    order: ['start', 'approval', 'end'],
    ...overrides,
  });
}
