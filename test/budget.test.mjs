import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { app, flush } from './app-harness.mjs';
import { providers } from '../src/lib/transport.js';

const legacy = {
  key: 'old', geminiKey: 'old', groqKey: 'old', orKey: 'old', xaiKey: 'old', dsKey: 'old',
  indicKey: 'old', elKey: 'old', elVoiceId: 'old', indicPreset: 'veer',
  linkedUrl: 'https://linked.invalid', indicUrl: 'https://voice.invalid', cartoonEngine: 'gemini',
};

test('release has only the three opt-in text providers and local voices', () => {
  assert.equal(providers, null);
  const html = readFileSync('index.html', 'utf8');
  const fields = [...html.matchAll(/<input id="([^"]+)" type="password"/g)].map(m => m[1]);
  assert.deepEqual(fields, ['set-groq-key', 'set-gemini-key', 'set-openrouter-key', 'transfer-pin']);
  assert.equal((html.match(/type="password"/g) || []).length, fields.length);
  assert.doesNotMatch(html, /₹0|v-badge|data-mode="(?:indic|gemini|natural|eleven)"/);
  const sources = html.match(/content="connect-src ([^"]+)"/)[1].split(' ');
  assert.deepEqual(sources, ["'self'", 'blob:', 'data:', 'https://api.bigdatacloud.net',
    'https://geocoding-api.open-meteo.com', 'https://api.open-meteo.com',
    'https://api.groq.com', 'https://generativelanguage.googleapis.com', 'https://openrouter.ai']);
});

for (const [provider, voiceMode] of [
  ['groq', 'gemini'], ['gemini', 'eleven'], ['claude', 'indic'], ['xai', 'natural'],
  ['deepseek', 'cartoon'], ['openrouter', 'unknown'], ['unknown', 'indic'], [null, null],
]) {
  test('saved ' + provider + ' / ' + voiceMode + ' cannot call any AI or voice server', async () => {
    const spoken = [];
    const a = app({ settings: { ...legacy, provider, voiceMode, speak: true, cloudEnabled: true },
      bridge: { speakWith: text => spoken.push(text), speakPitched: text => spoken.push(text) } });
    a.runStartup();
    await flush();
    assert.equal(a.select('#v-badge'), null);
    assert.equal(a.select('#use-groq').checked, false);
    assert.equal(a.select('#set-groq-key').value, '');
    assert.match(a.select('#set-voice-mode').value, /^(phone|cartoon)$/);
    a.select('#test-voice').click();
    a.select('#cartoon-test').click();
    a.select('#set-voice-mode').value = 'indic';
    a.select('#save-settings').click();
    assert.equal(JSON.parse(a.localStorage.getItem('settings')).voiceMode, 'phone');
    await a.send('Explain quantum mechanics');
    assert.match(a.reply(), /Settings → AI chat/);
    await a.send('Describe my photo', true);
    assert.match(a.reply(), /Settings → AI chat/);
    assert.ok(spoken.length >= 2);
    assert.deepEqual(a.urls, []);
    assert.deepEqual(a.actions, []);
  });
}

test('a local voice pack works even if a hosted voice was previously selected', async () => {
  const audio = [];
  const a = app({ settings: { ...legacy, voiceMode: 'gemini', offVoice: 'veer', speak: true },
    bridge: { piperSpeak(id, text) { audio.push([id, text]); return 'ok'; } } });
  await a.send('help');
  assert.equal(audio[0][0], 'veer');
  assert.deepEqual(a.urls, []);
});

test('removal is explicit and preserves local data, including tasks, notes and name', async () => {
  const a = app({ settings: { ...legacy, name: 'Sam' } });
  await a.send('Add to my list: Study');
  await a.send('Note karo Chapter 7');
  const remove = a.select('#forget-keys');
  assert.equal(remove.hidden, false);
  a.ctx.confirm = () => false;
  remove.click();
  assert.equal(JSON.parse(a.localStorage.getItem('settings')).key, 'old');
  a.ctx.confirm = () => true;
  remove.click();
  assert.equal(remove.hidden, true);
  const cfg = JSON.parse(a.localStorage.getItem('settings'));
  for (const k of Object.keys(legacy).filter(k => /key$|url$/i.test(k))) assert.equal(cfg[k], undefined);
  assert.equal(cfg.name, 'Sam');
  assert.equal(JSON.parse(a.localStorage.getItem('tasks'))[0].text, 'Study');
  assert.equal(JSON.parse(a.localStorage.getItem('notes'))[0].text, 'Chapter 7');
  assert.deepEqual(a.urls, []);
});

test('without a key, note text cannot open an app or place a call', async () => {
  const a = app();
  await a.send('Save note YouTube kholo');
  await a.send('Yaad rakhna call uthao', true);
  await a.send('my notes');
  assert.match(a.reply(), /call uthao.*YouTube kholo/);
  await a.send('list mein revise OS add karo');
  await a.send('Give me my morning brief');
  assert.match(a.reply(), /revise OS/);
  await a.send("What's on my to-do list?");
  assert.match(a.reply(), /revise OS/);
  assert.deepEqual(a.actions, []);
  assert.deepEqual(a.urls, []);
});

test('quick Android commands continue to work, failures do not fall back to a provider', async () => {
  const a = app({ settings: legacy, bridge: { setAlarm: () => false } });
  await a.send('25 minute ka timer lagao', true);
  assert.deepEqual(a.actions, [['timer', 1500, '']]);
  await a.send('subah 7 baje alarm lagao');
  assert.match(a.reply(), /Could not set the alarm/);
  await a.send('Message Sam');
  await a.send('yes');
  assert.equal(a.actions.length, 1);
  assert.deepEqual(a.urls, []);
});

test('weather failure never retries via an AI provider', async () => {
  const a = app({ settings: { ...legacy, city: 'Delhi' } });
  await a.send("What's the weather today?");
  assert.match(a.reply(), /unavailable/);
  assert.equal(a.urls.length, 1);
  assert.equal(new URL(a.urls[0]).hostname, 'geocoding-api.open-meteo.com');
});

test('expenses stay on device and use the existing private summary', async () => {
  const a = app({ settings: legacy, bridge: {
    smsSince: () => JSON.stringify([{ text: 'Rs 450 debited to TestCafe UPI ref 12345678', time: Date.now() - 5000 }]),
  } });
  await a.send('What did I spend this week?');
  assert.match(a.reply(), /450/);
  assert.doesNotMatch(a.reply(), /TestCafe|12345678/);
  assert.equal(a.localStorage.getItem('oHistory'), null);
  assert.deepEqual(a.urls, []);
});

test('stop timer tells the user when Clock requires the last tap', async () => {
  const a = app({ bridge: { stopClockTimer: () => 'opened' } });
  await a.send('5 minute timer');
  await a.send('stop timer');
  assert.match(a.reply(), /Tap Stop/);
  assert.deepEqual(a.urls, []);
});
