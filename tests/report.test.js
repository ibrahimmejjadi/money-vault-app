'use strict';
// The monthly report (app.js monthReport): one month's figures worked out from the transactions,
// the categories, a month ("2026-11") and today's date. Amounts in centimes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { monthReport } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));

const cats = [
  { id: 'food', name: 'Groceries', type: 'out', color: '#4ade80', budget: 100000 },
  { id: 'fun', name: 'Fun', type: 'out', color: '#f472b6', budget: 20000 },
  { id: 'rent', name: 'Rent', type: 'out', color: '#818cf8' },
  { id: 'pay', name: 'Salary', type: 'in', color: '#2fe6b0' },
  { id: 'lend', name: 'Lending & debts', type: 'out', color: '#fbbf24' }
];
let n = 0;
const tx = (type, amount, date, categoryId, extra = {}) => ({ id: 't' + (++n), type, amount, date, categoryId, accountId: 'a', note: '', ...extra });
const txns = [
  // October
  tx('in', 800000, '2026-10-01', 'pay'),
  tx('out', 300000, '2026-10-02', 'rent'),
  tx('out', 40000, '2026-10-05', 'food'),
  tx('out', 60000, '2026-10-20', 'food'),
  tx('in', 900000, '2026-10-28', 'pay', { forMonth: '2026-11' }),   // paid in October, counts in November
  // November
  tx('out', 300000, '2026-11-02', 'rent', { note: 'November rent' }),
  tx('out', 50000, '2026-11-03', 'food'),
  tx('out', 70000, '2026-11-03', 'food', { note: 'Big shop' }),
  tx('out', 30000, '2026-11-10', 'fun'),
  tx('out', 10000, '2026-11-12', 'gone'),                            // its category was deleted
  tx('out', 50000, '2026-11-15', 'lend', { note: 'Lent to Yassine' }),
  tx('transfer', 999999, '2026-11-16', null, { toAccountId: 'b' }),  // never earned nor spent
  // December (in progress)
  tx('out', 20000, '2026-12-03', 'food'),
  tx('out', 5000, '2026-12-06', 'fun')
];

test('a finished month: totals, what was kept, and the month before in full', () => {
  const r = plain(monthReport(txns, cats, '2026-11', '2026-12-08'));
  assert.equal(r.cur, false);
  assert.equal(r.days, 30);
  assert.equal(r.inc, 900000);            // the salary paid on 28 Oct counts here
  assert.equal(r.out, 510000);
  assert.equal(r.net, 390000);
  assert.equal(r.count, 7);               // the transfer is not counted
  assert.deepEqual(r.prev, { inc: 800000, out: 400000, net: 400000 });
  assert.deepEqual(r.change, { inc: 13, out: 28 });   // 900 vs 800, 5100 vs 4000
  assert.equal(r.avgDay, 17000);
});

test('money marked "count it in next month" leaves its own month', () => {
  const r = monthReport(txns, cats, '2026-10', '2026-12-08');
  assert.equal(r.inc, 800000);
  assert.equal(r.out, 400000);
});

test('categories, biggest first, with their share and the change against the month before', () => {
  const r = plain(monthReport(txns, cats, '2026-11', '2026-12-08'));
  assert.deepEqual(r.cats.map(c => [c.name, c.amount, c.prev, c.change]), [
    ['Rent', 300000, 300000, 0],
    ['Groceries', 120000, 100000, 20],
    ['Lending & debts', 50000, 0, null],   // nothing the month before: no percentage
    ['Fun', 30000, 0, null],
    ['No category', 10000, 0, null]        // a deleted category still shows, under a plain name
  ]);
  assert.equal(Math.round(r.cats.reduce((s, c) => s + c.share, 0) * 1000), 1000);
  assert.deepEqual(r.incCats.map(c => [c.name, c.amount]), [['Salary', 900000]]);
});

test('the biggest expenses, the heaviest day and the days without spending', () => {
  const r = plain(monthReport(txns, cats, '2026-11', '2026-12-08'));
  assert.deepEqual(r.biggest.map(t => [t.amount, t.note, t.cat]), [
    [300000, 'November rent', 'Rent'], [70000, 'Big shop', 'Groceries'], [50000, '', 'Groceries'], [50000, 'Lent to Yassine', 'Lending & debts'], [30000, '', 'Fun']
  ]);
  assert.deepEqual(r.topDay, { date: '2026-11-02', amount: 300000 });
  assert.equal(r.quietDays, 25);          // spending on the 2nd, 3rd, 10th, 12th and 15th
});

test('budgets against the limits set today: kept or over', () => {
  const r = plain(monthReport(txns, cats, '2026-11', '2026-12-08'));
  assert.deepEqual(r.budgets.map(b => [b.name, b.spent, b.budget, b.over]), [
    ['Fun', 30000, 20000, true],
    ['Groceries', 120000, 100000, true]
  ]);
  assert.equal(r.budgets[0].share, 1);    // a bar never goes past full
  const dec = monthReport(txns, cats, '2026-12', '2026-12-08');
  assert.deepEqual(plain(dec.budgets.map(b => [b.name, b.over])), [['Fun', false], ['Groceries', false]]);
});

test('lending is counted, and reported apart so it can be told from spending', () => {
  const r = monthReport(txns, cats, '2026-11', '2026-12-08');
  assert.deepEqual(plain(r.lend), { inc: 0, out: 50000 });
});

test('the month in progress is compared with last month up to the same day', () => {
  const r = plain(monthReport(txns, cats, '2026-12', '2026-12-08'));
  assert.equal(r.cur, true);
  assert.equal(r.days, 8);
  assert.equal(r.out, 25000);
  assert.equal(r.avgDay, 3125);
  assert.equal(r.quietDays, 6);
  // November up to the 8th: rent on the 2nd and both shops on the 3rd; the salary counts from the 1st
  assert.deepEqual(r.prev, { inc: 900000, out: 420000, net: 480000 });
  assert.equal(r.change.out, -94);
});

test('an empty month, and a first month with nothing before it', () => {
  const none = plain(monthReport(txns, cats, '2026-08', '2026-12-08'));
  assert.equal(none.count, 0);
  assert.equal(none.inc + none.out, 0);
  assert.equal(none.topDay, null);
  assert.equal(none.quietDays, 31);
  assert.deepEqual(none.cats, []);
  const first = monthReport(txns, cats, '2026-10', '2026-12-08');
  assert.deepEqual(plain(first.change), { inc: null, out: null });
});

test('the lists passed in are not changed', () => {
  const before = JSON.stringify(txns), c0 = JSON.stringify(cats);
  monthReport(txns, cats, '2026-11', '2026-12-08');
  assert.equal(JSON.stringify(txns), before);
  assert.equal(JSON.stringify(cats), c0);
});
