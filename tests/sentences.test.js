'use strict';
// Everyday sentences, said in many ways, against the categories a new vault starts with.
// Each line: sentence | type | amount (- when it must stay empty) | category (+Name: a new one is offered)
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');
const Q = load(['words.js', 'quick.js']).run('QuickEntry');
const accounts = [{ id: 'Bank', name: 'Bank account' }, { id: 'Cash', name: 'Cash' }];
const categories = [
  ...['Salary', 'Freelance / side work', 'Gift', 'Refund', 'Other income'].map(n => ({ id: n, name: n, type: 'in' })),
  ...['Groceries', 'Restaurants & cafés', 'Transport & fuel', 'Rent & home', 'Bills & phone', 'Shopping', 'Health', 'Going out & fun', 'Subscriptions', 'Family & gifts', 'Other spending'].map(n => ({ id: n, name: n, type: 'out' })),
  { id: 'Untracked', name: 'Untracked (bank difference)', type: 'both' }
];
const LINES = `
I took the bus with 300 dirham cash | out | 300 | Transport & fuel
I paid 20 for transport | out | 20 | Transport & fuel
transport to work cost me 15 dirham | out | 15 | Transport & fuel
I spent 40 on a taxi to the airport | out | 40 | Transport & fuel
the train to Rabat was 120 dirham | out | 120 | Transport & fuel
filled the tank with 400 dirham of diesel | out | 400 | Transport & fuel
paid 35 for parking at the mall | out | 35 | Transport & fuel
I took an uber home for 60 | out | 60 | Transport & fuel
taxi home 25 dirham | out | 25 | Transport & fuel
changed the tires for 1800 dirham | out | 1800 | Transport & fuel
mechanic 650 cash | out | 650 | Transport & fuel
I paid 90 dirham for my laundry | out | 90 | +Laundry
dry cleaning for my suit 80 dirham | out | 80 | +Laundry
laundery 50 dirham | out | 50 | +Laundry
I bought cornflakes with 38 dirham | out | 38 | Groceries
bought vegetables and fruit for 120 dirham at the market | out | 120 | Groceries
200 dirham at the supermarket | out | 200 | Groceries
I went to Marjane and paid 540 with my card | out | 540 | Groceries
bought medicine at the supermarket for 45 | out | 45 | Health
paid the butcher 150 cash | out | 150 | Groceries
lunch with colleagues 85 dirham | out | 85 | Restaurants & cafés
I had a coffee for 15 dirham | out | 15 | Restaurants & cafés
we ate pizza for 130 dirham | out | 130 | Restaurants & cafés
paid 60 for lunch at work | out | 60 | Restaurants & cafés
I invited my wife to dinner for 400 dirham | out | 400 | Restaurants & cafés
paid the rent 3500 dirham | out | 3500 | Rent & home
bought a new sofa for 4000 dirham | out | 4000 | Rent & home
the plumber took 250 dirham | out | 250 | Rent & home
electricity bill 320 dirham | out | 320 | Bills & phone
gas bill 90 dirham | out | 90 | Bills & phone
gas for my car 300 dirham | out | 300 | Transport & fuel
recharged my phone with 50 dirham | out | 50 | Bills & phone
bought a new phone for 3000 dirham | out | 3000 | Shopping
a phone case for 70 dirham | out | 70 | Shopping
I bought shoes for my son for 250 dirham | out | 250 | Shopping
a book for my daughter 90 dirham | out | 90 | +Education
school fees for my three children 2500 dirham | out | 2500 | +Education
I paid 60 dirham for a haircut | out | 60 | +Personal care
I got a haircut for 50 dirham | out | 50 | +Personal care
hammam 40 dirham | out | 40 | +Personal care
doctor for my son 300 dirham | out | 300 | Health
paid 200 for the dentist | out | 200 | Health
farmacy 85 dirham | out | 85 | Health
cinema tickets 120 dirham | out | 120 | Going out & fun
gym membership 250 dirham | out | 250 | Going out & fun
netflix 65 dirham | out | 65 | Subscriptions
a gift for my mother 300 dirham | out | 300 | Family & gifts
I gave my mother 500 dirham | out | 500 | Family & gifts
I gave my mother 300 dirham for electricity | out | 300 | Bills & phone
I sent 1000 dirham to my brother | out | 1000 | Family & gifts
I transferred 700 dirham to my sister | out | 700 | Family & gifts
diapers 110 dirham | out | 110 | Family & gifts
I donated 100 dirham to the mosque | out | 100 | Family & gifts
hotel in Agadir 900 dirham | out | 900 | +Travel
cat food 75 dirham | out | 75 | +Pets
speeding ticket 300 dirham | out | 300 | +Taxes & fees
ATM fee 6 dirham | out | 6 | +Taxes & fees
I lent my friend 200 dirham | out | 200 | +Lending & debts
paid 45 dirham for a thingamajig | out | 45 | Other spending
45 dirham | out | 45 | Other spending
I received my salary 9500 dirham | in | 9500 | Salary
I got paid 7000 dirham | in | 7000 | Salary
got my salary 6500 | in | 6500 | Salary
my father gave me 500 dirham | in | 500 | Gift
my client paid me 3000 dirham | in | 3000 | Freelance / side work
I sold my old phone for 900 dirham | in | 900 | Other income
they refunded me 150 dirham for the shoes | in | 150 | Refund
I won 200 dirham | in | 200 | Other income
my friend paid me back 200 dirham | in | 200 | +Lending & debts
I got 300 dirham from my uncle | in | 300 | Gift
earned 450 dirham from a day of work | in | 450 | Freelance / side work
I withdrew 500 from the ATM | transfer | 500 |
I took out 200 dirham from the cash machine | transfer | 200 |
I deposited 1000 dirham in the bank | transfer | 1000 |
put 300 dirham cash in my bank account | transfer | 300 |
j'ai payé 80 dirhams pour un taxi | out | 80 | Transport & fuel
j'ai acheté du pain et du lait pour 25 dirhams | out | 25 | Groceries
j'ai payé le loyer 3000 dirhams | out | 3000 | Rent & home
coiffeur 50 dh | out | 50 | +Personal care
médicaments à la pharmacie 130 dh | out | 130 | Health
facture d'électricité 280 dh | out | 280 | Bills & phone
mon père m'a donné 400 dh | in | 400 | Gift
j'ai reçu mon salaire 8000 dh | in | 8000 | Salary
j'ai retiré 600 dh au guichet | transfer | 600 |
paid 2k dirham for rent | out | 2000 | Rent & home
paid 1.5k for a laptop | out | 1500 | Shopping
paid 3 dirham 50 for bread | out | 3.5 | Groceries
paid 1.500 dirham for rent | out | - | Rent & home
two coffees for 30 dirham | out | 30 | Restaurants & cafés
`.trim().split('\n').map(l => l.split('|').map(x => x.trim()));

for (const [sentence, type, amount, category] of LINES) {
  test(sentence, () => {
    const r = Q.read(sentence, { accounts, categories, today: '2026-12-22' });
    const got = `${r.type} | ${r.amount === null ? '-' : r.amount / 100} | ${r.categoryId || (r.newCategory ? '+' + r.newCategory : '')}`;
    assert.equal(got, `${type} | ${amount === '-' ? '-' : +amount} | ${category || ''}`);
  });
}

test('another currency is never put in the amount as it is', () => {
  const read = (s, currency) => JSON.parse(JSON.stringify(Q.read(s, { accounts, categories, currency, today: '2026-12-22' })));
  const said = (s, currency) => { const r = read(s, currency); return [r.amount, r.foreign && r.foreign.amount, r.foreign && r.foreign.currency]; };
  assert.deepEqual(said('I paid 900 euro for my laundry'), [null, 90000, 'EUR']);
  assert.deepEqual(said('nine hundred euros for my laundry'), [null, 90000, 'EUR']);
  assert.deepEqual(said('€12.50 for a sandwich'), [null, 1250, 'EUR']);
  assert.deepEqual(said('hotel $80'), [null, 8000, 'USD']);
  assert.deepEqual(said('20 pounds for a t-shirt'), [null, 2000, 'GBP']);
  assert.deepEqual(said('five dollars for a coffee'), [null, 500, 'USD']);
  assert.deepEqual(said('100 canadian dollars for a jacket'), [null, 10000, 'CAD']);
  assert.deepEqual(said('300 turkish lira for lunch'), [null, 30000, 'TRY']);
  assert.deepEqual(said('2 pounds of meat for 90 dirham'), [9000, undefined, undefined]);
  assert.deepEqual(said('900 euro for rent', 'EUR'), [90000, undefined, undefined]);
  assert.deepEqual(said('300 dirham for a hotel', 'EUR'), [null, 30000, 'MAD']);
  assert.equal(read('I paid 900 euro for my laundry').newCategory, 'Laundry');
  assert.equal(read('I paid 900 euro for my laundry').note, 'laundry');
});

test('what you did before comes first', () => {
  const past = [{ type: 'out', categoryId: 'Rent & home', note: 'laundry' }, { type: 'out', categoryId: 'Health', note: 'Zinoun visit' }, { type: 'out', categoryId: 'Health', note: 'zinoun' }];
  const cat = s => Q.read(s, { accounts, categories, past, today: '2026-12-22' }).categoryId;
  assert.equal(cat('paid 90 dirham for laundry'), 'Rent & home');
  assert.equal(cat('paid 90 dirham to Zinoun again'), 'Health');
});

test('the note is what it was for', () => {
  const note = s => Q.read(s, { accounts, categories, today: '2026-12-22' }).note;
  assert.equal(note('I bought corn flakes with 38 dirham'), 'corn flakes');
  assert.equal(note('I bought shoes for 250 dirham cash'), 'shoes');
  assert.equal(note('I paid 45 dirham for a coffee yesterday'), 'coffee');
});

test('no word is listed twice in a way that hides it', () => {
  const W = load(['words.js']).run('WORDS');
  for (const kind of [...W.out, ...W.in]) {
    assert.ok(kind.name && kind.to.length && kind.words.length, kind.name);
    for (const w of [...kind.words, ...(kind.weak || [])]) assert.equal(w, w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(), w);
  }
});
