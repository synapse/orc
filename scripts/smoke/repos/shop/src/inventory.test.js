import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getStock, release, reserve, setStock } from './inventory.js';

test('reserve removes stock and release gives it back', () => {
  setStock('A', 5);
  assert.equal(reserve([{ sku: 'A', qty: 3 }]), true);
  assert.equal(getStock('A'), 2);
  release([{ sku: 'A', qty: 3 }]);
  assert.equal(getStock('A'), 5);
});

test('reserve refuses when stock is short', () => {
  setStock('B', 1);
  assert.equal(reserve([{ sku: 'B', qty: 2 }]), false);
  assert.equal(getStock('B'), 1);
});
