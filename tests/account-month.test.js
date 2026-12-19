'use strict';
// An account's month on the Accounts page (app.js accountMonth): money in and out of that account,
// transfers in and out of it, and how many movements.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { accountMonth } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));
const tx = (type, amount, date, accountId, toAccountId, extra = {}) => ({ type, amount, date, accountId, toAccountId, ...extra });
const txns = [
  tx('in', 900000, '2026-12-01', 'bank'),
  tx('out', 40000, '2026-12-03', 'bank'),
  tx('out', 5000, '2026-12-04', 'cash'),
  tx('transfer', 100000, '2026-12-05', 'bank', 'cash'),
  tx('out', 30000, '2026-11-30', 'bank'),                                   // last month
  tx('in', 950000, '2026-11-28', 'bank', null, { forMonth: '2026-12' })    // counts in December
];

test('the bank account: in, out, transfers out', () => {
  assert.deepEqual(plain(accountMonth(txns, 'bank', '2026-12')), { inc: 1850000, out: 40000, tin: 0, tout: 100000, n: 4 });
});

test('the cash account: out, transfers in', () => {
  assert.deepEqual(plain(accountMonth(txns, 'cash', '2026-12')), { inc: 0, out: 5000, tin: 100000, tout: 0, n: 2 });
});

test('another month, or an account with nothing', () => {
  assert.deepEqual(plain(accountMonth(txns, 'bank', '2026-11')), { inc: 0, out: 30000, tin: 0, tout: 0, n: 1 });
  assert.deepEqual(plain(accountMonth(txns, 'savings', '2026-12')), { inc: 0, out: 0, tin: 0, tout: 0, n: 0 });
});
