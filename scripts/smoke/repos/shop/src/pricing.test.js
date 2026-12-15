import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPromo, bulkDiscountCents, isKnownPromo, promoDiscountCents } from './pricing.js';

test('no bulk discount below the threshold', () => {
  assert.equal(bulkDiscountCents(9, 1000), 0);
});

test('bulk discount applies from exactly ten units', () => {
  assert.equal(bulkDiscountCents(10, 1000), 1000);
});

test('bulk discount applies above the threshold', () => {
  assert.equal(bulkDiscountCents(20, 500), 1000);
});

test('fixed promo never exceeds the amount', () => {
  assert.equal(promoDiscountCents(300, 'SAVE5'), 300);
});

test('percent promo halves the amount', () => {
  assert.equal(applyPromo(4000, 'HALF'), 2000);
});

test('unknown promo changes nothing', () => {
  assert.equal(applyPromo(4000, 'NOPE'), 4000);
  assert.equal(isKnownPromo('NOPE'), false);
});
