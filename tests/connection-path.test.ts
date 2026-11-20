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

test('a downward branch uses the gap between rows rather than overlapping its return loop', () => {
  const branch = getConnectionPath({ sourceX: 900, sourceY: 150, targetX: 700, targetY: 450, top: 0 });
  const loop = getConnectionPath({ sourceX: 900, sourceY: 450, targetX: 700, targetY: 150, loop: true, top: 0 });
  checkOrthogonal(branch[0], [900, 150], [700, 450]);
  assert.ok(branch[2] > 150 && branch[2] < 450);
  assert.ok(loop[2] < 0);
});
