import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subtotalCents, taxCents, totalCents } from './cart.js';

test('subtotal sums every line', () => {
  assert.equal(subtotalCents([{ priceCents: 1000, qty: 2 }, { priceCents: 250, qty: 4 }]), 3000);
});

test('tax is 20% rounded to the cent', () => {
  assert.equal(taxCents(1999), 400);
});

test('total applies tax to the discounted subtotal', () => {
  assert.equal(totalCents([{ priceCents: 10000, qty: 1 }], 'SAVE5'), 11400);
});
