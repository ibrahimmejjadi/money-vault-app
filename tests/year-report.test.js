'use strict';
// The year report (app.js yearReport): a year's figures from the transactions, the categories, a
// year ("2026") and today's date. Amounts in centimes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { yearReport } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));

const cats = [
  { id: 'food', name: 'Groceries', type: 'out', color: '#4ade80' },
  { id: 'rent', name: 'Rent', type: 'out', color: '#818cf8' },
  { id: 'pay', name: 'Salary', type: 'in', color: '#2fe6b0' },
  { id: 'lend', name: 'Lending & debts', type: 'out', color: '#fbbf24' }
];
let n = 0;
const tx = (type, amount, date, categoryId, extra = {}) => ({ id: 't' + (++n), type, amount, date, categoryId, note: '', ...extra });
const txns = [
  // 2025
  tx('in', 500000, '2025-03-01', 'pay'),
  tx('out', 200000, '2025-03-05', 'rent'),
  tx('out', 100000, '2025-12-20', 'food'),                         // after 8 Dec: not in "to the same day"
  tx('in', 800000, '2025-12-28', 'pay', { forMonth: '2026-01' }),  // counts in January 2026
  // 2026
  tx('out', 300000, '2026-01-03', 'rent'),
  tx('out', 50000, '2026-01-10', 'food'),
  tx('in', 800000, '2026-02-01', 'pay'),
  tx('out', 300000, '2026-02-03', 'rent'),
  tx('out', 400000, '2026-05-15', 'food'),
  tx('out', 20000, '2026-05-16', 'lend'),
  tx('transfer', 999999, '2026-06-01', null),
  tx('out', 10000, '2026-12-04', 'food')
];

test('a running year: totals, the year before to the same day, months', () => {
  const r = plain(yearReport(txns, cats, '2026', '2026-12-08'));
  assert.equal(r.cur, true);
  assert.equal(r.inc, 1600000);          // the December 2025 salary counts in January 2026
  assert.equal(r.out, 1080000);
  assert.equal(r.net, 520000);
  assert.equal(r.count, 8);              // the transfer is not counted
  assert.deepEqual(r.prev, { inc: 500000, out: 200000, net: 300000 });   // 2025 up to 8 Dec
  assert.equal(r.months.length, 12);
  assert.deepEqual(r.months.map(x => x.net), [450000, 500000, 0, 0, -420000, 0, 0, 0, 0, 0, 0, -10000]);
});

test('averages count only the months with something in them', () => {
  const r = plain(yearReport(txns, cats, '2026', '2026-12-08'));
  assert.equal(r.monthsCounted, 4);      // January, February, May, December
  assert.equal(r.avgOut, 270000);
  assert.equal(r.best, '2026-02');       // most kept
  assert.equal(r.dearest, '2026-05');    // most spent
  assert.equal(r.maxFlow, 800000);
});

test('categories of the year, biggest first; lending reported apart', () => {
  const r = plain(yearReport(txns, cats, '2026', '2026-12-08'));
  assert.deepEqual(r.cats.map(c => [c.name, c.amount]), [['Rent', 600000], ['Groceries', 460000], ['Lending & debts', 20000]]);
  assert.deepEqual(r.lend, { inc: 0, out: 20000 });
});

test('a finished year compares with all of the year before', () => {
  const r = plain(yearReport(txns, cats, '2025', '2026-12-08'));
  assert.equal(r.cur, false);
  assert.equal(r.inc, 500000);           // the 28 Dec salary moved to 2026
  assert.equal(r.out, 300000);
  assert.deepEqual(r.change, { inc: null, out: null });   // nothing in 2024
});

test('an empty year', () => {
  const r = plain(yearReport(txns, cats, '2023', '2026-12-08'));
  assert.equal(r.count, 0);
  assert.equal(r.best, null);
  assert.equal(r.avgOut, 0);
  assert.deepEqual(r.cats, []);
});
