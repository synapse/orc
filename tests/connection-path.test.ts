import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getConnectionPath } from '../src/renderer/components/connection-path.ts';

function checkOrthogonal(path: string, start: number[], end: number[]) {
  assert.ok(!/[CZ]/i.test(path), 'paths must use straight legs and rounded corners');
  const commands = [...path.matchAll(/([MLQ])([^MLQ]+)/g)];
  let current = start;
  for (const [_, command, values] of commands) {
    const numbers = values.trim().split(/[ ,]+/).map(Number);
    assert.ok(numbers.every(Number.isFinite), path);
    const target = numbers.slice(-2);
    if (command === 'L') assert.ok(current[0] === target[0] || current[1] === target[1], 'straight legs must be horizontal or vertical');
    if (command === 'Q') {
      const control = numbers.slice(0, 2);
      assert.ok(current[0] === control[0] || current[1] === control[1]);
      assert.ok(target[0] === control[0] || target[1] === control[1]);
    }
    current = target;
  }
  assert.deepEqual(current, end);
}

test('forward connections use orthogonal legs with rounded corners', () => {
  const [path, labelX, labelY] = getConnectionPath({ sourceX: 200, sourceY: 100, targetX: 500, targetY: 250 });
  checkOrthogonal(path, [200, 100], [500, 250]);
  assert.match(path, /Q/);
  assert.ok(labelX > 200 && labelX < 500 && labelY >= 100 && labelY <= 250);
});

test('loops route above node bounds, including when endpoints move or share a node', () => {
  for (const [sourceX, targetX] of [[900, 200], [200, 900], [500, 300]]) {
    const [path, labelX, labelY] = getConnectionPath({ sourceX, sourceY: 350, targetX, targetY: 150, loop: true, top: 0 });
    checkOrthogonal(path, [sourceX, 350], [targetX, 150]);
    assert.match(path, /Q/);
    assert.ok(labelY < 0, 'loop labels sit on a clear horizontal lane above the nodes');
    assert.ok(labelX >= Math.min(sourceX, targetX) - 48 && labelX <= Math.max(sourceX, targetX) + 48);
  }
});

test('straight and visually backward forward-connections have finite paths', () => {
  for (const [sourceX, sourceY, targetX, targetY] of [[0, 0, 100, 0], [500, 100, 0, 100], [100, 100, 100, 100]]) {
    const [path, x, y] = getConnectionPath({ sourceX, sourceY, targetX, targetY, top: 0 });
    checkOrthogonal(path, [sourceX, sourceY], [targetX, targetY]);
    assert.ok(Number.isFinite(x) && Number.isFinite(y));
  }
});

test('backward connections follow the chosen edge type', () => {
  const input = { sourceX: 900, sourceY: 150, targetX: 700, targetY: 450 };
  const [bezier] = getConnectionPath(input, 'default');
  assert.match(bezier, /C/, 'default backward edge is a bezier curve');
  const [straight] = getConnectionPath(input, 'straight');
  assert.doesNotMatch(straight, /[CQ]/, 'straight backward edge is a single line');
  const [step] = getConnectionPath(input, 'step');
  const [smooth] = getConnectionPath(input, 'smoothstep');
  checkOrthogonal(step, [900, 150], [700, 450]);
  checkOrthogonal(smooth, [900, 150], [700, 450]);
});

test('getConnectionPath dispatches forward edges by edge type', () => {
  const input = { sourceX: 200, sourceY: 100, targetX: 500, targetY: 250 };
  const [bezier] = getConnectionPath(input, 'default');
  assert.match(bezier, /C/, 'default uses a bezier curve');
  const [straight] = getConnectionPath(input, 'straight');
  assert.doesNotMatch(straight, /[CQ]/, 'straight uses a single line');
  assert.match(straight, /^M 200,100L 500,250$/);
  const [step] = getConnectionPath(input, 'step');
  const [smooth] = getConnectionPath(input, 'smoothstep');
  checkOrthogonal(step, [200, 100], [500, 250]);
  checkOrthogonal(smooth, [200, 100], [500, 250]);
  assert.notEqual(step, smooth, 'zero-radius step differs from rounded smoothstep');
});

test('getConnectionPath keeps loops on the top-lane orthogonal path under every edge type', () => {
  for (const edgeType of ['default', 'straight', 'step', 'smoothstep'] as const) {
    const loop = getConnectionPath({ sourceX: 900, sourceY: 350, targetX: 200, targetY: 150, loop: true, top: 0 }, edgeType);
    checkOrthogonal(loop[0], [900, 350], [200, 150]);
    assert.ok(loop[2] < 0, `${edgeType} loop stays on the top lane`);
    const selfLoop = getConnectionPath({ sourceX: 500, sourceY: 350, targetX: 500, targetY: 350, loop: true, top: 0 }, edgeType);
    checkOrthogonal(selfLoop[0], [500, 350], [500, 350]);
  }
});
