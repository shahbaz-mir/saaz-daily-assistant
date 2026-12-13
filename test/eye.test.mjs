import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newEyeState, eyeDecide, hiName } from '../src/lib/eye.js';

test('a new object triggers a look at once, the same one does not', () => {
  const st = newEyeState();
  assert.equal(eyeDecide(st, { now: 10000, move: 0, changed: 0, labels: ['cup'] }).reason, 'new-object');
  assert.equal(eyeDecide(st, { now: 14000, move: 0, changed: 0, labels: ['cup'] }).look, false);
});
test('someone moving gets a comment, but not more often than every 8s', () => {
  const st = newEyeState();
  eyeDecide(st, { now: 1000, move: 6, changed: 0, labels: ['person'] });
  assert.equal(eyeDecide(st, { now: 1400, move: 6, changed: 0, labels: ['person'] }).reason, 'activity');
  assert.equal(eyeDecide(st, { now: 5000, move: 6, changed: 0, labels: ['person'] }).look, false);
  assert.equal(eyeDecide(st, { now: 9500, move: 6, changed: 0, labels: ['person'] }).reason, 'activity');
});
test('never talks over him or itself', () => {
  const st = newEyeState();
  assert.equal(eyeDecide(st, { now: 10000, move: 9, changed: 50, labels: ['laptop'], busy: true }).look, false);
});
test('still, unchanged view stays quiet', () => {
  const st = newEyeState(); st.lastLook = 1;
  assert.equal(eyeDecide(st, { now: 60000, move: 0.5, changed: 2, labels: [] }).look, false);
  assert.equal(hiName('book'), 'kitaab');
});
