'use strict';
// Money lent and borrowed (app.js debtState): where a debt stands, from its amount, the payments
// back so far, an optional due date and today's date. Amounts in centimes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { debtState } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));

test('nothing paid back yet', () => {
  const d = plain(debtState(100000, [], '', '2026-12-07'));
  assert.deepEqual(d, { back: 0, left: 100000, done: false, late: false, share: 0 });
});

test('payments in parts add up', () => {
  const d = plain(debtState(100000, [{ amount: 30000, date: '2026-12-01' }, { amount: 20000, date: '2026-12-05' }], '', '2026-12-07'));
  assert.equal(d.back, 50000);
  assert.equal(d.left, 50000);
  assert.equal(d.share, 0.5);
  assert.equal(d.done, false);
});

test('paid in full is settled, to the centime', () => {
  assert.equal(debtState(100000, [{ amount: 99999 }], '', '2026-12-07').done, false);
  assert.equal(debtState(100000, [{ amount: 99999 }], '', '2026-12-07').left, 1);
  const d = plain(debtState(100000, [{ amount: 99999 }, { amount: 1 }], '', '2026-12-07'));
  assert.equal(d.done, true);
  assert.equal(d.left, 0);
  assert.equal(d.share, 1);
});

test('more than the amount can never count as owed the other way', () => {
  const d = plain(debtState(100000, [{ amount: 150000 }], '', '2026-12-07'));
  assert.equal(d.back, 100000);
  assert.equal(d.left, 0);
  assert.equal(d.done, true);
});

test('late only after its due day, and only while something is left', () => {
  assert.equal(debtState(100000, [], '2026-12-07', '2026-12-07').late, false);   // due today: not late yet
  assert.equal(debtState(100000, [], '2026-12-06', '2026-12-07').late, true);
  assert.equal(debtState(100000, [], '2026-12-31', '2026-12-07').late, false);
  assert.equal(debtState(100000, [{ amount: 100000 }], '2026-11-01', '2026-12-07').late, false);   // settled is never late
  assert.equal(debtState(100000, [], '', '2026-12-07').late, false);   // no due date
});

test('a debt with no payments list yet is read as nothing paid', () => {
  const d = plain(debtState(50000, undefined, '', '2026-12-07'));
  assert.equal(d.back, 0);
  assert.equal(d.left, 50000);
});

test('many small payments stay exact', () => {
  const paid = Array.from({ length: 100 }, () => ({ amount: 333 }));
  const d = plain(debtState(100000, paid, '', '2026-12-07'));
  assert.equal(d.back, 33300);
  assert.equal(d.left, 66700);
});
