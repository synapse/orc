import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addCustomer, recordOrder, tierOf } from './customers.js';

test('ten orders promote a customer to gold', () => {
  addCustomer('c1', 'Ada');
  for (let i = 0; i < 10; i += 1) recordOrder('c1');
  assert.equal(tierOf('c1'), 'gold');
});

test('unknown customers are standard', () => {
  assert.equal(tierOf('nobody'), 'standard');
});
