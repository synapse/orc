import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeShipping, shippingCents } from './shipping.js';

test('small orders pay flat shipping', () => {
  assert.equal(shippingCents(2000), 499);
});

test('large orders ship free', () => {
  assert.equal(shippingCents(9000), 0);
});

test('express adds the surcharge', () => {
  assert.equal(shippingCents(2000, { express: true }), 1498);
  assert.equal(describeShipping(9000), 'free shipping');
});
