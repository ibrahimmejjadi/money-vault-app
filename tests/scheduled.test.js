'use strict';
// Scheduled money in / out (app.js): nextDate and dueScheduled. A scheduled entry becomes a normal
// transaction on its day; missed days are caught up, each with its own date.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { nextDate, dueScheduled } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));
const sch = (over = {}) => ({ id: 's1', type: 'in', amount: 2450000, accountId: 'bank', categoryId: 'salary', note: 'Salary', repeat: 'month', day: 28, next: '2026-11-28', ...over });

test('every month keeps its day, and the 31st falls back to the last day of short months', () => {
  const walk = (s, n) => { const out = []; for (let i = 0; i < n; i++) { s = { ...s, next: nextDate(s) }; out.push(s.next); } return out; };
  assert.deepEqual(plain(walk(sch({ day: 31, next: '2026-01-31' }), 5)), ['2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30']);
  assert.deepEqual(plain(walk(sch({ day: 29, next: '2027-12-29' }), 3)), ['2028-01-29', '2028-02-29', '2028-03-29']);
  assert.deepEqual(plain(walk(sch({ day: 15, next: '2026-12-15' }), 2)), ['2027-01-15', '2027-02-15']);
});

test('every week adds 7 days, every year keeps the date (29 Feb becomes 28 Feb)', () => {
  assert.equal(nextDate(sch({ repeat: 'week', next: '2026-12-29' })), '2027-01-05');
  assert.equal(nextDate(sch({ repeat: 'year', day: 3, next: '2026-11-03' })), '2027-11-03');
  assert.equal(nextDate(sch({ repeat: 'year', day: 29, next: '2028-02-29' })), '2029-02-28');
  assert.equal(nextDate(sch({ repeat: 'once' })), null);
});

test('nothing is added before its day', () => {
  const { added, keep } = dueScheduled([sch()], '2026-11-27');
  assert.equal(added.length, 0);
  assert.equal(keep[0].next, '2026-11-28');
});

test('on its day it becomes a normal transaction with the same details', () => {
  const { added, keep } = dueScheduled([sch()], '2026-11-28');
  assert.equal(added.length, 1);
  const t = plain(added[0]);
  assert.equal(t.date, '2026-11-28');
  assert.equal(t.type, 'in');
  assert.equal(t.amount, 2450000);
  assert.equal(t.accountId, 'bank');
  assert.equal(t.categoryId, 'salary');
  assert.equal(t.note, 'Salary');
  assert.equal(t.scheduled, 's1');
  assert.equal(keep[0].next, '2026-12-28');
});

test('an entry for only once is added on its day and then removed', () => {
  const { added, keep } = dueScheduled([sch({ repeat: 'once', type: 'out', amount: 75000, next: '2026-11-10' })], '2026-11-10');
  assert.equal(added.length, 1);
  assert.equal(added[0].type, 'out');
  assert.equal(keep.length, 0);
});

test('a vault not opened for months catches up, each entry on its own date', () => {
  const { added, keep } = dueScheduled([sch({ next: '2026-08-28' })], '2026-11-30');
  assert.deepEqual(plain(added.map(t => t.date)), ['2026-08-28', '2026-09-28', '2026-10-28', '2026-11-28']);
  assert.equal(keep[0].next, '2026-12-28');
});

test('the list passed in is not changed', () => {
  const list = [sch()];
  dueScheduled(list, '2027-01-01');
  assert.equal(list[0].next, '2026-11-28');
});
