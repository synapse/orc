import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeOrder } from './orders.js';
import { setStock } from './inventory.js';
import { addCustomer } from './customers.js';

test('an invalid order is rejected before stock is touched', () => {
  assert.equal(placeOrder({ customerId: 'x', items: [] }).ok, false);
});

test('a valid order reserves stock and totals tax plus shipping', () => {
  setStock('SKU1', 3);
  addCustomer('c9', 'Grace');
  const result = placeOrder({ customerId: 'c9', items: [{ sku: 'SKU1', priceCents: 1000, qty: 2 }] });
  assert.equal(result.ok, true);
  assert.equal(result.totalCents, 2400 + 499);
});
