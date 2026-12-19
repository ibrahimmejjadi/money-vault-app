'use strict';
// Month logic (app.js): monthTotals, prevMonthKey, shiftMonth and the "same day of last month"
// comparison (prevMonthToDay). "Today" is set with a fixed clock inside the sandbox.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { monthTotals, prevMonthKey, prevMonthToDay, shiftMonth, setState } = sb.hooks.app;
const plain = x => JSON.parse(JSON.stringify(x));

// The app works in the browser's local time. These zones cover no DST, Morocco's own shifts,
// a zone far ahead of UTC, one far behind, and one whose old DST switched at midnight.
const ZONES = ['UTC', 'Africa/Casablanca', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/Sao_Paulo', 'Europe/Paris'];
function inEachZone(fn) {
  const before = process.env.TZ;
  try {
    for (const tz of ZONES) { process.env.TZ = tz; fn(tz); }
  } finally {
    if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
  }
}

// A small made-up vault: one bank account, one cash account.
let n = 0;
const tx = (date, type, amount) => ({ id: 't' + ++n, date, type, amount, accountId: 'bank', toAccountId: type === 'transfer' ? 'cash' : undefined, categoryId: 'c', note: '' });
function fakeState(txns) {
  return {
    v: 1, currency: 'MAD', settings: {},
    accounts: [{ id: 'bank', name: 'Bank account', start: 100000 }, { id: 'cash', name: 'Cash', start: 5000 }],
    categories: [{ id: 'c', name: 'Other', type: 'both' }],
    txns
  };
}

test('monthTotals adds money in and out of one month, in centimes', () => {
  setState(fakeState([
    tx('2026-10-01', 'in', 950000),
    tx('2026-10-03', 'out', 24580),
    tx('2026-10-15', 'out', 12000),
    tx('2026-10-31', 'out', 2750),
    tx('2026-10-10', 'transfer', 100000),   // a transfer is neither in nor out
    tx('2026-09-30', 'out', 99999),        // other months are left out
    tx('2026-11-01', 'in', 88888)
  ]));
  assert.deepEqual(plain(monthTotals('2026-10')), { inc: 950000, out: 39330 });
  assert.deepEqual(plain(monthTotals('2026-09')), { inc: 0, out: 99999 });
  assert.deepEqual(plain(monthTotals('2026-11')), { inc: 88888, out: 0 });
  assert.deepEqual(plain(monthTotals('2026-08')), { inc: 0, out: 0 });
});

test('monthTotals with upTo counts up to and including that day', () => {
  setState(fakeState([
    tx('2026-10-01', 'out', 100),
    tx('2026-10-05', 'out', 200),
    tx('2026-10-06', 'out', 400),
    tx('2026-10-05', 'in', 1000)
  ]));
  assert.deepEqual(plain(monthTotals('2026-10', '2026-10-04')), { inc: 0, out: 100 });
  assert.deepEqual(plain(monthTotals('2026-10', '2026-10-05')), { inc: 1000, out: 300 });
  assert.deepEqual(plain(monthTotals('2026-10', '2026-10-31')), { inc: 1000, out: 700 });
  // a day that does not exist still works as an end point, because dates compare as text
  assert.deepEqual(plain(monthTotals('2026-10', '2026-10-32')), { inc: 1000, out: 700 });
});

test('monthTotals across the year boundary keeps December and January apart', () => {
  setState(fakeState([tx('2025-12-31', 'out', 500), tx('2026-01-01', 'out', 700), tx('2026-12-31', 'out', 900)]));
  assert.deepEqual(plain(monthTotals('2025-12')), { inc: 0, out: 500 });
  assert.deepEqual(plain(monthTotals('2026-01')), { inc: 0, out: 700 });
  assert.deepEqual(plain(monthTotals('2026-12')), { inc: 0, out: 900 });
});

test('monthTotals stays exact over many small amounts', () => {
  const txns = [];
  for (let d = 1; d <= 30; d++) for (let k = 0; k < 10; k++) txns.push(tx(`2026-11-${String(d).padStart(2, '0')}`, 'out', 1 + k * 7));
  setState(fakeState(txns));
  assert.equal(monthTotals('2026-11').out, 30 * (10 + 7 * 45));
});

test('shiftMonth steps across year boundaries and short months', () => {
  inEachZone(tz => {
    const cases = [
      ['2026-01', -1, '2025-12'], ['2025-12', 1, '2026-01'], ['2026-11', -12, '2025-11'], ['2026-11', 12, '2027-11'],
      ['2026-03', -1, '2026-02'], ['2024-03', -1, '2024-02'], ['2026-02', 1, '2026-03'], ['2024-02', 1, '2024-03'],
      ['2026-05', -1, '2026-04'], ['2026-07', -1, '2026-06'], ['2026-11', 0, '2026-11'], ['2026-02', -25, '2024-01'],
      ['2000-01', -1, '1999-12'], ['1999-12', 1, '2000-01']
    ];
    for (const [mk, k, want] of cases) assert.equal(shiftMonth(mk, k), want, `${tz}: shiftMonth(${mk}, ${k})`);
  });
});

test('shiftMonth one step at a time walks every month of 3 years with no skip or repeat', () => {
  inEachZone(tz => {
    let mk = '2027-12';
    for (let i = 0; i < 36; i++) {
      const prev = shiftMonth(mk, -1);
      const [y, m] = mk.split('-').map(Number);
      const want = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
      assert.equal(prev, want, `${tz}: back from ${mk}`);
      assert.equal(shiftMonth(prev, 1), mk, `${tz}: forward from ${prev}`);
      mk = prev;
    }
  });
});

test('prevMonthKey: last month, also on the 31st, in January and in leap years', () => {
  inEachZone(tz => {
    const cases = [
      [[2026, 11, 3], '2026-10'],
      [[2026, 1, 15], '2025-12'], [[2026, 1, 1, 0, 0], '2025-12'], [[2026, 1, 31, 23, 59], '2025-12'],
      [[2026, 3, 31], '2026-02'], [[2024, 3, 31], '2024-02'], [[2026, 3, 1, 0, 5], '2026-02'],
      [[2026, 5, 31], '2026-04'], [[2026, 7, 31, 23, 59], '2026-06'], [[2026, 10, 31], '2026-09'],
      [[2026, 12, 31], '2026-11'], [[2024, 2, 29], '2024-01'], [[2026, 2, 28], '2026-01']
    ];
    for (const [[y, m, d, h, min], want] of cases) {
      sb.setNow(y, m, d, h, min);
      assert.equal(prevMonthKey(), want, `${tz}: today ${y}-${m}-${d}`);
    }
  });
});

test('same day of last month: on the 5th, only the first 5 days of last month count', () => {
  setState(fakeState([
    tx('2026-10-01', 'out', 100), tx('2026-10-05', 'out', 200), tx('2026-10-06', 'out', 400), tx('2026-10-31', 'out', 800),
    tx('2026-10-05', 'in', 1000), tx('2026-10-20', 'in', 2000),
    tx('2026-11-01', 'out', 5000), tx('2026-09-05', 'out', 7000)
  ]));
  inEachZone(tz => {
    sb.setNow(2026, 11, 5);
    assert.deepEqual(plain(prevMonthToDay()), { inc: 1000, out: 300 }, tz);
    sb.setNow(2026, 11, 5, 0, 0);
    assert.deepEqual(plain(prevMonthToDay()), { inc: 1000, out: 300 }, `${tz} at midnight`);
    sb.setNow(2026, 11, 5, 23, 59);
    assert.deepEqual(plain(prevMonthToDay()), { inc: 1000, out: 300 }, `${tz} at 23:59`);
    sb.setNow(2026, 11, 1);
    assert.deepEqual(plain(prevMonthToDay()), { inc: 0, out: 100 }, `${tz} on the 1st`);
    sb.setNow(2026, 11, 30);
    assert.deepEqual(plain(prevMonthToDay()), { inc: 3000, out: 700 }, `${tz} on the 30th`);
  });
});

test('same day of last month: on 5 January, compare with 1 to 5 December of the year before', () => {
  setState(fakeState([tx('2025-12-01', 'out', 100), tx('2025-12-05', 'out', 200), tx('2025-12-06', 'out', 400), tx('2026-12-03', 'out', 9999)]));
  inEachZone(tz => {
    sb.setNow(2026, 1, 5);
    assert.deepEqual(plain(prevMonthToDay()), { inc: 0, out: 300 }, tz);
  });
});

test('same day of last month: on 31 March (and 29 to 31 March), all of February counts', () => {
  setState(fakeState([
    tx('2026-02-01', 'out', 100), tx('2026-02-28', 'out', 200), tx('2026-03-01', 'out', 400),
    tx('2024-02-28', 'out', 10), tx('2024-02-29', 'out', 20), tx('2024-03-01', 'out', 40)
  ]));
  inEachZone(tz => {
    for (const d of [28, 29, 30, 31]) {
      sb.setNow(2026, 3, d);
      assert.deepEqual(plain(prevMonthToDay()), { inc: 0, out: 300 }, `${tz}: 2026-03-${d}`);
    }
    sb.setNow(2026, 3, 27);
    assert.deepEqual(plain(prevMonthToDay()), { inc: 0, out: 100 }, `${tz}: 2026-03-27`);
    // leap year: 29 February counts from 29 March on, not on 28 March
    sb.setNow(2024, 3, 28);
    assert.deepEqual(plain(prevMonthToDay()), { inc: 0, out: 10 }, `${tz}: 2024-03-28`);
    for (const d of [29, 30, 31]) {
      sb.setNow(2024, 3, d);
      assert.deepEqual(plain(prevMonthToDay()), { inc: 0, out: 30 }, `${tz}: 2024-03-${d}`);
    }
  });
});

test('same day of last month: on 31 May, all of April (30 days) counts', () => {
  setState(fakeState([tx('2026-04-30', 'out', 100), tx('2026-05-01', 'out', 400)]));
  inEachZone(tz => {
    sb.setNow(2026, 5, 31);
    assert.deepEqual(plain(prevMonthToDay()), { inc: 0, out: 100 }, tz);
  });
});

test('none of the month functions touched storage', () => {
  assert.deepEqual(sb.storage.calls, []);
});
