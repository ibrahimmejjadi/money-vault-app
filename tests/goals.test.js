'use strict';
// Savings goals (app.js goalState): where a goal stands, from what is saved, the target, an optional
// target month and today's date. Amounts in centimes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { goalState } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));

test('a quarter saved, no target month', () => {
  const g = plain(goalState(250000, 1000000, '', '2026-12-07'));
  assert.equal(g.pct, 25);
  assert.equal(g.left, 750000);
  assert.equal(g.done, false);
  assert.equal(g.perMonth, null);
  assert.equal(g.share, 0.25);
});

test('the percent never says 100 before the goal is really reached', () => {
  const g = plain(goalState(999999, 1000000, '', '2026-12-07'));
  assert.equal(g.pct, 99);
  assert.equal(g.done, false);
  assert.equal(g.left, 1);
});

test('reached exactly, and past the target', () => {
  assert.equal(goalState(1000000, 1000000, '', '2026-12-07').done, true);
  const over = plain(goalState(1250000, 1000000, '2027-06', '2026-12-07'));
  assert.equal(over.done, true);
  assert.equal(over.pct, 100);
  assert.equal(over.left, 0);
  assert.equal(over.share, 1);
  assert.equal(over.perMonth, null);   // nothing more to put aside
});

test('per month: the months left count this month and the target month', () => {
  // December 2026 to June 2027: Dec, Jan, Feb, Mar, Apr, May, Jun = 7 months
  const g = plain(goalState(300000, 1000000, '2027-06', '2026-12-07'));
  assert.equal(g.months, 7);
  assert.equal(g.perMonth, 100000);
  assert.equal(g.late, false);
});

test('per month is rounded up, so the plan really gets there', () => {
  const g = plain(goalState(0, 100000, '2027-02', '2026-12-31'));   // 3 months
  assert.equal(g.months, 3);
  assert.equal(g.perMonth, 33334);
  assert.ok(g.perMonth * g.months >= 100000);
});

test('target month is this month: everything left is due now', () => {
  const g = plain(goalState(40000, 100000, '2026-12', '2026-12-07'));
  assert.equal(g.months, 1);
  assert.equal(g.perMonth, 60000);
  assert.equal(g.late, false);
});

test('a target month already past is late, and still says what is left', () => {
  const g = plain(goalState(40000, 100000, '2026-10', '2026-12-07'));
  assert.equal(g.late, true);
  assert.equal(g.left, 60000);
  assert.equal(g.perMonth, 60000);
});

test('an account in the red counts as nothing saved, never as negative progress', () => {
  const g = plain(goalState(-50000, 100000, '', '2026-12-07'));
  assert.equal(g.have, 0);
  assert.equal(g.pct, 0);
  assert.equal(g.left, 100000);
  assert.equal(g.share, 0);
});
