import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isVisibleOn } from '../src/main/window-bounds.ts';

const workArea = { x: 0, y: 0, width: 1920, height: 1080 };

test('isVisibleOn: rectangles overlapping a work area are visible', () => {
  assert.equal(isVisibleOn({ x: 100, y: 100, width: 800, height: 600 }, workArea), true);
  assert.equal(isVisibleOn({ x: 1900, y: 1000, width: 800, height: 600 }, workArea), true, 'partially off-screen still counts');
  assert.equal(isVisibleOn({ x: -400, y: -300, width: 800, height: 600 }, workArea), true);
});

test('isVisibleOn: rectangles entirely off a work area are not', () => {
  assert.equal(isVisibleOn({ x: 2000, y: 100, width: 800, height: 600 }, workArea), false, 'second monitor position');
  assert.equal(isVisibleOn({ x: 100, y: 1200, width: 800, height: 600 }, workArea), false);
  assert.equal(isVisibleOn({ x: 1920, y: 0, width: 800, height: 600 }, workArea), false, 'edge-touching is not overlap');
});