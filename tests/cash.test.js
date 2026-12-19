'use strict';
// breakdown and cashPlan (payfx.js): the exact Moroccan notes and coins for an amount in dirhams.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['payfx.js'], { three: true });
const { breakdown, cashPlan } = sb.hooks.payfx;
// Objects made inside the vm context have that context's Array/Object prototypes, which
// deepStrictEqual would treat as different; a JSON copy compares the values only.
const plain = x => JSON.parse(JSON.stringify(x));

const PIECES = [200, 100, 50, 20, 10, 5, 1, 0.5];
const NOTES = new Set([200, 100, 50, 20]);
const centsOf = bd => bd.parts.reduce((s, p) => s + Math.round(p.v * 100) * p.n, 0) + Math.round(bd.rest * 100);
const counts = bd => Object.fromEntries(bd.parts.map(p => [p.v, p.n]));

test('loading payfx.js does not touch storage', () => {
  assert.deepEqual(sb.storage.calls, []);
});

test('README example: 386.50 = 200 + 100 + 50 + 20 + 10 + 5 + 1 + 0.50', () => {
  assert.deepEqual(plain(breakdown(386.5)), {
    parts: [
      { v: 200, n: 1, coin: false }, { v: 100, n: 1, coin: false }, { v: 50, n: 1, coin: false }, { v: 20, n: 1, coin: false },
      { v: 10, n: 1, coin: true }, { v: 5, n: 1, coin: true }, { v: 1, n: 1, coin: true }, { v: 0.5, n: 1, coin: true }
    ],
    rest: 0
  });
});

test('large amounts count exactly: 3000 = 15 x 200', () => {
  assert.deepEqual(plain(breakdown(3000)), { parts: [{ v: 200, n: 15, coin: false }], rest: 0 });
  assert.deepEqual(counts(breakdown(650000)), { 200: 3250 });
  assert.deepEqual(counts(breakdown(1999.5)), { 200: 9, 100: 1, 50: 1, 20: 2, 5: 1, 1: 4, 0.5: 1 });
});

test('centimes under 0.50 are a leftover, not a coin', () => {
  assert.deepEqual(plain(breakdown(0.25)), { parts: [], rest: 0.25 });
  assert.deepEqual(plain(breakdown(0.49)), { parts: [], rest: 0.49 });
  assert.deepEqual(plain(breakdown(0.75)), { parts: [{ v: 0.5, n: 1, coin: true }], rest: 0.25 });
  assert.deepEqual(plain(breakdown(27.99)), {
    parts: [{ v: 20, n: 1, coin: false }, { v: 5, n: 1, coin: true }, { v: 1, n: 2, coin: true }, { v: 0.5, n: 1, coin: true }],
    rest: 0.49
  });
  assert.deepEqual(plain(breakdown(0)), { parts: [], rest: 0 });
});

test('notes are 200, 100, 50, 20; coins are 10, 5, 1, 0.50', () => {
  const bd = breakdown(388.5);
  for (const p of bd.parts) assert.equal(p.coin, !NOTES.has(p.v), `piece ${p.v}`);
  assert.deepEqual(plain(bd.parts).map(p => p.v), [200, 100, 50, 20, 10, 5, 1, 0.5]);
});

test('a negative amount gives the same pieces as the positive one', () => {
  assert.deepEqual(plain(breakdown(-386.5)), plain(breakdown(386.5)));
});

// The app calls breakdown(rec.amount / 100) with centimes stored as integers, so the floating
// point dirham value must always be turned back into the exact same centimes.
test('every amount from 0.00 to 2,000.00 adds up exactly and uses the fewest pieces', () => {
  // fewest pieces for every multiple of 0.50 up to 2000, by dynamic programming over 0.50 steps
  const units = PIECES.map(v => v * 2), MAXU = 4000;
  const best = new Array(MAXU + 1).fill(Infinity); best[0] = 0;
  for (let u = 1; u <= MAXU; u++) for (const d of units) if (d <= u && best[u - d] + 1 < best[u]) best[u] = best[u - d] + 1;
  for (let cents = 0; cents <= 200000; cents++) {
    const bd = breakdown(cents / 100);
    assert.equal(centsOf(bd), cents, `sum for ${cents / 100}`);
    const rest = Math.round(bd.rest * 100);
    assert.ok(rest >= 0 && rest < 50, `leftover for ${cents / 100} is ${bd.rest}`);
    assert.equal(rest, cents % 50, `leftover for ${cents / 100}`);
    const n = bd.parts.reduce((s, p) => s + p.n, 0);
    assert.equal(n, best[(cents - rest) / 50], `piece count for ${cents / 100}`);
  }
});

test('big amounts stay exact (up to 10 billion dirhams)', () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const samples = [1e12 - 1, 1e12, 99999999999, 123456789012, 65000000];
  for (let i = 0; i < 2000; i++) samples.push(Math.floor(rnd() * 1e12));
  for (const cents of samples) {
    const bd = breakdown(cents / 100);
    assert.equal(centsOf(bd), cents, `sum for ${cents} centimes`);
    assert.ok(bd.parts.every(p => Number.isInteger(p.n) && p.n > 0));
  }
});

test('cashPlan keeps the exact breakdown and draws every note when there are few', () => {
  const plan = cashPlan(386.5);
  assert.deepEqual(plain(plan.bd), plain(breakdown(386.5)));
  assert.deepEqual(plain(plan.noteItems).map(i => i.v), [200, 100, 50, 20]);
  assert.deepEqual(plain(plan.coinItems).map(i => i.v), [10, 5, 1, 0.5]);
});

test('cashPlan: a long run of 200s is capped at 10 notes on the tray, the count stays exact', () => {
  const plan = cashPlan(3000);
  assert.deepEqual(counts(plan.bd), { 200: 15 });
  assert.equal(plan.noteItems.length, 10);
  assert.ok(plan.noteItems.every(i => i.v === 200));
  assert.deepEqual(plain(plan.noteItems).map(i => i.k), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(plan.coinItems.length, 0);

  // other notes are always all shown; the 200s fill the rest of the 10 places
  const p2 = cashPlan(1990);   // 9 x 200 + 100 + 50 + 2 x 20
  assert.deepEqual(counts(p2.bd), { 200: 9, 100: 1, 50: 1, 20: 2 });
  assert.deepEqual(plain(p2.noteItems).map(i => i.v), [200, 200, 200, 200, 200, 200, 100, 50, 20, 20]);
});

test('cashPlan: every coin is drawn, and never more of a piece than the breakdown has', () => {
  for (const amount of [0, 0.25, 0.5, 9.5, 19.5, 38.5, 99.99, 386.5, 1999.5, 3000, 12345.5]) {
    const plan = cashPlan(amount);
    const drawn = {};
    for (const i of plan.noteItems.concat(plan.coinItems)) drawn[i.v] = (drawn[i.v] || 0) + 1;
    for (const p of plan.bd.parts) {
      if (p.coin || p.v !== 200) assert.equal(drawn[p.v], p.n, `${amount}: piece ${p.v}`);
      else assert.ok(drawn[p.v] <= p.n && drawn[p.v] >= 1, `${amount}: 200s drawn ${drawn[p.v]} of ${p.n}`);
    }
    assert.ok(plan.noteItems.length <= 10, `${amount}: ${plan.noteItems.length} notes on the tray`);
  }
});
