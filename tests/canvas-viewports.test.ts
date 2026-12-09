import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvasViewportMemory } from '../src/renderer/utils/canvas-viewports.ts';

const vp = (x: number, y: number, zoom: number) => ({ x, y, zoom });

test('a remembered viewport is returned for its workflow', () => {
  const memory = createCanvasViewportMemory();
  memory.remember('a', vp(120, 80, 1.5));
  assert.deepEqual(memory.get('a'), { x: 120, y: 80, zoom: 1.5 });
});

test('an unvisited workflow reads as absent, so it fits fresh', () => {
  const memory = createCanvasViewportMemory();
  memory.remember('a', vp(10, 10, 1));
  assert.equal(memory.get('b'), undefined);
});

test('remembering workflows does not cross-write between them', () => {
  const memory = createCanvasViewportMemory();
  memory.remember('a', vp(100, 100, 1));
  memory.remember('b', vp(-400, 200, 0.7));
  memory.remember('a', vp(150, 100, 1.2));
  assert.deepEqual(memory.get('a'), { x: 150, y: 100, zoom: 1.2 });
  assert.deepEqual(memory.get('b'), { x: -400, y: 200, zoom: 0.7 });
});

test('remembering again replaces the viewport, it does not stack', () => {
  const memory = createCanvasViewportMemory();
  memory.remember('a', vp(0, 0, 1));
  memory.remember('a', vp(1, 2, 3));
  assert.deepEqual(memory.get('a'), { x: 1, y: 2, zoom: 3 });
});

test('the stored viewport is a copy, so later caller edits do not reach the memory', () => {
  const memory = createCanvasViewportMemory();
  const viewport = vp(5, 5, 2);
  memory.remember('a', viewport);
  viewport.x = 999;
  assert.deepEqual(memory.get('a'), { x: 5, y: 5, zoom: 2 });
});

test('the viewport stored is never shared by reference across ids', () => {
  const memory = createCanvasViewportMemory();
  memory.remember('a', vp(1, 2, 3));
  memory.remember('b', vp(1, 2, 3));
  const first = memory.get('a');
  const second = memory.get('b');
  assert.notEqual(first, second);
});

test('the viewport returned is a copy, so caller edits do not reach the memory', () => {
  const memory = createCanvasViewportMemory();
  memory.remember('a', vp(5, 5, 2));
  const returned = memory.get('a');
  assert.ok(returned);
  returned.x = 999;
  assert.deepEqual(memory.get('a'), { x: 5, y: 5, zoom: 2 });
});

test('each call returns a distinct viewport object', () => {
  const memory = createCanvasViewportMemory();
  memory.remember('a', vp(1, 2, 3));
  assert.notEqual(memory.get('a'), memory.get('a'));
});
