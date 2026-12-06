const { test } = require('node:test');
const assert = require('node:assert/strict');
const { letterInterval, canReceiveLetter } = require('../lib/presence.cjs');

test('the shared inbox gate checks spacing, duplicate receipts, and subdued modes', () => {
  const now = Date.now();
  const state = { letters: [{ id: 'bread' }], lastLetter: now - letterInterval };
  assert.equal(canReceiveLetter(state, 'bread', { now }), false);
  assert.equal(canReceiveLetter(state, 'house', { now }), true);
  assert.equal(canReceiveLetter(state, 'house', { now: now - 1 }), false);
  assert.equal(canReceiveLetter(state, 'house', { now, inbox: false }), false);
  assert.equal(canReceiveLetter(state, 'house', { now, theme: 'dawkins' }), false);
  assert.equal(canReceiveLetter(state, 'house', { now, theme: 'nietzsche' }), false);
  assert.equal(canReceiveLetter(state, 'inspect', { now, theme: 'nietzsche' }), true);
});
