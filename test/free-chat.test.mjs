import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { app, flush, tool } from './app-harness.mjs';
import { chatProviders } from '../src/lib/free-chat.js';

const settings = {
  groqKey: 'g-secret', geminiKey: 'm-secret', orKey: 'o-secret',
  chatEnabled: { groq: true, gemini: true, openrouter: true },
  dsKey: 'disabled-secret', key: 'disabled-secret', xaiKey: 'disabled-secret', provider: 'xai',
};
const urls = chatProviders.map(p => p.url);
const fail = status => Response.json({ error: { message: 'Do not echo keys' } }, { status });
const question = 'Explain photosynthesis';
const gemini = { role: 'model', parts: [{ thought: true, text: 'hidden' }, { text: 'Gemini reply' }] };

test('typed and spoken chat use Groq first and never expose another key, tools or phone data', async () => {
  const a = app({ settings: { ...settings, name: 'secret-name', passengers: 'secret-passengers' },
    saved: { oHistory: [{ role: 'user', content: 'secret-history' }], notes: [{ text: 'secret-notes' }] } });
  a.queue.push({ content: 'The answer' }, { content: 'Follow-up' });
  await a.send(question);
  await a.send('Explain in Hindi', true);
  assert.equal(a.reply(), 'Follow-up');
  assert.deepEqual(a.urls, [urls[0], urls[0]]);
  assert.equal(a.requests[0].model, 'openai/gpt-oss-20b');
  assert.equal(a.requests[0].include_reasoning, false);
  assert.equal(a.requests[0].tools, undefined);
  assert.equal(a.options[0].headers.Authorization, 'Bearer g-secret');
  assert.equal(a.options[0].redirect, 'error');
  assert.doesNotMatch(JSON.stringify(a.requests), /secret/);
  assert.equal(a.requests[1].messages.at(-2).content, 'The answer');
  assert.deepEqual(a.actions, []);
});

test('quota triggers Gemini before OpenRouter and preserves plain text context', async () => {
  const a = app({ settings });
  a.queue.push({ content: 'First' }, fail(429), gemini);
  await a.send(question);
  await a.send('Give an example');
  assert.deepEqual(a.urls, [urls[0], urls[0], urls[1]]);
  assert.equal(a.options[2].headers['x-goog-api-key'], 'm-secret');
  assert.equal(a.options[2].headers.Authorization, undefined);
  assert.equal(a.requests[2].contents[1].role, 'model');
  assert.equal(a.requests[2].contents[1].parts[0].text, 'First');
  assert.equal(a.reply(), 'Gemini reply');
  assert.doesNotMatch(a.localStorage.getItem('chatTurns'), /hidden|secret/);
});

test('network error and bad Gemini key advance to the free router only', async () => {
  const a = app({ settings });
  a.queue.push({ then(_, reject) { reject(new Error('Connection lost')); } }, fail(401), { content: 'Third' });
  await a.send(question);
  assert.deepEqual(a.urls, urls);
  assert.equal(a.requests[2].model, 'openrouter/free');
  assert.deepEqual(a.requests[2].provider.max_price, { prompt: 0, completion: 0 });
  assert.equal(a.options[2].headers.Authorization, 'Bearer o-secret');
  assert.equal(a.reply(), 'Third');
});

test('offline and exhausted providers leave local commands usable, without sending local data', async () => {
  const a = app({ settings });
  a.ctx.navigator.onLine = false;
  await a.send(question);
  assert.match(a.reply(), /offline/);
  await a.send('Add task revise DBMS');
  a.ctx.navigator.onLine = true;
  await a.send('Note karo do not upload');
  await a.send('my tasks');
  assert.match(a.reply(), /revise DBMS/);
  await a.send('5 minute timer');
  assert.equal(a.urls.length, 0);
  a.queue.push(fail(502), {}, fail(429));
  await a.send(question);
  assert.deepEqual(a.urls, urls);
  assert.match(a.reply(), /quota/);
  assert.doesNotMatch(JSON.stringify(a.requests), /DBMS|do not upload|secret/);
  assert.equal(a.localStorage.getItem('chatTurns'), null);
  await a.send('my notes');
  assert.match(a.reply(), /do not upload/);
  assert.equal(a.urls.length, 3);
});

test('saving a single key, disabling it, and explicitly enabling a legacy key work', async () => {
  const a = app({ settings: { groqKey: 'previous' } });
  const key = a.select('#set-gemini-key');
  key.value = ' new ';
  key.oninput();
  a.select('#save-settings').click();
  assert.equal(key.value, '');
  a.queue.push(gemini);
  await a.send(question);
  assert.deepEqual(a.urls, [urls[1]]);
  assert.equal(a.options[0].headers['x-goog-api-key'], 'new');
  a.select('#use-gemini').checked = false;
  a.select('#use-groq').checked = true;
  a.select('#save-settings').click();
  await a.send(question);
  assert.equal(a.options[1].headers.Authorization, 'Bearer previous');
  a.ctx.confirm = () => true;
  a.select('#forget-keys').click();
  await a.send(question);
  assert.equal(a.urls.length, 2);
  assert.match(a.reply(), /Settings/);
  a.select('#clear-chat').click();
  assert.equal(a.localStorage.getItem('chatTurns'), null);
});

test('a blocked response is final and text chat cannot invoke a phone action', async () => {
  const a = app({ settings });
  a.queue.push(Response.json({ choices: [{ finish_reason: 'content_filter' }] }));
  await a.send(question);
  assert.equal(a.urls.length, 1);
  a.queue.push(tool('phone_action', { action: 'open_app', query: 'YouTube' }), gemini);
  await a.send(question);
  assert.deepEqual(a.actions, []);
  assert.equal(a.reply(), 'Gemini reply');
});

test('Stop cancels the request without starting a backup or saving late results', async () => {
  const a = app({ settings });
  let resolve;
  a.queue.push(new Promise(r => { resolve = r; }));
  await a.send(question, true);
  a.ctx.saazStop('voice');
  assert.equal(a.options[0].signal.aborted, true);
  resolve(fail(503));
  await flush();
  assert.equal(a.localStorage.getItem('chatTurns'), null);
  assert.equal(a.urls.length, 1);
});

test('an expired attempt cannot overwrite the backup', async () => {
  const a = app({ settings });
  let resolve;
  a.queue.push(new Promise(r => { resolve = r; }), gemini);
  await a.send(question);
  a.expire(12000);
  assert.equal(a.options[0].signal.aborted, true);
  resolve({ content: 'Late result' });
  await flush();
  assert.equal(a.reply(), 'Gemini reply');
});

test('Android WebView allows only the three matching HTTPS chat endpoints for POST and preflight', () => {
  const src = readFileSync('android/app/src/main/java/io/github/shahbazmir/saaz/ApkUi.java', 'utf8');
  const rules = src.split('static boolean isChatEndpoint(String url) {')[1].split('}')[0];
  assert.deepEqual([...rules.matchAll(/"(https:[^"]+)".equals\(url\)/g)].map(m => m[1]), urls);
  assert.match(src, /!request.isForMainFrame\(\) && \("POST".*"OPTIONS".*\s+&& isChatEndpoint/);
});
