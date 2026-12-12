import Anthropic from '@anthropic-ai/sdk';

// ---------- storage ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let settings = { provider: 'gemini', geminiKey: '', geminiModel: '', key: '', name: '', city: '', model: 'claude-opus-5-5', speak: true, lang: 'en-IN', ...load('settings', {}) };
if (!load('settings', null)?.provider) settings.provider = 'gemini';
let tasks = load('tasks', []);          // {id, text, done, created}
let reminders = load('reminders', []);  // {id, text, at (ISO), fired}
let history = load('history', []);      // Claude API messages (content blocks kept as returned)
let gHistory = load('gHistory', []);    // Gemini contents (parts kept as returned, incl. thought signatures)

const $ = s => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 9);

// ---------- tabs ----------
for (const name of ['chat', 'tasks', 'settings']) {
  $('#tab-' + name).onclick = () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    $('#tab-' + name).classList.add('active');
    $('#view-' + name).classList.add('active');
    if (name === 'tasks') renderLists();
  };
}

// ---------- settings ----------
function fillSettings() {
  $('#set-provider').value = settings.provider; $('#set-gkey').value = settings.geminiKey; showProvider();
  $('#set-key').value = settings.key; $('#set-name').value = settings.name; $('#set-city').value = settings.city;
  $('#set-model').value = settings.model; $('#set-speak').checked = settings.speak; $('#set-lang').value = settings.lang;
}
function showProvider() {
  const g = $('#set-provider').value === 'gemini';
  $('#gemini-box').style.display = g ? '' : 'none'; $('#claude-box').style.display = g ? 'none' : '';
}
$('#set-provider').onchange = showProvider;
$('#save-settings').onclick = async () => {
  const gk = $('#set-gkey').value.trim();
  settings = { ...settings, provider: $('#set-provider').value, geminiKey: gk, geminiModel: gk === settings.geminiKey ? settings.geminiModel : '', geminiModels: gk === settings.geminiKey ? settings.geminiModels : [], key: $('#set-key').value.trim(), name: $('#set-name').value.trim(), city: $('#set-city').value.trim(),
    model: $('#set-model').value, speak: $('#set-speak').checked, lang: $('#set-lang').value };
  save('settings', settings); client = null;
  $('#settings-msg').textContent = 'Saved.';
  if (settings.provider === 'gemini' && settings.geminiKey) {
    try { await pickGeminiModel(); $('#settings-msg').textContent = 'Saved. Using ' + settings.geminiModel + ' (free).'; }
    catch (e) { $('#settings-msg').textContent = 'Saved, but the Gemini key did not work: ' + e.message; }
  }
};
$('#notif-btn').onclick = async () => {
  if (!('Notification' in window)) return ($('#settings-msg').textContent = 'This browser does not support notifications.');
  const p = await Notification.requestPermission();
  $('#settings-msg').textContent = p === 'granted' ? 'Notifications allowed.' : 'Notifications not allowed.';
};
$('#clear-chat').onclick = () => { history = []; gHistory = []; save('history', history); save('gHistory', gHistory); $('#messages').innerHTML = ''; $('#settings-msg').textContent = 'Chat cleared.'; };

// ---------- tasks & reminders UI ----------
function renderLists() {
  const tl = $('#task-list'); tl.innerHTML = '';
  if (!tasks.length) tl.innerHTML = '<li><span class="t">No tasks yet. Say "add buy milk to my list".</span></li>';
  for (const t of tasks) {
    const li = document.createElement('li'); if (t.done) li.className = 'done';
    li.innerHTML = `<input type="checkbox" ${t.done ? 'checked' : ''}><span class="t"></span><button>✕</button>`;
    li.querySelector('.t').textContent = t.text;
    li.querySelector('input').onchange = e => { t.done = e.target.checked; save('tasks', tasks); renderLists(); };
    li.querySelector('button').onclick = () => { tasks = tasks.filter(x => x !== t); save('tasks', tasks); renderLists(); };
    tl.append(li);
  }
  const rl = $('#reminder-list'); rl.innerHTML = '';
  const upcoming = reminders.filter(r => !r.fired).sort((a, b) => a.at.localeCompare(b.at));
  if (!upcoming.length) rl.innerHTML = '<li><span class="t">No reminders. Say "remind me at 6pm to call mom".</span></li>';
  for (const r of upcoming) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="t"></span><small></small><button>✕</button>`;
    li.querySelector('.t').textContent = r.text;
    li.querySelector('small').textContent = new Date(r.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    li.querySelector('button').onclick = () => { reminders = reminders.filter(x => x !== r); save('reminders', reminders); renderLists(); };
    rl.append(li);
  }
}

// Check reminders every 20s while the app is open.
async function checkReminders() {
  const now = Date.now(); let changed = false;
  for (const r of reminders) {
    if (!r.fired && new Date(r.at).getTime() <= now) {
      r.fired = true; changed = true;
      addMsg('note', '⏰ Reminder: ' + r.text); speak('Reminder: ' + r.text);
      if ('Notification' in window && Notification.permission === 'granted') {
        const reg = await navigator.serviceWorker?.getRegistration();
        reg ? reg.showNotification('Saaz reminder', { body: r.text, icon: 'icon.svg' }) : new Notification('Saaz reminder', { body: r.text });
      }
    }
  }
  if (changed) { save('reminders', reminders); renderLists(); }
}
setInterval(checkReminders, 20000);

// ---------- tools Claude can use ----------
const tools = [
  { name: 'add_task', description: "Add an item to the user's to-do list.", strict: true,
    input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false } },
  { name: 'list_tasks', description: "List the user's to-dos with ids and done status.", strict: true,
    input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } },
  { name: 'complete_task', description: 'Mark a to-do as done by id.', strict: true,
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
  { name: 'delete_task', description: 'Delete a to-do by id.', strict: true,
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
  { name: 'set_reminder', description: 'Set a reminder. "at" is an ISO 8601 datetime with timezone offset, in the user\'s local time.', strict: true,
    input_schema: { type: 'object', properties: { text: { type: 'string' }, at: { type: 'string' } }, required: ['text', 'at'], additionalProperties: false } },
  { name: 'list_reminders', description: 'List upcoming reminders.', strict: true,
    input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } },
  { name: 'delete_reminder', description: 'Delete a reminder by id.', strict: true,
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
  { type: 'web_search_20260318', name: 'web_search', max_uses: 5 },
];

function runTool(name, input) {
  switch (name) {
    case 'add_task': { const t = { id: uid(), text: input.text, done: false, created: new Date().toISOString() }; tasks.push(t); save('tasks', tasks); return { ok: true, task: t }; }
    case 'list_tasks': return { tasks };
    case 'complete_task': { const t = tasks.find(x => x.id === input.id); if (!t) throw new Error('No task with that id'); t.done = true; save('tasks', tasks); return { ok: true }; }
    case 'delete_task': { const n = tasks.length; tasks = tasks.filter(x => x.id !== input.id); if (tasks.length === n) throw new Error('No task with that id'); save('tasks', tasks); return { ok: true }; }
    case 'set_reminder': { const d = new Date(input.at); if (isNaN(d)) throw new Error('Invalid date'); const r = { id: uid(), text: input.text, at: d.toISOString(), fired: false }; reminders.push(r); save('reminders', reminders); return { ok: true, reminder: { ...r, local: d.toString() } }; }
    case 'list_reminders': return { reminders: reminders.filter(r => !r.fired).map(r => ({ ...r, local: new Date(r.at).toString() })) };
    case 'delete_reminder': { const n = reminders.length; reminders = reminders.filter(x => x.id !== input.id); if (reminders.length === n) throw new Error('No reminder with that id'); save('reminders', reminders); return { ok: true }; }
    default: throw new Error('Unknown tool ' + name);
  }
}

// ---------- Claude ----------
let client = null;
function getClient() {
  if (!settings.key) throw new Error('Add your Claude API key in Settings first.');
  return client ??= new Anthropic({ apiKey: settings.key, dangerouslyAllowBrowser: true });
}

function systemPrompt() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `You are Saaz, a friendly personal voice assistant on the user's phone, like Alexa.
User: ${settings.name || 'unknown name'}. City: ${settings.city || 'unknown (ask if needed for weather)'}. Time zone: ${tz}.
Replies are usually read aloud, so keep them short and conversational (1-4 sentences), no markdown, no tables, no URLs unless asked.
Use the tools to manage to-dos and reminders; for reminders compute the exact local datetime with the correct offset.
Use web search for weather, news, prices, cricket scores, prayer times, and anything current.
A "morning brief" = greeting, today's weather in their city, 3 top headlines (India + world), and their open to-dos and today's reminders.`;
}

async function ask(text) {
  history.push({ role: 'user', content: text });
  const c = getClient();
  const now = new Date();
  for (let i = 0; i < 10; i++) {
    const params = {
      model: settings.model,
      max_tokens: 16000,
      output_config: { effort: 'low' },
      system: systemPrompt() + `\nCurrent local time: ${now.toString()}`,
      tools,
      messages: history,
    };
    // Server-side refusal fallback (not available for Haiku).
    if (!settings.model.startsWith('claude-haiku')) { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
    const res = await c.beta.messages.create(params);
    history.push({ role: 'assistant', content: res.content });

    if (res.stop_reason === 'refusal') return "Sorry, I can't help with that one.";
    if (res.stop_reason === 'pause_turn') continue;
    if (res.stop_reason === 'tool_use') {
      const results = [];
      for (const b of res.content) {
        if (b.type !== 'tool_use') continue;
        try { results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(runTool(b.name, b.input)) }); }
        catch (e) { results.push({ type: 'tool_result', tool_use_id: b.id, content: String(e.message), is_error: true }); }
      }
      history.push({ role: 'user', content: results });
      renderLists();
      continue;
    }
    return res.content.filter(b => b.type === 'text').map(b => b.text).join('').trim() || 'Done.';
  }
  return 'That took too many steps. Please try again.';
}

// Keep history from growing forever: keep the last ~30 messages, starting at a plain user text turn.
function trimHistory() {
  if (history.length <= 40) return;
  let start = history.length - 30;
  while (start < history.length && !(history[start].role === 'user' && typeof history[start].content === 'string')) start++;
  history = history.slice(start);
}

// ---------- Gemini (free) ----------
const GBASE = 'https://generativelanguage.googleapis.com/v1beta';
async function gFetch(path, body) {
  const r = await fetch(GBASE + path, { method: body ? 'POST' : 'GET',
    headers: { 'x-goog-api-key': settings.geminiKey, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = j.error?.message || ('HTTP ' + r.status);
    const err = new Error(r.status === 400 && /API key/i.test(msg) ? 'Your Gemini key looks wrong. Check Settings.' : msg);
    err.status = r.status; throw err;
  }
  return j;
}
const sleep = ms => new Promise(res => setTimeout(res, ms));
const busyErr = e => [429, 500, 502, 503, 504].includes(e.status) || /high demand|overloaded|unavailable|try again/i.test(e.message);

// Google changes model names often, so list the free "Flash" models this key can use, best first.
async function pickGeminiModel() {
  const j = await gFetch('/models?pageSize=200');
  const ok = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map(m => m.name.replace('models/', ''))
    .filter(n => /flash/.test(n) && !/(image|tts|live|audio|thinking|exp|embedding|8b|native)/.test(n));
  const ver = n => parseFloat((n.match(/gemini-(\d+(?:\.\d+)?)/) || [0, 0])[1]);
  const rank = n => (n.includes('lite') ? 1 : 0) + (n.includes('preview') ? 0.5 : 0);
  ok.sort((a, b) => ver(b) - ver(a) || rank(a) - rank(b) || a.length - b.length);
  const list = [...new Set([...ok, 'gemini-flash-latest', 'gemini-flash-lite-latest'])];
  settings.geminiModels = list;
  settings.geminiModel = list[0]; save('settings', settings);
  return settings.geminiModel;
}

// Call generateContent; if a model is busy or out of free quota, wait and retry, then try the next free model.
async function gGenerate(body, onStatus) {
  if (!settings.geminiModels?.length) await pickGeminiModel();
  const models = [settings.geminiModel, ...settings.geminiModels.filter(m => m !== settings.geminiModel)].slice(0, 6);
  let last;
  for (const m of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const j = await gFetch(`/models/${m}:generateContent`, body);
        if (m !== settings.geminiModel) { settings.geminiModel = m; save('settings', settings); }
        return j;
      } catch (e) {
        last = e;
        if (e.status === 404) break;               // model gone: try the next one
        if (!busyErr(e)) throw e;                  // real error: stop
        if (e.status === 429) break;               // this model's free quota is used up: next model
        onStatus?.(`Gemini is busy, retrying${attempt ? ' with another model' : ''}…`);
        await sleep(attempt ? 0 : 2000);
      }
    }
  }
  throw new Error(last?.status === 429
    ? "You've used today's free Gemini limit on every model. It resets daily, so try again later."
    : 'Gemini is very busy right now. Please try again in a few minutes.');
}
const gTools = [{ functionDeclarations: [
  ...tools.filter(t => t.input_schema).map(t => {
    const props = t.input_schema.properties;
    const d = { name: t.name, description: t.description };
    if (Object.keys(props).length) d.parameters = { type: 'object', properties: props, required: t.input_schema.required };
    return d;
  }),
  { name: 'web_search', description: 'Search the web (Google) for anything current: weather, news, scores, prices, prayer times. Returns a short answer.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
] }];
async function geminiSearch(query) {
  const j = await gGenerate({
    contents: [{ role: 'user', parts: [{ text: `Today is ${new Date().toString()}. Answer concisely with facts: ${query}` }] }],
    tools: [{ google_search: {} }] });
  return { answer: (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim() || 'No result.' };
}
async function askGemini(text, onStatus) {
  if (!settings.geminiKey) throw new Error('Add your free Gemini key in Settings first.');
  if (!settings.geminiModels?.length) await pickGeminiModel();
  gHistory.push({ role: 'user', parts: [{ text }] });
  for (let i = 0; i < 10; i++) {
    const j = await gGenerate({
      systemInstruction: { parts: [{ text: systemPrompt() + `\nCurrent local time: ${new Date().toString()}` }] },
      contents: gHistory, tools: gTools }, onStatus);
    const content = j.candidates?.[0]?.content;
    if (!content?.parts?.length) return "Sorry, I couldn't answer that. Try asking another way.";
    gHistory.push({ role: 'model', parts: content.parts }); // keep parts as-is (thought signatures)
    const calls = content.parts.filter(p => p.functionCall);
    if (!calls.length) return content.parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim() || 'Done.';
    const responses = [];
    for (const { functionCall: fc } of calls) {
      let response;
      try { response = fc.name === 'web_search' ? await geminiSearch(fc.args?.query || '') : runTool(fc.name, fc.args || {}); }
      catch (e) { response = { error: String(e.message) }; }
      responses.push({ functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response } });
    }
    gHistory.push({ role: 'user', parts: responses });
    renderLists();
  }
  return 'That took too many steps. Please try again.';
}
function trimGHistory() {
  if (gHistory.length <= 40) return;
  let start = gHistory.length - 30;
  while (start < gHistory.length && !(gHistory[start].role === 'user' && gHistory[start].parts?.[0]?.text)) start++;
  gHistory = gHistory.slice(start);
}

// ---------- chat UI ----------
function addMsg(kind, text) {
  const d = document.createElement('div'); d.className = 'msg ' + kind; d.textContent = text;
  $('#messages').append(d); $('#messages').scrollTop = 1e9; return d;
}
function renderHistory() {
  if (settings.provider === 'gemini') {
    for (const m of gHistory) {
      const t = (m.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
      if (t) addMsg(m.role === 'user' ? 'user' : 'bot', t);
    }
    return;
  }
  for (const m of history) {
    if (m.role === 'user' && typeof m.content === 'string') addMsg('user', m.content);
    if (m.role === 'assistant') { const t = m.content.filter(b => b.type === 'text').map(b => b.text).join('').trim(); if (t) addMsg('bot', t); }
  }
}

let busy = false;
async function submit(text) {
  text = text.trim(); if (!text || busy) return;
  busy = true; $('#input').value = '';
  addMsg('user', text); const thinking = addMsg('bot', '…');
  const gem = settings.provider === 'gemini';
  const before = history.length, gBefore = gHistory.length;
  try {
    const reply = gem ? await askGemini(text, t => (thinking.textContent = '… ' + t)) : await ask(text);
    thinking.textContent = reply; speak(reply);
  } catch (e) {
    history = history.slice(0, before); gHistory = gHistory.slice(0, gBefore); // drop the failed turn so history stays valid
    thinking.textContent = '⚠️ ' + (e.status === 401 ? 'Your API key looks wrong. Check Settings.' : e.message);
  } finally {
    trimHistory(); trimGHistory(); save('history', history); save('gHistory', gHistory); busy = false;
  }
}
$('#composer').onsubmit = e => { e.preventDefault(); submit($('#input').value); };
document.querySelectorAll('#quick button').forEach(b => b.onclick = () => submit(b.dataset.q));

// ---------- voice ----------
function speak(text) {
  if (!settings.speak || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = settings.lang;
  speechSynthesis.speak(u);
}
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
$('#mic').onclick = () => {
  if (!SR) return addMsg('note', 'Voice input is not supported in this browser. Try Chrome on Android or Safari on iPhone.');
  speechSynthesis?.cancel();
  const rec = new SR(); rec.lang = settings.lang; rec.interimResults = false;
  $('#mic').classList.add('listening');
  rec.onresult = e => submit(e.results[0][0].transcript);
  rec.onerror = e => addMsg('note', 'Mic error: ' + e.error);
  rec.onend = () => $('#mic').classList.remove('listening');
  rec.start();
};

// ---------- start ----------
fillSettings(); renderHistory(); renderLists(); checkReminders();
if (settings.provider === 'gemini' ? !settings.geminiKey : !settings.key) addMsg('note', 'Welcome! Open Settings and paste your free Gemini key to get started.');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
