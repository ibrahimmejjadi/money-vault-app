'use strict';
// "Count it in the next month" (app.js): a salary paid on the 28th is next month's money. The
// month totals follow the month it counts in; the date and the balance stay real.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { monthTotals, dueScheduled, setState } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));
const state = txns => ({
  v: 1, currency: 'MAD', settings: {},
  accounts: [{ id: 'bank', name: 'Bank account', start: 0 }],
  categories: [{ id: 'c', name: 'Other', type: 'both' }],
  txns
});

test('a salary on 28 November marked for the next month counts in December, not November', () => {
  setState(state([
    { id: 'a', date: '2026-11-28', type: 'in', amount: 1200000, accountId: 'bank', categoryId: 'c', forMonth: '2026-12' },
    { id: 'b', date: '2026-11-10', type: 'out', amount: 5000, accountId: 'bank', categoryId: 'c' },
  ]));
  assert.deepEqual(plain(monthTotals('2026-11')), { inc: 0, out: 5000 });
  assert.deepEqual(plain(monthTotals('2026-12')), { inc: 1200000, out: 0 });
});

test('in "up to the same day" comparisons it counts from the 1st of the month it counts in', () => {
  setState(state([
    { id: 'a', date: '2026-11-28', type: 'in', amount: 1200000, accountId: 'bank', categoryId: 'c', forMonth: '2026-12' },
  ]));
  assert.deepEqual(plain(monthTotals('2026-12', '2026-12-01')), { inc: 1200000, out: 0 });
  assert.deepEqual(plain(monthTotals('2026-11', '2026-11-30')), { inc: 0, out: 0 });
});

test('December salary counts in January, across the year', () => {
  setState(state([
    { id: 'a', date: '2026-12-24', type: 'in', amount: 900000, accountId: 'bank', categoryId: 'c', forMonth: '2027-01' },
  ]));
  assert.deepEqual(plain(monthTotals('2026-12')), { inc: 0, out: 0 });
  assert.deepEqual(plain(monthTotals('2027-01')), { inc: 900000, out: 0 });
});

test('a scheduled entry marked for the next month makes transactions that count in the month after their date', () => {
  const s = { id: 's1', type: 'in', amount: 1200000, accountId: 'bank', categoryId: 'c', note: 'Salary', repeat: 'month', day: 28, next: '2026-11-28', nextMonth: true };
  const { added } = dueScheduled([s], '2027-01-05');
  assert.deepEqual(plain(added.map(t => [t.date, t.forMonth])), [['2026-11-28', '2026-12'], ['2026-12-28', '2027-01']]);
});

test('a scheduled entry without it keeps its own month (no forMonth at all)', () => {
  const s = { id: 's1', type: 'out', amount: 9900, accountId: 'bank', categoryId: 'c', note: 'Netflix', repeat: 'month', day: 5, next: '2026-11-05' };
  const { added } = dueScheduled([s], '2026-11-05');
  assert.equal(added.length, 1);
  assert.equal('forMonth' in added[0], false);
});
