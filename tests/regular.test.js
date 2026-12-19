'use strict';
// Money that comes back every month (app.js regularCandidates): the same note, once a month,
// three months in a row up to now, at about the same amount, and not scheduled yet.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { regularCandidates } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));
const TODAY = '2026-12-09';
let n = 0;
const tx = (type, amount, date, note, extra = {}) => ({ id: 't' + (++n), type, amount, date, note, categoryId: 'c', accountId: 'a', ...extra });

const base = [
  // a subscription: every month on the 5th, same price
  tx('out', 9900, '2026-09-05', 'Netflix'), tx('out', 9900, '2026-10-05', 'Netflix'), tx('out', 9900, '2026-11-05', 'Netflix'), tx('out', 9900, '2026-12-05', 'Netflix'),
  // a phone bill that moves a little (within 15 %)
  tx('out', 20000, '2026-10-12', 'Inwi'), tx('out', 21500, '2026-11-12', 'inwi '), tx('out', 19000, '2026-12-07', 'INWI'),
  // a salary
  tx('in', 900000, '2026-10-28', 'Salary'), tx('in', 900000, '2026-11-28', 'Salary'), tx('in', 950000, '2026-12-01', 'Salary'),
  // weekly shopping: many times a month, not "regular" here
  ...['2026-10-03', '2026-10-10', '2026-10-17', '2026-11-07', '2026-11-14', '2026-11-21', '2026-12-05'].map(d => tx('out', 40000 + d.length, d, 'Marjane')),
  // a gap: September, October, then December (not three months in a row)
  tx('out', 5000, '2026-09-20', 'Gym'), tx('out', 5000, '2026-10-20', 'Gym'), tx('out', 5000, '2026-12-02', 'Gym'),
  // stopped two months ago
  tx('out', 3000, '2026-08-01', 'Old app'), tx('out', 3000, '2026-09-01', 'Old app'), tx('out', 3000, '2026-10-01', 'Old app'),
  // the price jumps
  tx('out', 10000, '2026-10-08', 'Insurance'), tx('out', 10000, '2026-11-08', 'Insurance'), tx('out', 15000, '2026-12-08', 'Insurance'),
  // only twice
  tx('out', 7000, '2026-11-15', 'Spotify'), tx('out', 7000, '2026-12-15', 'Spotify'),
  // no note: never grouped
  tx('out', 1000, '2026-10-01', ''), tx('out', 1000, '2026-11-01', ''), tx('out', 1000, '2026-12-01', '')
];

test('finds what comes back every month, biggest first', () => {
  const r = plain(regularCandidates(base, [], [], TODAY));
  assert.deepEqual(r.map(c => c.key), ['in:salary', 'out:inwi', 'out:netflix']);
});

test('what it suggests: the last amount, the last account and category, the next date a month on', () => {
  const r = plain(regularCandidates(base, [], [], TODAY));
  const nf = r.find(c => c.key === 'out:netflix');
  assert.deepEqual([nf.type, nf.note, nf.amount, nf.day, nf.months, nf.last, nf.next], ['out', 'Netflix', 9900, 5, 4, '2026-12-05', '2027-01-05']);
  const inwi = r.find(c => c.key === 'out:inwi');
  assert.equal(inwi.note, 'INWI');     // written as last typed
  assert.equal(inwi.next, '2027-01-07');
});

test('already scheduled, or turned down, it is not suggested', () => {
  const r = plain(regularCandidates(base, [{ type: 'out', note: ' netflix', next: '2027-01-05' }], ['in:salary'], TODAY));
  assert.deepEqual(r.map(c => c.key), ['out:inwi']);
});

test('a scheduled money-in with the same note does not hide a money-out', () => {
  const r = plain(regularCandidates(base, [{ type: 'in', note: 'Netflix' }], [], TODAY));
  assert.ok(r.some(c => c.key === 'out:netflix'));
});

test('never more than five', () => {
  const many = [];
  for (let k = 0; k < 8; k++) for (const mk of ['2026-10', '2026-11', '2026-12']) many.push(tx('out', 1000 + k, `${mk}-0${k + 1}`, 'Sub ' + k));
  assert.equal(regularCandidates(many, [], [], TODAY).length, 5);
});

test('nothing before or after: an empty list, or only future-dated entries', () => {
  assert.deepEqual(plain(regularCandidates([], [], [], TODAY)), []);
  const future = ['2027-01-05', '2027-02-05', '2027-03-05'].map(d => tx('out', 100, d, 'Later'));
  assert.deepEqual(plain(regularCandidates(future, [], [], TODAY)), []);
});
