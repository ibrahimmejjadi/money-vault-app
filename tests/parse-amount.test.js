'use strict';
// parseAmount (app.js): turns what the user typed into an integer number of centimes, or NaN.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { parseAmount } = sb.hooks.app;

const reads = (input, cents) => assert.equal(parseAmount(input), cents, `parseAmount(${JSON.stringify(input)})`);
const refuses = input => assert.ok(Number.isNaN(parseAmount(input)), `parseAmount(${JSON.stringify(input)}) should be NaN, got ${parseAmount(input)}`);

test('loading app.js does not touch storage and does not boot', () => {
  assert.deepEqual(sb.storage.calls, []);
  assert.deepEqual(sb.document.listeners, ['DOMContentLoaded']);
});

test('the three README spellings of 12450.75 give the same centimes', () => {
  reads('12450.75', 1245075);
  reads('12 450.75', 1245075);
  reads('12,450.75', 1245075);
});

test('other spaces and a currency word are accepted', () => {
  reads('12 450.75', 1245075);   // no-break space
  reads('12 450.75', 1245075);   // narrow no-break space
  reads("12'450.75", 1245075);
  reads('  12450.75  ', 1245075);
  reads('12450.75 MAD', 1245075);
  reads('12450.75 dh', 1245075);
  reads('12450.75dhs', 1245075);
});

test('whole amounts, one decimal, two decimals', () => {
  reads('0', 0);
  reads('1', 100);
  reads('386', 38600);
  reads('386.5', 38650);
  reads('386.50', 38650);
  reads('386.05', 38605);
  reads('0.5', 50);
  reads('.5', 50);
  reads('0.01', 1);
  reads('1,234,567.89', 123456789);
  reads('1 234 567.89', 123456789);
});

test('a comma can be the centimes separator when 1 or 2 digits follow it', () => {
  reads('12,5', 1250);
  reads('12,50', 1250);
  reads('12 450,75', 1245075);
});

test('the result is an exact integer (no floating point drift)', () => {
  for (const [s, c] of [['0.10', 10], ['0.20', 20], ['0.30', 30], ['1.15', 115], ['4.35', 435], ['1234567.89', 123456789]]) {
    reads(s, c);
    assert.ok(Number.isInteger(parseAmount(s)));
  }
});

test('negative amounts keep their sign', () => {
  reads('-12.50', -1250);
  reads('-12,450.75', -1245075);
});

test('3 or more digits after the dot are refused when the dot cannot be a thousands separator', () => {
  refuses('12450.755');
  refuses('12450.7555');
  refuses('12.3456');
  refuses('1.2345');
  refuses('12,450.755');
});

test('at most 2 decimals: anything unclear is refused, never guessed', () => {
  refuses('');
  refuses('   ');
  refuses('abc');
  refuses('12a');
  refuses('1e5');
  refuses('12..5');
  refuses('1,2,3');           // groups that are not 3 digits
  refuses('12,34,567.00');    // Indian style grouping is not clean groups of 3
  refuses('1,234.567');       // a comma group and then 3 digits after a dot
  refuses('1.234,567');
  refuses('1,234.56.7');
  refuses('--5');
  refuses('5-');
  refuses('99999999999999999');   // beyond what can be counted exactly in centimes
});

test('a first group starting with 0 is not a thousands group, so it is refused', () => {
  refuses('0.125');           // was read as 125.00
  refuses('0,125');
  refuses('0.500');           // half a dirham typed with 3 decimals, was read as 500.00
  refuses('-0.500');
  refuses('012.345');
  refuses('0.125,50');
  reads('0.50', 50);          // the normal ways to type small amounts still work
  reads('0,5', 50);
  reads('0', 0);
  reads('1.500,25', 150025);
});

// KNOWN FAILURE, see the PR description. Marked todo so it is reported but does not fail the run.
//
// README.txt says 3 or more digits after the dot are refused, but when the part before the dot
//    has 1 to 3 digits the dot is read as a thousands separator. The code comment says this is on
//    purpose, so it may be a spec question rather than a code bug; it is listed so it gets decided.
for (const input of ['1.500', '12.345', '999.999', '1.234.567']) {
  test(`KNOWN FAILURE: ${JSON.stringify(input)} (3 digits after a dot) is refused`, { todo: `today parseAmount(${JSON.stringify(input)}) = ${parseAmount(input)}` }, () => refuses(input));
}
