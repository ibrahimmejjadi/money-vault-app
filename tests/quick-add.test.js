'use strict';
// Quick add from the home screen (app.js quickAddType): the installed app's shortcuts open it at
// ./?add=out|in|transfer. Only those three words count; anything else in the address is ignored.
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/sandbox');

const sb = load(['app.js']);
const { quickAddType } = sb.hooks.app;

test('the three shortcuts are read', () => {
  assert.equal(quickAddType('?add=out'), 'out');
  assert.equal(quickAddType('?add=in'), 'in');
  assert.equal(quickAddType('?add=transfer'), 'transfer');
});

test('no mark, an empty one or an unknown one opens nothing', () => {
  for (const q of ['', '?', '?add=', '?add=bogus', '?add=OUT', '?add=out%20', '?other=out', undefined, null])
    assert.equal(quickAddType(q), null, String(q));
});

test('whatever is typed in the address never comes back as text', () => {
  assert.equal(quickAddType('?add=<img src=x onerror=alert(1)>'), null);
  assert.equal(quickAddType('?add=out<script>'), null);
});

test('other marks beside it do not matter', () => {
  assert.equal(quickAddType('?d=1&add=in&x=2'), 'in');
  assert.equal(quickAddType('?add=in&add=bogus'), 'in');   // the first one counts
});
