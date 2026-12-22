'use strict';
// "Say it in one line" (quick.js): a sentence in English or French becomes form fields.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['words.js', 'quick.js']);
const Q = sb.run('QuickEntry');
const accounts = [{ id: 'bank', name: 'Bank account' }, { id: 'cash', name: 'Cash' }];
const categories = [
  { id: 'gro', name: 'Groceries', type: 'out' }, { id: 'res', name: 'Restaurants & cafés', type: 'out' },
  { id: 'tra', name: 'Transport & fuel', type: 'out' }, { id: 'ren', name: 'Rent & home', type: 'out' },
  { id: 'bil', name: 'Bills & phone', type: 'out' }, { id: 'hea', name: 'Health', type: 'out' },
  { id: 'sal', name: 'Salary', type: 'in' }, { id: 'gift', name: 'Gift', type: 'in' }
];
const read = s => JSON.parse(JSON.stringify(Q.read(s, { accounts, categories, today: '2026-12-20' })));
const pick = (r, keys) => Object.fromEntries(keys.map(k => [k, r[k]]));

test('money out, in English', () => {
  assert.deepEqual(read('I paid 300 dirham cash for my transport to this place'),
    { amount: 30000, type: 'out', accountId: 'cash', categoryId: 'tra', date: '2026-12-20', note: 'transport to this place' });
});

test('money out, in French, with accents, a comma and "yesterday"', () => {
  assert.deepEqual(pick(read("Hier j'ai payé 45,50 en espèces pour un café"), ['amount', 'type', 'accountId', 'categoryId', 'date', 'note']),
    { amount: 4550, type: 'out', accountId: 'cash', categoryId: 'res', date: '2026-12-19', note: 'café' });
});

test('money in', () => {
  assert.deepEqual(pick(read('received 9 500 salary on the bank'), ['amount', 'type', 'accountId', 'categoryId']),
    { amount: 950000, type: 'in', accountId: 'bank', categoryId: 'sal' });
  assert.equal(read("j'ai reçu 200 en cadeau").type, 'in');
});

test('a withdrawal and a transfer', () => {
  assert.deepEqual(pick(read('withdrew 500 from the ATM'), ['type', 'amount', 'accountId', 'toAccountId']),
    { type: 'transfer', amount: 50000, accountId: 'bank', toAccountId: 'cash' });
  assert.deepEqual(pick(read('transfer 200 from cash to bank'), ['type', 'accountId', 'toAccountId']),
    { type: 'transfer', accountId: 'cash', toAccountId: 'bank' });
});

test('an unclear or missing amount is left empty, never guessed', () => {
  for (const s of ['paid 1.500 for rent', 'paid for a taxi', 'paid 12.345 cash', 'paid 0 for bread'])
    assert.equal(read(s).amount, null, s);
  assert.equal(read('paid 1500.00 for rent').amount, 150000);
  assert.equal(read('paid 1 200,75 dh for rent').amount, 120075);
});

test('what is not said is left for the form to keep', () => {
  const r = read('50 something');
  assert.equal(r.accountId, undefined);
  assert.equal(r.categoryId, undefined);
  assert.equal(r.type, 'out');
  assert.equal(Q.read('   ', { accounts, categories, today: '2026-12-20' }), null);
});

test('one account only: a withdrawal is not a transfer', () => {
  const r = Q.read('withdrew 100', { accounts: [accounts[0]], categories, today: '2026-12-20' });
  assert.equal(r.type, 'out');
});

test('the English word "the" is not the French word for tea', () => {
  assert.equal(read('I paid 200 cash for the doctor').categoryId, 'hea');
  assert.notEqual(read('I paid the 45 cash for a thing').categoryId, 'res');
  assert.equal(read('payé 12 en espèces pour un thé').categoryId, 'res');
  assert.equal(read('paid 12 cash for tea').categoryId, 'res');
});

test('numbers said in words', () => {
  const amount = s => read(s).amount;
  assert.equal(amount('I took the bus with three hundred dirham cash'), 30000);
  assert.equal(amount('I bought cornflakes with thirty-eight dirham'), 3800);
  assert.equal(amount('received nine thousand five hundred salary'), 950000);
  assert.equal(amount('paid a hundred and twenty for shoes'), 12000);
  assert.equal(amount('paid 9 thousand 5 hundred for rent'), 950000);
  assert.equal(amount('paid five dirham for bread'), 500);
  assert.equal(amount('paid one thousand two hundred and five'), 120500);
});

test('number words that are not one clear amount are not guessed', () => {
  assert.equal(read('paid twelve fifty for lunch').amount, null);
  assert.equal(read('paid for one coffee').amount, null);
  assert.equal(read('paid 1.500 dirham for rent').amount, null);
  assert.equal(read('one coffee for 30 dirham').amount, 3000);
});

test('the number said with the currency wins over another number', () => {
  assert.equal(read('bus 28 for 300 dirham cash').amount, 30000);
  assert.equal(read('2 coffees 30 dh').amount, 3000);
});

test('two everyday sentences', () => {
  assert.deepEqual(pick(read('I took the bus with 300 dirham cash'), ['amount', 'type', 'accountId', 'categoryId']),
    { amount: 30000, type: 'out', accountId: 'cash', categoryId: 'tra' });
  assert.deepEqual(pick(read('I bought cornflakes with 38 dirham'), ['amount', 'type', 'categoryId']),
    { amount: 3800, type: 'out', categoryId: 'gro' });
});
