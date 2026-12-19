'use strict';
// How safe the backup is (app.js backupHealth): good, due or risk, from when it was last made and
// the changes since.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { backupHealth } = sb.hooks.app;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const ago = d => new Date(NOW - d * 864e5).toISOString();

test('never made: at risk', () => {
  const h = backupHealth('', 3, NOW);
  assert.equal(h.level, 'risk'); assert.equal(h.days, null); assert.equal(h.share, 1);
});

test('recent and few changes: good', () => {
  assert.equal(backupHealth(ago(0), 0, NOW).level, 'good');
  assert.equal(backupHealth(ago(6), 4, NOW).level, 'good');
  assert.equal(backupHealth(ago(2), 0, NOW).days, 2);
});

test('due after a week or 5 changes; at risk after a month or 30 changes', () => {
  assert.equal(backupHealth(ago(8), 0, NOW).level, 'due');
  assert.equal(backupHealth(ago(1), 5, NOW).level, 'due');
  assert.equal(backupHealth(ago(31), 0, NOW).level, 'risk');
  assert.equal(backupHealth(ago(1), 30, NOW).level, 'risk');
});

test('the ring fills with time or changes, whichever is further', () => {
  assert.equal(backupHealth(ago(15), 3, NOW).share, 0.5);
  assert.equal(backupHealth(ago(3), 15, NOW).share, 0.5);
  assert.equal(backupHealth(ago(90), 0, NOW).share, 1);
});
