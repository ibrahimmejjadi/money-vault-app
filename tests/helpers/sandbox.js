'use strict';
// Loads the app's browser scripts into a Node vm context with small fakes for window, document
// and localStorage. Nothing here can reach real browser storage: the fake localStorage is a Map
// that lives only in memory for one sandbox, and every call to it is recorded so a test can
// check that loading a script stored nothing.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');

function fakeStorage() {
  const data = new Map();
  const calls = [];
  return {
    calls,
    getItem(k) { calls.push(['getItem', k]); return data.has(k) ? data.get(k) : null; },
    setItem(k, v) { calls.push(['setItem', k]); data.set(k, String(v)); },
    removeItem(k) { calls.push(['removeItem', k]); data.delete(k); },
    clear() { calls.push(['clear']); data.clear(); },
    key(i) { return [...data.keys()][i] ?? null; },
    get length() { return data.size; }
  };
}

function fakeDocument() {
  const listeners = [];
  const el = () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, getContext: () => null, addEventListener() {}, appendChild() {} });
  return {
    listeners,
    addEventListener(type) { listeners.push(type); },
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    createElement: el,
    body: el(),
    documentElement: el()
  };
}

// Only the three.js names payfx.js touches while loading (two quaternions). No scene is built.
function fakeThree() {
  class Vector3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } }
  class Euler { constructor(x = 0, y = 0, z = 0, order = 'XYZ') { Object.assign(this, { x, y, z, order }); } }
  class Quaternion { setFromEuler() { return this; } }
  return { Vector3, Euler, Quaternion };
}

// Makes `new Date()` and `Date.now()` inside the sandbox return a chosen moment (ms since epoch),
// so "today" can be set per test. Dates built with arguments behave normally.
const FIXED_CLOCK = `
(() => {
  const Real = Date;
  class TestDate extends Real {
    constructor(...a) { if (a.length === 0) super(globalThis.__NOW__ ?? Real.now()); else super(...a); }
    static now() { return globalThis.__NOW__ ?? Real.now(); }
  }
  globalThis.Date = TestDate;
})();`;

/**
 * files: app script names relative to the project root, loaded in order (e.g. ['crypto.js']).
 * Returns { ctx, hooks, storage, document, run, setNow }.
 */
function load(files, { three = false } = {}) {
  const storage = fakeStorage();
  const document = fakeDocument();
  const media = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const sandbox = {
    __MV_TEST__: {},
    document,
    localStorage: storage,
    sessionStorage: fakeStorage(),
    matchMedia: media,
    innerWidth: 1280, innerHeight: 800, scrollY: 0, devicePixelRatio: 1,
    addEventListener() {}, removeEventListener() {},
    requestAnimationFrame: () => 0, cancelAnimationFrame() {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    console,
    crypto: globalThis.crypto,
    TextEncoder, TextDecoder, btoa, atob,
    navigator: { userAgent: 'node-test' }
  };
  if (three) sandbox.THREE = fakeThree();
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  sandbox.window = vm.runInContext('globalThis', ctx);
  vm.runInContext(FIXED_CLOCK, ctx, { filename: 'fixed-clock.js' });
  for (const f of files) {
    const code = fs.readFileSync(path.join(ROOT, f), 'utf8');
    vm.runInContext(code, ctx, { filename: f });
  }
  return {
    ctx,
    hooks: vm.runInContext('globalThis.__MV_TEST__', ctx),
    storage,
    document,
    run: code => vm.runInContext(code, ctx),
    // y, m (1-12), d, h in the process's local time zone, the same one the app code uses.
    setNow: (y, m, d, h = 12, min = 0) => { ctx.__NOW__ = new Date(y, m - 1, d, h, min).getTime(); }
  };
}

module.exports = { load, ROOT };
