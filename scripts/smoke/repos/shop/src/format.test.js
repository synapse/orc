import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatEUR, formatLine } from './format.js';

test('formatEUR shows two decimals', () => {
  assert.equal(formatEUR(1999), '19.99 EUR');
});

test('formatLine joins qty, sku and price', () => {
  assert.equal(formatLine({ sku: 'A', qty: 2, priceCents: 500 }), '2 x A @ 5.00 EUR');
});
