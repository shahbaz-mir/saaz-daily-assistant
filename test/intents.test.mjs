import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quickClock, quickOpen, quickCall, YES_RE, NO_RE, STOP_WORDS } from '../src/lib/intents.js';

test('timers in Hinglish', () => {
  assert.equal(quickClock('5 minute ka timer laga do').args.seconds, 300);
  assert.equal(quickClock('das second ka timer').args.seconds, 10);
  assert.equal(quickClock('2 ghante ka timer').args.seconds, 7200);
});
test('alarms with time of day', () => {
  const a = quickClock('subah 6 baje alarm laga do').args; assert.deepEqual([a.hour, a.minute], [6, 0]);
  const b = quickClock('shaam 7:30 ka alarm').args; assert.deepEqual([b.hour, b.minute], [19, 30]);
  assert.equal(quickClock('aaj mausam kaisa hai'), null);
});
test('open apps without AI', () => {
  assert.equal(quickOpen('YouTube kholo'), 'YouTube');
  assert.equal(quickOpen('open Instagram'), 'Instagram');
  assert.equal(quickOpen('camera kholo'), '');            // camera is Saaz's own eyes
  assert.equal(quickOpen('Arman ko WhatsApp kholo'), ''); // needs the AI (a person is named)
});
test('answer / cut a ringing call', () => {
  assert.equal(quickCall('call uthao'), 'answer_call');
  assert.equal(quickCall('Saaz call utha lo'), 'answer_call');
  assert.equal(quickCall('फोन उठाओ'), 'answer_call');
  assert.equal(quickCall('call kaat do'), 'decline_call');
  assert.equal(quickCall('Arman ko call karo'), '');
  assert.equal(quickCall('message receive hua kya'), '');
});
test('yes / no / stop', () => {
  assert.ok(YES_RE.test('haan bhej do')); assert.ok(NO_RE.test('nahi mat bhejo'));
  assert.ok(STOP_WORDS.test('bas karo')); assert.ok(!STOP_WORDS.test('bas ek gaana chala do'));
});
