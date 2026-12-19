'use strict';
// Notes used before (app.js suggestCategory, pastNotes): the same note picks the category it had
// last time, and the add form offers the notes you use most.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { suggestCategory, pastNotes } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));

const cats = [
  { id: 'food', name: 'Groceries', type: 'out' }, { id: 'home', name: 'Home', type: 'out' },
  { id: 'cafe', name: 'Cafés', type: 'out' }, { id: 'pay', name: 'Salary', type: 'in' }, { id: 'gift', name: 'Gifts', type: 'in' }
];
const tx = (type, note, categoryId, date, created = '') => ({ type, note, categoryId, date, created, amount: 100 });
const txns = [
  tx('out', 'Marjane', 'home', '2026-10-01'),
  tx('out', 'Marjane', 'food', '2026-11-20'),
  tx('out', '  marjane ', 'food', '2026-11-02'),
  tx('out', 'Café Paul', 'cafe', '2026-12-01'),
  tx('out', 'Café Paul', 'cafe', '2026-12-03'),
  tx('out', 'Café Paul', 'cafe', '2026-12-05'),
  tx('in', 'Marjane', 'gift', '2026-12-06'),          // money in with the same note: a different kind
  tx('out', 'Old shop', 'deleted-cat', '2026-12-07'),
  tx('out', 'Taxi', 'food', '2026-12-08', '2026-12-08T09:00:00Z'),
  tx('out', 'Taxi', 'home', '2026-12-08', '2026-12-08T18:00:00Z'),   // same day: the later one counts
  tx('transfer', 'ATM', null, '2026-12-08')
];

test('the most recent transaction with the same note gives the category', () => {
  assert.equal(suggestCategory(txns, cats, 'Marjane', 'out'), 'food');
  assert.equal(suggestCategory(txns, cats, 'Café Paul', 'out'), 'cafe');
  assert.equal(suggestCategory(txns, cats, 'Taxi', 'out'), 'home');
});

test('case and extra spaces do not matter', () => {
  assert.equal(suggestCategory(txns, cats, 'MARJANE', 'out'), 'food');
  assert.equal(suggestCategory(txns, cats, '  café   paul ', 'out'), 'cafe');
});

test('money in and money out are kept apart', () => {
  assert.equal(suggestCategory(txns, cats, 'Marjane', 'in'), 'gift');
});

test('no note, an unknown note, or a category that no longer exists gives nothing', () => {
  assert.equal(suggestCategory(txns, cats, '', 'out'), null);
  assert.equal(suggestCategory(txns, cats, '   ', 'out'), null);
  assert.equal(suggestCategory(txns, cats, 'Never seen', 'out'), null);
  assert.equal(suggestCategory(txns, cats, 'Old shop', 'out'), null);
  assert.equal(suggestCategory(txns, cats, 'Marj', 'out'), null);   // only the whole note counts
});

test('notes offered: most used first (the more recent on a tie), each once, written as last typed', () => {
  assert.deepEqual(plain(pastNotes(txns, 'out')), ['Café Paul', 'Marjane', 'Taxi', 'Old shop']);
  assert.deepEqual(plain(pastNotes(txns, 'in')), ['Marjane']);
  assert.deepEqual(plain(pastNotes(txns, 'out', 2)), ['Café Paul', 'Marjane']);
  assert.deepEqual(plain(pastNotes([], 'out')), []);
});
