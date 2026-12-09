import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PORT_HANDLE, flowEdge, nodeEntry, nodeOutputPorts, portHandles, toDoc, toFlow } from '../src/renderer/components/workflow-model.ts';
import { outputPortsOf } from '../src/core/graph.ts';

const at = { x: 0, y: 0 };
const planner = (config: Record<string, unknown> = { outputPorts: { plan: '{{output}}' } }) =>
  ({ id: 'planner', type: 'agent', position: at, name: 'Planner', config } as any);
const review = { id: 'review', type: 'review', position: at, name: 'Review', config: {} } as any;
const portEdge = { id: 'e1', source: 'planner', target: 'review', targetPort: 'plan' } as any;
const doc = (source = planner()) => ({ schemaVersion: 1, id: 'w', name: 'w', nodes: [source, review], edges: [portEdge] }) as any;

test('a port wire leaves its port socket on the canvas and keeps only its label in the document', () => {
  const [nodes, edges] = toFlow(doc());
  const wire = edges[0];
  assert.equal(wire.sourceHandle, `${PORT_HANDLE}plan`, 'the wire starts at the dot labelled "plan"');
  assert.equal(wire.label, 'plan', 'the label stays the port name, not the handle id');
  assert.equal((wire.data as { targetPort?: string }).targetPort, 'plan');
  const saved = toDoc({} as never, nodes, edges);
  assert.equal(saved.edges[0].sourceHandle, undefined, 'the derived anchor never reaches the document');
  assert.equal(saved.edges[0].targetPort, 'plan', 'the label is all the document keeps');
});

test('a wire dragged from a port socket anchors there immediately', () => {
  const wire = flowEdge({ ...portEdge, sourceHandle: undefined }, ['plan']);
  assert.equal(wire.sourceHandle, `${PORT_HANDLE}plan`);
  assert.equal(wire.label, 'plan');
});

test('a port the source does not publish falls back to the plain output', () => {
  const [nodes, edges] = toFlow(doc(planner({})));
  assert.equal(edges[0].sourceHandle, undefined, 'no socket to anchor to, so the wire leaves "out"');
  assert.equal(edges[0].label, 'plan');
  assert.equal(toDoc({} as never, nodes, edges).edges[0].targetPort, 'plan');
});

test('an exit handle wins over a port label', () => {
  const wire = flowEdge({ id: 'e2', source: 'review', target: 'end', sourceHandle: 'good', targetPort: 'plan' }, ['plan']);
  assert.equal(wire.sourceHandle, 'good');
  assert.equal(wire.label, 'good');
});

test('a script output is a port socket like an agent template', () => {
  const scriptNode = { id: 'planner', type: 'script', position: at, name: 'Script', config: { outputs: ['plan'] } } as any;
  const [, edges] = toFlow(doc(scriptNode));
  assert.deepEqual(portHandles(scriptNode.config), [`${PORT_HANDLE}plan`], 'the canvas socket exists for a printed name');
  assert.equal(edges[0].sourceHandle, `${PORT_HANDLE}plan`, 'and the labelled wire leaves it');
});

test('the canvas port rule matches what validation accepts', () => {
  for (const config of [{ outputPorts: { plan: '', diff: '' } }, { outputs: ['plan'] }, {}, { errorExit: true }])
    assert.deepEqual(nodeOutputPorts(config), outputPortsOf({ config } as never), JSON.stringify(config));
});

test('a community canvas node carries the source marker through nodeEntry, never through toDoc', () => {
  // The in-memory provenance marker marks a community node on the canvas; duplicates must stay marked…
  const source = { repo: 'fixture/repo', subpath: 'nodes.json', sha: 'sha-1' };
  const node = {
    id: 'n-community', type: 'agent', position: at, selected: false,
    data: { skillIds: ['skill-1'], name: 'Community node', description: '', config: { prompt: 'x' }, ui: { icon: 'bot', color: 'teal' }, source },
  } as any;
  const entry = nodeEntry(node);
  assert.deepEqual(entry.source, source, 'nodeEntry carries the marker (duplicates stay community-marked)');
  // …while the marker itself is never persisted to the workflow document…
  const saved = toDoc({} as never, [node], []) as Record<string, any>;
  assert.equal(saved.nodes[0].source, undefined, 'toDoc drops the source marker');
  assert.equal(JSON.stringify(saved).includes('sha-1'), false, 'the sha never reaches the document');
  // …nor the toFlow rebuild after a reload (honest absence, no marker survives save/load).
  const [rebuilt] = toFlow({ schemaVersion: 1, id: 'w', name: 'w', nodes: [{ id: node.id, type: node.type, name: node.data.name, description: '', position: at, config: node.data.config, skillIds: node.data.skillIds, ui: node.data.ui }], edges: [] } as any);
  assert.equal(rebuilt[0].data.source, undefined, 'a reloaded workflow carries no marker');
});
