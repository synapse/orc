import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { connectionLineTypeFor, isLatestCall, resolveCollision, resolveDragCollisions, shouldAnimateEdge } from '../src/renderer/utils/interface-preferences.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('shouldAnimateEdge animates only the edge into a running node from a previously ran node', () => {
  const run = { a: { status: 'succeeded' as const }, b: { status: 'running' as const } };
  assert.equal(shouldAnimateEdge({ source: 'a', target: 'b' }, run, true), true);
  for (const status of ['failed', 'skipped', 'cancelled'] as const) {
    assert.equal(shouldAnimateEdge({ source: 'a', target: 'b' }, { a: { status }, b: { status: 'running' } }, true), true);
  }
});

test('shouldAnimateEdge requires the toggle and excludes loops and pending sources', () => {
  const run = { a: { status: 'succeeded' as const }, b: { status: 'running' as const } };
  assert.equal(shouldAnimateEdge({ source: 'a', target: 'b' }, run, false), false);
  assert.equal(shouldAnimateEdge({ source: 'a', target: 'b', data: { loop: true } }, run, true), false);
  assert.equal(shouldAnimateEdge({ source: 'a', target: 'b' }, { a: { status: 'pending' }, b: { status: 'running' } }, true), false);
  assert.equal(shouldAnimateEdge({ source: 'a', target: 'b' }, { a: { status: 'running' }, b: { status: 'running' } }, true), false);
  assert.equal(shouldAnimateEdge({ source: 'missing', target: 'b' }, run, true), false);
  assert.equal(shouldAnimateEdge({ source: 'a', target: 'b' }, { a: { status: 'succeeded' }, b: { status: 'succeeded' } }, true), false);
});

test('resolveCollision returns the candidate unchanged when it does not overlap', () => {
  assert.deepEqual(resolveCollision({ x: 100, y: 100 }, { width: 50, height: 20 }, [{ position: { x: 0, y: 0 }, size: { width: 10, height: 10 } }]), { x: 100, y: 100 });
  assert.deepEqual(resolveCollision({ x: 0, y: 0 }, { width: 10, height: 10 }, []), { x: 0, y: 0 });
});

test('resolveCollision moves a colliding candidate clear and respects the gap boundary', () => {
  const obstacle = { position: { x: 0, y: 0 }, size: { width: 100, height: 100 } };
  const moved = resolveCollision({ x: 0, y: 0 }, { width: 100, height: 100 }, [obstacle], 8);
  assert.notDeepEqual(moved, { x: 0, y: 0 });
  // The candidate rect expanded by gap must not strictly overlap the obstacle.
  const overlaps = moved.x - 8 < 100 && moved.x + 100 + 8 > 0 && moved.y - 8 < 100 && moved.y + 100 + 8 > 0;
  assert.equal(overlaps, false, JSON.stringify(moved));
  // Exactly gap apart is accepted: candidate left edge 8 from obstacle right edge.
  assert.deepEqual(resolveCollision({ x: 108, y: 0 }, { width: 10, height: 10 }, [obstacle], 8), { x: 108, y: 0 });
  // One pixel inside the gap band collides and moves.
  assert.notDeepEqual(resolveCollision({ x: 107, y: 0 }, { width: 10, height: 10 }, [obstacle], 8), { x: 107, y: 0 });
});

test('resolveCollision handles a zero position and a zero gap', () => {
  const moved = resolveCollision({ x: 0, y: 0 }, { width: 10, height: 10 }, [{ position: { x: 0, y: 0 }, size: { width: 10, height: 10 } }], 0);
  assert.ok(moved.x + 10 <= 0 || moved.x >= 10 || moved.y + 10 <= 0 || moved.y >= 10, JSON.stringify(moved));
});

test('resolveCollision clears a saturated field of overlapping obstacles', () => {
  const obstacles = [];
  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) obstacles.push({ position: { x: dx * 8, y: dy * 8 }, size: { width: 100, height: 100 } });
  const moved = resolveCollision({ x: 0, y: 0 }, { width: 100, height: 100 }, obstacles, 8);
  for (const obstacle of obstacles) {
    const overlap = moved.x - 8 < obstacle.position.x + obstacle.size.width && moved.x + 100 + 8 > obstacle.position.x
      && moved.y - 8 < obstacle.position.y + obstacle.size.height && moved.y + 100 + 8 > obstacle.position.y;
    assert.equal(overlap, false, JSON.stringify(moved));
  }
});

test('resolveCollision is deterministic across repeated calls', () => {
  const args: Parameters<typeof resolveCollision> = [{ x: 10, y: 10 }, { width: 50, height: 20 }, [{ position: { x: 0, y: 0 }, size: { width: 100, height: 100 } }], 8];
  const first = resolveCollision(...args);
  assert.deepEqual(resolveCollision(...args), first);
});

test('isLatestCall only accepts the newest generation', () => {
  assert.equal(isLatestCall(1, 2), false);
  assert.equal(isLatestCall(2, 2), true);
  assert.equal(isLatestCall(0, 0), true);
});

test('resolveDragCollisions moves an overlapping dragged node clear and leaves a clear one alone', () => {
  const staticNode = { id: 'a', position: { x: 0, y: 0 }, size: { width: 100, height: 100 } };
  const draggedNode = { id: 'b', position: { x: 50, y: 50 }, size: { width: 100, height: 100 } };
  const all = [staticNode, draggedNode];
  const moved = resolveDragCollisions([draggedNode], all, 8);
  assert.notDeepEqual(moved.b, { x: 50, y: 50 });
  const p = moved.b;
  assert.equal(p.x - 8 < 100 && p.x + 100 + 8 > 0 && p.y - 8 < 100 && p.y + 100 + 8 > 0, false, JSON.stringify(p));
  const clear = resolveDragCollisions([{ id: 'c', position: { x: 500, y: 500 }, size: { width: 10, height: 10 } }], all, 8);
  assert.deepEqual(clear, {});
});

test('resolveDragCollisions resolves two dragged nodes against each other', () => {
  const all = [
    { id: 'a', position: { x: 0, y: 0 }, size: { width: 100, height: 100 } },
    { id: 'b', position: { x: 50, y: 0 }, size: { width: 100, height: 100 } },
  ];
  const moved = resolveDragCollisions([all[0], all[1]], all, 8);
  const [first, second] = [moved.a ?? all[0].position, moved.b ?? all[1].position];
  // isFree semantics: a candidate rect expanded by the gap must not strictly overlap an obstacle.
  const free = (c: { x: number; y: number }, o: { x: number; y: number }) =>
    !(c.x - 8 < o.x + 100 && c.x + 100 + 8 > o.x && c.y - 8 < o.y + 100 && c.y + 100 + 8 > o.y);
  assert.equal(free(first, second) && free(second, first), true, JSON.stringify([first, second]));
});

test('drag end resolves collisions only when the toggle is on and is wired to the canvas', () => {
  const doc = read('../src/renderer/hooks/useWorkflowDocument.ts');
  assert.match(doc, /onNodeDragStop = useCallback/);
  assert.match(doc, /getInterfacePreferences\(\)\.preventNodeCollision \|\| dragged\.length === 0/);
  assert.match(doc, /resolveDragCollisions\(/);
  assert.match(doc, /finalPositions\.get\(node\.id\) \?\? node\.position/);
  const canvas = read('../src/renderer/components/CanvasFlow.tsx');
  assert.match(canvas, /onNodeDragStop=\{onNodeDragStop\}/);
  const view = read('../src/renderer/components/WorkflowView.tsx');
  assert.match(view, /onNodeDragStop=\{doc\.onNodeDragStop\}/);
});

test('Interface is the third preferences section wired to InterfacePreferences', () => {
  const source = read('../src/renderer/Preferences.tsx');
  const appearance = source.indexOf("id: 'appearance'");
  const providers = source.indexOf("id: 'providers'");
  const iface = source.indexOf("id: 'interface'");
  assert.ok(iface > appearance && iface < providers, 'interface sits between appearance and providers');
  assert.match(source, /from '.\/components\/InterfacePreferences\.tsx'/);
  assert.match(source, /id="preferences-interface"/);
  assert.match(source, /<InterfacePreferences \/>/);
  assert.match(source, /'general' \| 'appearance' \| 'interface' \| 'providers' \| 'support'/);
});

test('CanvasFlow reads run state in the component body and maps animated edges with runNodes in dependencies', () => {
  const source = read('../src/renderer/components/CanvasFlow.tsx');
  const ctx = source.indexOf('useContext(RunCtx)');
  const memo = source.indexOf('const animatedEdges = useMemo');
  assert.ok(ctx >= 0 && memo > ctx, 'useContext runs in the body before the memo');
  assert.match(source, /shouldAnimateEdge\(edge,\s*runNodes,\s*animateRunEdges\)/);
  assert.match(source, /\[edges,\s*runNodes,\s*animateRunEdges\]/);
  assert.match(source, /connectionLineType=\{connectionLineType\}/);
  assert.match(source, /const connectionLineType = connectionLineTypeFor\(edgeType\)/);
  assert.match(source, /import \{ connectionLineTypeFor, shouldAnimateEdge \} from '..\/utils\/interface-preferences\.ts'/);
  assert.match(source, /\{showBackground && <Background/);
  assert.match(source, /\{showControls && <Controls/);
  assert.match(source, /\{showMinimap && <MiniMap/);
  assert.match(source, /useInterfacePreferences\(\)/);
});

test('insertNode resolves collisions through nodesRef only when the toggle is on', () => {
  const source = read('../src/renderer/hooks/useWorkflowDocument.ts');
  assert.match(source, /const nodesRef = useRef\(nodes\)/);
  assert.match(source, /nodesRef\.current = nodes/);
  assert.match(source, /getInterfacePreferences\(\)\.preventNodeCollision/);
  assert.match(source, /resolveCollision\(/);
  assert.match(source, /const NEW_NODE_SIZE = \{ width: 224, height: 80 \}/);
  assert.match(source, /node\.measured\?\.width \?\? NEW_NODE_SIZE\.width/);
  assert.match(source, /node\.measured\?\.height \?\? NEW_NODE_SIZE\.height/);
});

test('InterfacePreferences panel exposes a labelled field wrapper and the five interface controls', () => {
  const source = read('../src/renderer/components/InterfacePreferences.tsx');
  assert.match(source, /<div data-testid="field">/);
  assert.match(source, /<label>Edge type<\/label>/);
  assert.match(source, /data-testid="interface-edge-type"/);
  for (const label of ['Default', 'Straight', 'Step', 'Smoothstep']) assert.ok(source.includes(`label: '${label}'`), `${label} option label`);
  for (const id of ['interface-animate-run-edges', 'interface-show-background', 'interface-show-minimap', 'interface-show-controls', 'interface-prevent-node-collision']) {
    assert.ok(source.includes(`'${id}'`), `${id} control`);
  }
  assert.match(source, /role="alert"/);
  assert.match(source, /setInterfacePreferences\(/);
});

test('connectionLineTypeFor maps each edge type to its ReactFlow connection line type', () => {
  assert.equal(connectionLineTypeFor('default'), 'default');
  assert.equal(connectionLineTypeFor('straight'), 'straight');
  assert.equal(connectionLineTypeFor('step'), 'step');
  assert.equal(connectionLineTypeFor('smoothstep'), 'smoothstep');
});
