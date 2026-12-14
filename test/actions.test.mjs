import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mockProviderApp as app, flush, tool } from './app-harness.mjs';

const draft = { action: 'whatsapp', phone: '0000000001', text: 'Kal 5 baje milte hain', confirmed: true };
const phone = args => tool('phone_action', args);

test('one local yes sends just the reviewed draft, even if the model proposes two', async () => {
  const a = app();
  const batch = phone(draft);
  batch.tool_calls.push(...tool('phone_action', { ...draft, phone: '0000000002', text: 'Kal 9 baje milte hain' }, 'b').tool_calls);
  a.queue.push(batch, tool('reply_message', { id: 'other', text: 'changed', confirmed: true }));
  await a.send('WhatsApp Sam', true);
  assert.match(a.reply(), /WhatsApp.*910000000001.*Kal 5 baje milte hain/);
  assert.deepEqual(a.actions, []);
  await a.send('ok', true);
  assert.equal(a.requests.length, 1);
  assert.deepEqual(a.actions, [['whatsapp', '910000000001', draft.text]]);
  assert.doesNotMatch(a.reply(), /sent|भेज दिया/i);
  a.ctx.saazSendDone(true);
  await a.send('yes', true);
  assert.equal(a.actions.length, 1);
});

test('a refusal, question, interruption or expired preview cannot approve a send', async () => {
  for (const answer of ['don’t send it', 'What will you send?', 'do not send', 'stop', 'expired']) {
    const a = app();
    a.queue.push(phone(draft), phone({ ...draft, phone: '0000000002' }));
    await a.send('WhatsApp Sam', true);
    if (answer === 'expired') a.tick(180001);
    await a.send(answer === 'expired' ? 'yes' : answer, true);
    assert.deepEqual(a.actions, [], answer);
  }
});

test('a model-written question alone cannot authorize a send', async () => {
  const a = app();
  a.queue.push({ content: 'Send “Kal 5 baje milte hain” to Sam?' }, phone(draft));
  await a.send('Message Sam');
  await a.send('haan');
  assert.deepEqual(a.actions, []);
  assert.match(a.reply(), /910000000001/);
});

test('voice notes and notification replies preserve the approved channel and recipient', async () => {
  const n = { id: 'm1', app: 'Telegram', title: 'Sam', can_reply: true };
  for (const changed of [false, true]) {
    const a = app({ saved: { memo: { notifications: [{ ...n, from: 'Sam' }] } },
      bridge: { notifications: () => JSON.stringify([{ ...n, title: changed ? 'Other' : 'Sam' }]) } });
    a.queue.push(tool('reply_message', { id: 'm1', text: draft.text, confirmed: true }));
    await a.send('Reply to Sam');
    assert.match(a.reply(), /Telegram.*Sam/);
    await a.send('yes');
    assert.deepEqual(a.actions, changed ? [] : [['reply', 'm1', draft.text]]);
  }
  const a = app();
  a.queue.push(phone({ ...draft, action: 'voice_note' }));
  await a.send('Voice note for Sam');
  assert.deepEqual(a.actions, []);
  await a.send('haan bhej do');
  assert.deepEqual(a.actions[0].slice(0, 3), ['voice', '910000000001', draft.text]);
  assert.match(a.reply(), /tap Send/);
});

test('a model cannot turn a question into a call action or end an active call', async () => {
  const a = app();
  a.queue.push(phone({ action: 'answer_call' }), { content: 'OK' });
  await a.send('Did you answer the phone?');
  assert.deepEqual(a.actions, []);
  const b = app({ bridge: { callRinging: () => false } });
  await b.send('call kaat do');
  assert.deepEqual(b.actions, []);
  await a.send('call uthao');
  assert.deepEqual(a.actions, [['answer']]);
});

for (const stop of ['final', 'voice', 'tap', 'timeout']) {
  test(stop + ' blocks late actions and preserves a newer conversation', async () => {
    for (const late of [phone({ action: 'set_alarm', hour: 8, minute: 14 }), { content: 'Obsolete' }]) {
      const a = app();
      let release;
      a.queue.push(new Promise(r => { release = r; }), { content: 'New answer' });
      await a.send('wake me up tomorrow', true);
      assert.equal(a.requests.length, 1);
      if (stop === 'tap') a.select('#orb').click();
      else if (stop === 'timeout') a.expire(45000);
      else a.ctx.saazStop(stop);
      await flush();
      await a.send('tell me a joke', true);
      const before = a.localStorage.getItem('oHistory');
      assert.match(before, /New answer/);
      release(late);
      await flush();
      assert.deepEqual(a.actions, []);
      assert.equal(a.localStorage.getItem('oHistory'), before);
      assert.equal(a.reply(), 'New answer');
    }
  });
}

test('Clock failure keeps the timer available for a retry and gives accurate instructions', () => {
  const results = ['none', 'opened'];
  const a = app({ bridge: { stopClockTimer: () => results.shift() } });
  const act = action => a.ctx.__saazTool('phone_action', { action, seconds: 300 });
  act('set_timer');
  const first = act('stop_timer');
  assert.equal(first.ok, false);
  assert.match(first.note, /could not open/);
  const retry = act('stop_timer');
  assert.equal(retry.clock_app, 'opened');
  assert.match(retry.note, /Tap Stop/);
});

test('old expense data is removed before the next request and new results stay local', async () => {
  const old = JSON.stringify({ biggest: [{ to: 'TestCafe ref 12345678', amt: 450 }] });
  const a = app({
    saved: { oHistory: [{ role: 'user', content: 'expenses' }, { ...tool('expenses', {}), role: 'assistant' },
      { role: 'tool', tool_call_id: 'test-call', content: old }] },
    bridge: { smsSince: () => JSON.stringify([{ text: 'Rs 450 debited to TestCafe UPI ref 12345678', time: Date.now() - 5000 }]) },
  });
  a.queue.push(tool('expenses', { period: 'week' }));
  await a.send('What did I spend this week?');
  assert.match(a.reply(), /450/);
  await a.send('Tell me a joke');
  assert.doesNotMatch(JSON.stringify(a.requests) + a.localStorage.getItem('oHistory'), /TestCafe|12345678|450|biggest/);
});

for (const provider of ['gemini', 'claude']) {
  const settings = { provider, key: 'mock', geminiKey: 'mock', geminiModels: ['model'], geminiModel: 'model' };
  const message = args => provider === 'gemini'
    ? { parts: [{ functionCall: { name: 'phone_action', args } }] }
    : { stop_reason: 'tool_use', content: [{ id: 'm', type: 'tool_use', name: 'phone_action', input: args }] };
  test(provider + ' uses the local preview and consumes approval without a second model call', async () => {
    const a = app({ settings });
    a.queue.push(message(draft));
    await a.send('WhatsApp Sam');
    assert.match(a.reply(), /910000000001.*Kal 5/);
    await a.send('yes');
    assert.deepEqual(a.actions, [['whatsapp', '910000000001', draft.text]]);
    assert.equal(a.requests.length, 1);
  });
  test(provider + ' ignores tool calls returned after Stop', async () => {
    const a = app({ settings });
    let release;
    a.queue.push(new Promise(r => { release = r; }));
    await a.send('wake me up tomorrow', true);
    assert.equal(a.requests.length, 1);
    a.ctx.saazStop('final');
    release(message({ action: 'set_alarm', hour: 8, minute: 14 }));
    await flush();
    assert.deepEqual(a.actions, []);
    assert.equal(a.requests.length, 1);
  });
}

test('cancelling a pending preview invalidates the next yes', async () => {
  const a = app();
  a.queue.push(phone(draft));
  await a.send('WhatsApp Sam');
  a.ctx.saazStop('final');
  await a.send('yes');
  assert.deepEqual(a.actions, []);
});

test('older Android versions leave the final tap to the user', async () => {
  const a = app({ bridge: { whatsappSendVerified: undefined, whatsappSend: () => assert.fail('unverified send') } });
  a.queue.push(phone(draft));
  await a.send('WhatsApp Sam');
  await a.send('yes');
  assert.equal(a.actions.length, 1);
  assert.equal(a.actions[0][1], 'https://wa.me/910000000001?text=' + encodeURIComponent(draft.text));
  assert.match(a.reply(), /tap Send/);
});

test('read-back preserves links and punctuation in a draft', async () => {
  const spoken = [];
  const a = app({ settings: { speak: true }, bridge: { speakWith: text => spoken.push(text) } });
  const text = 'Read https://example.invalid/a_b#2';
  a.queue.push(phone({ ...draft, text }));
  await a.send('Message Sam');
  assert.ok(spoken.at(-1).includes(text));
  assert.deepEqual(a.actions, []);
});

for (const [provider, key, model] of [
  ['OpenRouter', 'orKey', 'openrouter/free'],
  ['Grok', 'xaiKey', 'grok-4-1-fast-non-reasoning'],
  ['DeepSeek', 'dsKey', 'deepseek-chat'],
]) {
  test(provider + ' can preview a draft with Groq disabled', async () => {
    const a = app({ settings: { groqKey: '', [key]: 'mock' } });
    a.queue.push(phone(draft));
    await a.send('Message Sam');
    assert.equal(a.requests[0].model, model);
    assert.match(a.reply(), /910000000001.*Kal 5/);
    await a.send('yes');
    assert.deepEqual(a.actions, [['whatsapp', '910000000001', draft.text]]);
    assert.equal(a.requests.length, 1);
  });
}
