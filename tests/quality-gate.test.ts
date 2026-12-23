import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runWorkflow } from '../src/core/engine.ts';
import { WORKFLOW_TEMPLATES } from '../src/core/catalogs.ts';
import {
  parseCritiqueIssues, parseRefinementReport, resolveGateConfig,
  normalizeSeverity, normalizeRefinementStatus, parseProseIssueSeverities,
} from '../src/core/quality-gate.ts';

const FAKE = path.join(import.meta.dirname, 'fixtures/fake-cli.mjs');
const at = { x: 0, y: 0 };

const MOCK_PROVIDER = [{ id: 'mock', name: 'Mock agent', kind: 'custom' as const, command: process.execPath, args: [FAKE, 'mock'], models: [], efforts: [], env: {}, builtin: false }];
const withMock = async (replies: Record<string, string[]>, run: () => Promise<any>) => {
  process.env.ORC_MOCK = '1';
  process.env.ORC_MOCK_REPLIES = JSON.stringify(replies);
  try { return await run(); } finally { delete process.env.ORC_MOCK; delete process.env.ORC_MOCK_REPLIES; }
};

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'orc-gate-'));

/** A critic reply: a fenced JSON issue list (review-node contract). */
const critique = (issues: unknown[]) => `Critique body.\n\n\`\`\`json\n${JSON.stringify({ issues, summary: 'mock' })}\n\`\`\``;
/** A refiner reply: a fenced JSON object with a status entry per issue. */
const refinementReport = (issues: unknown[]) => `Refinement body.\n\n\`\`\`json\n${JSON.stringify({ issues, summary: 'mock' })}\n\`\`\``;
const BAD_ISSUES = [{ issue_id: 'VIS-001', severity: 'critical', title: 'Hero heading contrast is far too low', location: '/' }];
const CLEAN = critique([]);

/** A script node that writes the artifact(s) the gate validates (or a no-op). */
const writerNode = (opts: { artifact?: boolean; screenshots?: string[] } = {}): any => {
  const stmts: string[] = [];
  if (opts.artifact !== false) stmts.push("require('fs').writeFileSync('design.md', '# Design\\n\\nA real design artifact.\\n')");
  for (const shot of opts.screenshots ?? []) stmts.push(`require('fs').writeFileSync('${shot}', 'PNG screenshot data')`);
  return {
    id: 'writer', type: 'script', position: at,
    config: { command: process.execPath, args: ['-e', stmts.length ? stmts.join('; ') : 'process.exit(0)'] },
  };
};

function gateDoc(cwd: string, opts: {
  gate: Record<string, unknown>;
  placement?: 'gate1' | 'gate2';
  writer?: ReturnType<typeof writerNode>;
}): any {
  const placement = opts.placement ?? 'gate1';
  const gateId = 'gate';
  const nodes: any[] = [
    { id: 'start', type: 'start', position: at, config: { text: 'build a landing page' } },
    { id: 'builder', type: 'agent', position: at, config: { provider: 'mock', prompt: 'build the page {{start}}', retries: 0 } },
    opts.writer ?? writerNode({ artifact: true }),
    { id: 'critic1', type: 'review', position: at, config: { provider: 'mock', prompt: 'visual critique', retries: 0 } },
    { id: 'refiner', type: 'agent', position: at, config: { provider: 'mock', prompt: 'fix the issues {{loop.feedback}}', retries: 0 } },
    { id: 'critic2', type: 'review', position: at, config: { provider: 'mock', prompt: 're-critique', retries: 0 } },
  ];
  const edges: any[] = [
    { id: 'e0', source: 'start', target: 'builder' },
    { id: 'e1', source: 'builder', target: 'writer' },
    { id: 'e2', source: 'writer', target: 'critic1' },
    { id: 'e3a', source: 'critic1', sourceHandle: 'good', target: 'refiner' },
    { id: 'e3b', source: 'critic1', sourceHandle: 'bad', target: 'refiner' },
    { id: 'e4', source: 'refiner', target: 'critic2' },
  ];
  if (placement === 'gate1') {
    // Gate 1: right after the second critic, before accessibility/QA.
    nodes.push({ id: gateId, type: 'quality-gate', position: at, config: opts.gate });
    nodes.push({ id: 'a11y', type: 'review', position: at, config: { provider: 'mock', prompt: 'accessibility review', retries: 0 } });
    nodes.push({ id: 'qa', type: 'review', position: at, config: { provider: 'mock', prompt: 'final QA', retries: 0 } });
    nodes.push({ id: 'end', type: 'end', position: at });
    edges.push(
      { id: 'e5a', source: 'critic2', sourceHandle: 'good', target: gateId },
      { id: 'e5b', source: 'critic2', sourceHandle: 'bad', target: gateId },
      { id: 'e6', source: gateId, sourceHandle: 'approved', target: 'a11y' },
      { id: 'e7', source: gateId, sourceHandle: 'needs-refinement', target: 'refiner', loop: { maxCycles: 10, onExhausted: 'fail' } },
      { id: 'e8a', source: 'a11y', sourceHandle: 'good', target: 'qa' },
      { id: 'e8b', source: 'a11y', sourceHandle: 'bad', target: 'qa' },
      { id: 'e9a', source: 'qa', sourceHandle: 'good', target: 'end' },
      { id: 'e9b', source: 'qa', sourceHandle: 'bad', target: 'end' },
    );
  } else {
    // Gate 2: final gate after Frontend QA.
    nodes.push({ id: 'a11y', type: 'review', position: at, config: { provider: 'mock', prompt: 'accessibility review', retries: 0 } });
    nodes.push({ id: 'qa', type: 'review', position: at, config: { provider: 'mock', prompt: 'final QA', retries: 0 } });
    nodes.push({ id: gateId, type: 'quality-gate', position: at, config: opts.gate });
    nodes.push({ id: 'end', type: 'end', position: at });
    edges.push(
      { id: 'e5a', source: 'critic2', sourceHandle: 'good', target: 'a11y' },
      { id: 'e5b', source: 'critic2', sourceHandle: 'bad', target: 'a11y' },
      { id: 'e8a', source: 'a11y', sourceHandle: 'good', target: 'qa' },
      { id: 'e8b', source: 'a11y', sourceHandle: 'bad', target: 'qa' },
      { id: 'e9a', source: 'qa', sourceHandle: 'good', target: gateId },
      { id: 'e9b', source: 'qa', sourceHandle: 'bad', target: gateId },
      { id: 'e6', source: gateId, sourceHandle: 'approved', target: 'end' },
      { id: 'e7', source: gateId, sourceHandle: 'needs-refinement', target: 'refiner', loop: { maxCycles: 10, onExhausted: 'fail' } },
    );
  }
  return { schemaVersion: 1, id: 'gw', name: 'gate test', cwd, nodes, edges } as any;
}

const STD_GATE: Record<string, unknown> = {
  validationLevel: 'standard',
  requiredNodes: ['builder'],
  requireArtifacts: [{ path: 'design.md', label: 'Design' }],
  requireOutputs: [{ nodeId: 'critic2', kind: 'review' }],
  critiqueNode: 'critic1',
  secondCritiqueNode: 'critic2',
  refinerNode: 'refiner',
  refinementLoopId: 'e7',
  maxRefinementIterations: 2,
};

// ---------------------------------------------------------------------------
// Parsing units

test('normalizeSeverity maps real-world aliases, defaulting silence to major', () => {
  assert.equal(normalizeSeverity('critical'), 'critical');
  assert.equal(normalizeSeverity('BLOCKER'), 'critical');
  assert.equal(normalizeSeverity('high'), 'major');
  assert.equal(normalizeSeverity('high_severity'), 'major');
  assert.equal(normalizeSeverity('medium'), 'minor');
  assert.equal(normalizeSeverity('nitpick'), 'minor');
  assert.equal(normalizeSeverity('suggestion'), 'suggestion');
  assert.equal(normalizeSeverity('nonsense'), 'major', 'unknown severity is not approval');
  assert.equal(normalizeSeverity(undefined), 'major');
});

test('normalizeRefinementStatus maps known states', () => {
  assert.equal(normalizeRefinementStatus('resolved'), 'RESOLVED');
  assert.equal(normalizeRefinementStatus('partially_resolved'), 'PARTIALLY_RESOLVED');
  assert.equal(normalizeRefinementStatus('wont_fix'), 'WONT_FIX');
  assert.equal(normalizeRefinementStatus('garbage'), 'NOT_RESOLVED');
});

test('resolveGateConfig applies level defaults and explicit overrides', () => {
  const base = resolveGateConfig({ validationLevel: 'basic' });
  assert.deepEqual(base.blockOnSeverity, ['critical']);
  const std = resolveGateConfig({ validationLevel: 'standard' });
  assert.deepEqual(std.blockOnSeverity, ['critical', 'major']);
  const strict = resolveGateConfig({ validationLevel: 'strict' });
  assert.deepEqual(strict.blockOnSeverity, ['critical', 'major', 'minor']);
  const stdMedium = resolveGateConfig({ validationLevel: 'standard', blockMedium: true });
  assert.deepEqual(stdMedium.blockOnSeverity, ['critical', 'major', 'minor']);
  const explicit = resolveGateConfig({ validationLevel: 'basic', blockOnSeverity: ['critical', 'minor'] });
  assert.deepEqual(explicit.blockOnSeverity, ['critical', 'minor']);
});

test('parseCritiqueIssues parses fenced JSON, aliases, and empty lists; garbage yields undefined', () => {
  const parsed = parseCritiqueIssues(critique([{ issue_id: 'VIS-004', severity: 'high', title: 'Contrast' }]));
  assert.equal(parsed?.length, 1);
  assert.equal(parsed?.[0].id, 'VIS-004');
  assert.equal(parsed?.[0].severity, 'major');
  assert.equal(parsed?.[0].title, 'Contrast');
  assert.deepEqual(parseCritiqueIssues(critique([])), [], 'a clean critique is valid');
  assert.equal(parseCritiqueIssues('no json anywhere'), undefined);
  assert.equal(parseCritiqueIssues(''), undefined);
  assert.equal(parseCritiqueIssues(undefined), undefined);
  // bare array form
  const bare = parseCritiqueIssues('Here is the list:\n[{"issue_id":"VIS-002","severity":"minor","title":"Spacing"}]');
  assert.equal(bare?.[0]?.id, 'VIS-002');
});

test('parseRefinementReport parses objects and arrays; garbage yields undefined', () => {
  const parsed = parseRefinementReport(refinementReport([{ issue_id: 'VIS-001', status: 'resolved', changes: ['Fix 1', 'Fix 2'] }]));
  assert.equal(parsed?.length, 1);
  assert.equal(parsed?.[0].status, 'RESOLVED');
  assert.deepEqual(parsed?.[0].changes, ['Fix 1', 'Fix 2']);
  assert.deepEqual(parseRefinementReport('no structured report'), undefined);
  const bare = parseRefinementReport('[{"issue_id":"VIS-002","status":"wont_fix","reason":"out of scope"}]');
  assert.equal(bare?.[0].reason, 'out of scope');
});

// Smoke run 2026-12-18_23-16-51: parseCritiqueIssues read a review object's checklist array as the
// issue list (every checklist row became a major "untitled issue"), and parseRefinementReport did
// the same with a bare report's nested `changes` arrays. Both hid the real issue data.
test('parseCritiqueIssues reads the outer review object, not its checklist array', () => {
  const review = JSON.stringify({
    issues: [{ severity: 'minor', title: 'Unused token', detail: 'No rule reads it.' }],
    summary: 'one minor issue',
    checklist: [
      { id: 'R-1', status: 'met', evidence: 'read' },
      { id: 'R-2', status: 'na', evidence: 'none' },
    ],
  }, null, 2);
  const parsed = parseCritiqueIssues(review);
  assert.equal(parsed?.length, 1);
  assert.equal(parsed?.[0].severity, 'minor');
  assert.equal(parsed?.[0].title, 'Unused token');
  assert.deepEqual(parseCritiqueIssues(JSON.stringify({
    issues: [],
    summary: 'clean',
    checklist: [{ id: 'R-1', status: 'met', evidence: 'read' }],
  })), [], 'a clean review with a checklist is still a clean issue list');
});

test('parseRefinementReport reads the outer report, not its nested changes arrays', () => {
  const report = JSON.stringify({
    issues: [
      { issue_id: 'VIS-001', status: 'RESOLVED', changes: ['fixed one', 'fixed two'] },
      { issue_id: 'VIS-002', status: 'WONT_FIX', reason: 'narrative only' },
    ],
    summary: 'done',
  }, null, 2);
  const parsed = parseRefinementReport(report);
  assert.deepEqual(parsed?.map((entry) => `${entry.id}:${entry.status}`), ['VIS-001:RESOLVED', 'VIS-002:WONT_FIX']);
});

test('parseRefinementReport repairs a dropped closing bracket in a changes array', () => {
  const broken = '```json\n{"issues":[{"issue_id":"VIS-001","status":"RESOLVED","changes":["fixed"}]}\n```';
  const parsed = parseRefinementReport(broken);
  assert.deepEqual(parsed?.map((entry) => `${entry.id}:${entry.status}`), ['VIS-001:RESOLVED']);
});

test('parseProseIssueSeverities recovers critic findings only listed in prose', () => {
  const raw = [
    '## Findings (by severity)',
    '',
    '- CONFIRMED — major (VIS-001): the price test is mis-targeted.',
    '- CONFIRMED — minor (VIS-002): internal plan inconsistency.',
    '- CONFIRMED — suggestion (VIS-003): flat hierarchy.',
    'CONFIRMED — suggestion: **VIS-004, no feedback state** — styling is optional.',
    '- CONFIRMED — suggestion (VIS-005, VIS-006): two more suggestions.',
    '"title": "VIS-999: not a finding line",',
  ].join('\n');
  assert.deepEqual(parseProseIssueSeverities(raw).map((i) => `${i.id}:${i.severity}`), ['VIS-001:major', 'VIS-002:minor', 'VIS-003:suggestion', 'VIS-004:suggestion', 'VIS-005:suggestion', 'VIS-006:suggestion']);
});

test('parseCritiqueIssues recovers a leading issue id from the title when there is no id field', () => {
  const parsed = parseCritiqueIssues(JSON.stringify({
    issues: [{ severity: 'suggestion', title: 'VIS-004 no post-activation feedback state' }],
  }));
  assert.equal(parsed?.[0].id, 'VIS-004');
  assert.equal(parsed?.[0].severity, 'suggestion');
});

test('a reasoned WONT_FIX for a minor issue does not block the standard gate', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['built the page'],
    critic1: [critique([{ issue_id: 'VIS-001', severity: 'minor', title: 'Unused token' }])],
    refiner: [refinementReport([{ issue_id: 'VIS-001', status: 'wont_fix', reason: 'narrative only; no code change applies' }])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, { gate: { ...STD_GATE, accessibilityNode: 'a11y', qaNode: 'qa' }, placement: 'gate2' }),
    { runId: 'gate-wontfix', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.gate.outputs?.state, 'APPROVED', run.nodes.gate.error ?? '');
});

// Smoke run 2026-12-23 template-website-redesign: the critic put only the blocking VIS-001 in its
// JSON issue list and reported the minor VIS-002 only in prose. Losing that severity made the gate
// treat a reasoned minor WONT_FIX as major and exhaust the refinement loop.
test('a minor issue reported only in the critic prose does not block a reasoned WONT_FIX', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const critic1Reply = [
    '## Findings (by severity)',
    '- CONFIRMED — minor (VIS-002): internal plan inconsistency only; no project file implements it.',
    '',
    critique([{ issue_id: 'VIS-001', severity: 'major', title: 'The price test is mis-targeted' }]),
  ].join('\n');
  const replies: Record<string, string[]> = {
    builder: ['built the page'],
    critic1: [critic1Reply],
    refiner: [refinementReport([
      { issue_id: 'VIS-001', status: 'resolved', reason: 'retargeted the test' },
      { issue_id: 'VIS-002', status: 'wont_fix', reason: 'plan text only; no code change applies' },
    ])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, { gate: { ...STD_GATE, accessibilityNode: 'a11y', qaNode: 'qa' }, placement: 'gate2' }),
    { runId: 'gate-prose-wontfix', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.gate.outputs?.state, 'APPROVED', run.nodes.gate.error ?? '');
});

// Smoke run 2026-12-23 template-visual-polish·alternate: the critic omitted issue_id on two minor
// JSON findings, the refiner reused their titles as ids, and the gate upgraded them to major.
test('a minor finding without issue_id is matched by title, not upgraded to major', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['built the page'],
    critic1: [critique([{ severity: 'minor', title: 'Unprobeable process claims', detail: 'the claim is not observable' }])],
    refiner: [refinementReport([{ issue_id: 'Unprobeable process claims', status: 'wont_fix', reason: 'process claim only; no code change applies' }])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, { gate: { ...STD_GATE, accessibilityNode: 'a11y', qaNode: 'qa' }, placement: 'gate2' }),
    { runId: 'gate-title-wontfix', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.gate.outputs?.state, 'APPROVED', run.nodes.gate.error ?? '');
});

// Smoke run 2026-12-23 template-frontend-quality-audit: the audit gate's needs-refinement exit
// goes to a findings node (no refinement loop). Its reviewers reporting BAD are findings to
// report, not hard failures that stop the workflow.
test('an audit gate routes reviewer BAD verdicts to needs-refinement findings instead of blocking', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const doc = gateDoc(cwd, {
    gate: { ...STD_GATE, accessibilityNode: 'a11y', qaNode: 'qa', refinerNode: undefined, refinementLoopId: undefined },
    placement: 'gate2',
  });
  const needs = doc.edges.find((e: any) => e.source === 'gate' && e.sourceHandle === 'needs-refinement');
  needs.target = 'end';
  delete needs.loop;
  const replies: Record<string, string[]> = {
    builder: ['built the page'],
    critic1: [CLEAN],
    refiner: [refinementReport([])],
    critic2: [CLEAN],
    a11y: [critique([{ issue_id: 'A11Y-001', severity: 'major', title: 'Missing viewport meta' }])],
    qa: [CLEAN],
  };
  const run = await withMock(replies, () => runWorkflow(doc, { runId: 'gate-audit-findings', artifactDir, providers: MOCK_PROVIDER }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.gate.outputs?.state, 'NEEDS_REFINEMENT', run.nodes.gate.error ?? '');
  assert.equal(run.nodes.end.status, 'succeeded');
});

// ---------------------------------------------------------------------------
// Scenario 1 — everything passes → APPROVED

test('scenario 1: all agents succeed and all requirements pass → APPROVED, report written', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['built the page'],
    critic1: [CLEAN],
    refiner: [refinementReport([])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, { gate: { ...STD_GATE, accessibilityNode: 'a11y', qaNode: 'qa' }, placement: 'gate2' }),
    { runId: 'gate-1', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.gate.outputs?.state, 'APPROVED', run.nodes.gate.error ?? '');
  assert.equal(run.nodes.gate.outputs?.iterations, '0');
  assert.ok(!run.loopState?.cycles?.e7, 'no refinement loop fired');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /^# Design Quality Gate Report/);
  assert.match(report, /Status: APPROVED/);
  assert.match(report, /Refinement Iterations: 0/);
  assert.match(report, /- Design: PASS/);
  assert.match(report, /Status: APPROVED/);
  assert.ok(report.includes('accessibility'));
  assert.equal(run.nodes.end.status, 'succeeded');
});

test('scenario 1b: builder json output may be a fenced block at the end of a markdown reply → APPROVED', async () => {
  // The website templates instruct the builder to end its (markdown, charter-shaped) reply with
  // one fenced JSON object; the gate's json check must accept that, not demand a JSON-only reply.
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const builderReply = [
    '## Steps completed', '', 'Built the page and ran the tests twice.', '',
    '```json', JSON.stringify({ summary: 'built', changedFiles: ['index.html'], visualDecisions: ['one focal point'], verification: { tests: '3 pass' } }), '```',
  ].join('\n');
  const replies: Record<string, string[]> = {
    builder: [builderReply],
    critic1: [CLEAN],
    refiner: [refinementReport([])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const gate = { ...STD_GATE, accessibilityNode: 'a11y', qaNode: 'qa', requireOutputs: [{ nodeId: 'builder', kind: 'json' }, { nodeId: 'critic2', kind: 'review' }] };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, { gate, placement: 'gate2' }),
    { runId: 'gate-1b', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.gate.outputs?.state, 'APPROVED', run.nodes.gate.error ?? '');
});

test('scenario 1c: builder json output with no parseable JSON anywhere → BLOCKED', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['Built the page. See the {summary} above for details — trust me, it is done.'],
    critic1: [CLEAN],
    refiner: [refinementReport([])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const gate = { ...STD_GATE, accessibilityNode: 'a11y', qaNode: 'qa', requireOutputs: [{ nodeId: 'builder', kind: 'json' }, { nodeId: 'critic2', kind: 'review' }] };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, { gate, placement: 'gate2' }),
    { runId: 'gate-1c', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'failed');
  assert.equal(run.nodes.gate.outputs?.state, 'BLOCKED');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /Output: builder: json — not valid JSON/);
});

// ---------------------------------------------------------------------------
// Scenario 2 — builder claims success but the artifact is missing → BLOCKED

test('scenario 2: builder claims success but the required artifact is missing → BLOCKED', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['built the page'],
    critic1: [CLEAN],
    refiner: [refinementReport([])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, { gate: { ...STD_GATE }, placement: 'gate1', writer: writerNode({ artifact: false }) }),
    { runId: 'gate-2', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'failed');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /Status: BLOCKED/);
  assert.match(report, /Design: FAIL.*file not found/s);
  assert.equal(run.nodes.gate.outputs?.state, 'BLOCKED');
  assert.match(run.error ?? '', /quality gate blocked/);
});

// ---------------------------------------------------------------------------
// Scenario 3 — a visual critic reports critical issues → FAILED after refinement exhausted

test('scenario 3: critical issues remain after refinement → NEEDS_REFINEMENT then FAILED on exhaustion', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['built the page'],
    critic1: [critique(BAD_ISSUES)],
    refiner: [refinementReport([{ issue_id: 'VIS-001', status: 'not_resolved', changes: [] }])],
    critic2: [critique(BAD_ISSUES), critique(BAD_ISSUES), critique(BAD_ISSUES)],
    // also pass round 2 explicitly for safety (mock clamps to the last reply)
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, { gate: { ...STD_GATE }, placement: 'gate1' }),
    { runId: 'gate-3', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'failed');
  assert.equal(run.loopState?.cycles?.e7, 2, 'two refinement cycles for a budget of two');
  assert.equal(run.nodes.gate.history?.[0]?.outputs?.state, 'NEEDS_REFINEMENT');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /Status: FAILED/);
  assert.match(report, /Critical: 1/);
  assert.match(report, /VIS-001/);
  assert.equal(run.nodes.gate.outputs?.state, 'FAILED');
});

// ---------------------------------------------------------------------------
// Scenario 4 — refiner claims resolution but nothing changed; 5 — second critic confirms it remains

test('scenario 4/5: refiner claims RESOLVED but the second critic confirms the issue remains → not resolved', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const claims = [refinementReport([{ issue_id: 'VIS-001', status: 'resolved', changes: ['tweaked hero'] }])];
  const replies: Record<string, string[]> = {
    builder: ['built the page'],
    critic1: [critique(BAD_ISSUES)],
    refiner: claims, // claims RESOLVED every round, with no change in source
    critic2: [critique(BAD_ISSUES), critique(BAD_ISSUES), critique(BAD_ISSUES)],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, { gate: { ...STD_GATE }, placement: 'gate1' }),
    { runId: 'gate-4', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'failed');
  assert.equal(run.loopState?.cycles?.e7, 2);
  assert.equal(run.nodes.gate.outputs?.state, 'FAILED');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /Status: FAILED/);
  assert.match(report, /## Resolved Issues\n- \(none\)/, 'a claim of resolution is discarded without a verified change');
  assert.match(report, /- VIS-001/);
});

// ---------------------------------------------------------------------------
// Scenario 6 — refinement iterations exhausted (covered by scenario 3/4, asserted here explicitly)
// The run must not mark success; the final report lists all unresolved issues.

// ---------------------------------------------------------------------------
// Scenario 7 — strict level: browser inspection unavailable (missing screenshots / build command)

test('scenario 7: strict level with missing screenshots → BLOCKED (never fabricate success)', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['built the page'],
    critic1: [CLEAN],
    refiner: [refinementReport([])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, {
      gate: {
        validationLevel: 'strict',
        requiredNodes: ['builder'],
        requireArtifacts: [{ path: 'design.md', label: 'Design' }],
        requireOutputs: [{ nodeId: 'critic2', kind: 'review' }],
        critiqueNode: 'critic1',
        secondCritiqueNode: 'critic2',
        refinerNode: 'refiner',
        accessibilityNode: 'a11y',
        qaNode: 'qa',
        screenshots: { desktop: 'shot-desktop.png', mobile: 'shot-mobile.png' },
        refinementLoopId: 'e7',
        maxRefinementIterations: 2,
        // no buildCommand on purpose
      },
      placement: 'gate2',
      writer: writerNode({ screenshots: [] }),
    }),
    { runId: 'gate-7', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'failed');
  assert.equal(run.nodes.gate.outputs?.state, 'BLOCKED');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /FAIL|NOT VERIFIED/);
  assert.match(report, /screenshot/i);
  assert.match(report, /no build command configured/i);
});

test('scenario 7b: strict level with screenshots but no build command → BLOCKED', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['built'],
    critic1: [CLEAN],
    refiner: [refinementReport([])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, {
      gate: {
        validationLevel: 'strict',
        requiredNodes: ['builder'],
        requireArtifacts: [{ path: 'design.md', label: 'Design' }],
        requireOutputs: [{ nodeId: 'critic2', kind: 'review' }],
        critiqueNode: 'critic1',
        secondCritiqueNode: 'critic2',
        refinerNode: 'refiner',
        accessibilityNode: 'a11y',
        qaNode: 'qa',
        screenshots: { desktop: 'shot-desktop.png', mobile: 'shot-mobile.png' },
        refinementLoopId: 'e7',
        maxRefinementIterations: 2,
      },
      placement: 'gate2',
      writer: writerNode({ screenshots: ['shot-desktop.png', 'shot-mobile.png'] }),
    }),
    { runId: 'gate-7b', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'failed');
  assert.equal(run.nodes.gate.outputs?.state, 'BLOCKED');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /no build command configured/i);
  assert.match(report, /Desktop: PASS/);
  assert.match(report, /Mobile: PASS/);
});

// ---------------------------------------------------------------------------
// Scenario 8 — accessibility review fails → BLOCKED

test('scenario 8: accessibility reviewer reports BAD → BLOCKED', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['built'],
    critic1: [CLEAN],
    refiner: [refinementReport([])],
    critic2: [CLEAN],
    a11y: [critique([{ issue_id: 'A11Y-001', severity: 'critical', title: 'No focus styles' }])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, { gate: { ...STD_GATE, accessibilityNode: 'a11y', qaNode: 'qa' }, placement: 'gate2' }),
    { runId: 'gate-8', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'failed');
  assert.equal(run.nodes.gate.outputs?.state, 'BLOCKED');
  assert.equal(run.nodes.a11y.exit, 'bad');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /Status: BLOCKED/);
  assert.match(report, /accessibility reviewer reported BAD/);
});

// ---------------------------------------------------------------------------
// Scenario 9 — build validation fails → FAILED

test('scenario 9: strict level with failing build → FAILED', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['built'],
    critic1: [CLEAN],
    refiner: [refinementReport([])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, {
      gate: {
        validationLevel: 'strict',
        requiredNodes: ['builder'],
        requireArtifacts: [{ path: 'design.md', label: 'Design' }],
        requireOutputs: [{ nodeId: 'critic2', kind: 'review' }],
        critiqueNode: 'critic1',
        secondCritiqueNode: 'critic2',
        refinerNode: 'refiner',
        accessibilityNode: 'a11y',
        qaNode: 'qa',
        screenshots: { desktop: 'shot-desktop.png', mobile: 'shot-mobile.png' },
        // Quoted: the node path may contain spaces (C:\Program Files), and the gate runs
        // build commands through a shell, exactly like the app does with user-typed commands.
        // The -e payload is quoted too: unquoted parentheses are shell metacharacters on POSIX sh.
        buildCommand: `"${process.execPath}" -e "process.exit(1)"`,
        refinementLoopId: 'e7',
        maxRefinementIterations: 2,
      },
      placement: 'gate2',
      writer: writerNode({ screenshots: ['shot-desktop.png', 'shot-mobile.png'] }),
    }),
    { runId: 'gate-9', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'failed');
  assert.equal(run.nodes.gate.outputs?.state, 'FAILED');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /Status: FAILED/);
  assert.match(report, /Build: FAIL/);
});

// ---------------------------------------------------------------------------
// Scenario 10 — workflow with no applicable visual review stage → approves with its configured checks only

test('scenario 10: a workflow with no visual review stage → APPROVED on basic checks only', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const doc = {
    schemaVersion: 1, id: 'simple', name: 'simple gate', cwd,
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'ship' } },
      { id: 'builder', type: 'agent', position: at, config: { provider: 'mock', prompt: 'build it', retries: 0 } },
      writerNode({ artifact: true }),
      { id: 'gate', type: 'quality-gate', position: at, config: {
        validationLevel: 'basic',
        requiredNodes: ['builder'],
        requireArtifacts: [{ path: 'design.md', label: 'Design' }],
        refinementLoopId: undefined,
      } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'builder' },
      { id: 'e1', source: 'builder', target: 'writer' },
      { id: 'e2', source: 'writer', target: 'gate' },
      { id: 'e3', source: 'gate', sourceHandle: 'approved', target: 'end' },
    ],
  } as any;
  const run = await withMock({ builder: ['built'] }, () => runWorkflow(doc, { runId: 'gate-10', artifactDir, providers: MOCK_PROVIDER }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.gate.outputs?.state, 'APPROVED');
  assert.equal(run.nodes.gate.outputs?.iterations, '0');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /Status: APPROVED/);
  assert.match(report, /- Design: PASS/);
  assert.match(report, /## Visual Issues/);
});

// ---------------------------------------------------------------------------
// Strict happy path — screenshots, build and QA pass → APPROVED

test('strict happy path: screenshots pass, build exits 0 → APPROVED', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    builder: ['built'],
    critic1: [CLEAN],
    refiner: [refinementReport([])],
    critic2: [CLEAN],
    a11y: [critique([])],
    qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(
    gateDoc(cwd, {
      gate: {
        validationLevel: 'strict',
        requiredNodes: ['builder'],
        requireArtifacts: [{ path: 'design.md', label: 'Design' }],
        requireOutputs: [{ nodeId: 'critic2', kind: 'review' }],
        critiqueNode: 'critic1',
        secondCritiqueNode: 'critic2',
        refinerNode: 'refiner',
        accessibilityNode: 'a11y',
        qaNode: 'qa',
        screenshots: { desktop: 'shot-desktop.png', mobile: 'shot-mobile.png' },
        buildCommand: `"${process.execPath}" -e "process.exit(0)"`,
        refinementLoopId: 'e7',
        maxRefinementIterations: 2,
      },
      placement: 'gate2',
      writer: writerNode({ screenshots: ['shot-desktop.png', 'shot-mobile.png'] }),
    }),
    { runId: 'gate-s', artifactDir, providers: MOCK_PROVIDER },
  ));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes.gate.outputs?.state, 'APPROVED');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /Build: PASS/);
  assert.match(report, /Desktop: PASS/);
  assert.match(report, /Mobile: PASS/);
});

// ---------------------------------------------------------------------------
// Unroutable needs-refinement — the gate never silently continues a run

test('needs-refinement with no refinement loop connected → FAILED, never a silent continuation', async () => {
  const cwd = tmp();
  const doc = {
    schemaVersion: 1, id: 'nr', name: 'no-loop gate', cwd,
    nodes: [
      { id: 'start', type: 'start', position: at, config: { text: 'ship' } },
      { id: 'critic1', type: 'review', position: at, config: { provider: 'mock', prompt: 'critique', retries: 0 } },
      { id: 'gate', type: 'quality-gate', position: at, config: {
        validationLevel: 'basic',
        critiqueNode: 'critic1',
        secondCritiqueNode: 'critic1',
        requireOutputs: [{ nodeId: 'critic1', kind: 'review' }],
      } },
      { id: 'end', type: 'end', position: at },
    ],
    edges: [
      { id: 'e0', source: 'start', target: 'critic1' },
      { id: 'e5a', source: 'critic1', sourceHandle: 'good', target: 'gate' },
      { id: 'e5b', source: 'critic1', sourceHandle: 'bad', target: 'gate' },
      { id: 'e6', source: 'gate', sourceHandle: 'approved', target: 'end' },
    ],
  } as any;
  const run = await withMock({ critic1: [critique([{ issue_id: 'VIS-001', severity: 'critical', title: 'Broken' }])] },
    () => runWorkflow(doc, { runId: 'gate-nr', providers: MOCK_PROVIDER }));
  assert.equal(run.status, 'failed');
  assert.match(run.error ?? '', /quality gate/i);
  assert.notEqual(run.status, 'succeeded', 'issues must not be bypassed by a missing loop');
  doc.nodes.push({id:'findings',type:'text',position:at,config:{template:'Changes required: {{nodes.gate.outputs.report}}'}});
  doc.edges.push({id:'report',source:'gate',sourceHandle:'needs-refinement',target:'findings'},{id:'done',source:'findings',target:'end'});
  const audit=await withMock({critic1:[critique([{issue_id:'VIS-001',severity:'critical',title:'Broken'}])]},
    ()=>runWorkflow(doc,{runId:'audit',providers:MOCK_PROVIDER}));
  assert.equal(audit.status,'succeeded',audit.error ?? '');
  assert.equal(audit.nodes.gate.exit,'needs-refinement');
  assert.match(audit.nodes.findings.outputs!.text,/Changes required[\s\S]*VIS-001/);
});

// ----------------------------------------------------------------------------
// Premium Website Creation template — the two gates, end to end

const PREMIUM = 'template-premium-website';

/** The builder/planner nodes act as deterministic file writers (the mock provider can't write files). */
const CUSTOM = { id: 'custom', name: 'Custom CLI', kind: 'custom' as const, command: '', args: [], models: [], efforts: [], env: {}, builtin: false };
const CUSTOM_PROVIDERS = [MOCK_PROVIDER[0], CUSTOM];
function fakePremium(cwd: string) {
  const doc = structuredClone(WORKFLOW_TEMPLATES.find((w) => w.id === PREMIUM)!) as any;
  doc.cwd = cwd;
  for (const n of doc.nodes) {
    if (n.id === 'plan') n.config = { ...n.config, provider: 'custom', command: process.execPath, args: ['-e', "require('fs').writeFileSync('creative-direction.md', '# Direction\\n\\nA direction.\\n'); console.log('direction written')"], permissionMode: undefined };
    if (n.id === 'builder') n.config = { ...n.config, provider: 'custom', command: process.execPath, args: ['-e', "require('fs').writeFileSync('implementation-report.md', '# Report\\n\\nImplemented.\\n'); console.log(JSON.stringify({summary:'built', changedFiles:['implementation-report.md'], visualDecisions:[], verification:'ran'}))"], permissionMode: undefined };
  }
  return doc;
}

test('Premium Website Creation: a clean run passes both gates and writes the reports', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    'critic-1': [CLEAN], refiner: [refinementReport([])], 'critic-2': [CLEAN],
    accessibility: [critique([])], qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(fakePremium(cwd), { runId: 'gate-p1', artifactDir, providers: CUSTOM_PROVIDERS }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.match(String(run.nodes.refiner.inputs?.prompt),/Required by the quality gate.*issue_id/);
  assert.equal(run.nodes['gate-1'].outputs?.state, 'APPROVED');
  assert.equal(run.nodes['gate-2'].outputs?.state, 'APPROVED');
  assert.deepEqual(run.loopState?.cycles?.['gate-1-loop'], undefined, 'no refinement cycle');
  assert.ok(fs.existsSync(path.join(artifactDir, 'design-quality-gate-report.md')), 'Gate 1 report written');
  assert.ok(fs.existsSync(path.join(artifactDir, 'design-quality-gate-final-report.md')), 'Gate 2 report written');
});

test('Premium Website Creation: a critical issue in the second critic loops back to the refiner, then passes', async () => {
  const cwd = tmp();
  const artifactDir = path.join(cwd, 'run');
  const replies: Record<string, string[]> = {
    'critic-1': [CLEAN],
    refiner: [refinementReport([]), refinementReport([{ issue_id: 'VIS-001', status: 'resolved', changes: ['Lifted hero contrast'] }])],
    'critic-2': [critique([{ issue_id: 'VIS-001', severity: 'critical', title: 'Hero heading contrast is too low' }]), CLEAN],
    accessibility: [critique([])], qa: [critique([])],
  };
  const run = await withMock(replies, () => runWorkflow(fakePremium(cwd), { runId: 'gate-p2', artifactDir, providers: CUSTOM_PROVIDERS }));
  assert.equal(run.status, 'succeeded', run.error ?? '');
  assert.equal(run.nodes['gate-1'].history?.[0]?.outputs?.state, 'NEEDS_REFINEMENT', 'gate 1 asked for refinement once');
  assert.equal(run.nodes['gate-1'].outputs?.state, 'APPROVED', 'gate 1 passes on the second pass');
  assert.equal(run.nodes['gate-2'].outputs?.state, 'APPROVED');
  assert.equal(run.loopState?.cycles?.['gate-1-loop'], 1, 'one refinement cycle');
  const report = fs.readFileSync(path.join(artifactDir, 'design-quality-gate-report.md'), 'utf8');
  assert.match(report, /Status: APPROVED/);
  assert.match(report, /- VIS-001/, 'the resolved issue is named');
});

// ----------------------------------------------------------------------------
// Frontend presets — every one carries its gate(s) with sane wiring

const PRESET_IDS = ['template-premium-website', 'template-website-redesign', 'template-visual-polish', 'template-frontend-quality-audit', 'template-design-system-architect'];

test('frontend presets each wire the Design Quality Gate per the spec', () => {
  for (const id of PRESET_IDS) {
    const doc = structuredClone(WORKFLOW_TEMPLATES.find((w) => w.id === id)!) as any;
    const gates = doc.nodes.filter((n: any) => n.type === 'quality-gate');
    const reviewNodes = doc.nodes.filter((n: any) => n.type === 'review');
    assert.ok(gates.length >= 1, `${id}: must contain at least one quality gate`);
    if (id === 'template-premium-website' || id === 'template-website-redesign' || id === 'template-visual-polish') {
      assert.equal(gates.length, 2, `${id}: two gates (post-refinement, post-QA)`);
      const [gate1, gate2] = gates;
      assert.equal(gate1.config.critiqueNode, 'critic-1');
      assert.equal(gate1.config.secondCritiqueNode, 'critic-2');
      assert.equal(gate1.config.refinerNode, 'refiner');
      assert.ok(!gate1.config.accessibilityNode, 'gate 1 runs before accessibility/QA, so it cannot check them');
      assert.equal(gate2.config.accessibilityNode, 'accessibility');
      assert.equal(gate2.config.qaNode, 'qa');
      assert.equal(gate2.config.refinementLoopId, 'gate-2-loop');
      // Loop edges originate at the gates and go back to the refiner.
      for (const [gate, loopId] of [[gate1, 'gate-1-loop'], [gate2, 'gate-2-loop']] as const) {
        const loop = doc.edges.find((e: any) => e.id === loopId);
        assert.ok(loop && loop.source === gate.id && loop.target === 'refiner' && !!loop.loop, `${id}: ${loopId} must loop the gate back to the refiner`);
      }
      // Both gates must be on the critical path between critic-2 and the end.
      assert.equal(doc.edges.find((e: any) => e.source === gate2.id && e.sourceHandle === 'approved')?.target, 'end');
    } else if (id === 'template-frontend-quality-audit') {
      assert.equal(gates.length, 1, `${id}: one audit gate after the reviews`);
      const [gate] = gates;
      assert.ok(!gate.config.critiqueNode || gate.config.critiqueNode === 'visual');
      assert.equal(gate.config.accessibilityNode, 'accessibility');
      assert.equal(gate.config.qaNode, 'technical');
      assert.ok(gate.config.requiredNodes.includes('accessibility') && gate.config.requiredNodes.includes('visual') && gate.config.requiredNodes.includes('technical'));
      assert.ok(!gate.config.refinementLoopId, 'the audit gate is not a refinement loop');
      assert.equal(doc.edges.find((e: any) => e.source === gate.id && e.sourceHandle === 'approved')?.target, 'end');
    } else {
      assert.equal(gates.length, 1, `${id}: one gate after system generation`);
      const [gate] = gates;
      assert.ok(gate.config.requireArtifacts.some((a: any) => a.path === 'design-system.md'));
      assert.ok(gate.config.requireArtifacts.some((a: any) => a.path === 'tokens.json'));
      assert.equal(gate.config.critiqueNode, 'critic');
      assert.equal(gate.config.refinementLoopId, 'gate-loop');
      assert.equal(gate.config.refinerNode, 'builder');
      // The refinement loop originates at the gate and goes back to the builder, bounded.
      const loop = doc.edges.find((e: any) => e.id === 'gate-loop');
      assert.ok(loop && loop.source === gate.id && loop.target === 'builder' && !!loop.loop, `${id}: gate-loop must loop the gate back to the builder`);
      assert.equal(loop!.loop.maxCycles, 3);
      assert.equal(loop!.loop.onExhausted, 'fail');
      assert.equal(doc.edges.find((e: any) => e.source === gate.id && e.sourceHandle === 'approved')?.target, 'end');
    }
    assert.ok(reviewNodes.length >= 1, `${id}: must carry review stages`);
  }
});
