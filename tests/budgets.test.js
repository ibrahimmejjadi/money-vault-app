'use strict';
// Budgets (app.js budgetState): where a category's monthly limit stands, from what was spent, what
// is still planned this month, and the limit. All in centimes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { budgetState } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));

test('under 75 % is ok, with what is left', () => {
  const b = plain(budgetState(50000, 0, 200000));
  assert.equal(b.state, 'ok');
  assert.equal(b.pct, 25);
  assert.equal(b.left, 150000);
  assert.equal(b.spentShare, 0.25);
  assert.equal(b.plannedShare, 0);
});

test('from 75 % it is near the limit', () => {
  assert.equal(budgetState(150000, 0, 200000).state, 'near');
  // judged on the rounded figure it shows: 74.5 % reads "75 %", so it is near; 74.45 % reads "74 %"
  assert.equal(budgetState(149000, 0, 200000).state, 'near');
  assert.equal(budgetState(148900, 0, 200000).state, 'ok');
});

test('exactly at the limit is near, one centime more is over', () => {
  assert.equal(budgetState(200000, 0, 200000).state, 'near');
  assert.equal(budgetState(200000, 0, 200000).left, 0);
  const over = plain(budgetState(200001, 0, 200000));
  assert.equal(over.state, 'over');
  assert.equal(over.left, -1);
});

test('planned bills count toward the limit, and show as their own share', () => {
  const b = plain(budgetState(100000, 60000, 200000));
  assert.equal(b.used, 160000);
  assert.equal(b.pct, 80);
  assert.equal(b.state, 'near');
  assert.equal(b.left, 40000);
  assert.equal(b.spentShare, 0.5);
  assert.ok(Math.abs(b.plannedShare - 0.3) < 1e-9);
});

test('planned bills can push a budget over before the money is spent', () => {
  const b = plain(budgetState(150000, 80000, 200000));
  assert.equal(b.state, 'over');
  assert.equal(b.left, -30000);
  assert.ok(b.spentShare + b.plannedShare <= 1 + 1e-9);   // the bar never runs past its end
});

test('way over: the bar stays full, the percent keeps the real figure', () => {
  const b = plain(budgetState(900000, 0, 200000));
  assert.equal(b.spentShare, 1);
  assert.equal(b.plannedShare, 0);
  assert.equal(b.pct, 450);
});

test('no limit gives nothing to divide by', () => {
  const b = plain(budgetState(5000, 0, 0));
  assert.equal(b.pct, 0);
  assert.equal(b.spentShare, 0);
});
