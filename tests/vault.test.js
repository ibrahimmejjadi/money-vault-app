'use strict';
// Vault (crypto.js): AES-256-GCM with a PBKDF2-SHA256 key (600,000 rounds). Each key derivation
// takes a noticeable moment, so this file derives a key only 5 times in all.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['crypto.js']);
const Vault = sb.run('Vault');
const plain = x => JSON.parse(JSON.stringify(x));

const PASSWORD = 'my cat eats 3 croissants on sunday';
// Made-up data only.
const FAKE_VAULT = {
  v: 1, currency: 'MAD', settings: { autoLockMin: 10 },
  accounts: [{ id: 'a1', name: 'Bank account', start: 1245075, matched: null }, { id: 'a2', name: 'Cash', start: 38650, matched: null }],
  categories: [{ id: 'c1', name: 'Groceries', type: 'out', color: '#2fe6b0' }],
  txns: [{ id: 't1', type: 'out', amount: 24580, accountId: 'a1', categoryId: 'c1', date: '2026-10-05', note: 'Café مرحبا •' }]
};

// One key and one sealed package shared by the tests below.
let session, pkgStr;
test.before(async () => {
  session = await Vault.createSession(PASSWORD);   // derivation 1
  pkgStr = await Vault.seal(session, FAKE_VAULT);
});

// Changes one byte of a base64 field of the package and returns the new package text.
function flipByte(pkg, field, index) {
  const obj = JSON.parse(pkg);
  const bytes = Vault.fromB64(obj[field]);
  bytes[index] ^= 0x01;
  obj[field] = Vault.toB64(bytes);
  return JSON.stringify(obj);
}

async function rejectsWith(promise, code) {
  await assert.rejects(promise, err => { assert.equal(err.message, code); return true; });
}

test('the sealed package says what it is and never holds the data in clear', () => {
  const pkg = JSON.parse(pkgStr);
  assert.equal(pkg.app, 'money-vault');
  assert.equal(pkg.cipher, 'AES-256-GCM');
  assert.equal(pkg.kdf, 'PBKDF2-SHA256');
  assert.equal(pkg.iterations, 600000);
  assert.equal(Vault.fromB64(pkg.salt).length, 16);
  assert.equal(Vault.fromB64(pkg.iv).length, 12);
  assert.ok(!pkgStr.includes('Groceries') && !pkgStr.includes('24580') && !pkgStr.includes(PASSWORD));
  assert.ok(Vault.looksLikeVault(pkgStr));
});

test('every seal uses a fresh IV, even for the same data', async () => {
  const again = JSON.parse(await Vault.seal(session, FAKE_VAULT));
  const first = JSON.parse(pkgStr);
  assert.notEqual(again.iv, first.iv);
  assert.notEqual(again.data, first.data);
  assert.equal(again.salt, first.salt);   // same key, same salt
});

test('open with the right password gives back exactly the same data', async () => {
  const res = await Vault.open(PASSWORD, pkgStr);   // derivation 2
  assert.deepEqual(plain(res.data), FAKE_VAULT);
  assert.equal(res.session.iterations, 600000);
  // the session from open() can seal again, and that opens too (no new derivation needed)
  const resealed = await Vault.seal(res.session, res.data);
  assert.equal(JSON.parse(resealed).salt, JSON.parse(pkgStr).salt);
});

test('a wrong password fails', async () => {
  await rejectsWith(Vault.open(PASSWORD + '!', pkgStr), 'WRONG_PASSWORD');   // derivation 3
});

test('one changed byte in the encrypted data fails', async () => {
  await rejectsWith(Vault.open(PASSWORD, flipByte(pkgStr, 'data', 0)), 'WRONG_PASSWORD');   // derivation 4
});

test('one changed byte in the IV fails', async () => {
  await rejectsWith(Vault.open(PASSWORD, flipByte(pkgStr, 'iv', 5)), 'WRONG_PASSWORD');   // derivation 5
});

test('anything that is not a vault package is refused before any key is derived', async () => {
  for (const bad of ['', 'hello', '{}', '[]', 'null', JSON.stringify({ app: 'other', salt: 'a', iv: 'b', data: 'c' }), JSON.stringify({ app: 'money-vault', salt: 'a', iv: 'b' })]) {
    assert.equal(Vault.looksLikeVault(bad), false, bad);
    await rejectsWith(Vault.open(PASSWORD, bad), 'NOT_A_VAULT');
  }
});

test('base64 helpers round trip every byte value', () => {
  const all = new Uint8Array(256 * 3).map((_, i) => i % 256);
  assert.deepEqual([...Vault.fromB64(Vault.toB64(all))], [...all]);
  assert.equal(Vault.toB64(new Uint8Array(0)), '');
});

test('crypto.js touched no storage', () => {
  assert.deepEqual(sb.storage.calls, []);
});
