'use strict';
// Vault (crypto.js): a vault saved with the old, weaker key stretching (310,000 rounds) still
// opens, is flagged for an upgrade, and a package claiming an absurd number of rounds is refused
// before any key is derived.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['crypto.js']);
const Vault = sb.run('Vault');
const PASSWORD = 'an old vault from november';
const DATA = { v: 1, txns: [{ id: 't1', amount: 1234, note: 'Made-up' }] };

test('an old 310,000-round vault opens and asks to be upgraded; a new one does not', async () => {
  const old = { key: null, salt: null, iterations: 310000 };
  // build an old package by hand: the same format, the old round count
  const salt = sb.run('crypto').getRandomValues(new Uint8Array(16));
  const subtle = sb.run('crypto').subtle;
  const base = await subtle.importKey('raw', new TextEncoder().encode(PASSWORD), 'PBKDF2', false, ['deriveKey']);
  old.key = await subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  old.salt = salt;
  const pkg = await Vault.seal(old, DATA);
  assert.equal(JSON.parse(pkg).iterations, 310000);
  const res = await Vault.open(PASSWORD, pkg);
  assert.deepEqual(JSON.parse(JSON.stringify(res.data)), DATA);
  assert.equal(Vault.needsUpgrade(res.session), true);
  const fresh = await Vault.createSession(PASSWORD);
  assert.equal(Vault.needsUpgrade(fresh), false);
  assert.equal(fresh.iterations, Vault.ITERATIONS);
  assert.ok(Vault.ITERATIONS >= 600000);
  // the upgraded package opens with the same password, at the new strength
  const again = await Vault.open(PASSWORD, await Vault.seal(fresh, DATA));
  assert.equal(again.session.iterations, Vault.ITERATIONS);
});

test('a package with a missing round count is read as the old figure', async () => {
  const pkg = JSON.parse(await Vault.seal(await Vault.createSession(PASSWORD), DATA));
  delete pkg.iterations;
  // the key was made with 600,000 rounds, so reading it as 310,000 gives a wrong key: it must fail cleanly
  await assert.rejects(Vault.open(PASSWORD, JSON.stringify(pkg)), /WRONG_PASSWORD/);
});

test('absurd round counts are refused before any key is derived', async () => {
  const pkg = JSON.parse(await Vault.seal(await Vault.createSession(PASSWORD), DATA));
  for (const n of [1, 1000, 99999, 1e9, 2.5, -600000, '600000']) {
    const bad = JSON.stringify({ ...pkg, iterations: n });
    const t0 = Date.now();
    await assert.rejects(Vault.open(PASSWORD, bad), /NOT_A_VAULT/, String(n));
    assert.ok(Date.now() - t0 < 50, 'refused at once for ' + n);
  }
});

test('a package just made reads back with its own session, and only with it', async () => {
  const s1 = await Vault.createSession(PASSWORD), s2 = await Vault.createSession(PASSWORD);
  const pkg = await Vault.seal(s1, DATA);
  assert.equal(await Vault.check(s1, pkg), true);
  assert.equal(await Vault.check(s1, pkg, JSON.stringify(DATA)), true);
  assert.equal(await Vault.check(s1, pkg, JSON.stringify({ ...DATA, v: 2 })), false);   // not that data
  assert.equal(await Vault.check(s2, pkg), false);                                    // another salt
  const bad = JSON.parse(pkg); bad.data = bad.data.slice(0, -8) + 'AAAAAAA=';
  assert.equal(await Vault.check(s1, JSON.stringify(bad)), false);                    // damaged
  assert.equal(await Vault.check(s1, 'not a vault'), false);
});
