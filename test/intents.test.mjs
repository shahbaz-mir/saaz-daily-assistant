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

// Bug report 01: negations and ordinary phrases must never touch a ringing call.
test('ringing call: negations and ordinary phrases do nothing', async () => {
  const { quickCall } = await import('../src/lib/intents.js');
  for (const s of ['call mat uthana', 'uthao mat', 'call mat uthao', "don't pick up", 'do not answer', 'nahi uthana', 'फोन मत उठाओ', 'call nahi uthana', 'mat kaato call', 'pick up the groceries', 'answer the question', 'cut the vegetables', 'kaat ke rakh do sabzi'])
    assert.equal(quickCall(s), '', s);
  assert.equal(quickCall('uthao'), 'answer_call');
  assert.equal(quickCall('uthao na'), 'answer_call');
  assert.equal(quickCall('pick up'), 'answer_call');
  assert.equal(quickCall('pick up the call'), 'answer_call');
  assert.equal(quickCall('answer karo'), 'answer_call');
  assert.equal(quickCall('kaat do'), 'decline_call');
  assert.equal(quickCall('reject the call'), 'decline_call');
});
// Bug report 02: only a clear yes sends.
test('send confirmation needs a clear yes', async () => {
  const { isYes } = await import('../src/lib/intents.js');
  for (const s of ['do not send', "don't send it", 'nahi mat bhejo', 'mat bhejo', 'no', 'cancel', 'abhi nahi', 'not now', 'मत भेजो', 'नहीं'])
    assert.equal(isYes(s), false, s);
  for (const s of ['haan bhej do', 'yes send it', 'ok', 'haan', 'bhej do na', 'हाँ भेज दो', 'pakka bhejo'])
    assert.equal(isYes(s), true, s);
});
// Bug report 09: alarm times.
test('alarm parser edge cases', () => {
  const at = s => { const a = quickClock(s)?.args; return a ? [a.hour, a.minute] : null; };
  assert.deepEqual(at('7:30pm alarm'), [19, 30]);
  assert.deepEqual(at('7:30 pm ka alarm'), [19, 30]);
  assert.deepEqual(at('12 am alarm'), [0, 0]);
  assert.deepEqual(at('12 pm alarm'), [12, 0]);
  assert.deepEqual(at('raat 12 baje alarm'), [0, 0]);
  assert.deepEqual(at('raat 10 baje alarm'), [22, 0]);
  assert.deepEqual(at('raat 2 baje alarm'), [2, 0]);
  assert.deepEqual(at('19:30 ka alarm'), [19, 30]);
  assert.deepEqual(at('6am alarm laga do'), [6, 0]);
  assert.equal(at('13 pm alarm'), null);
});
test('a yes only approves the draft Saaz just read out', async () => {
  const { draftMatches } = await import('../src/lib/intents.js');
  assert.ok(draftMatches('Kal 5 baje milte hain', 'Arman ko ye bhejun: "Kal 5 baje milte hain." भेज दूँ?'));
  assert.ok(!draftMatches('Main nahi aa paunga', 'Arman ko ye bhejun: "Kal 5 baje milte hain." भेज दूँ?'));
  assert.ok(!draftMatches('Kal 5 baje milte hain', ''));
});

test('questions and negated commands never answer or decline a call', () => {
  for (const t of ['Did you answer the phone?', 'Why was the call cut?', 'How do I answer the call?',
    'don’t pick up the call', 'answer?', 'call uthao ya nahi', 'answer the call later']) {
    assert.equal(quickCall(t), '', t);
  }
  assert.equal(quickCall('Saaz, please pick up the phone.'), 'answer_call');
  assert.equal(quickCall('कॉल काट दो'), 'decline_call');
});

test('approval requires a complete affirmative phrase', async () => {
  const { isYes, draftMatches } = await import('../src/lib/intents.js');
  for (const t of ['What will you send?', 'don’t send it', 'yes?', 'yes but wait', 'do not send',
    'yes send it tomorrow', 'send it to Sam instead', 'not now', 'मत भेजना']) {
    assert.equal(isYes(t), false, t);
  }
  assert.equal(draftMatches('Kal 9 baje milte hain', '“Kal 5 baje milte hain”'), false);
});
test('teaching a face by voice (camera open)', async () => {
  const { faceTeach } = await import('../src/lib/intents.js');
  assert.equal(faceTeach('ye Arman hai').name, 'Arman');
  assert.equal(faceTeach('iska naam Arman Khan hai').name, 'Arman Khan');
  assert.equal(faceTeach('this is Javed').name, 'Javed');
  const r = faceTeach('ye mera dost Arman hai jo mere saath rehta hai'); assert.equal(r.name, 'Arman'); assert.match(r.about, /dost/); assert.match(r.about, /malik ke saath/);
  assert.equal(faceTeach('Arman', true).name, 'Arman');
  assert.equal(faceTeach('Arman', false), null);
  assert.equal(faceTeach('ye kya hai'), null);
  assert.equal(faceTeach('ye cup hai'), null);
  assert.equal(faceTeach('Arman ko call karo'), null);
});
