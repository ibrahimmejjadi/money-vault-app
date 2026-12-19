'use strict';
// Reached goals (app.js goalChanges): which goals have just been reached, to celebrate once, and
// which fell back under their target, so they can be celebrated again later.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { goalChanges } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));

test('just reached: done and never marked', () => {
  const r = plain(goalChanges([{ id: 'a', done: true }, { id: 'b', done: false }, { id: 'c', done: true, reachedAt: '2026-11-02' }]));
  assert.deepEqual(r, { reached: ['a'], lost: [] });
});

test('fell back under the target: the mark is taken off', () => {
  const r = plain(goalChanges([{ id: 'a', done: false, reachedAt: '2026-11-02' }, { id: 'b', done: false }]));
  assert.deepEqual(r, { reached: [], lost: ['a'] });
});

test('nothing to do', () => {
  assert.deepEqual(plain(goalChanges([])), { reached: [], lost: [] });
  assert.deepEqual(plain(goalChanges([{ id: 'a', done: true, reachedAt: '2026-12-01' }])), { reached: [], lost: [] });
});
