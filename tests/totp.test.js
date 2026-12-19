'use strict';
// Two-step unlock codes (totp.js), checked against the official RFC 6238 test values.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['totp.js']);
const TOTP = sb.run('TOTP');
// the RFC's secret, the text "12345678901234567890", written in base32
const RFC = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('base32 both ways, and spaces or lower case do not matter', () => {
  assert.equal(TOTP.base32(new TextEncoder().encode('12345678901234567890')), RFC);
  assert.equal(Buffer.from(TOTP.unbase32('gezd gnbv gy3t qojq gezd gnbv gy3t qojq')).toString(), '12345678901234567890');
  assert.throws(() => TOTP.unbase32('not!valid'), /BAD_SECRET/);
});

test('the RFC 6238 values (last 6 digits)', async () => {
  for (const [seconds, expected] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130']])
    assert.equal(await TOTP.code(RFC, seconds * 1000), expected, String(seconds));
});

test('a code is accepted for its half minute and one either side, not further', async () => {
  const now = 1234567890000, c = await TOTP.code(RFC, now);
  assert.equal(await TOTP.verify(RFC, c, now), true);
  assert.equal(await TOTP.verify(RFC, c.slice(0, 3) + ' ' + c.slice(3), now), true);
  assert.equal(await TOTP.verify(RFC, c, now + 30000), true);
  assert.equal(await TOTP.verify(RFC, c, now - 30000), true);
  assert.equal(await TOTP.verify(RFC, c, now + 90000), false);
  for (const bad of ['', '12345', '1234567', 'abcdef', null]) assert.equal(await TOTP.verify(RFC, bad, now), false);
});

test('new secrets are long and different', () => {
  const a = TOTP.newSecret(), b = TOTP.newSecret();
  assert.match(a, /^[A-Z2-7]{32}$/);
  assert.notEqual(a, b);
});

test('recovery codes: found by their hash, however they are typed', async () => {
  const codes = TOTP.newRecoveryCodes();
  assert.equal(codes.length, 5);
  assert.equal(new Set(codes).size, 5);
  for (const c of codes) assert.match(c, /^[A-Z2-7]{5}-[A-Z2-7]{5}$/);
  const hashes = await Promise.all(codes.map(TOTP.hashCode));
  assert.equal(await TOTP.findRecovery(hashes, codes[3].toLowerCase().replace('-', ' ')), 3);
  assert.equal(await TOTP.findRecovery(hashes, 'AAAAA-AAAAA'), -1);
  assert.equal(await TOTP.findRecovery(hashes, ''), -1);
  assert.equal(await TOTP.findRecovery(undefined, codes[0]), -1);
});

test('the address for the authenticator app', () => {
  assert.equal(TOTP.uri(RFC), `otpauth://totp/Money%20Vault?secret=${RFC}&issuer=Money%20Vault`);
});
