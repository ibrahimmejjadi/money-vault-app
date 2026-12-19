'use strict';
// New passwords (app.js passwordProblem): which ones are refused when a vault is created or its
// password is changed. Made-up passwords only.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { passwordProblem } = sb.hooks.app;

test('too short', () => {
  for (const pw of ['', 'abc', 'Ab3$xyz']) assert.match(passwordProblem(pw), /at least 8/);
});

test('numbers only, one key repeated, a run of keys', () => {
  assert.match(passwordProblem('12345678'), /Numbers only/);
  assert.match(passwordProblem('20261209'), /Numbers only/);
  assert.match(passwordProblem('aaaaaaaa'), /repeated/);
  assert.match(passwordProblem('abcdefgh'), /run of keys/);
  assert.match(passwordProblem('qwertyuiop'), /run of keys/);
  assert.match(passwordProblem('azertyuiop'), /run of keys/);
  assert.match(passwordProblem('hgfedcba'), /run of keys/);
});

test('the first passwords anyone tries, with digits, symbols or capitals around them', () => {
  for (const pw of ['password', 'Password123!', 'p@ssw0rd2026', 'MotDePasse1', 'iloveyou!!', 'Morocco2026', 'MoneyVault1', 'Bismillah123'])
    assert.match(passwordProblem(pw), /first passwords anyone tries/, pw);
});

test('very weak ones are refused, the rest pass', () => {
  assert.match(passwordProblem('kitchenx'), /Too easy/);          // 8 plain letters
  for (const pw of ['my cat eats 3 croissants', 'Tajine du vendredi soir', 'blue door 47 on the left', 'kitchen-table-42', 'Sunny Rabat mornings!'])
    assert.equal(passwordProblem(pw), '', pw);
});

test('a common word inside a longer sentence is fine', () => {
  assert.equal(passwordProblem('my money goes to the sea'), '');
  assert.equal(passwordProblem('password manager for 2 cats'), '');
});
