// AES-256-GCM with a PBKDF2-derived key. GCM's auth tag makes a wrong
// password fail inside decrypt() itself, so the check is cryptographic,
// not a UI gate. The key is derived once per unlock (slow on purpose) and
// reused for saves; every save gets a fresh random IV.
const Vault = (() => {
  // 600,000 rounds of PBKDF2-SHA256: today's OWASP figure (it was 310,000 before December 2026).
  // A vault saved with fewer rounds still opens (the package says how many it used) and is
  // re-sealed with the new figure as soon as it is unlocked: see needsUpgrade().
  const ITERATIONS = 600000;

  const toB64 = buf => {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const fromB64 = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

  async function derive(password, salt, iterations) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
    );
  }

  function parse(pkgStr) {
    let pkg;
    try { pkg = JSON.parse(pkgStr); } catch { pkg = null; }
    if (!pkg || pkg.app !== 'money-vault' || !pkg.salt || !pkg.iv || !pkg.data) throw new Error('NOT_A_VAULT');
    return pkg;
  }

  async function createSession(password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    return { key: await derive(password, salt, ITERATIONS), salt, iterations: ITERATIONS };
  }

  async function open(password, pkgStr) {
    const pkg = parse(pkgStr);
    const salt = fromB64(pkg.salt);
    const iterations = pkg.iterations || 310000;   // packages without the field were made with the old figure
    if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 10000000) throw new Error('NOT_A_VAULT');
    const key = await derive(password, salt, iterations);
    let plain;
    try {
      plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(pkg.iv) }, key, fromB64(pkg.data));
    } catch {
      throw new Error('WRONG_PASSWORD');
    }
    return { data: JSON.parse(new TextDecoder().decode(plain)), session: { key, salt, iterations } };
  }

  async function seal(session, dataObj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify(dataObj));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, session.key, plain);
    return JSON.stringify({
      app: 'money-vault', v: 1, cipher: 'AES-256-GCM', kdf: 'PBKDF2-SHA256',
      iterations: session.iterations, salt: toB64(session.salt), iv: toB64(iv), data: toB64(cipher),
      savedAt: new Date().toISOString()
    });
  }

  // Reads a package just made back with the same key, before it is trusted: it must be this
  // session's (same salt and rounds), decrypt, and, when given, hold exactly that data.
  async function check(session, pkgStr, expectedJson) {
    try {
      const pkg = parse(pkgStr);
      if (pkg.iterations !== session.iterations || pkg.salt !== toB64(session.salt)) return false;
      const plain = new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(pkg.iv) }, session.key, fromB64(pkg.data)));
      JSON.parse(plain);
      return expectedJson == null || plain === expectedJson;
    } catch { return false; }
  }

  // a session from an older, weaker package: re-derive the key (fresh salt) before the next save
  const needsUpgrade = session => (session.iterations || 0) < ITERATIONS;

  function looksLikeVault(str) {
    try { parse(str); return true; } catch { return false; }
  }

  // Exposed so app.js can reuse the same base64 helpers for the privacy-PIN hash
  // (a lightweight "quick lock" separate from vault encryption - see pinHash()).
  return { createSession, open, seal, check, looksLikeVault, needsUpgrade, toB64, fromB64, ITERATIONS };
})();
