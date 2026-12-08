import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_LIBRARY, type LibraryEntry } from '../src/core/library.ts';
import { NODE_FILTERS, FLOW_NODE_TYPES, nodeCategory, nodeMatchesFilter, nodeSummary } from '../src/renderer/utils/library-nodes.ts';

/** Minimal entry factory; only the fields the filters read are meaningful. */
const entry = (over: Partial<LibraryEntry> = {}, config: any = {}): LibraryEntry => ({
  id: 'x', name: 'X', description: '', type: 'agent', icon: 'play', color: 'blue', builtin: true,
  config, ...over,
} as LibraryEntry);

test('the nodes library tabs are All / Built-in / Custom (Essentials + Flow + Scripts merged into Built-in)', () => {
  assert.deepEqual(NODE_FILTERS, ['All', 'Built-in', 'Custom']);
  for (const legacy of ['Essentials', 'Flow', 'Scripts']) assert.ok(!NODE_FILTERS.includes(legacy as any), `tab "${legacy}" must be gone`);
});

test('nodeCategory: custom entries are Custom even for script/code types; builtins split Scripts vs Flow vs Essentials', () => {
  assert.equal(nodeCategory(entry({ type: 'code', builtin: false, config: { language: 'bash' } })), 'Custom');
  assert.equal(nodeCategory(entry({ type: 'script', builtin: false })), 'Custom');
  assert.equal(nodeCategory(entry({ type: 'script', builtin: true, config: { branch: true } })), 'Scripts');
  assert.equal(nodeCategory(entry({ type: 'code', builtin: true, config: { language: 'bash' } })), 'Scripts');
  assert.equal(nodeCategory(entry({ type: 'foreach' })), 'Flow');
  assert.equal(nodeCategory(entry({ type: 'router' })), 'Flow');
  assert.equal(nodeCategory(entry({ type: 'agent' })), 'Essentials');
  assert.equal(nodeCategory(entry({ type: 'agent', builtin: false })), 'Custom');
});

test('Built-in filter shows the union of old Essentials / Flow / Scripts and excludes custom entries', () => {
  const custom = entry({ id: 'mine', name: 'My agent', builtin: false });
  const customCode = entry({ id: 'mine-code', name: 'My script', type: 'code', builtin: false }, { language: 'bash' });
  const builtinScript = entry({ id: 's', name: 'S', type: 'code' }, { language: 'bash' });
  const builtinFlow = entry({ id: 'f', name: 'F', type: 'foreach' }, { maxItems: 3 });
  const builtinAgent = entry({ id: 'a', name: 'A', type: 'agent' });
  assert.equal(nodeMatchesFilter(custom, 'Built-in'), false);
  assert.equal(nodeMatchesFilter(customCode, 'Built-in'), false, 'a custom script node never appears under Built-in');
  assert.equal(nodeMatchesFilter(builtinScript, 'Built-in'), true);
  assert.equal(nodeMatchesFilter(builtinFlow, 'Built-in'), true);
  assert.equal(nodeMatchesFilter(builtinAgent, 'Built-in'), true);
  // Every built-in in the shipped catalog matches Built-in; no built-in is Custom.
  for (const node of BUILTIN_LIBRARY) {
    assert.equal(nodeMatchesFilter(node, 'Built-in'), true, `${node.id} should appear in Built-in`);
    assert.notEqual(nodeCategory(node), 'Custom', `${node.id} should not be categorized Custom`);
  }
  assert.equal(nodeCategory(BUILTIN_LIBRARY.find((n) => n.type === 'agent')!), 'Essentials');
  assert.equal(nodeCategory(BUILTIN_LIBRARY.find((n) => n.type === 'code')!), 'Scripts');
});

test('All shows everything the library holds; Custom shows only custom entries', () => {
  const custom = entry({ id: 'mine', builtin: false });
  assert.equal(nodeMatchesFilter(custom, 'All'), true);
  assert.equal(nodeMatchesFilter(custom, 'Custom'), true);
  assert.equal(nodeMatchesFilter(entry({ type: 'agent' }), 'Custom'), false);
  assert.equal(nodeMatchesFilter(entry({ type: 'agent' }), 'All'), true);
});

test('nodeSummary keeps the type label shown under the name (Flow / Script · lang / Command / Review · 2 exits / Agent / Control)', () => {
  assert.equal(nodeSummary(entry({ type: 'foreach' })), 'Flow');
  assert.equal(nodeSummary(entry({ type: 'code', config: { language: 'python' } })), 'Script · python');
  assert.equal(nodeSummary(entry({ type: 'script', config: { branch: true } })), 'Command · pass/fail');
  assert.equal(nodeSummary(entry({ type: 'script', config: {} })), 'Command');
  assert.equal(nodeSummary(entry({ type: 'review' })), 'Review · 2 exits');
  assert.equal(nodeSummary(entry({ type: 'agent' })), 'Agent');
  assert.equal(nodeSummary(entry({ type: 'start' })), 'Control');
});

test('every flow category node type is covered by the FLOW list and the Built-in filter', () => {
  assert.ok(FLOW_NODE_TYPES.length > 0);
  for (const type of FLOW_NODE_TYPES) {
    const node = entry({ type: type as any, builtin: true });
    assert.equal(nodeCategory(node), 'Flow', `${type} should be Flow`);
    assert.equal(nodeMatchesFilter(node, 'Built-in'), true);
    assert.equal(nodeSummary(node), 'Flow', `${type} should show "Flow" as its type`);
  }
});
