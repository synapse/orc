import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateOrder } from './validate.js';

test('a good order has no problems', () => {
  assert.deepEqual(validateOrder({ customerId: 'c1', items: [{ sku: 'A', priceCents: 100, qty: 1 }] }), []);
});

test('an empty order is rejected', () => {
  assert.deepEqual(validateOrder({ customerId: 'c1', items: [] }), ['an order needs at least one item']);
});
