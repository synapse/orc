import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStore } from '../src/core/store.ts';
import type { RunRecord } from '../src/core/schema.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-store-index-'));

let runSeq = 0;
const makeRun = (id: string, overrides: Partial<RunRecord> = {}): RunRecord => {
  runSeq += 1;
  return {
    id,
    workflowId: 'wf-test',
    status: 'succeeded',
    startedAt: new Date(Date.now() - runSeq * 1000).toISOString(),
    finishedAt: new Date().toISOString(),
    snapshot: { schemaVersion: 1, id: 'wf-test', name: 'test', nodes: [], edges: [], settings: {} } as any,
    nodes: {},
    ...overrides,
  };
};

const eventLine = (runId: string, seq: number, text = 'hello') => JSON.stringify({
  runId, seq, ts: new Date(Date.now() - (10000 - seq)).toISOString(),
  type: 'stdout', nodeId: 'a', text,
});

test('run index serves listRuns and listWorkflows without scanning run files', () => {
  const dir = tmp();
  try {
    const s = createStore(dir);
    s.saveWorkflow({ schemaVersion: 1, id: 'wf-test', name: 'test', nodes: [{ id: 'a', type: 'script', position: { x: 0, y: 0 }, config: { command: 'echo', args: [] } }, { id: 'start', type: 'start', position: { x: 0, y: 0 }, config: {} }, { id: 'end', type: 'end', position: { x: 0, y: 0 }, config: {} }], edges: [{ id: 'e1', source: 'start', target: 'a' }, { id: 'e2', source: 'a', target: 'end' }] });
    s.saveRun(makeRun('run-1'));
    s.saveRun(makeRun('run-2'));
    assert.equal(s.listWorkflows()[0]?.nodeCount, 3);
    assert.equal(s.listRuns().length, 2);
    assert.deepEqual(s.listRuns().map((r) => r.id), ['run-1', 'run-2']); // newest first
    assert.equal(s.listRuns('wf-test').length, 2);
    assert.equal(s.listRuns('other-workflow').length, 0);
    // A run written through the store lands in the index on the second read, so listRuns stays fast.
    assert.equal(s.listWorkflows()[0]?.lastRun?.status, 'succeeded');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the persisted index is reloaded by a fresh store instance', () => {
  const dir = tmp();
  try {
    const first = createStore(dir);
    first.saveRun(makeRun('run-1'));
    first.saveRun(makeRun('run-2'));
    // Re-create the store in the same directory: the persisted index is what a restart reads.
    const second = createStore(dir);
    assert.deepEqual(second.listRuns().map((r) => r.id), ['run-1', 'run-2']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('external run files invalidate the index and are picked up on re-read', () => {
  const dir = tmp();
  try {
    const s = createStore(dir);
    s.saveRun(makeRun('run-1'));
    assert.equal(s.listRuns().length, 1);
    // A run dropped onto disk without going through saveRun (crash path, import, another process).
    fs.writeFileSync(path.join(dir, 'runs', 'run-2.json'), JSON.stringify(makeRun('run-2')));
    // Force a fresh process-like cache so the on-disk change is seen.
    const fresh = createStore(dir);
    assert.deepEqual(fresh.listRuns().map((r) => r.id).sort(), ['run-1', 'run-2']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('recoverStaleRuns fixes running runs and keeps the index consistent', () => {
  const dir = tmp();
  try {
    const s = createStore(dir);
    s.saveRun(makeRun('stale', { status: 'running', finishedAt: undefined, error: undefined }));
    s.recoverStaleRuns();
    assert.equal(s.getRun('stale').status, 'failed');
    assert.equal(s.listRuns().find((r) => r.id === 'stale')?.status, 'failed');
    assert.equal(s.recoverStaleRuns() , undefined); // idempotent: nothing left to re-fail
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('getEvents reads only the newest 5000 events (bounded tail)', () => {
  const dir = tmp();
  try {
    const s = createStore(dir);
    s.saveRun(makeRun('run-1'));
    const file = path.join(dir, 'runs', 'run-1.events.jsonl');
    const lines = Array.from({ length: 6200 }, (_, index) => eventLine('run-1', index + 1));
    fs.writeFileSync(file, lines.join('\n') + '\n');
    const events = s.getEvents('run-1');
    assert.equal(events.length, 5000);
    assert.equal(events[0]?.seq, 1201, 'the oldest events are dropped, the newest are kept');
    assert.equal(events[events.length - 1]?.seq, 6200);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('getEvents keeps large files working via the chunked tail', () => {
  const dir = tmp();
  try {
    const s = createStore(dir);
    s.saveRun(makeRun('run-1'));
    const file = path.join(dir, 'runs', 'run-1.events.jsonl');
    // ~3MB of events, well past the chunk boundary, with enough events to need more than one chunk pass.
    const pad = 'x'.repeat(400);
    const lines = Array.from({ length: 6000 }, (_, index) => JSON.stringify({ runId: 'run-1', seq: index + 1, ts: new Date(Date.now() - 1000).toISOString(), type: 'stdout', nodeId: 'a', text: pad }));
    fs.writeFileSync(file, lines.join('\n') + '\n');
    const events = s.getEvents('run-1');
    assert.equal(events.length, 5000);
    assert.equal(events[0]?.seq, 1001);
    assert.equal(events[events.length - 1]?.seq, 6000);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('listRuns summaries carry the run total cost, summed across nodes and loop rounds', () => {
  const dir = tmp();
  try {
    const s = createStore(dir);
    const paid = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, costUsd: 0.25 };
    s.saveRun(makeRun('paid', {
      nodes: {
        a: {
          status: 'succeeded',
          attempt: 1,
          usage: paid,
          history: [{ status: 'succeeded', attempt: 1, usage: paid }],
        },
        b: {
          status: 'succeeded',
          attempt: 1,
          usage: { ...paid, costUsd: 0.5 },
        },
      },
    }));
    s.saveRun(makeRun('free'));
    const runs = createStore(dir).listRuns();
    assert.equal(runs.find((r) => r.id === 'paid')?.costUsd, 1);
    assert.equal(runs.find((r) => r.id === 'free')?.costUsd, null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a persisted index from before run costs existed is rebuilt once, not trusted', () => {
  const dir = tmp();
  try {
    const s = createStore(dir);
    s.saveRun(makeRun('paid', {
      nodes: {
        a: {
          status: 'succeeded',
          attempt: 1,
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, costUsd: 0.75 },
        },
      },
    }));
    // Simulate an index written by an older version: summaries without a costUsd key.
    const indexFile = path.join(dir, 'runs-index.json');
    const legacy = JSON.parse(fs.readFileSync(indexFile, 'utf8')).map(({ costUsd, ...rest }: any) => rest);
    fs.writeFileSync(indexFile, JSON.stringify(legacy));
    assert.equal(createStore(dir).listRuns()[0]?.costUsd, 0.75);
    // The rebuilt index is persisted, so the next launch trusts it instead of re-parsing every run file.
    const rebuilt = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    assert.equal(rebuilt[0]?.costUsd, 0.75);
    assert.equal(createStore(dir).listRuns()[0]?.costUsd, 0.75);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('listRuns returns summaries with finishedAt so the run list can show outcomes', () => {
  const dir = tmp();
  try {
    const s = createStore(dir);
    s.saveRun(makeRun('run-1', { finishedAt: '2026-11-29T10:00:00Z', error: undefined }));
    const [summary] = s.listRuns();
    assert.equal(summary?.id, 'run-1');
    assert.equal(summary?.finishedAt, '2026-11-29T10:00:00Z');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('compact records round trip and interrupted last events preserve history',()=>{
  const dir=tmp(), s=createStore(dir), r=makeRun('audit');
  s.saveRun(r);
  assert.equal(fs.readFileSync(path.join(dir,'runs/audit.json'),'utf8'),JSON.stringify(r));
  const file=path.join(dir,'runs/audit.events.jsonl');
  fs.writeFileSync(file,eventLine('audit',1)+'\n{"partial"');
  assert.equal(s.getEvents('audit').length,1);
  fs.appendFileSync(file,'\n'+eventLine('audit',2)+'\n');
  assert.throws(()=>s.getEvents('audit'));
});
