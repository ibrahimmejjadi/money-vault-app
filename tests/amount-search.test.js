'use strict';
// Searching Transactions by amount (app.js amountQuery): ">500", "<100", ">=500", "<=100",
// "100-250". Ranges come back in centimes; anything else is a plain search (null).
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { amountQuery } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));   // Infinity becomes null here

test('more than, less than, with or without the limit itself', () => {
  assert.deepEqual(plain(amountQuery('>500')), { min: 50001, max: null });
  assert.deepEqual(plain(amountQuery('>=500')), { min: 50000, max: null });
  assert.equal(amountQuery('>500').max, Infinity);
  assert.deepEqual(plain(amountQuery('<100')), { min: 0, max: 9999 });
  assert.deepEqual(plain(amountQuery('<=100')), { min: 0, max: 10000 });
});

test('between two amounts, either order, centimes and commas', () => {
  assert.deepEqual(plain(amountQuery('100-250')), { min: 10000, max: 25000 });
  assert.deepEqual(plain(amountQuery(' 250 - 100 ')), { min: 10000, max: 25000 });
  assert.deepEqual(plain(amountQuery('99.50-100,25')), { min: 9950, max: 10025 });
  assert.deepEqual(plain(amountQuery('> 42,5')), { min: 4251, max: null });
});

test('anything else is a plain search', () => {
  for (const q of ['', 'Marjane', '500', '>', '>abc', '100-', '-100', '1.234-5', '>5.123', 'café 100-200', '10 - 20 - 30'])
    assert.equal(amountQuery(q), null, q);
});
