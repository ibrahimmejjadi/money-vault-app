'use strict';
// Where this month's spending is heading (app.js monthPace). Amounts in centimes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { monthPace } = sb.hooks.app;

test('spending by hand goes on at the same daily rate', () => {
  // 1,000 spent in 10 days of a 30-day month: 100 a day, 20 days left
  assert.equal(monthPace(100000, 0, 10, 30, 0), 300000);
});

test('scheduled money is counted once, not spread over the days left', () => {
  // 1,000 spent, 600 of it the rent (scheduled): 400 by hand in 10 days = 40 a day
  assert.equal(monthPace(100000, 60000, 10, 30, 0), 100000 + 80000);
  // and a phone bill still to come this month is added as it is
  assert.equal(monthPace(100000, 60000, 10, 30, 20000), 100000 + 80000 + 20000);
});

test('too early, finished, or nothing spent: no figure', () => {
  assert.equal(monthPace(100000, 0, 2, 30, 0), null);
  assert.equal(monthPace(100000, 0, 31, 31, 0), null);
  assert.equal(monthPace(0, 0, 10, 30, 50000), null);
});
