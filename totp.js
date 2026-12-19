// Time-based one-time codes (RFC 6238: HMAC-SHA1, 30 seconds, 6 digits), the kind that
// authenticator apps show. Used for the optional two-step unlock.
//
// What it is: a second screen lock. The secret lives inside the encrypted vault, so the code is
// asked for AFTER the password has decrypted it. It stops someone who knows your password and
// uses the app; it does not add protection to a backup file against someone who can change code.
const TOTP = (() => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const STEP = 30;

  function base32(bytes) {
    let bits = 0, value = 0, out = '';
    for (const b of bytes) {
      value = (value << 8) | b;
      bits += 8;
      while (bits >= 5) { out += A[(value >>> (bits - 5)) & 31]; bits -= 5; }
    }
    if (bits) out += A[(value << (5 - bits)) & 31];
    return out;
  }
  function unbase32(text) {
    let bits = 0, value = 0;
    const out = [];
    for (const c of String(text).toUpperCase().replace(/[\s=-]/g, '')) {
      const i = A.indexOf(c);
      if (i < 0) throw new Error('BAD_SECRET');
      value = ((value << 5) | i) & 0xffffff;
      bits += 5;
      if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
    }
    return new Uint8Array(out);
  }

  const newSecret = () => base32(crypto.getRandomValues(new Uint8Array(20)));

  async function code(secret, ms = Date.now()) {
    let counter = Math.floor(ms / 1000 / STEP);
    const msg = new Uint8Array(8);
    for (let i = 7; i >= 0; i--) { msg[i] = counter % 256; counter = Math.floor(counter / 256); }
    const key = await crypto.subtle.importKey('raw', unbase32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
    const o = h[h.length - 1] & 15;
    const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
    return String(n % 1000000).padStart(6, '0');
  }

  // the code of this half minute, the one before or the one after (phone clocks drift a little)
  async function verify(secret, input, ms = Date.now()) {
    const typed = String(input || '').replace(/\s/g, '');
    if (!/^\d{6}$/.test(typed)) return false;
    for (const d of [0, -1, 1]) if (await code(secret, ms + d * STEP * 1000) === typed) return true;
    return false;
  }

  // Recovery codes, for a lost phone: each works once. Only their hashes are kept.
  const clean = c => String(c || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  const newRecoveryCodes = (n = 5) => Array.from({ length: n }, () => {
    const s = base32(crypto.getRandomValues(new Uint8Array(7))).slice(0, 10);
    return s.slice(0, 5) + '-' + s.slice(5);
  });
  async function hashCode(c) {
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(clean(c)));
    return Array.from(new Uint8Array(d), b => b.toString(16).padStart(2, '0')).join('');
  }
  // the position of a matching recovery code in the list of hashes, or -1
  async function findRecovery(hashes, input) {
    if (clean(input).length !== 10) return -1;
    return (hashes || []).indexOf(await hashCode(input));
  }

  // the address authenticator apps understand
  const uri = secret => `otpauth://totp/Money%20Vault?secret=${secret}&issuer=Money%20Vault`;

  return { base32, unbase32, newSecret, code, verify, newRecoveryCodes, hashCode, findRecovery, uri };
})();
