import { quickClock, quickOpen, quickCall, isYes, faceTeach, STOP_WORDS } from './lib/intents.js';
import { makeDraft, sameNotification } from './lib/drafts.js';
import { parseDebit, summarize, scrubExpenses } from './lib/expenses.js';
import { newEyeState, eyeDecide, hiName } from './lib/eye.js';
import Anthropic from '@anthropic-ai/sdk';

// ---------- storage ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

let settings = { voiceMode: 'gemini', naturalVoice: 'hannah', phoneVoice: '', provider: 'groq', groqKey: '', geminiKey: '', geminiModel: '', key: '', name: '', city: '', model: 'claude-opus-5-5', speak: true, lang: 'hi-IN', ...load('settings', {}) };
if (!load('settings', null)?.provider) settings.provider = 'groq';
if (!load('hindiDefault', false)) { settings.lang = 'hi-IN'; save('settings', settings); save('hindiDefault', true); } // speak Hindi by default
let tasks = load('tasks', []);          // {id, text, done, created}
let reminders = load('reminders', []);  // {id, text, at (ISO), fired}
let history = load('history', []);      // Claude API messages (content blocks kept as returned)
let oHistory = load('oHistory', []);
let memo = load('memo', {}); // last things talked about: notifications, contact, app    // Groq (OpenAI-style) messages
let gHistory = load('gHistory', []);    // Gemini contents (parts kept as returned, incl. thought signatures)

// Clean up older builds' stored tool results before sending another turn.
for (const [key, messages] of Object.entries({ history, oHistory, gHistory })) {
  const previous = JSON.stringify(messages);
  if (JSON.stringify(scrubExpenses(messages)) !== previous) save(key, messages);
}

const $ = s => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 9);

// ---------- tabs ----------
$('#tasks-alarms').onclick = () => { if (window.SaazNative?.showAlarms) window.SaazNative.showAlarms(); else toast('Alarms open in the phone Clock app (Android app only)'); };
let curTab = 'voice';
function syncBars() { const dark = curTab === 'voice' && !document.body.classList.contains('drawer-open'); try { window.SaazNative?.setBars?.(dark ? '#08080C' : '#FBF6F1', !dark); } catch {} }
function showTab(name) {
  curTab = name;
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  $('#tab-' + name).classList.add('active');
  $('#view-' + name).classList.add('active');
  if (name === 'tasks') renderLists();
  movePill();
  document.body.classList.toggle('home-dark', name === 'voice');
  syncBars();
}
function movePill() {
  const t = document.querySelector('.tab.active'), p = document.querySelector('.tab-pill'); if (!t || !p) return;
  p.style.transform = `translateX(${t.offsetLeft}px)`; p.style.width = t.offsetWidth + 'px';
}
addEventListener('resize', movePill); setTimeout(movePill, 50);
// ---------- settings side drawer with category pages ----------
const PAGE_TITLES = { home: 'Settings', you: 'Profile & location', ai: 'AI brain', voice: 'Language & wake word', voices: 'Voices', 'v-offline': 'Offline voices', 'v-indic': 'Indic voice', 'v-phone': 'Phone voice', 'v-cartoon': 'Cartoon voice', 'v-gemini': 'Gemini voices', 'v-eleven': 'Signature voice', perms: 'Permissions', check: 'Check & fix', about: 'About & updates' };
let drawerPage = 'home';
const PAGE_PARENT = { 'v-offline': 'voices', 'v-indic': 'voices', 'v-phone': 'voices', 'v-cartoon': 'voices', 'v-gemini': 'voices', 'v-eleven': 'voices' };
function goPage(name) {
  drawerPage = name;
  document.querySelectorAll('.dpage').forEach(p => p.classList.toggle('active', p.dataset.page === name));
  $('#view-settings').classList.toggle('sub', name !== 'home');
  $('#d-title').textContent = PAGE_TITLES[name] || 'Settings';
  $('#settings-msg').textContent = '';
  if (name === 'perms') renderPerms?.();
  if (name === 'check') renderContactDiag?.();
  if (name === 'v-offline' || name === 'v-cartoon') offCatalog();
  if (name === 'v-gemini') renderVoicePicker();
  if (name.startsWith('v') && name !== 'voice') showVoiceMode();
  $('.dbody').scrollTop = 0;
  requestAnimationFrame(() => dotReveal(document.querySelector('.dpage.active')));
}
let sideTimer = 0;
function openSettings(page = 'home', side = 'left') {
  const B = document.body;
  if (!B.classList.contains('drawer-open')) {
    clearTimeout(sideTimer);
    if (B.classList.contains('dr-right') !== (side === 'right')) { // jump to the right side without sliding across the screen
      B.classList.add('dr-jump'); B.classList.toggle('dr-right', side === 'right'); void $('#view-settings').offsetWidth; B.classList.remove('dr-jump');
    }
    B.classList.add('drawer-open'); window.history.pushState({ drawer: 1 }, '');
  }
  $('#d-name').textContent = settings.name ? settings.name + ' ka Saaz' : 'Your Saaz';
  goPage(page); syncBars();
}
function cssReveal(page) {
  if (!page) return;
  page.classList.remove('shimmer'); void page.offsetWidth; page.classList.add('shimmer');
  clearTimeout(cssReveal.t); cssReveal.t = setTimeout(() => page.classList.remove('shimmer'), 900);
}
// Page reveal: dots scatter in, join up into the outline of each row, then the content appears.
let revealRun = 0;
function dotReveal(page) {
  return cssReveal(page); // canvas dots replaced: a dotted shimmer that lives inside each row (overflow hidden), so nothing can spill out
  const cv = $('#dreveal'), drawer = $('#view-settings'); if (!cv || !page || !document.body.classList.contains('drawer-open')) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const dr = drawer.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1), W = dr.width, H = dr.height;
  cv.width = W * dpr; cv.height = H * dpr; const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const items = [...page.querySelectorAll('.drow, .dprofile, .vnow, .vcard, select, input:not([type=checkbox]), textarea, .use-voice, button.secondary, label.row')]
    .map(e => e.getBoundingClientRect()).filter(r => r.width > 20 && r.height > 10 && r.top < dr.bottom && r.bottom > dr.top).slice(0, 14);
  if (!items.length) return;
  const run = ++revealRun, pts = [], per = Math.max(16, Math.floor(300 / items.length));
  const boxes = items.map(r => ({ L: r.left - dr.left, T: r.top - dr.top, w: r.width, h: r.height }));
  const at = (bx, d) => { const { L, T, w, h } = bx, peri = 2 * (w + h); d = ((d % peri) + peri) % peri;
    if (d < w) return [L + d, T + 1.5]; if ((d -= w) < h) return [L + w - 1.5, T + d]; if ((d -= h) < w) return [L + w - d, T + h - 1.5]; d -= w; return [L + 1.5, T + h - d]; };
  boxes.forEach((bx, k) => { const peri = 2 * (bx.w + bx.h);
    for (let i = 0; i < per; i++) { const d = (i / per) * peri; // each dot glides along its own row's border into place
      pts.push({ bx, d, from: d - (40 + Math.random() * 120), delay: k * 0.025 + Math.random() * 0.08, h: 3 + Math.floor(Math.random() * 10), big: Math.random() < .08 }); } });
  const t0 = performance.now(), DUR = 0.55;
  const step = now => {
    if (run !== revealRun || !document.body.classList.contains('drawer-open')) { x.clearRect(0, 0, W, H); return; }
    const t = (now - t0) / 1000; x.clearRect(0, 0, W, H);
    x.save(); x.beginPath(); for (const bx of boxes) x.rect(bx.L, bx.T, bx.w, bx.h); x.clip(); // dots never leave the rows
    const fade = t > 0.38 ? Math.max(0, 1 - (t - 0.38) / (DUR - 0.38)) : 1;
    for (const p of pts) {
      const k = Math.min(1, Math.max(0, (t - p.delay) / 0.3)), e = 1 - Math.pow(1 - k, 3);
      if (k <= 0) continue;
      const [px, py] = at(p.bx, p.from + (p.d - p.from) * e);
      const d = (p.big ? 9 : 6) * (0.9 + 0.1 * Math.sin(t * 12 + p.h));
      x.globalAlpha = fade * (0.35 + 0.65 * e); x.drawImage(GSPR[p.h], px - d / 2, py - d / 2, d, d);
    }
    x.restore(); x.globalAlpha = 1;
    if (t < DUR) requestAnimationFrame(step); else x.clearRect(0, 0, W, H);
  };
  requestAnimationFrame(step);
}
// Settings drawer: a stream of dots sweeps in, then settles into a slowly turning dotted ring in the corner.
let dfxRun = 0;
function drawerFx() {
  const cv = $('#dfx'); if (!cv) return;
  const dpr = Math.min(2, devicePixelRatio || 1), W = cv.offsetWidth, H = cv.offsetHeight; if (!W) return;
  cv.width = W * dpr; cv.height = H * dpr; const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
  const run = ++dfxRun, cx = W - 37, cy = 35, R = 30, N = 120, t0 = performance.now();
  const cols = ['#f97316', '#e11d48', '#1c1917', '#fdba74'];
  const ps = Array.from({ length: N }, (_, i) => ({ u: i / N, d: Math.random() * 0.5, j: Math.random(), c: i % 4 }));
  const step = now => {
    if (run !== dfxRun || !document.body.classList.contains('drawer-open')) { x.clearRect(0, 0, W, H); return; }
    const t = (now - t0) / 1000; x.clearRect(0, 0, W, H);
    for (const p of ps) {
      const k = Math.min(1, Math.max(0, (t - p.d) / 1.1)), e = 1 - Math.pow(1 - k, 3); // ease-out
      const a = p.u * 6.283 + t * 0.25, rr = R * (1 + (p.j - 0.5) * 0.12);
      const ex = cx + Math.cos(a) * rr, ey = cy + Math.sin(a) * rr;
      const sx = -20, sy = H * (0.35 + p.u * 0.5); // start: a stream from the left edge
      const mx = W * 0.5, my = H * 0.15 + p.j * 60; // curve through the top
      const px = (1 - e) ** 2 * sx + 2 * (1 - e) * e * mx + e * e * ex, py = (1 - e) ** 2 * sy + 2 * (1 - e) * e * my + e * e * ey;
      x.globalAlpha = k <= 0 ? 0 : 0.25 + 0.55 * (1 - e) + 0.2;
      x.fillStyle = cols[p.c]; x.beginPath(); x.arc(px, py, 1.3 + (1 - e) * 0.6, 0, 6.283); x.fill();
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function closeSettings(fromPop) {
  if (!document.body.classList.contains('drawer-open')) return;
  document.body.classList.remove('drawer-open'); syncBars();
  revealRun++; const cv = $('#dreveal'); cv?.getContext('2d').clearRect(0, 0, cv.width, cv.height); document.querySelectorAll('.dpage.revealing').forEach(e => e.classList.remove('revealing'));
  if (!fromPop && window.history.state?.drawer) window.history.back();
}
document.querySelectorAll('.drow').forEach(b => b.onclick = () => goPage(b.dataset.go));
document.querySelectorAll('.menu-btn').forEach(b => b.onclick = () => openSettings());
$('#d-back').onclick = () => document.body.classList.contains('dr-right') && drawerPage === 'you' ? closeSettings() : goPage(PAGE_PARENT[drawerPage] || 'home');
$('#d-close').onclick = () => closeSettings();
$('#scrim').onclick = () => closeSettings();
// Phone back button: go back to the Voice screen (and close pop-up sheets) instead of leaving the app.
$('#tab-settings').onclick = () => openSettings();
for (const name of ['voice', 'chat', 'tasks']) {
  $('#tab-' + name).onclick = () => {
    if (name === curTab) return;
    if (name === 'voice') { if (window.history.state?.tab) window.history.back(); else showTab('voice'); return; }
    if (window.history.state?.tab) window.history.replaceState({ tab: name }, ''); else window.history.pushState({ tab: name }, '');
    showTab(name);
  };
}
addEventListener('popstate', e => {
  if (document.body.classList.contains('drawer-open')) { if (drawerPage !== 'home') { goPage(PAGE_PARENT[drawerPage] || 'home'); window.history.pushState({ drawer: 1 }, ''); } else closeSettings(true); return; }
  for (const id of ['#guide', '#setup']) { const el = $(id); if (el?.classList.contains('show')) { el.classList.remove('show'); if (e.state?.tab) return; } }
  showTab(e.state?.tab || 'voice');
});
function toast(t) {
  let el = $('#toast'); if (!el) { el = document.createElement('div'); el.id = 'toast'; document.body.append(el); }
  el.textContent = t; el.classList.add('show'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), 2200);
}

// ---------- settings ----------
function fillSettings() {
  $('#set-bindaas').checked = !!settings.bindaas;
  $('#set-gaali').checked = settings.gaali !== false; // on by default with Bindaas (he asked for it); he can switch it off $('#gaali-row').style.display = settings.bindaas ? '' : 'none';
  $('#set-gaali').onchange = e => { if (e.target.checked && !confirm('Gaali full on (18+): in Bindaas mode Saaz will swear freely in jokes and roasts, even when you did not swear first. Turn it on?')) { e.target.checked = false; return; } settings.gaali = e.target.checked; save('settings', settings); toast(settings.gaali ? 'Gaali full on 🤬' : 'Gaali off'); history = []; oHistory = []; gHistory = []; save('history', history); save('oHistory', oHistory); save('gHistory', gHistory); };
  $('#set-bindaas').onchange = e => { if (e.target.checked && !confirm('Bindaas mode (18+): Saaz will use slang and roast you with gaali. Are you 18 or older and want this on?')) { e.target.checked = false; return; } settings.bindaas = e.target.checked; save('settings', settings); oHistory = []; gHistory = []; history = []; save('oHistory', oHistory); save('gHistory', gHistory); save('history', history); toast(settings.bindaas ? 'Bindaas mode ON 😎' : 'Bindaas mode OFF'); $('#gaali-row').style.display = settings.bindaas ? '' : 'none'; };
  $('#set-autoloc').checked = settings.autoLoc !== false; $('#loc-now').textContent = geo?.city ? '📍 ' + geo.city + (geo.region ? ', ' + geo.region : '') : '';
  $('#set-wake-strict').value = settings.wakeStrict || '0.7'; $('#set-voice-mode').value = settings.voiceMode; $('#set-gvoice').value = settings.geminiVoice || 'Sulafat'; $('#set-vibe').value = settings.vibe || 'coach'; renderVoicePicker(); $('#set-elkey').value = settings.elKey || ''; $('#el-desc').value = settings.elDesc || EL_DESC; elStatus(); $('#set-off-speed').value = settings.offSpeed || '1'; $('#set-cartoon-engine').value = settings.cartoonEngine || 'auto'; $('#set-cartoon-kid').value = settings.cartoonKid || 'girl'; indicFill(); $('#set-natural').value = settings.naturalVoice; fillPhoneVoices(); showVoiceMode();
  $('#set-provider').value = settings.provider; $('#set-gkey').value = settings.geminiKey; $('#set-qkey').value = settings.groqKey || ''; $('#set-orkey').value = settings.orKey || ''; $('#set-xaikey').value = settings.xaiKey || ''; $('#set-dskey').value = settings.dsKey || ''; showProvider();
  $('#set-key').value = settings.key; $('#set-name').value = settings.name; $('#set-city').value = settings.city; if ($('#set-passengers')) $('#set-passengers').value = settings.passengers || '';
  $('#set-model').value = settings.model; $('#set-speak').checked = settings.speak; $('#set-lang').value = settings.lang;
}
function phoneVoices() {
  const base = (settings.lang || 'en-IN').split('-')[0];
  if (window.SaazNative?.voices) { try { return JSON.parse(window.SaazNative.voices(base)); } catch { return []; } }
  return (window.speechSynthesis?.getVoices() || []).filter(v => v.lang.toLowerCase().startsWith(base)).map(v => ({ name: v.name, label: v.name + ' (' + v.lang + ')' }));
}
function fillPhoneVoices() {
  const sel = $('#set-phone-voice'); sel.innerHTML = '<option value="">Best available</option>';
  for (const v of phoneVoices()) { const o = document.createElement('option'); o.value = v.name; o.textContent = v.label; sel.append(o); }
  sel.value = settings.phoneVoice || '';
}
// ---------- free offline voice (Piper on the phone) ----------
let offVoices = [], offBusy = '';
const offLine = () => /^hi|^ur/.test(settings.lang) ? 'हाय बॉस! मैं साज़ हूँ। ये मेरी फ्री आवाज़ है, बिना इंटरनेट के भी चलती है।' : "Hi boss! I'm Saaz. This is my free voice, and it works even without internet.";
function offCatalog() {
  const N = window.SaazNative;
  if (!N?.piperCatalog) { $('#off-list').innerHTML = '<p class="hint">Needs the latest Saaz Android app: Settings > Check for updates.</p>'; return; }
  if (!N.piperEngine()) { $('#off-list').innerHTML = '<p class="hint">The offline voice engine is missing in this app build. Update Saaz.</p>'; return; }
  N.piperCatalog();
}
function offRender() {
  const box = $('#off-list'); if (!box) return;
  if (!offVoices.length) { box.innerHTML = '<p class="hint">No voices found right now. Check internet and open this page again.</p>'; return; }
  box.innerHTML = offVoices.map(v => {
    const on = settings.offVoice === v.id, mb = Math.round(v.size / 1048576);
    const act = v.installed ? `<button type="button" class="vplay" data-offplay="${v.id}" aria-label="Play"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></button>`
      : offBusy === v.id ? `<span class="offpct" id="offpct">0%</span>` : `<button type="button" class="offdl" data-offdl="${v.id}">⬇ ${mb} MB</button>`;
    return `<div class="vcard${on ? ' on' : ''}" data-off="${v.id}"><span class="vav ${v.gender}">${v.name[0]}</span><span class="vtx"><b>${v.name}</b><small>${v.lang === 'hi' ? 'Hindi' : 'English'} · ${v.gender === 'f' ? 'female' : 'male'}${v.installed ? ' · on phone' : ''}</small></span>${act}</div>`;
  }).join('');
}
window.saazPiper = (ev, a, b) => {
  if (ev === 'catalog') { try { const j = JSON.parse(a); if (j.error) throw new Error(j.error); offVoices = j; } catch (e) { offVoices = []; $('#off-status').textContent = 'Could not load voices: ' + e.message; } offRender(); return; }
  if (ev === 'progress') { const el = $('#offpct'); if (el) el.textContent = (b >= 0 ? b : '…') + '%'; return; }
  if (ev === 'installed') { window.SaazNative?.piperWarm?.(a); offBusy = ''; offVoices.forEach(x => { if (x.id.split(':')[0] === String(a).split(':')[0]) x.installed = true; }); /* Tara + Veer share one download */ settings.offVoice = a; settings.voiceMode = 'offline'; $('#set-voice-mode').value = 'offline'; save('settings', settings); offRender(); $('#off-status').textContent = '✅ Voice ready. Saaz now speaks with it.'; speak(offLine()); return; }
  if (ev === 'done') { clearTimeout(offTimer); if (a) logStop('offline voice ok: ' + a); const f = offDone; offDone = null; f?.(); return; }
  if (ev === 'warnload') { logStop('offline voice could not load: ' + a); return; }
  if (ev === 'error') {
    if (/^download/.test(a)) { offBusy = ''; offRender(); $('#off-status').textContent = '❌ ' + a; return; }
    clearTimeout(offTimer); logStop('offline voice failed (' + a + '), used phone voice'); const f = offDone; offDone = null; if (f) (settings.voiceMode === 'cartoon' ? speakCartoonPhone : speakPhone)(offText, f);
  }
};
$('#off-list').addEventListener('click', e => {
  const N = window.SaazNative, dl = e.target.closest('[data-offdl]'), pl = e.target.closest('[data-offplay]'), card = e.target.closest('[data-off]');
  if (dl) { if (offBusy) return; const r = N.piperDownload(dl.dataset.offdl); if (r === 'started') { offBusy = dl.dataset.offdl; offRender(); $('#off-status').textContent = 'Downloading… keep Saaz open.'; } return; }
  if (pl) { window.SaazNative?.piperWarm?.(pl.dataset.offplay); settings.offVoice = pl.dataset.offplay; save('settings', settings); offRender(); stopSpeaking(); speakOffline(offLine(), null, true); return; }
  if (card) { const v = offVoices.find(x => x.id === card.dataset.off); if (v?.installed) { settings.offVoice = v.id; settings.voiceMode = 'offline'; save('settings', settings); offRender(); stopSpeaking(); speakOffline(offLine(), null, true); } }
});
$('#set-off-speed').onchange = () => { settings.offSpeed = $('#set-off-speed').value; save('settings', settings); };
let offDone = null, offText = '', offTimer = 0;
function speakOffline(text, onDone, force) {
  const N = window.SaazNative;
  offText = text; const done = offDone = onDone || (() => {});
  clearTimeout(offTimer);
  // safety net: if the offline voice never finishes, say it with the phone voice instead of staying silent
  offTimer = setTimeout(() => { if (offDone !== done) return; offDone = null; logStop('offline voice took too long, used phone voice'); N?.stopSpeaking?.(); speakPhone(text, done); }, 20000 + text.length * 120);
  const r = N?.piperSpeak ? N.piperSpeak(settings.offVoice, text, parseFloat(settings.offSpeed || '1')) : 'noengine';
  if (r !== 'ok') { offDone = null; if (force) toast(r === 'missing' ? 'Download the voice first' : 'Offline voice not available in this app build'); speakPhone(text, onDone); }
}
if (!settings.voiceDefaultV2) { settings.voiceDefaultV2 = true; if (!['cartoon', 'indic', 'eleven'].includes(settings.voiceMode)) settings.voiceMode = 'gemini'; save('settings', settings); } // Gemini first, offline then phone as backup
if (settings.voiceMode === 'indic') setTimeout(() => window.indicWake?.(), 2000);
if (['offline', 'cartoon', 'gemini'].includes(settings.voiceMode) && settings.offVoice) setTimeout(() => window.SaazNative?.piperWarm?.(settings.offVoice), 1500);
// ---------- 🧸 cartoon voice: an original cute little-girl voice ----------
const CARTOON_HI = 'हाय हाय बॉस! मैं हूँ आपकी छोटी सी साज़! बताओ ना, आज हम क्या मज़ेदार काम करें?';
function cartoonEngine() {
  const e = settings.cartoonEngine || 'auto';
  const gem = settings.geminiKey && Date.now() > geminiTtsOffUntil, off = !!cartoonOffVoice() && !!window.SaazNative?.piperSpeakPitch;
  if (e === 'gemini') return gem ? 'gemini' : off ? 'offline' : 'phone';
  if (e === 'offline') return off ? 'offline' : 'phone';
  if (e === 'phone') return 'phone';
  return gem ? 'gemini' : off ? 'offline' : 'phone';
}
function cartoonOffVoice() {
  const N = window.SaazNative; if (!N?.piperInstalled) return '';
  const pref = settings.cartoonKid === 'boy' ? ['hi_IN-pratham-medium', 'hi_IN-rohan-medium', settings.offVoice] : [settings.offVoice, 'hi_IN-priyamvada-medium'];
  return pref.find(v => v && N.piperInstalled(v)) || '';
}
function speakCartoonLocal(text, onDone) {
  const N = window.SaazNative, cv = cartoonOffVoice(), boy = settings.cartoonKid === 'boy';
  if (cv && N?.piperSpeakPitch && (settings.cartoonEngine || 'auto') !== 'phone') {
    offText = text; const done = offDone = onDone || (() => {}); clearTimeout(offTimer);
    offTimer = setTimeout(() => { if (offDone !== done) return; offDone = null; N.stopSpeaking?.(); speakCartoonPhone(text, done); }, 20000 + text.length * 120);
    if (N.piperSpeakPitch(cv, text, 1.06, boy && /pratham|rohan/.test(cv) ? 1.6 : 1.45) === 'ok') return;
    offDone = null; clearTimeout(offTimer);
  }
  speakCartoonPhone(text, onDone);
}
function speakCartoonPhone(text, onDone) {
  if (NATIVE?.speakPitched) {
    const done = () => { if (nativeSpoken === done) { nativeSpoken = null; onDone?.(); } };
    nativeSpoken = done;
    const started = Date.now(), poll = setInterval(() => { if (nativeSpoken !== done) return clearInterval(poll); const t = Date.now() - started; if ((!NATIVE.isSpeaking() && t > 1500) || t > 120000) { clearInterval(poll); done(); } }, 700);
    NATIVE.speakPitched(text, settings.lang, settings.phoneVoice || '', settings.cartoonKid === 'boy' ? 1.55 : 1.7, 1.05); return;
  }
  if (!NATIVE && 'speechSynthesis' in window) {
    speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = settings.lang; u.pitch = 1.9; u.rate = 1.05;
    const v = speechSynthesis.getVoices().find(v => v.lang.replace('_', '-') === settings.lang && /female|google/i.test(v.name)); if (v) u.voice = v;
    u.onend = u.onerror = () => onDone?.(); speechSynthesis.speak(u); return;
  }
  speakPhone(text, onDone);
}
function speakCartoon(text, onDone) {
  const e = cartoonEngine();
  const boy = settings.cartoonKid === 'boy';
  if (e === 'gemini') return speakGemini(text, onDone, boy ? 'Puck' : 'Leda', boy ? 'cartoonBoy' : 'cartoon');
  speakCartoonLocal(text, onDone);
}
$('#set-cartoon-kid').onchange = () => { settings.cartoonKid = $('#set-cartoon-kid').value; save('settings', settings); $('#cartoon-test').click(); };
$('#set-cartoon-engine').onchange = () => { settings.cartoonEngine = $('#set-cartoon-engine').value; save('settings', settings); };
$('#cartoon-test').onclick = () => {
  if (!settings.geminiKey && $('#set-gkey')?.value.trim()) settings.geminiKey = $('#set-gkey').value.trim();
  stopSpeaking(); const e = cartoonEngine();
  $('#cartoon-status').textContent = 'Playing with: ' + ({ gemini: 'Gemini', offline: 'offline voice', phone: 'phone voice' })[e] + (e === 'phone' && !settings.offVoice ? '. Tip: for a nicer free voice, tap 🆓 Offline and download Priyamvada first.' : '');
  const boy = settings.cartoonKid === 'boy';
  speakCartoon(/^hi|^ur/.test(settings.lang) ? (boy ? 'हे हे बॉस! मैं आपका नन्हा साज़ हूँ! चलो ना, आज कुछ शरारत वाला मज़ेदार काम करते हैं!' : CARTOON_HI) : (boy ? "Hehe boss! I'm your little Saaz! Come on, let's do something fun today!" : "Hiii boss! I'm your little Saaz! So, what fun thing shall we do today?"));
};
// ---------- 🇮🇳 Indic voice (AI4Bharat Indic Parler-TTS on the user's free Hugging Face server) ----------
const INDIC_DESC = {
  divya: 'Divya speaks in a sweet, warm and friendly voice with a slightly high pitch at a moderate pace. Very clear audio, close-sounding recording with no background noise.',
  rohit: 'Rohit speaks in a calm, friendly and warm voice at a moderate pace. Very clear audio, close-sounding recording with no background noise.',
  kid: 'A young child speaks in a cheerful, playful and very high-pitched voice, full of joy, at a slightly fast pace with clear Hindi pronunciation. Very clear audio, close-sounding recording with no background noise.' };
const indicUrl = () => (($('#set-indic-url')?.value.trim() || settings.indicUrl || '').replace(/\/+$/, ''));
const indicDesc = () => settings.indicPreset === 'custom' ? (settings.indicDesc || INDIC_DESC.divya) : INDIC_DESC[settings.indicPreset || 'divya'];
let indicOffUntil = 0;
const linkedVoice = () => ['tara', 'veer'].includes(settings.indicPreset) ? settings.indicPreset : '';
async function indicAudio(text, ms) {
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), ms);
  try {
    const lv = linkedVoice(); // Tara / Veer: Saaz Linked voices (Kokoro + Saaz pitch & loudness shaping)
    const r = await fetch(indicUrl() + (lv ? '/linked' : '/tts'), { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json', ...(settings.indicKey ? { 'x-saaz-key': settings.indicKey } : {}) }, body: JSON.stringify(lv ? { text, voice: lv } : { text, description: indicDesc() }) });
    if (!r.ok) { let m = ''; try { m = (await r.json()).error || ''; } catch {} throw new Error(r.status + (m ? ': ' + m : '')); }
    return { url: URL.createObjectURL(await r.blob()), secs: r.headers.get('x-gen-seconds') };
  } finally { clearTimeout(to); }
}
function speakBackup(text, onDone) { // the voice to use when the Indic server is slow or asleep
  if (settings.offVoice && NATIVE?.piperSpeak && NATIVE.piperInstalled?.(settings.offVoice)) return speakOffline(text, onDone);
  speakPhone(text, onDone);
}
// Tara / Veer (Saaz Linked): fast GPU server first (Modal), then the free Hugging Face server, then the backup voice.
// Sentence streaming: the first sentence is requested at once and starts playing while the rest are being made.
const linkedServers = () => [settings.linkedUrl, settings.indicUrl].map(u => (u || '').replace(/\/+$/, '')).filter(Boolean);
let linkedWarmAt = 0;
window.linkedWarm = () => { if (!linkedVoice() || settings.voiceMode !== 'indic' || Date.now() - linkedWarmAt < 30000) return; linkedWarmAt = Date.now(); const u = linkedServers()[0]; if (u) fetch(u + '/warm').catch(() => {}); };
async function linkedPart(text, ms) {
  let last;
  for (const u of linkedServers()) {
    const ac = new AbortController(), to = setTimeout(() => ac.abort(), ms);
    try {
      const r = await fetch(u + '/linked', { method: 'POST', signal: ac.signal, headers: { 'Content-Type': 'application/json', ...(settings.indicKey ? { 'x-saaz-key': settings.indicKey } : {}) }, body: JSON.stringify({ text, voice: linkedVoice() }) });
      if (!r.ok) throw new Error(String(r.status));
      return URL.createObjectURL(await r.blob());
    } catch (e) { last = e; } finally { clearTimeout(to); }
  }
  throw last || new Error('no server');
}
// Play one clip: resolves when it ends, rejects if it can't play (so the caller falls back instead of skipping words).
function playClip(url) {
  return new Promise((res, rej) => {
    const el = curAudio = new Audio(url);
    el.onended = () => { URL.revokeObjectURL(url); res(); };
    el.onerror = () => { URL.revokeObjectURL(url); rej(new Error('audio error')); };
    el.play().catch(e => { URL.revokeObjectURL(url); rej(e); });
  });
}
async function speakLinked(text, onDone) {
  const token = ++speakToken;
  const parts = (text.match(/[^।.!?]+[।.!?]*/g) || [text]).map(x => x.trim()).filter(Boolean);
  const jobs = parts.map((p, i) => i === 0 ? linkedPart(p, 12000) : null);
  const quiet = j => { j?.catch?.(() => {}); return j; }; // a prefetch that fails is handled when its turn comes
  quiet(jobs[0]);
  let i = 0;
  try {
    for (; i < parts.length; i++) {
      if (i + 1 < parts.length && !jobs[i + 1]) jobs[i + 1] = quiet(linkedPart(parts[i + 1], 20000)); // make the next one while this one plays
      const url = await jobs[i];
      if (token !== speakToken) return;
      if (i === 0) lap('Linked voice ready');
      await playClip(url);
      if (token !== speakToken) return;
    }
    curAudio = null; onDone?.();
  } catch (e) {
    if (token !== speakToken) return;
    curAudio = null;
    logStop('Tara/Veer voice failed (' + (e.name === 'AbortError' ? 'too slow' : e.message) + '), used backup voice');
    speakBackup(parts.slice(i).join(' ') || text, onDone); // only what was not spoken yet
  }
}
async function speakIndic(text, onDone) {
  if (linkedVoice() && linkedServers().length) return speakLinked(text, onDone);
  const token = ++speakToken;
  if (text.length > (linkedVoice() ? 1200 : 220) || Date.now() < indicOffUntil) return speakBackup(text, onDone);
  try {
    const a = await indicAudio(text, linkedVoice() ? 20000 : 45000);
    if (token !== speakToken) return;
    await playClip(a.url);
    if (token !== speakToken) return;
    curAudio = null; onDone?.();
  } catch (e) {
    if (token !== speakToken) return;
    curAudio = null;
    if (/^(503|5\d\d)|Failed to fetch|abort/i.test(e.message || e.name)) indicOffUntil = Date.now() + 3 * 60 * 1000;
    logStop('Indic voice ' + (e.name === 'AbortError' ? 'too slow' : 'failed (' + e.message + ')') + ', used backup voice');
    speakBackup(text, onDone);
  }
}
window.indicWake = () => { if (indicUrl()) fetch(indicUrl() + '/').catch(() => {}); }; // wakes a sleeping server early
function indicFill() {
  $('#set-linked-url').value = settings.linkedUrl || ''; $('#set-indic-url').value = settings.indicUrl || ''; $('#set-indic-key').value = settings.indicKey || '';
  $('#set-indic-preset').value = settings.indicPreset || 'divya'; $('#indic-desc').value = settings.indicDesc || INDIC_DESC.divya;
  $('#indic-desc-box').style.display = settings.indicPreset === 'custom' ? '' : 'none';
}
['#set-indic-url', '#set-indic-key', '#set-indic-preset', '#indic-desc', '#set-linked-url'].forEach(id => $(id).onchange = () => {
  Object.assign(settings, { linkedUrl: $('#set-linked-url').value.trim().replace(/\/+$/, ''), indicUrl: $('#set-indic-url').value.trim().replace(/\/+$/, ''), indicKey: $('#set-indic-key').value.trim(), indicPreset: $('#set-indic-preset').value, indicDesc: $('#indic-desc').value.trim() });
  save('settings', settings); indicFill();
});
$('#indic-test').onclick = async () => {
  if (linkedVoice() && linkedServers().length) { const st = $('#indic-status'), t0 = Date.now(); st.textContent = '⏳ Bana raha hoon…'; stopSpeaking();
    try { const u = await linkedPart('जी बॉस, मैं साज़ हूँ। आज आपके लिए क्या करूँ?', 60000); st.textContent = '✅ ' + ((Date.now() - t0) / 1000).toFixed(1) + 's me bana (pehli baar server jaagne me zyada lagta hai).'; const el = curAudio = new Audio(u); el.play().catch(() => {}); }
    catch (e) { st.textContent = '❌ Server tak nahi pahunch paya (' + (e.name === 'AbortError' ? 'bahut der' : e.message) + '). Address check karo.'; } return; }
  if (!indicUrl()) { $('#indic-status').textContent = 'No server set. For free Tara/Veer use Voices > Offline (no server needed).'; return; }
  stopSpeaking(); const st = $('#indic-status'), t0 = Date.now(), btn = $('#indic-test'); btn.disabled = true;
  const tick = setInterval(() => { st.textContent = '⏳ Making the voice… ' + Math.round((Date.now() - t0) / 1000) + 's (first time after sleep can take 1-2 minutes)'; }, 1000);
  try {
    let health = null; try { health = await (await fetch(indicUrl() + '/')).json(); } catch {}
    if (health && !health.ready) throw new Error(health.error ? 'server error: ' + health.error : 'server is still starting (downloading the model). Try again in a few minutes.');
    const kid = settings.indicPreset === 'kid', a = await indicAudio(kid ? 'हे हे बॉस! मैं हूँ आपका नन्हा साज़। चलो ना, आज कुछ मज़ेदार करते हैं!' : 'नमस्ते बॉस! मैं साज़ हूँ। बताइए, आज मैं आपकी क्या मदद करूँ?', 180000);
    clearInterval(tick); st.textContent = '✅ Made in ' + (a.secs || Math.round((Date.now() - t0) / 1000)) + 's.';
    const el = curAudio = new Audio(a.url); el.play().catch(() => {});
  } catch (e) { clearInterval(tick); st.textContent = '❌ ' + (e.name === 'AbortError' ? 'Took too long. The server may be waking up: try again in a minute.' : /Failed to fetch/.test(e.message) ? 'Could not reach the server. Check the address.' : e.message); }
  btn.disabled = false;
};
// ---------- ElevenLabs signature voice ----------
const EL_DESC = 'A young Indian woman in her mid-20s with a clean, sweet and warm voice. Speaks natural Hinglish, Hindi mixed with English, with a soft North Indian accent. Friendly, smiling and caring, like a close friend helping you. Clear studio-quality recording, relaxed conversational pace, gentle and expressive, never robotic.';
const EL_SAMPLE = 'हाय बॉस! मैं साज़ हूँ, आपकी अपनी assistant. बताइए, आज क्या करना है? Alarm लगाना हो, किसी को call करना हो, या बस थोड़ी सी बातें करनी हों, मैं हमेशा आपके साथ हूँ। चलिए, आज का दिन शानदार बनाते हैं!';
let elOffUntil = 0, elPrev = [];
const elKey = () => $('#set-elkey')?.value.trim() || settings.elKey || '';
function elStatus(t) { const el = $('#el-status'); if (el) el.textContent = t || (settings.elVoiceId ? '✅ Saaz voice is set' + (settings.elVoiceName ? ': ' + settings.elVoiceName : '') + '. Create new ones any time.' : 'No voice yet: add the key and tap Create.'); }
async function elFetch(path, body) {
  const r = await fetch('https://api.elevenlabs.io' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'xi-api-key': elKey() }, body: JSON.stringify(body) });
  if (!r.ok) { let m = ''; try { const j = await r.json(); m = j.detail?.message || j.detail?.status || (typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail || j)); } catch {} throw new Error(r.status + (m ? ': ' + m : '')); }
  return r;
}
$('#set-elkey').onchange = () => { settings.elKey = $('#set-elkey').value.trim(); save('settings', settings); };
$('#el-desc').onchange = () => { settings.elDesc = $('#el-desc').value.trim(); save('settings', settings); };
$('#el-design').onclick = async () => {
  if (!elKey()) { toast('Paste your ElevenLabs key first'); return; }
  settings.elKey = elKey(); settings.elDesc = $('#el-desc').value.trim() || EL_DESC; save('settings', settings);
  const btn = $('#el-design'); btn.disabled = true; elStatus('Designing 3 voices… (10-30 seconds)'); $('#el-previews').innerHTML = '';
  try {
    const r = await elFetch('/v1/text-to-voice/design?output_format=mp3_44100_128', { voice_description: settings.elDesc, text: EL_SAMPLE, model_id: 'eleven_multilingual_ttv_v2', guidance_scale: 4 });
    const j = await r.json(); elPrev = j.previews || [];
    $('#el-previews').innerHTML = elPrev.map((p, i) => `<div class="vcard" data-el="${i}"><span class="vav f">${i + 1}</span><span class="vtx"><b>Voice ${i + 1}</b><small>Tap ▶ to hear, tap card to choose</small></span><button type="button" class="vplay" data-elplay="${i}"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></button></div>`).join('');
    elStatus(elPrev.length ? 'Listen to all 3, then tap the one you like.' : 'No voices came back, try again.');
  } catch (e) { elStatus('❌ ' + (/401/.test(e.message) ? 'Key not accepted. Check the key and its permissions.' : e.message)); }
  btn.disabled = false;
};
$('#el-previews').addEventListener('click', async e => {
  const pl = e.target.closest('[data-elplay]'), card = e.target.closest('[data-el]');
  if (pl) { const p = elPrev[+pl.dataset.elplay]; stopSpeaking(); document.querySelectorAll('.vplay.busy').forEach(b => b.classList.remove('busy')); pl.classList.add('busy');
    const a = curAudio = new Audio(`data:${p.media_type || 'audio/mpeg'};base64,${p.audio_base_64}`); a.onended = a.onerror = () => pl.classList.remove('busy'); a.play().catch(() => pl.classList.remove('busy')); return; }
  if (!card) return;
  const i = +card.dataset.el, p = elPrev[i]; elStatus('Saving voice ' + (i + 1) + '…');
  try {
    const r = await elFetch('/v1/text-to-voice', { voice_name: 'Saaz ' + new Date().toISOString().slice(0, 10) + ' #' + (i + 1), voice_description: settings.elDesc || EL_DESC, generated_voice_id: p.generated_voice_id });
    const j = await r.json(); settings.elVoiceId = j.voice_id; settings.elVoiceName = 'Voice ' + (i + 1); settings.voiceMode = 'eleven'; $('#set-voice-mode').value = 'eleven'; save('settings', settings);
    document.querySelectorAll('#el-previews .vcard').forEach(c => c.classList.toggle('on', c === card)); elStatus(); toast('Saaz has a new voice'); speak(settings.lang?.startsWith('hi') ? 'हाय बॉस! अब मैं इसी आवाज़ में बोलूँगी।' : 'Hi boss! I will speak in this voice from now on.');
  } catch (e) { elStatus('❌ ' + (/voice.?limit|maximum|slots/i.test(e.message) ? 'Your ElevenLabs voice slots are full. Delete an old voice on elevenlabs.io and try again.' : e.message)); }
});
async function speakEleven(text, onDone) {
  const token = ++speakToken;
  try {
    const ck = 'el|' + settings.elVoiceId + '|' + text; let url = text.length <= 40 ? ttsCache.get(ck) : null;
    if (!url) {
      const r = await elFetch(`/v1/text-to-speech/${settings.elVoiceId}?output_format=mp3_44100_128`, { text, model_id: 'eleven_flash_v2_5', voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.25, use_speaker_boost: true } });
      url = URL.createObjectURL(await r.blob());
      if (text.length <= 40) { ttsCache.set(ck, url); if (ttsCache.size > 40) ttsCache.delete(ttsCache.keys().next().value); }
    }
    if (token !== speakToken) return;
    await new Promise(res => { const a = curAudio = new Audio(url); a.onended = a.onerror = () => { if (![...ttsCache.values()].includes(url)) URL.revokeObjectURL(url); res(); }; a.play().catch(res); });
    if (token !== speakToken) return;
    curAudio = null; onDone?.();
  } catch (e) {
    if (token !== speakToken) return;
    if (/^(401|402|429)|quota|credits/i.test(e.message)) { elOffUntil = Date.now() + 6 * 3600 * 1000; toast('ElevenLabs free limit reached, using backup voice'); }
    logStop('ElevenLabs voice failed (' + e.message + '), used backup voice');
    if (settings.geminiKey && Date.now() > geminiTtsOffUntil) speakGemini(text, onDone); else speakPhone(text, onDone);
  }
}
const GVOICES = [
  ['Sulafat', 'Warm', 'f'], ['Achird', 'Friendly', 'm'], ['Leda', 'Youthful', 'f'], ['Aoede', 'Breezy', 'f'], ['Autonoe', 'Bright', 'f'],
  ['Zephyr', 'Bright', 'f'], ['Laomedeia', 'Upbeat', 'f'], ['Despina', 'Smooth', 'f'], ['Vindemiatrix', 'Gentle', 'f'], ['Kore', 'Firm', 'f'],
  ['Puck', 'Upbeat', 'm'], ['Sadachbia', 'Lively', 'm'], ['Charon', 'Calm', 'm'], ['Fenrir', 'Excitable', 'm'], ['Umbriel', 'Easy-going', 'm']];
const previewCache = {};
function renderVoicePicker() {
  const box = $('#vpick'); if (!box) return;
  const cur = $('#set-gvoice').value || 'Sulafat';
  box.innerHTML = GVOICES.map(([n, d, g]) => `<div class="vcard${n === cur ? ' on' : ''}" data-v="${n}" role="button" tabindex="0"><span class="vav ${g}">${n[0]}</span><span class="vtx"><b>${n}</b><small>${d} · ${g === 'f' ? 'female' : 'male'}</small></span><button type="button" class="vplay" data-play="${n}" aria-label="Play ${n}"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></button></div>`).join('');
}
$('#vpick').addEventListener('click', e => {
  const play = e.target.closest('[data-play]'), card = e.target.closest('.vcard');
  if (play) { previewVoice(play.dataset.play, play); return; }
  if (card) { $('#set-gvoice').value = card.dataset.v; settings.geminiVoice = card.dataset.v; save('settings', settings); renderVoicePicker(); previewVoice(card.dataset.v, card.querySelector('.vplay')); }
});
$('#set-vibe').onchange = () => { settings.vibe = $('#set-vibe').value; save('settings', settings); for (const k in previewCache) delete previewCache[k]; };
function previewLine() {
  const n = settings.name ? settings.name.split(' ')[0] : 'boss';
  return /^hi|^ur/.test(settings.lang) ? `हाय ${n}! मैं साज़ हूँ। बताइए, आज किस चीज़ की तैयारी कर रहे हैं? कोई exam है क्या?` : `Hi ${n}! I'm Saaz. So tell me, are you preparing for any exam these days?`;
}
async function previewVoice(v, btn) {
  if (!settings.geminiKey && !$('#set-gkey')?.value.trim()) { toast('Add your free Gemini key in AI settings first'); return; }
  stopSpeaking();
  document.querySelectorAll('.vplay.busy').forEach(b => b.classList.remove('busy'));
  btn?.classList.add('busy');
  const key = v + '|' + (settings.vibe || 'coach') + '|' + settings.lang;
  try {
    const url = previewCache[key] || (previewCache[key] = await geminiAudio(previewLine(), v, settings.geminiKey || $('#set-gkey').value.trim()));
    const a = curAudio = new Audio(url); a.onended = a.onerror = () => btn?.classList.remove('busy'); await a.play();
  } catch (e) { btn?.classList.remove('busy'); delete previewCache[key]; toast(/429/.test(e.message) ? 'Gemini voice daily free limit reached, try tomorrow' : 'Could not play: ' + e.message); }
}
const VOICE_NAMES = { offline: '🆓 Offline voice', indic: '🇮🇳 Indic voice', phone: '📱 Phone voice', natural: '📱 Phone voice', cartoon: '🧸 Cartoon voice', gemini: '✨ Gemini voice', eleven: '💎 Signature voice' };
function showVoiceMode() {
  const m = $('#set-voice-mode').value;
  document.querySelectorAll('.vrow[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  document.querySelectorAll('.use-voice').forEach(b => { const on = b.dataset.use === m; b.classList.toggle('on', on); b.textContent = on ? '✓ Saaz is using this voice' : 'Use this voice'; });
  const nm = VOICE_NAMES[m] || m; if ($('#vnow')) $('#vnow').innerHTML = 'Now speaking with: <b>' + nm + '</b>'; if ($('#voice-now-small')) $('#voice-now-small').textContent = 'Now: ' + nm;
  try { $('#tts-engine').textContent = window.SaazNative?.ttsEngine ? 'Phone speech engine: ' + window.SaazNative.ttsEngine() + '. For the best phone voice pick an "(online, most natural)" voice below.' : ''; } catch {}
}
document.querySelectorAll('.use-voice').forEach(b => b.onclick = () => { $('#set-voice-mode').value = b.dataset.use; settings.voiceMode = b.dataset.use; save('settings', settings); showVoiceMode(); toast('Voice changed'); if (b.dataset.use === 'indic') window.indicWake?.(); });
$('#get-voices').onclick = () => window.SaazNative?.installVoices ? window.SaazNative.installVoices() : window.SaazNative?.openUrl?.('market://details?id=com.google.android.tts');
$('#set-voice-mode').onchange = showVoiceMode;
$('#set-lang').onchange = () => { settings.lang = $('#set-lang').value; fillPhoneVoices(); };
window.speechSynthesis && (speechSynthesis.onvoiceschanged = fillPhoneVoices);
$('#test-voice').onclick = () => {
  const prev = { ...settings };
  Object.assign(settings, { speak: true, lang: $('#set-lang').value, wakeStrict: $('#set-wake-strict').value, voiceMode: $('#set-voice-mode').value, geminiVoice: $('#set-gvoice').value, vibe: $('#set-vibe').value, naturalVoice: $('#set-natural').value, phoneVoice: $('#set-phone-voice').value, groqKey: $('#set-qkey').value.trim() || settings.groqKey, geminiKey: $('#set-gkey').value.trim() || settings.geminiKey });
  speak(settings.lang.startsWith('hi') ? 'नमस्ते बॉस! मैं साज़ हूँ। बताइए, आज मैं आपकी क्या मदद करूँ?' : `Hi${settings.name ? ' ' + settings.name : ''}! I'm Saaz, your personal assistant. How can I help you today?`, () => {});
  settings = prev;
};
function showProvider() {
  const v = $('#set-provider').value;
  $('#groq-box').style.display = v === 'groq' ? '' : 'none';
  $('#gemini-box').style.display = v === 'gemini' || v === 'groq' ? '' : 'none';
  $('#claude-box').style.display = v === 'claude' ? '' : 'none';
}
$('#set-provider').onchange = showProvider;
$('#save-settings').onclick = async () => {
  const gk = $('#set-gkey').value.trim();
  settings = { ...settings, passengers: ($('#set-passengers')?.value || '').trim(), wakeStrict: $('#set-wake-strict').value, bindaas: $('#set-bindaas').checked, autoLoc: $('#set-autoloc').checked, voiceMode: $('#set-voice-mode').value, geminiVoice: $('#set-gvoice').value, vibe: $('#set-vibe').value, naturalVoice: $('#set-natural').value, phoneVoice: $('#set-phone-voice').value, provider: $('#set-provider').value, groqKey: $('#set-qkey').value.trim(), orKey: $('#set-orkey').value.trim(), xaiKey: $('#set-xaikey').value.trim(), dsKey: $('#set-dskey').value.trim(), geminiKey: gk, geminiModel: gk === settings.geminiKey ? settings.geminiModel : '', geminiModels: gk === settings.geminiKey ? settings.geminiModels : [], key: $('#set-key').value.trim(), name: $('#set-name').value.trim(), city: $('#set-city').value.trim(),
    model: $('#set-model').value, speak: $('#set-speak').checked, lang: $('#set-lang').value };
  save('settings', settings); client = null; updateLocation(true); window.SaazNative?.setWakeStrict?.(+settings.wakeStrict || 0.8);
  $('#settings-msg').textContent = 'Saved.';
  if (settings.provider === 'groq') $('#settings-msg').textContent = settings.groqKey ? 'Saved. Using Groq (free, fast).' + (settings.geminiKey ? ' Gemini is the backup.' : '') : 'Saved. Paste your free Groq key to start.';
  if (settings.geminiKey && (settings.provider === 'gemini' || !settings.geminiModels?.length)) {
    try { await pickGeminiModel(); if (settings.provider === 'gemini') $('#settings-msg').textContent = 'Saved. Using ' + settings.geminiModel + ' (free).'; }
    catch (e) { $('#settings-msg').textContent = 'Saved, but the Gemini key did not work: ' + e.message; toast('⚠️ Gemini key did not work'); return; }
  }
  $('#v-badge').textContent = { groq: 'Groq · free', gemini: 'Gemini · free', claude: 'Claude' }[settings.provider] || '';
  const need = ({ groq: settings.groqKey, gemini: settings.geminiKey, claude: settings.key })[settings.provider];
  if (!need) { toast('Saved. Add your key to start.'); return; }
  toast('✓ Settings saved');
  closeSettings(); $('#tab-voice').click(); // back to the main screen
};
$('#notif-btn').onclick = async () => {
  if (!('Notification' in window)) return ($('#settings-msg').textContent = 'This browser does not support notifications.');
  const p = await Notification.requestPermission();
  $('#settings-msg').textContent = p === 'granted' ? 'Notifications allowed.' : 'Notifications not allowed.';
};
$('#clear-chat').onclick = () => { cancelReq(); memo = {}; save('memo', memo); history = []; gHistory = []; oHistory = []; save('oHistory', oHistory); save('history', history); save('gHistory', gHistory); $('#messages').querySelectorAll('.msg').forEach(m => m.remove()); $('#settings-msg').textContent = 'Chat cleared.'; };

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
    li.querySelector('button').onclick = () => { window.SaazNative?.cancelReminder?.(r.id); reminders = reminders.filter(x => x !== r); save('reminders', reminders); renderLists(); };
    rl.append(li);
  }
  renderHome();
}
function renderHome() {
  const now = new Date(), h = now.getHours();
  $('#h-date').textContent = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#h-greet').textContent = (h < 5 ? 'Good night,' : h < 12 ? 'Good morning,' : h < 17 ? 'Good afternoon,' : 'Good evening,');
  $('#h-name').textContent = (settings.name || 'Boss').split(' ')[0];
  $('#avatar').textContent = (settings.name || 'S')[0].toUpperCase();
  const today = reminders.filter(r => !r.fired && new Date(r.at).toDateString() === now.toDateString()).sort((a, b) => a.at.localeCompare(b.at));
  const sl = $('#h-sched-list'); sl.innerHTML = '';
  if (!today.length) sl.innerHTML = '<p class="hempty">Aaj ka koi plan nahi. Bolo: "Saaz, 5 baje yaad dilana"</p>';
  today.slice(0, 4).forEach((r, i) => { const d = document.createElement('div'); d.className = 'hrow'; d.innerHTML = `<span class="htime"></span><span class="hbar" style="--c:${['#ea580c', '#f59e0b', '#f43f5e', '#fb923c'][i % 4]}"></span><span class="htext"></span>`; d.querySelector('.htime').textContent = new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); d.querySelector('.htext').textContent = r.text; sl.append(d); });
  const open = tasks.filter(t => !t.done), tl = $('#h-task-list'); tl.innerHTML = '';
  if (!open.length) tl.innerHTML = '<p class="hempty">Sab kaam ho gaye! Bolo: "list me doodh lena add karo"</p>';
  open.slice(0, 4).forEach(t => { const d = document.createElement('label'); d.className = 'hrow htask'; d.innerHTML = '<input type="checkbox"><span class="hcheck"></span><span class="htext"></span>'; d.querySelector('.htext').textContent = t.text; d.querySelector('input').onchange = () => { t.done = true; save('tasks', tasks); d.classList.add('gone'); setTimeout(renderLists, 350); }; tl.append(d); });
}

// Check reminders every 20s while the app is open.
async function checkReminders() {
  const now = Date.now(); let changed = false;
  for (const r of reminders) {
    if (!r.fired && new Date(r.at).getTime() <= now) {
      r.fired = true; changed = true;
      addMsg('note', '⏰ Reminder: ' + r.text); speak('Reminder: ' + r.text);
      if (!window.SaazNative && 'Notification' in window && Notification.permission === 'granted') {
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
  { name: 'read_notifications', description: "Read the phone's recent notifications (messages, WhatsApp, new emails from Gmail, etc.), newest first. Optional app filter like WhatsApp or Gmail. Android app only.", strict: true,
    input_schema: { type: 'object', properties: { app: { type: 'string' } }, required: [], additionalProperties: false } },
  { name: 'memory', description: "Saaz's long-term memory on the phone. action save: remember a fact the user tells you (where he kept something, a number, a password hint he chooses to share, a birthday...). kind 'birthday' with date MM-DD and name sets a yearly birthday reminder. action find: get everything remembered (then answer from it). action delete: forget an item by id.", strict: true,
    input_schema: { type: 'object', properties: { action: { type: 'string', enum: ['save', 'find', 'delete'] }, text: { type: 'string' }, kind: { type: 'string', enum: ['note', 'birthday'] }, name: { type: 'string' }, date: { type: 'string' }, id: { type: 'string' } }, required: ['action', 'text', 'kind', 'name', 'date', 'id'], additionalProperties: false } },
  { name: 'camera', description: "Saaz's eyes (phone camera). action look: open the camera (if not open) and describe what is in front of it or answer question about it (also says the names of people he taught Saaz). action remember_face: save the face now in front of the camera (or the new face Saaz just asked about) under name (only when the user says who it is, e.g. 'ye mera dost Javed hai', or just 'Arman' after Saaz asked the name); about = how this person is related to the owner, written in third person about the owner as 'malik' (e.g. 'malik ke dost hain', 'malik ke saath rehte hain'), or '' if he did not say. action close: close the camera. action quiet: stop Saaz's own comments about what it sees; action talk: turn them back on. Faces are stored only on the phone.", strict: true,
    input_schema: { type: 'object', properties: { action: { type: 'string', enum: ['look', 'remember_face', 'close', 'quiet', 'talk'] }, question: { type: 'string' }, name: { type: 'string' }, about: { type: 'string' } }, required: ['action', 'question', 'name', 'about'], additionalProperties: false } },
  { name: 'driving_mode', description: 'Turn driving mode on or off. When on, Saaz reads new WhatsApp/SMS messages and incoming callers aloud, even in the background, so the user can reply or answer by voice.', strict: true,
    input_schema: { type: 'object', properties: { on: { type: 'boolean' } }, required: ['on'], additionalProperties: false } },
  { name: 'expenses', description: "How much the user spent, from bank / UPI debit SMS on the phone (stays on the phone). period: 'today', 'week', 'month' (this calendar month) or 'last_month'.", strict: true,
    input_schema: { type: 'object', properties: { period: { type: 'string', enum: ['today', 'week', 'month', 'last_month'] } }, required: ['period'], additionalProperties: false } },
  { name: 'track_order', description: "Order and delivery status from shopping apps (Amazon, Flipkart, Blinkit, BigBasket, Zepto, Myntra, Meesho, JioMart, CityMall...). Uses the order notifications, order SMS and order emails Saaz has seen. app = shop name or empty for all. Saaz reads that app's Orders page quietly in the background (needs Auto-send / accessibility on) and comes back. open = true only if the user wants to SEE the Orders page. Android app only.", strict: true,
    input_schema: { type: 'object', properties: { app: { type: 'string' }, open: { type: 'boolean' } }, required: ['app', 'open'], additionalProperties: false } },
  { name: 'read_email', description: 'Find emails (Gmail, Outlook...) on the phone, newest first. from = sender name with spellings separated by | (e.g. "Imran|इमरान"), empty for all recent emails. open = true to open that email on the phone and get its FULL text (to read aloud or summarise). Android app only.', strict: true,
    input_schema: { type: 'object', properties: { from: { type: 'string' }, open: { type: 'boolean' }, index: { type: 'number' } }, required: [], additionalProperties: false } },
  { name: 'train_seats', description: 'Get LIVE train seat availability (how many seats are available, RAC or waiting list number, per class) between two stations on a date, by reading train booking sites in the background. from_code / to_code = Indian Railways station codes (e.g. NDLS New Delhi, BCT Mumbai Central, CSMT, JAT Jammu Tawi, SVDK Katra, LKO, PNBE, HWH, MAS, SBC); date = YYYY-MM-DD; train = optional train number or name to focus on; cls = optional class like SL, 3A, 2A, 1A, CC, 3E. Android app only. Takes about 10-30 seconds.', strict: true,
    input_schema: { type: 'object', properties: { from_code: { type: 'string' }, to_code: { type: 'string' }, date: { type: 'string' }, train: { type: 'string' }, cls: { type: 'string' } }, required: ['from_code', 'to_code', 'date'], additionalProperties: false } },
  { name: 'open_notification', description: 'Open a notification (like tapping it), e.g. open the WhatsApp chat or email it came from. Use the id from read_notifications.', strict: true,
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } },
  { name: 'reply_message', description: 'Reply to a message notification (WhatsApp, Telegram, SMS) by its id from read_notifications. Prepare the exact draft now with confirmed false. Saaz handles read-back and approval locally.', strict: true,
    input_schema: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' }, confirmed: { type: 'boolean' } }, required: ['id', 'text', 'confirmed'], additionalProperties: false } },
  { name: 'find_contact', description: 'Search phone contacts by name. Pass several spellings separated by | (Hindi/English/nicknames), e.g. "Ammi|Mummy|Mom|Maa" or "Rahul|राहुल". Returns name + number. Android app only.', strict: true,
    input_schema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'], additionalProperties: false } },
  { name: 'get_weather', description: "Current weather and 3-day forecast. Leave place empty for the user's current location.", strict: true,
    input_schema: { type: 'object', properties: { place: { type: 'string' } }, required: [], additionalProperties: false } },
  { name: 'phone_action', description: 'Do something on the phone: play_music or play_youtube (query), call (phone number: places the call directly), whatsapp (phone, text, confirmed false to prepare a draft), whatsapp_call / whatsapp_video_call (phone), open_app / close_app (query = app name, e.g. Instagram, Camera, YouTube), answer_call / decline_call (pick up or reject the ringing phone or WhatsApp call), voice_note (phone, text, confirmed false to prepare a draft in Saaz voice), train_search (from, to = city or station names, date = YYYY-MM-DD: opens live train seat availability), train_book (from, to, date: opens the IRCTC app/site to book; the user logs in and pays), search_in_app (app = app name like YouTube, YouTube Music, Spotify, JioSaavn, Chrome, Google, Maps, Play Store, Amazon, Flipkart, Instagram; query = what to search or play) to search or play something inside that app, set_alarm (hour 0-23, minute, label, optional days like 2,3,4,5,6 where 1=Sunday) to set an alarm in the phone Clock app, show_alarms, navigate (query = destination), open_url (url), search_google (query), set_timer (seconds, label), stop_timer. Use this whenever the user asks to play, call, message, open, navigate, or set a timer.', strict: true,
    input_schema: { type: 'object', properties: {
      action: { type: 'string', enum: ['play_music', 'play_youtube', 'call', 'whatsapp', 'whatsapp_call', 'whatsapp_video_call', 'open_app', 'close_app', 'search_in_app', 'answer_call', 'decline_call', 'voice_note', 'train_search', 'train_book', 'set_alarm', 'show_alarms', 'navigate', 'open_url', 'search_google', 'set_timer', 'stop_timer'] },
      query: { type: 'string' }, app: { type: 'string' }, confirmed: { type: 'boolean' }, from: { type: 'string' }, to: { type: 'string' }, date: { type: 'string' }, phone: { type: 'string' }, text: { type: 'string' }, url: { type: 'string' },
      seconds: { type: 'number' }, label: { type: 'string' }, hour: { type: 'number' }, minute: { type: 'number' }, days: { type: 'string' } }, required: ['action'], additionalProperties: false } },
  { type: 'web_search_20260318', name: 'web_search', max_uses: 5 },
];

let pageWait = null;
window.saazPage = (text, url) => { const f = pageWait; pageWait = null; f?.({ text, url }); };
const SEAT_RE = '(\\bAVL\\b|AVAILABLE|\\bGNWL|\\bWL\\s*\\d|\\bRAC\\s*\\d|REGRET|\\bRLWL|\\bPQWL)';
async function trainSeats({ from_code, to_code, date, train = '', cls = '' }) {
  const N = window.SaazNative;
  if (!N?.readPages) throw new Error('Live seat check needs the latest Saaz app: Settings > Check for updates.');
  const F = String(from_code).trim().toUpperCase(), T = String(to_code).trim().toUpperCase();
  const [y, m, d] = String(date).split('-');
  const urls = [
    `https://www.confirmtkt.com/rbooking-d/trains/from/${F}/to/${T}/${d}-${m}-${y}`,
    `https://www.ixigo.com/search/result/train/${F}/${T}/${d}${m}${y}//1/0/0/0/ALL`,
    `https://www.railyatri.in/booking/trains-between-stations?from_code=${F}&to_code=${T}&journey_date=${d}-${m}-${y}`];
  setMode('thinking', 'Checking live seats…');
  const r = await new Promise(res => { pageWait = res; N.readPages(JSON.stringify(urls), SEAT_RE, 16000); setTimeout(() => { if (pageWait === res) { pageWait = null; res({ text: '', url: '' }); } }, 70000); });
  if (!r.text) return { found: false, note: 'Could not read live availability from the booking sites right now. Tell the user honestly, then offer to open the availability screen (phone_action train_search).' };
  // keep only the lines that matter: train names/numbers, classes and seat status
  const lines = r.text.split('\n').map(l => l.trim()).filter(Boolean), keep = new Set(), re = new RegExp(SEAT_RE + '|\\b\\d{5}\\b|\\b(1A|2A|3A|3E|SL|CC|EC|2S|FC)\\b|Express|Exp\\b|Mail|Rajdhani|Shatabdi|Vande|Duronto|Superfast|SF\\b|\\d{1,2}:\\d{2}', 'i');
  lines.forEach((l, i) => { if (re.test(l)) for (let k = Math.max(0, i - 1); k <= Math.min(lines.length - 1, i + 1); k++) keep.add(k); });
  let text = [...keep].sort((a, b) => a - b).map(i => lines[i]).join('\n');
  if (text.length > 6000) text = text.slice(0, 6000);
  return { found: true, source: (r.url || '').split('/')[2] || '', route: F + ' to ' + T, date, focus_train: train, focus_class: cls, page_text: text,
    how_to_answer: 'From page_text, tell per train and class the status: AVL/AVAILABLE n = n seats free, RAC n, GNWL/WL n = waiting list number, REGRET = no tickets. Speak briefly: the 2-3 best trains (or the asked train/class) like "Rajdhani 3AC me 24 seat khali, Sleeper me waiting 35". Mention this is live from ' + ((r.url || '').split('/')[2] || 'the booking site') + ' and can change.' };
}
let captureWait = null;
window.saazCaptured = t => { const f = captureWait; captureWait = null; f?.(t); };
// ---------- camera: "Saaz, dekho" and known faces (on the phone only) ----------
let faces = load('faces', []); // {id, name, desc: number[128][], at}
let faceApi = null, camStream = null, camWanted = false, pendingFace = null; // pendingFace: the new face Saaz just asked about
async function loadFaceApi() {
  if (faceApi) return faceApi;
  const u = './vendor/face-api.esm.js';
  const fa = await import(u);
  await fa.tf.ready?.();
  await fa.nets.tinyFaceDetector.loadFromUri('./vendor/face-models');
  await fa.nets.faceLandmark68TinyNet.loadFromUri('./vendor/face-models');
  await fa.nets.faceRecognitionNet.loadFromUri('./vendor/face-models');
  return (faceApi = fa);
}
async function openCam() {
  const box = $('#cam'), v = $('#cam-video');
  box.classList.add('show');
  if (camStream) return v;
  if (window.SaazNative && permState().camera === false) { camWanted = true; $('#cam-status').textContent = 'Camera permission do: Allow dabao'; window.SaazNative.requestPerm('camera'); throw new Error('Saaz needs the camera permission. I asked for it: tap Allow and the camera opens by itself.'); }
  if (window.SaazNative && permState().camera === undefined) { box.classList.remove('show'); throw new Error('The camera needs the latest Saaz app: Settings > About > Check for updates.'); }
  if (!navigator.mediaDevices?.getUserMedia) { box.classList.remove('show'); throw new Error('This phone browser cannot open the camera here.'); }
  window.SaazNative?.setCamOpen?.(true);
  const want = settings.camFront ? 'user' : 'environment';
  try { camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: want }, width: { ideal: 960 } }, audio: false }); }
  catch (e) {
    try { camStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); } // some phones reject the facing hint
    catch (e2) { box.classList.remove('show'); logStop('camera failed: ' + e2.name + ' ' + (e2.message || '')); toast('📷 Camera nahi khula: ' + e2.name); throw new Error('Could not open the camera (' + e2.name + '). Check Settings > Permissions > Camera.'); }
  }
  v.style.transform = settings.camFront ? 'scaleX(-1)' : ''; // selfie camera shows like a mirror
  v.srcObject = camStream; await v.play().catch(() => {});
  await new Promise(res => { if (v.readyState >= 2) res(); else v.onloadeddata = res; setTimeout(res, 2500); });
  await new Promise(res => setTimeout(res, 600)); // let exposure settle
  eyeState = newEyeState(); loadObjDet(); startFaceLoop(); // the eye starts watching at once; objects and faces join when their models have loaded
  loadFaceApi().then(async fa => { try { const c = document.createElement('canvas'); c.width = c.height = 64; await fa.detectAllFaces(c, new fa.TinyFaceDetectorOptions({ inputSize: 160 })).withFaceLandmarks(true).withFaceDescriptors(); } catch {} }).catch(() => {}); // warm up once so the first face is instant; face models load, then known people are greeted automatically
  return v;
}
// Scene change: a tiny 16x12 grey picture; when it changes a lot and then holds still, Saaz takes a look.
function sceneSig(v) { const c = document.createElement('canvas'); c.width = 16; c.height = 12; const x = c.getContext('2d'); x.drawImage(v, 0, 0, 16, 12); const d = x.getImageData(0, 0, 16, 12).data, o = []; for (let i = 0; i < d.length; i += 4) o.push((d[i] + d[i + 1] + d[i + 2]) / 3); return o; }
const sigDiff = (a, b) => { if (!a || !b) return 255; let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };
let seenSig = null, prevSig = null, lastComment = 0, lastSeenText = '', noKeyTold = false;
// ---- Robot eye: always watching; movement or a new view triggers a look at once (no waiting for the view to hold still) ----
let eyeBusy = false, eyeRecent = [], moveSince = 0, eyeBackoff = 0;
const geminiThink = m => /gemini-2\.5/.test(m) ? { thinkingBudget: 0 } : /gemini-[3-9]/.test(m) ? { thinkingLevel: 'minimal' } : null;
// Any brain that can see: Gemini, Groq (Llama 4 Scout), OpenRouter free models or Grok.
const visionKey = () => !!(settings.geminiKey || settings.groqKey || settings.orKey || settings.xaiKey);
const GROQ_VISION = 'meta-llama/llama-4-scout-17b-16e-instruct';
// Same picture + prompt to an OpenAI-format brain; the answer comes back shaped like Gemini's so callers don't care who answered.
async function visionOpenAI(brain, model, parts, maxTokens, signal) {
  const content = parts.map(p => p.inline_data ? { type: 'image_url', image_url: { url: `data:${p.inline_data.mime_type};base64,${p.inline_data.data}` } } : { type: 'text', text: p.text });
  const j = await groqFetch({ model, messages: [{ role: 'user', content }], max_tokens: maxTokens, temperature: 0.7 }, brain, 15000, signal);
  return { candidates: [{ content: { parts: [{ text: j.choices?.[0]?.message?.content || '' }] } }], by: BRAINS[brain].name };
}
// Fastest free vision first: Gemini Flash-Lite (thinking off, small pictures, ~1 s), then Groq, OpenRouter (free), Grok.
// When one is out of free quota, the next one answers instead of the camera going quiet.
async function visionFast(parts, maxTokens = 120, signal) {
  let last;
  if (settings.geminiKey && Date.now() > eyeBackoff) {
    try {
      if (!settings.geminiModels?.length) await pickGeminiModel(signal);
      const list = settings.geminiModels || [], lite = list.filter(m => /lite/.test(m));
      for (const m of [...lite.slice(0, 2), settings.geminiModel].filter(Boolean)) {
        const th = geminiThink(m), body = { contents: [{ role: 'user', parts }], generationConfig: { maxOutputTokens: maxTokens, temperature: 0.7, ...(th ? { thinkingConfig: th } : {}) } };
        try { return await gFetch(`/models/${m}:generateContent`, body, signal); }
        catch (e) {
          last = e;
          if (e.status === 400 && th) { try { delete body.generationConfig.thinkingConfig; return await gFetch(`/models/${m}:generateContent`, body, signal); } catch (e2) { last = e2; } }
          if (e.status === 429) { eyeBackoff = Date.now() + 60000; break; } // out of free Gemini quota for now: use the others
        }
      }
    } catch (e) { last = e; }
  }
  for (const [brain, model] of [['groq', GROQ_VISION], ['openrouter', BRAINS.openrouter.vision], ['xai', BRAINS.xai.vision]]) {
    if (signal?.aborted) throw new Error(CANCELLED);
    if (!BRAINS[brain].key()) continue;
    try { return await visionOpenAI(brain, model, parts, maxTokens, signal); } catch (e) { last = e; }
  }
  throw last || new Error('No AI key that can see. Add a free Gemini or Groq key in Settings.');
}
const jpg = (c, q = 0.6) => ({ inline_data: { mime_type: 'image/jpeg', data: c.toDataURL('image/jpeg', q).split(',')[1] } });
const gText = j => (j.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('').trim().replace(/^"|"$/g, '');
// ---- Layer 1, perception: on-device object detector (MediaPipe EfficientDet-Lite0, runs on the phone, no internet) ----
let objDet = null, objDetLoading = null, objLabels = [], objAt = 0, objMain = '', camTalking = false, objBoxes = [];
let handDet = null, handAt = 0, handVT = -1, hands = { n: 0, move: 0, holding: '', prev: null, at: 0 };
function loadObjDet() {
  objDetLoading ||= (async () => {
    const u = './vendor/mediapipe/vision_bundle.mjs'; const mp = await import(u); // loaded at runtime, not bundled
    const files = await mp.FilesetResolver.forVisionTasks('./vendor/mediapipe');
    const opts = d => ({ baseOptions: { modelAssetPath: './vendor/mediapipe/efficientdet_lite0.tflite', delegate: d }, runningMode: 'VIDEO', scoreThreshold: 0.45, maxResults: 6 });
    try { objDet = await mp.ObjectDetector.createFromOptions(files, opts('GPU')); } catch { objDet = await mp.ObjectDetector.createFromOptions(files, opts('CPU')); }
    // Hands: what the hands are doing tells the activity (cooking, typing, writing...) even when no full person is in view.
    // MediaPipe Hands (Zhang et al. 2020): a palm detector finds the hand once, then the landmark model follows it frame to frame
    // from the previous frame's landmarks; the detector only re-runs when presence/tracking confidence drops. Thresholds: Google's
    // defaults (0.5), with palm detection a bit stricter (0.6) so a random shape is not taken for a hand.
    const hopts = d => ({ baseOptions: { modelAssetPath: './vendor/mediapipe/hand_landmarker.task', delegate: d }, runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 });
    mp.HandLandmarker.createFromOptions(files, hopts('GPU')).catch(() => mp.HandLandmarker.createFromOptions(files, hopts('CPU'))).then(h => { handDet = h; }).catch(e => logStop('hand tracker not available: ' + e.message));
    return objDet;
  })().catch(e => { logStop('object detector not available: ' + e.message); objDetLoading = null; return null; });
  return objDetLoading;
}
function detectObjects(v) {
  if (!objDet || v.readyState < 2 || Date.now() - objAt < 400) return objLabels;
  try {
    objAt = Date.now(); const ds = objDet.detectForVideo(v, performance.now()).detections;
    objLabels = [...new Set(ds.map(d => d.categories?.[0]?.categoryName).filter(Boolean))];
    // the focus: biggest box, nearer the middle wins a tie (people only if nothing else is big)
    const vw = v.videoWidth || 1, vh = v.videoHeight || 1, score = d => { const b = d.boundingBox, cx = (b.originX + b.width / 2) / vw - 0.5, cy = (b.originY + b.height / 2) / vh - 0.5; return (b.width * b.height) / (vw * vh) * (1.2 - Math.hypot(cx, cy)) * (d.categories?.[0]?.categoryName === 'person' ? 0.6 : 1); };
    const best = ds.slice().sort((a, b) => score(b) - score(a))[0]; objMain = best ? best.categories?.[0]?.categoryName || '' : '';
    objBoxes = ds.map(d => ({ l: d.categories?.[0]?.categoryName || '', b: d.boundingBox })).filter(x => x.l && x.l !== 'person');
  } catch {}
  detectHands(v);
  return objLabels;
}
// Hand tracking: how many hands, how much they move, and which object they are on ("holding a cup").
// Tracking needs frames close together (the landmark model follows the hand from the last frame): while hands are in view
// look every ~120 ms (a few ms each on a phone GPU), otherwise every 400 ms just to notice a hand coming in. Never the same frame twice.
function detectHands(v) {
  const now = Date.now();
  if (!handDet || now - handAt < (hands.n ? 120 : 400) || v.currentTime === handVT) return;
  try {
    handAt = now; handVT = v.currentTime; const r = handDet.detectForVideo(v, performance.now()), lm = r.landmarks || [];
    const vw = v.videoWidth || 1, vh = v.videoHeight || 1, pts = lm.map(h => h[9] || h[0]); // middle of the palm
    // palm speed in frame-widths per second (so it doesn't depend on how often we look)
    let move = 0; const dt = Math.max(0.05, (now - hands.at) / 1000);
    if (hands.prev && pts.length) move = Math.max(...pts.map(p => Math.min(...hands.prev.map(q => Math.hypot(p.x - q.x, p.y - q.y))))) / dt;
    let holding = '';
    for (const p of pts) { const x = p.x * vw, y = p.y * vh; const o = objBoxes.find(o => x > o.b.originX - 20 && x < o.b.originX + o.b.width + 20 && y > o.b.originY - 20 && y < o.b.originY + o.b.height + 20); if (o) { holding = o.l; break; } }
    // smooth the speed a little so one jumpy frame doesn't count as "busy"
    hands = { n: pts.length, move: pts.length ? 0.6 * move + 0.4 * (hands.move || 0) : 0, holding, prev: pts.length ? pts : null, at: now };
  } catch {}
}
// ---- Layer 2, events: lib/eye.js decides when something worth saying happened ----
let eyeState = newEyeState();
// ---- Layer 3, reasoning: called about 4 times a second by the camera loop with who it recognised ----
async function noticeScene(known = [], strangers = 0) {
  if (settings.camTalk === false || eyeBusy || !camStream) return;
  const v = $('#cam-video'), sig = sceneSig(v), move = sigDiff(sig, prevSig), changed = sigDiff(sig, seenSig); prevSig = sig;
  const labels = detectObjects(v), now = Date.now();
  // Only wait while he is actually talking (clear speech in the last ~1.2s), not because the mic hears a fan or the TV.
  const busy = mode === 'speaking' || mode === 'thinking' || (mode === 'listening' && now - voiceAt < 1200);
  const ev = eyeDecide(eyeState, { now, move, changed, labels, main: hands.holding || objMain, hands: hands.n, handMove: hands.move, busy, camTalking: camTalking && mode === 'speaking' });
  if (!ev.look) return;
  const seenHi = labels.filter(l => l !== 'person').map(hiName);
  if (!visionKey()) { // no AI key: still say what the on-device eye sees
    if (ev.reason === 'new-object' && seenHi.length) { lastComment = now; camSay(`Saamne ${seenHi.join(', ')} dikh raha hai, boss.`); }
    else if (!noKeyTold) { noKeyTold = true; lastComment = now; camSay('Boss, kaam pehchan ke tips dene ke liye Settings me free Gemini key daal do.'); }
    return;
  }
  eyeBusy = true; seenSig = sig; lastComment = now; $('#cam-status').textContent = '👁 Dekh raha hoon…';
  try {
    const f1 = camFrame(v, 448); await new Promise(r => setTimeout(r, 350)); const f2 = camStream ? camFrame(v, 448) : f1; // two frames: Saaz sees the movement
    const who = known.length ? `People recognised on the phone: ${known.join(', ')} (you may call them by name). ` : '';
    const what = (labels.length ? `The on-device detector sees: ${labels.join(', ')}. ` : '') + (hands.n ? `Hand tracker: ${hands.n} hand(s) in view${hands.move > 0.08 ? ', moving (busy doing something)' : ''}${hands.holding ? ', on/holding the ' + hands.holding : ''}. ` : '');
    const why = { 'new-focus': `The camera just moved its focus to a ${objMain}. Talk ONLY about this new thing in focus (the main object in the middle), not about what was there before.`, 'new-object': `Something new just came in view (${ev.fresh.join(', ')}).`, 'new-view': 'The camera just turned to a new view.', activity: 'Someone is moving / doing something.' }[ev.reason] || '';
    const prompt = `You are the eyes of Saaz, a friendly humanoid robot assistant, looking through a phone camera at your owner's surroundings. These are two frames about 0.35 s apart, so you can see movement. ${why} ${what}${who}${strangers ? 'There are also people you do not know: never guess who they are. ' : ''}
Talk like a calm, warm person standing nearby, in natural spoken Hinglish (Roman script), ${ev.reason === 'activity' ? '1-2 short sentences, max 22 words' : 'ONE short sentence, max 14 words'}, no lists, no emojis.
- If someone is doing something (cooking, making chai, working on a laptop, exercising, writing, cleaning, eating, on the phone...), say what they are doing in a natural way ("Arre, chai bana rahe ho? Adrak daal dena, mast banegi.") and add ONE short useful tip or friendly comment for that activity (safety, posture, a better way, a health tip).
- If a new object came in view, say what it is with one detail (colour, brand if readable, state).
- Do not repeat what you already said: ${JSON.stringify(eyeRecent.slice(-3))}.
- If nothing new or interesting (blur, wall, ceiling, dark, same scene, same activity with nothing new to add), reply exactly: SKIP`;
    const t = gText(await visionFast([jpg(f1), jpg(f2), { text: prompt }]));
    if (!t || /^skip/i.test(t) || t.length > 220 || !camStream || mode === 'speaking' || mode === 'thinking') return;
    lastSeenText = t; eyeRecent = [...eyeRecent, t].slice(-5); lastComment = Date.now(); camSay(t, true);
  } catch (e) { logStop('camera look failed: ' + e.message); camError(e); }
  finally { eyeBusy = false; if ($('#cam-status').textContent === '👁 Dekh raha hoon…') $('#cam-status').textContent = ''; }
}
// Something broke: show it on screen (and say it once), so the camera never just goes silent.
let camErrAt = 0, camErrLast = '';
function camError(e) {
  const m = String(e?.message || e || 'error'), short = /quota|limit|429/i.test(m) ? 'AI ki free limit abhi khatam hai' : /key/i.test(m) ? 'AI key galat lag rahi hai, Settings dekho' : /fetch|network|took too long|timeout/i.test(m) ? 'Internet slow hai' : 'AI se jawab nahi aaya';
  $('#cam-status').textContent = '⚠️ ' + short; setTimeout(() => { if ($('#cam-status').textContent === '⚠️ ' + short) $('#cam-status').textContent = ''; }, 5000);
  if (short !== camErrLast || Date.now() - camErrAt > 60000) { camErrLast = short; camErrAt = Date.now(); toast('📷 ' + short + ' (' + m.slice(0, 80) + ')'); }
}
function camSay(line, chat = false) {
  addMsg('bot', line); typeReply(line); window.SaazNative?.stopListening?.(); setMode('speaking'); camTalking = chat; // chat lines may be cut short when the focus moves
  speak(line, () => { camTalking = false; if (mode === 'speaking') { inConversation = true; followTries = 0; listenCommand(true); } });
}
// While the camera is live, look for faces about twice a second and greet people he taught Saaz.
let faceLoop = 0, greeted = {}, newFaceAsked = false, unknownSince = 0;
let faceTick = 0, lastNames = [], faceSeenAt = 0;
function startFaceLoop() {
  clearInterval(faceLoop); newFaceAsked = false; unknownSince = 0;
  if (!faces.length && !settings.askNewFaces) { /* still run: a new face can be asked about */ }
  let busyF = false;
  faceLoop = setInterval(async () => {
    if (!camStream || document.hidden) return;
    if (busyF) { if ((mode !== 'speaking' || camTalking) && mode !== 'thinking') noticeScene(lastNames).catch(() => {}); return; } // face model still busy: the eye keeps watching
    if (mode === 'speaking' && camTalking) { noticeScene(lastNames).catch(() => {}); return; } // keep watching while chatting about the view
    if (mode === 'speaking' || mode === 'thinking') return;
    if (!faceApi) { noticeScene([], 0).catch(() => {}); return; } // face model still loading: the eye already works
    busyF = true;
    try {
      const found = await facesIn(camFrame($('#cam-video'), 512), 320);
      const names = [...new Set(found.map(d => whoIs(d.descriptor)?.name).filter(Boolean))]; lastNames = names; if (found.length) faceSeenAt = Date.now();
      const fresh = names.filter(n => Date.now() - (greeted[n] || 0) > 10 * 60 * 1000);
      $('#cam-status').textContent = names.length ? '🙂 ' + names.join(', ') : found.length ? 'Naya chehra' : '';
      if (fresh.length) {
        fresh.forEach(n => greeted[n] = Date.now());
        const ab = n => faces.find(x => x.name === n)?.about;
        const line = fresh.length === 1 ? (ab(fresh[0]) ? `Arre, ye to ${fresh[0]} hain, jo ${ab(fresh[0])}! Kaise ho ${fresh[0]}?` : `Arre ${fresh[0]}! Kaise ho? Bade acche lag rahe ho aaj.`) : `Arre ${fresh.join(' aur ')}! Kaise ho aap log?`;
        camSay(line); lastComment = Date.now();
      } else if (found.length && !names.length) {
        unknownSince ||= Date.now();
        if (!newFaceAsked && Date.now() - unknownSince > 700) {
          newFaceAsked = true; lastComment = Date.now(); const big = found.slice().sort((a, b) => b.detection.box.area - a.detection.box.area)[0]; pendingFace = { desc: Array.from(big.descriptor), at: Date.now() }; camSay('Boss, ye kaun hai? Iska naam kya hai? Bata do, yaad rakh lunga.');
        }
      } else { if (!found.length && unknownSince && Date.now() - unknownSince > 5000) newFaceAsked = false; /* the next new person gets asked too */ if (!found.length) unknownSince = 0; noticeScene(names, found.length - names.length).catch(() => {}); }
    } catch {}
    busyF = false;
  }, 250);
}
function closeCam() { clearInterval(faceLoop); camStream?.getTracks().forEach(t => t.stop()); camStream = null; camFrozen = false; const fz = $('#cam-freeze'); if (fz) fz.hidden = true; $('#cam')?.classList.remove('show'); window.SaazNative?.setCamOpen?.(false); }
// While Saaz thinks and talks, the camera freezes on the picture he pointed at and the live camera stops.
// (A live camera puts the phone audio in "call" mode, which made replies silent and could hang them.)
let camFrozen = false, camShot = null;
function camFreeze() {
  if (!camStream) return;
  const v = $('#cam-video'); try { camShot = camFrame(v); } catch {}
  let fz = $('#cam-freeze'); if (!fz) { fz = document.createElement('img'); fz.id = 'cam-freeze'; $('#cam').prepend(fz); }
  if (camShot) { fz.src = camShot.toDataURL('image/jpeg', 0.85); fz.style.transform = settings.camFront ? 'scaleX(-1)' : ''; fz.hidden = false; }
  camStream.getTracks().forEach(t => t.stop()); camStream = null; camFrozen = true;
}
function camUnfreeze() {
  if (!camFrozen) return; camFrozen = false;
  if (!$('#cam').classList.contains('show')) return;
  openCam().then(() => { const fz = $('#cam-freeze'); if (fz) fz.hidden = true; }).catch(() => {});
}
// While the camera is open, just talk: no wake word needed.
function camListen() { if ((!camStream && !camFrozen) || mode === 'speaking' || mode === 'thinking' || mode === 'listening') return; inConversation = true; followTries = 0; listenCommand(true); }
function camFrame(v, w) {
  const c = document.createElement('canvas'), k = Math.min(1, (w || (netSlow() ? 480 : 768)) / (v.videoWidth || 768));
  c.width = Math.round((v.videoWidth || 640) * k); c.height = Math.round((v.videoHeight || 480) * k);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); return c;
}
async function facesIn(canvas, size = 416) {
  const fa = await loadFaceApi();
  return fa.detectAllFaces(canvas, new fa.TinyFaceDetectorOptions({ inputSize: size, scoreThreshold: 0.4 })).withFaceLandmarks(true).withFaceDescriptors();
}
const fdist = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) { const d = a[i] - b[i]; s += d * d; } return Math.sqrt(s); };
// Nearest known person. A bit more forgiving than before (0.55; face-api's own default is 0.6), but only when the
// second-closest person is clearly further away, so two similar faces are never mixed up.
function whoIs(desc) {
  const per = faces.map(f => ({ f, d: Math.min(...f.desc.map(d => fdist(desc, d))) })).sort((a, b) => a.d - b.d);
  const [a, b] = per; if (!a || !(a.d < 0.55)) return null;
  if (b && b.d - a.d < 0.05) return null; // too close to call
  // keep learning: a confident match in new light / a new angle is added to that person's samples (max 20, one per 30s)
  if (a.d < 0.42 && a.d > 0.2 && Date.now() - (a.f.learnAt || 0) > 30000) { a.f.desc = [...a.f.desc, Array.from(desc)].slice(-20); a.f.learnAt = Date.now(); save('faces', faces); }
  return { name: a.f.name, dist: a.d };
}
const esc1 = c => c.replace(/[&<>"']/g, '');
function renderFaces() {
  const box = $('#faces-list'); if (!box) return;
  box.innerHTML = faces.length ? '' : '<small class="hint">No faces yet. Open the camera and say "ye mera dost Javed hai".</small>';
  for (const f of faces) {
    const row = document.createElement('div'); row.className = 'perm';
    row.innerHTML = `<span class="pi">${f.thumb ? `<img alt="" src="${f.thumb}">` : esc1(f.name.trim()[0] || '?').toUpperCase()}</span><span class="pt"><b></b><small>${f.desc.length} photo${f.desc.length > 1 ? 's' : ''} · ${new Date(f.at).toLocaleDateString()}</small></span>`;
    row.querySelector('b').textContent = f.name;
    if (f.about) { const sm = document.createElement('small'); sm.textContent = ' · ' + f.about; row.querySelector('.pt small').append(sm); }
    const ed = document.createElement('button'); ed.className = 'pill'; ed.textContent = 'Edit';
    ed.onclick = () => { $('#face-add').open = true; $('#face-name').value = f.name; $('#face-about').value = f.about || ''; $('#face-msg').textContent = 'Change the name / note, or pick more photos of ' + f.name + ', then tap Train.'; faceEditing = f; $('#face-name').focus(); };
    const b = document.createElement('button'); b.className = 'pill'; b.textContent = 'Delete';
    b.onclick = () => { if (!confirm('Forget ' + f.name + '?')) return; faces = faces.filter(x => x !== f); save('faces', faces); renderFaces(); };
    row.append(ed, b); box.append(row);
  }
}
// ---- Face database: add a person from gallery photos ("training" = one face fingerprint per photo, kept on the phone) ----
let faceEditing = null;
function loadImg(file) { return new Promise((res, rej) => { const u = URL.createObjectURL(file), i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('bad image')); }; i.src = u; }); }
async function trainFromPhotos() {
  const msg = $('#face-msg'), name = $('#face-name').value.trim(), about = $('#face-about').value.trim(), files = [...($('#face-files').files || [])];
  if (!name) { msg.textContent = 'Pehle naam likho.'; return; }
  if (!files.length && !faceEditing) { msg.textContent = 'Kam se kam 1 photo chuno (3-10 best).'; return; }
  const btn = $('#face-train'); btn.disabled = true;
  try {
    let f = faceEditing || faces.find(x => x.name.toLowerCase() === name.toLowerCase());
    const descs = []; let thumb = '', skipped = 0, i = 0;
    if (files.length) { msg.textContent = 'Model load ho raha hai…'; await loadFaceApi(); }
    for (const file of files.slice(0, 15)) {
      i++; msg.textContent = `Photo ${i}/${Math.min(files.length, 15)} padh raha hoon…`;
      try {
        const img = await loadImg(file), c = document.createElement('canvas'), k = Math.min(1, 800 / Math.max(img.width, img.height));
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const found = await facesIn(c, 416);
        if (!found.length) { skipped++; continue; }
        const big = found.sort((a, b) => b.detection.box.area - a.detection.box.area)[0]; // the main face in the photo
        // a photo of someone else by mistake: skip it if it doesn't match the others
        if (descs.length && Math.min(...descs.map(d => fdist(d, big.descriptor))) > 0.65) { skipped++; continue; }
        descs.push(Array.from(big.descriptor));
        if (!thumb) { const bx = big.detection.box, pad = bx.width * 0.25, t = document.createElement('canvas'); t.width = t.height = 96; t.getContext('2d').drawImage(c, bx.x - pad, bx.y - pad, bx.width + 2 * pad, bx.height + 2 * pad, 0, 0, 96, 96); thumb = t.toDataURL('image/jpeg', 0.7); }
      } catch { skipped++; }
    }
    if (files.length && !descs.length) { msg.textContent = 'Kisi photo me chehra saaf nahi mila. Saamne se, achhi roshni wali photo chuno.'; return; }
    if (!f) { f = { id: uid(), name, desc: [], at: Date.now() }; faces.push(f); }
    f.name = name; f.about = about; f.desc = [...f.desc, ...descs].slice(-20); if (thumb && !f.thumb) f.thumb = thumb; f.at = Date.now();
    save('faces', faces); renderFaces(); faceEditing = null;
    $('#face-files').value = ''; $('#face-name').value = ''; $('#face-about').value = '';
    msg.textContent = descs.length ? `✓ ${name} trained from ${descs.length} photo${descs.length > 1 ? 's' : ''}${skipped ? ` (${skipped} skipped: no clear face)` : ''}. Camera me dikhte hi pehchan lunga.` : `✓ ${name} updated.`;
  } finally { btn.disabled = false; }
}
document.addEventListener('click', e => { if (e.target.closest('#face-train')) trainFromPhotos().catch(err => { $('#face-msg').textContent = 'Error: ' + err.message; $('#face-train').disabled = false; }); });
async function cameraTool({ action, question = '', name = '', about = '' }, my) {
  if (action === 'close') { closeCam(); return { ok: true }; }
  if (action === 'quiet' || action === 'talk') { settings.camTalk = action === 'talk'; save('settings', settings); return { ok: true, comments: settings.camTalk ? 'on' : 'off' }; }
  const v = camFrozen ? null : await openCam();
  if (my) assertCurrent(my);
  $('#cam').classList.add('show'); $('#cam-status').textContent = action === 'remember_face' ? 'Chehra yaad kar raha hoon…' : 'Dekh raha hoon…';
  const frame = camShot && Date.now() - lapT0abs < 60000 ? camShot : camFrame(v); camShot = null;
  let found = [];
  try { found = await facesIn(frame); } catch (e) { if (action === 'remember_face') throw new Error('Face models could not load (' + e.message + '). Check internet once.'); }
  if (my) assertCurrent(my);
  if (action === 'remember_face') {
    name = name.trim(); if (!name) throw new Error('Ask the user what this person is called.');
    const pend = pendingFace && Date.now() - pendingFace.at < 180000 ? pendingFace : null; pendingFace = null;
    if (!found.length && pend) found = [{ descriptor: Float32Array.from(pend.desc), detection: { box: { area: 1 } } }];
    if (!found.length) { $('#cam-status').textContent = 'Koi chehra nahi dikha'; return { saved: false, note: 'No face in view. Ask him to point the camera at the face, close and well lit.' }; }
    const big = found.sort((a, b) => b.detection.box.area - a.detection.box.area)[0];
    const descs = [Array.from(big.descriptor)]; if (pend && fdist(pend.desc, big.descriptor) > 0.01 && fdist(pend.desc, big.descriptor) < 0.6) descs.push(pend.desc);
    for (let i = 0; i < 4; i++) { await new Promise(r => setTimeout(r, 300)); /* a few frames: small head turns make recognition steadier */ if (!v) break; try { const more = await facesIn(camFrame(v)); const m = more.sort((a, b) => b.detection.box.area - a.detection.box.area)[0]; if (m && fdist(m.descriptor, big.descriptor) < 0.6) descs.push(Array.from(m.descriptor)); } catch {} }
    if (my) assertCurrent(my);
    let f = faces.find(x => x.name.toLowerCase() === name.toLowerCase());
    if (!f) { f = { id: uid(), name, desc: [], at: Date.now() }; faces.push(f); }
    try { const bx = big.detection.box; if (bx.width > 1) { const pad = bx.width * 0.25, c = document.createElement('canvas'); c.width = c.height = 96; c.getContext('2d').drawImage(frame, bx.x - pad, bx.y - pad, bx.width + 2 * pad, bx.height + 2 * pad, 0, 0, 96, 96); f.thumb = c.toDataURL('image/jpeg', 0.7); } } catch {}
    f.desc = [...f.desc, ...descs].slice(-20); f.at = Date.now(); if (about.trim()) f.about = about.trim(); greeted[name] = Date.now(); save('faces', faces); renderFaces();
    $('#cam-status').textContent = '✓ ' + name + ' yaad ho gaya';
    return { saved: true, name, note: `Saved ${name}'s face on the phone only. Greet ${name} warmly by name in one friendly line (e.g. 'Hi ${name}, kaise ho? Bade acche lag rahe ho!'). Next time Saaz will recognise ${name}.` };
  }
  const known = [], unknown = [];
  for (const d of found) { const w = whoIs(d.descriptor); w ? known.push(w.name) : unknown.push(1); }
  $('#cam-status').textContent = known.length ? '🙂 ' + [...new Set(known)].join(', ') : 'Soch raha hoon…';
  if (!visionKey()) return { recognised: [...new Set(known)], unknown_faces: unknown.length, note: 'No AI key that can see, so Saaz can only say who it recognises, not describe the scene. A free Gemini key can be added in Settings > AI brain.' };
  const who = known.length ? `People Saaz recognised on the phone (from faces the user taught it): ${[...new Set(known)].join(', ')}. ` : '';
  const prompt = `${who}${unknown.length ? unknown.length + ' other face(s) Saaz does not know: do NOT guess who they are, never identify strangers. ' : ''}Look at this camera photo and ${question ? 'answer: ' + question : 'say briefly what you see'}. Reply in 1-3 short spoken sentences in the user's language (Hindi/Hinglish). If a known person is in view, greet them by name and say something nice about how they look (kind, friendly, never rude about their body).`;
  const small = document.createElement('canvas'), k = Math.min(1, 640 / (frame.width || 640)); small.width = Math.round(frame.width * k); small.height = Math.round(frame.height * k); small.getContext('2d').drawImage(frame, 0, 0, small.width, small.height);
  const ans = gText(await visionFast([jpg(small, 0.7), { text: prompt + ' If he is doing something (cooking, working, exercising...), say what and give one short useful tip.' }], 220, my?.signal));
  if (my) assertCurrent(my);
  $('#cam-status').textContent = '';
  return { seen: ans || 'Could not see clearly.', recognised: [...new Set(known)], unknown_faces: unknown.length, how_to_answer: 'Say this description (you may shorten it). Never name people who are not in recognised.' };
}
// Camera button and "camera kholo" open the live preview right away (no AI call).
function camButton(front) { if (front !== undefined) { settings.camFront = front; save('settings', settings); } if (camStream && front !== undefined) closeCam(); openCam().then(() => { $('#cam-status').textContent = 'Bas bolo: "ye kya hai?" ya 👁 dabao'; camListen(); }).catch(e => toast(e.message)); }
document.addEventListener('click', e => {
  if (e.target.closest('#ask-cam')) { camStream ? closeCam() : camButton(); return; }
  if (e.target.closest('#cam-look')) { cameraTool({ action: 'look', question: '', name: '' }).then(r => { const t = r.seen || r.note || ''; if (t) { $('#v-reply').textContent = t; speak(t); } }).catch(err => toast(err.message)); return; }
  if (e.target.closest('#cam-close')) closeCam(); if (e.target.closest('#cam-flip')) { settings.camFront = !settings.camFront; save('settings', settings); closeCam(); openCam().catch(err => toast(err.message)); } });
setTimeout(renderFaces, 500);

// ---------- memory ("yaad rakhna") and birthdays ----------
let notes = load('notes', []); // {id, text, kind, name, date (MM-DD), at}
function nextBirthday(mmdd) {
  const [m, d] = mmdd.split('-').map(Number); if (!m || !d) return null;
  const now = new Date(); let t = new Date(now.getFullYear(), m - 1, d, 9, 0, 0);
  if (t < now) t = new Date(now.getFullYear() + 1, m - 1, d, 9, 0, 0);
  return t;
}
function ensureBirthdays() {
  let changed = false;
  // A birthday that was edited or deleted: drop its old reminders and cancel the phone alarm too.
  const live = new Set(notes.filter(n => n.kind === 'birthday' && n.date).map(n => n.id));
  for (const r of reminders.filter(r => r.bday && !live.has(r.bday))) { window.SaazNative?.cancelReminder?.(r.id); changed = true; }
  if (changed) reminders = reminders.filter(r => !r.bday || live.has(r.bday));
  for (const n of notes.filter(n => n.kind === 'birthday' && n.date)) {
    if (reminders.some(r => r.bday === n.id && !r.fired && new Date(r.at) > new Date())) continue;
    const t = nextBirthday(n.date); if (!t) continue;
    const r = { id: uid(), text: '🎂 Aaj ' + (n.name || n.text) + ' ka birthday hai, wish kar do!', at: t.toISOString(), fired: false, bday: n.id };
    reminders.push(r); window.SaazNative?.scheduleReminder?.(r.id, t.getTime(), r.text); changed = true;
  }
  if (changed) save('reminders', reminders);
}
setTimeout(ensureBirthdays, 4000);
function memoryTool({ action, text = '', kind = 'note', name = '', date = '', id = '' }) {
  if (action === 'save') {
    if (!text.trim()) throw new Error('Nothing to remember.');
    const mm = (date.match(/(\d{1,2})-(\d{1,2})$/) || []);
    const n = { id: uid(), text: text.trim(), kind: kind === 'birthday' ? 'birthday' : 'note', name: name.trim(), date: mm.length ? String(mm[1]).padStart(2, '0') + '-' + String(mm[2]).padStart(2, '0') : '', at: Date.now() };
    notes = notes.filter(x => !(n.kind === 'birthday' && x.kind === 'birthday' && x.name && x.name.toLowerCase() === n.name.toLowerCase()));
    notes.unshift(n); notes = notes.slice(0, 300); save('notes', notes); ensureBirthdays();
    return { ok: true, saved: n, note: n.kind === 'birthday' ? 'Saved; Saaz will remind every year on that day at 9 AM.' : 'Saved on the phone.' };
  }
  if (action === 'delete') { const before = notes.length; notes = notes.filter(n => n.id !== id); save('notes', notes); ensureBirthdays(); renderLists?.(); return { ok: notes.length < before }; }
  const list = notes.map(n => ({ id: n.id, text: n.text, kind: n.kind, name: n.name || undefined, birthday: n.date || undefined, saved: new Date(n.at).toLocaleDateString() }));
  const upcoming = notes.filter(n => n.kind === 'birthday' && n.date).map(n => ({ name: n.name || n.text, on: nextBirthday(n.date)?.toDateString() })).sort((a, b) => new Date(a.on) - new Date(b.on)).slice(0, 5);
  return list.length ? { remembered: list, upcoming_birthdays: upcoming, how_to_answer: 'Answer his question from these items only (newest first wins if two disagree). If nothing matches, say you do not remember that.' } : { remembered: [], note: 'Nothing remembered yet.' };
}

// ---------- driving mode: messages and callers read aloud ----------
window.saazDriveMsg = m => {
  if (!m) return;
  if (!m.call) { memo.notifications = [{ id: m.id, app: m.app, from: m.from, text: (m.text || '').slice(0, 80), can_reply: true }]; memo.at = Date.now(); save('memo', memo); }
  if (mode === 'listening' || mode === 'thinking') { window.SaazNative?.speakWith?.(m.say, settings.lang, settings.phoneVoice || ''); return; }
  setMode('speaking'); addMsg('note', '🚗 ' + m.say);
  speak(m.say, () => { if (mode === 'speaking') { inConversation = true; followTries = 0; listenCommand(true); } });
};

// ---------- expenses from bank / UPI SMS ----------
function expenses({ period = 'month' }) {
  const N = window.SaazNative;
  if (!N?.smsSince) throw new Error('The expense tracker needs the latest Saaz app (Settings > About > Check for updates).');
  const now = new Date(); let from = new Date(now.getFullYear(), now.getMonth(), 1), to = now;
  if (period === 'today') from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === 'week') from = new Date(now - 7 * 864e5);
  if (period === 'last_month') { from = new Date(now.getFullYear(), now.getMonth() - 1, 1); to = new Date(now.getFullYear(), now.getMonth(), 1); }
  const raw = N.smsSince(from.getTime());
  if (raw === 'NO_PERMISSION') { askPerm('sms'); throw new Error('Saaz needs permission to read SMS (bank messages stay on the phone). I asked for it: tap Allow, then ask again.'); }
  if (raw.startsWith('ERROR')) throw new Error(raw);
  return { period, from: from.toDateString(), ...summarize(JSON.parse(raw), to.getTime()),
    how_to_answer: 'Say the total in rupees first, then the top 2-3 categories, in 1-2 short spoken sentences. Mention it is from bank/UPI SMS, so cash is not counted.' };
}

const ORDER_PAGES = {
  amazon: 'https://www.amazon.in/gp/css/order-history', flipkart: 'https://www.flipkart.com/account/orders', blinkit: 'https://blinkit.com/account/orders',
  bigbasket: 'app:bigbasket', 'big basket': 'app:bigbasket', zepto: 'app:Zepto', myntra: 'https://www.myntra.com/my/orders', meesho: 'app:Meesho', jiomart: 'https://www.jiomart.com/customer/orderhistory',
  citymall: 'app:CityMall', 'city mart': 'app:CityMall', citymart: 'app:CityMall', swiggy: 'app:Swiggy', zomato: 'app:Zomato',
};
const SHOP_PKG = { amazon: 'in.amazon.mShop', flipkart: 'com.flipkart.android', blinkit: 'com.grofers.customerapp', bigbasket: 'com.bigbasket', zepto: 'com.zeptoconsumerapp', myntra: 'com.myntra.android', meesho: 'com.meesho.supply', jiomart: 'com.jpl.jiomart', swiggy: 'in.swiggy.android', zomato: 'com.application.zomato' };
const ORDER_WORDS = /order|shipped|dispatched|out for delivery|delivered|delivery|arriving|packed|refund|डिलीवर|ऑर्डर/i;
async function trackOrder({ app = '', open = false }, my) {
  const N = window.SaazNative;
  if (!N?.notifications) throw new Error('Order tracking only works in the Android app.');
  if (permState().notifread === false) { openSettings('perms'); askPerm('notifread'); throw new Error('Notification access is off (Saaz learns order updates from notifications). I opened the steps on screen.'); }
  const q = app.toLowerCase().replace(/\s+/g, ' ').trim(), key = q.replace('city mart', 'citymall').replace(/\s/g, '');
  const want = x => !q || (x.app + ' ' + (x.pkg || '') + ' ' + x.title + ' ' + x.text).toLowerCase().replace(/\s/g, '').includes(key);
  let updates = N.orders ? JSON.parse(N.orders('') || '[]') : [];
  // also live notifications (older app builds) and order emails
  try { for (const n of JSON.parse(N.notifications('') || '[]')) if (ORDER_WORDS.test(n.title + ' ' + n.text) && /amazon|flipkart|blinkit|bigbasket|zepto|myntra|meesho|jiomart|city ?ma(ll|rt)|swiggy|instamart|ajio|nykaa/i.test(n.app + ' ' + n.title + ' ' + n.text)) updates.push({ app: n.app, title: n.title, text: n.text, time: n.time }); } catch {}
  try { if (N.emails) for (const m of JSON.parse(N.emails('amazon|flipkart|blinkit|bigbasket|zepto|myntra|meesho|jiomart|citymall|city mart|swiggy') || '[]')) if (ORDER_WORDS.test(m.subject + ' ' + m.text)) updates.push({ app: 'Email: ' + m.from, title: m.subject, text: (m.text || '').slice(0, 300), time: m.time }); } catch {}
  const seen = new Set();
  updates = updates.filter(want).filter(u => { const k = u.title + '|' + u.text; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => b.time - a.time).slice(0, 10);
  const page = Object.entries(ORDER_PAGES).find(([k]) => key && (key.includes(k.replace(/\s/g, '')) || k.replace(/\s/g, '').includes(key)))?.[1];
  // Read the app's Orders page quietly in the background (accessibility), then come back and say it.
  const pkg = Object.entries(SHOP_PKG).find(([k]) => key && key.includes(k))?.[1] ?? '';
  // He named a shop: read its Orders screen unless a fresh update (last 6 hours) already answers it.
  if (page && !open && N.openAndRead && (!updates.length || Date.now() - updates[0].time > 6 * 3600e3)) {
    const url = page.startsWith('app:') ? 'app:' + encodeURIComponent(page.slice(4)) : page;
    const st = N.openAndRead(url, pkg);
    if (st === 'noaccess') { askPerm('autosend'); return { updates: updates.slice(0, 3), needs: 'accessibility', note: 'To read the orders page inside the app, Saaz needs Accessibility turned on (Settings > Accessibility > Saaz). I opened that screen: he should turn Saaz on once, then ask again. Tell him this in one short line.' }; }
    if (st === 'reading') {
      const screen = await new Promise(res => { captureWait = res; setTimeout(() => { if (captureWait === res) { captureWait = null; res(''); } }, 30000); });
      if (my) assertCurrent(my);
      $('#tab-voice').click();
      if (screen) return { app, steps: orderLog, screen_text: screen.slice(0, 5000), updates: updates.slice(0, 3).map(u => ({ app: u.app, title: u.title, text: (u.text || '').slice(0, 200), when: new Date(u.time).toLocaleString() })),
        how_to_answer: 'This is the text Saaz read from the app (ignore menus/buttons). If there is ORDER DETAILS, it is the newest order opened: say what it is and WHEN it will arrive (date / time / "aaj 7 baje tak" / delivered on), in one or two short lines. Otherwise say the status of the latest 1-2 orders. If it is not an orders screen (login or home page), say Saaz could not reach the orders page, and say the last step from steps (e.g. "Account tak gaya, par My Orders nahi mila"), and that he may need to log in once.' };
      // nothing came back in 30 s: say where it stopped
      return { app, steps: orderLog || 'the app opened but Saaz got no screen from it (Accessibility for Saaz may be off or blocked)', updates: updates.slice(0, 3).map(u => ({ app: u.app, title: u.title, text: (u.text || '').slice(0, 200) })), how_to_answer: 'Saaz could not read the orders page. In one short line say where it stopped (from steps) and suggest: Settings > Accessibility > Saaz ko off karke on karo, phir dobara pucho.' };
    }
  }
  if (open || !updates.length) {
    if (page) pendingActions.push({ url: page.startsWith('app:') ? 'app:' + encodeURIComponent(page.slice(4)) : page, label: '📦 ' + (app || 'Orders') + ' orders' });
  }
  if (!updates.length) return { updates: [], opened_orders_page: !!page, note: `No order or delivery update from ${app || 'any shopping app'} has reached Saaz yet. Saaz learns order status from the shop's notifications, order SMS and emails that arrive while notification access is on (old ones from before cannot be seen). ${page ? 'The Orders page of that app was opened on screen so the user can see the status.' : 'Ask which app, or tell the user to open the app\'s Orders page.'}` };
  return { updates: updates.map(u => ({ app: u.app, title: u.title, text: (u.text || '').slice(0, 240), when: new Date(u.time).toLocaleString() })), how_to_answer: 'Say the latest status per app in one short spoken line each (e.g. "Flipkart ka order kal tak aa jayega", "Amazon wala parcel deliver ho gaya"), newest first. Mention the item if the text names it. Never invent a status.' };
}
async function readEmail({ from = '', open = false, index = 0 }, my) {
  const N = window.SaazNative;
  if (!N?.notifications) throw new Error('Emails only work in the Android app.');
  if (permState().notifread === false) { openSettings('perms'); askPerm('notifread'); throw new Error('Notification access is off (Saaz reads new emails from notifications). I opened the steps on screen.'); }
  const qs = from ? contactQueries(from).join('|') : '';
  let list;
  if (N.emails) list = JSON.parse(N.emails(qs) || '[]');
  else { // older app build: only emails still in the notification shade
    list = JSON.parse(N.notifications('') || '[]').filter(n => /gmail|mail|outlook/i.test(n.app)).map(n => ({ id: n.id, app: n.app, from: n.title, subject: '', text: n.text, time: n.time, can_open: true }));
    if (qs) { const ws = qs.toLowerCase().split('|').filter(w => w.length >= 2); list = list.filter(m => ws.some(w => (m.from + ' ' + m.text).toLowerCase().includes(w))); }
  }
  if (!list.length) return { emails: [], note: from ? `No email from "${from}" among the emails Saaz has seen. Saaz can only see emails that arrived as phone notifications since notification access was turned on.` : 'No emails seen yet. Saaz reads emails from Gmail/Outlook notifications.' };
  memo.emails = list.slice(0, 5).map(m => ({ from: m.from, subject: (m.subject || '').slice(0, 60) })); memo.at = Date.now(); save('memo', memo);
  const pick = list[Math.min(index || 0, list.length - 1)];
  const brief = list.slice(0, 6).map(m => ({ from: m.from, subject: m.subject, preview: (m.text || '').slice(0, 300), time: new Date(m.time).toLocaleString(), account: m.account }));
  if (!open) return { emails: brief };
  if (!pick.can_open || !N.openEmailAndRead) return { email: { ...brief[Math.min(index || 0, brief.length - 1)], text: pick.text }, note: 'This is the text from the notification (the email itself can no longer be opened from here).' };
  const r = N.openEmailAndRead(pick.id);
  if (r === 'opened') return { email: { from: pick.from, subject: pick.subject, text: pick.text }, note: 'Opened the email on screen. Full text needs Settings > Permissions > Auto-send WhatsApp (accessibility) turned on; this is the notification text.' };
  if (r !== 'reading') throw new Error(r);
  const body = await new Promise(res => { captureWait = res; setTimeout(() => { if (captureWait === res) { captureWait = null; res(''); } }, 14000); });
  if (my) assertCurrent(my);
  $('#tab-voice').click();
  return { email: { from: pick.from, subject: pick.subject, full_text: (body || pick.text).slice(0, 5000) }, note: body ? 'Full email text read from the screen (ignore buttons/menu words).' : 'Could not read the screen in time; this is the notification text.' };
}
// Approval is local. A provider's "confirmed" flag is never authority to send.
async function runToolAs(my, name, input) {
  assertCurrent(my);
  if (my.localReply) return { skipped: true };
  const kind = name === 'reply_message' ? name : name === 'phone_action' ? input.action : '';
  if (kind === 'reply_message' || kind === 'voice_note' || (kind === 'whatsapp' && input.text)) {
    if (saidNo()) { my.localReply = 'Cancelled. Nothing sent.'; return { cancelled: true }; }
    const draft = makeDraft(kind, input, memo.notifications, waNum(String(input.phone || '')));
    my.draft = draft;
    const question = settings.lang?.startsWith('hi') ? 'भेज दूँ?' : 'Send it?';
    my.localReply = draft.target + ' — “' + draft.text + '” ' + question;
    return { draft: true, sent: false };
  }
  const out = await runTool(name, input, my);
  assertCurrent(my);
  if (name === 'expenses') {
    // Keep the result out of provider messages, including future turns and cloud speech.
    const top = Object.entries(out.by_category).slice(0, 3).map(([cat, n]) => cat + ' ₹' + n).join(', ');
    const hi = settings.lang?.startsWith('hi');
    const amount = '₹' + out.total_spent_rupees;
    my.privateReply = true;
    my.localReply = (hi ? 'बैंक और UPI SMS के हिसाब से खर्च ' + amount + ' है।' : 'Bank and UPI SMS show ' + amount + ' spent.') +
      (top ? ' ' + top + '.' : '') + (hi ? ' कैश शामिल नहीं है।' : ' Cash is excluded.');
    return { handled_locally: true };
  }
  if (kind === 'stop_timer' && out.note) my.localReply = out.note;
  return out;
}

function approveDraft(d) {
  if (Date.now() >= d.expires) return 'This draft expired. Please start a new message.';
  const N = window.SaazNative;
  if (d.kind === 'reply_message') {
    if (!N?.notifications || !sameNotification(d, JSON.parse(N.notifications('')))) {
      return 'The notification changed. Please read it again. Nothing sent.';
    }
    const status = N.replyNotification?.(d.id, d.text);
    return status === 'ok' ? 'Reply submitted to ' + d.app + '.' : status || 'Could not submit the reply.';
  }
  if (sendPending) return 'Please check the previous message in WhatsApp first.';
  memo.app = { name: 'WhatsApp', at: Date.now() }; memo.at = Date.now(); save('memo', memo);
  followAfter = false;
  if (d.kind === 'voice_note') {
    if (!N?.shareVoiceNote) return 'Update the Saaz Android app to share a voice note.';
    N.shareVoiceNote(d.phone, d.text, settings.lang || 'hi-IN', settings.phoneVoice || '');
    endConvo = true;
    return 'Preparing the voice note. Check the chat and tap Send in WhatsApp.';
  }
  if (N?.whatsappSendVerified?.(d.phone, d.text)) {
    sendPending = d;
    setTimeout(() => { if (sendPending === d) window.saazSendDone(false, 'timeout'); }, 30000);
    endConvo = true;
    return 'Opening WhatsApp. Waiting for confirmation.';
  }
  // Older Android builds cannot check the chat identity. Leave the final tap to the user.
  pendingActions.push({ url: 'https://wa.me/' + d.phone + '?text=' + encodeURIComponent(d.text), label: '💬 Open WhatsApp' });
  return 'Check the draft in WhatsApp and tap Send.';
}

function runTool(name, input, my) {
  switch (name) {
    case 'add_task': { const t = { id: uid(), text: input.text, done: false, created: new Date().toISOString() }; tasks.push(t); save('tasks', tasks); return { ok: true, task: t }; }
    case 'list_tasks': return { tasks };
    case 'complete_task': { const t = tasks.find(x => x.id === input.id); if (!t) throw new Error('No task with that id'); t.done = true; save('tasks', tasks); return { ok: true }; }
    case 'delete_task': { const n = tasks.length; tasks = tasks.filter(x => x.id !== input.id); if (tasks.length === n) throw new Error('No task with that id'); save('tasks', tasks); return { ok: true }; }
    case 'set_reminder': { const d = new Date(input.at); if (isNaN(d)) throw new Error('Invalid date'); const r = { id: uid(), text: input.text, at: d.toISOString(), fired: false }; reminders.push(r); save('reminders', reminders); window.SaazNative?.scheduleReminder?.(r.id, d.getTime(), r.text); return { ok: true, reminder: { ...r, local: d.toString() } }; }
    case 'list_reminders': return { reminders: reminders.filter(r => !r.fired).map(r => ({ ...r, local: new Date(r.at).toString() })) };
    case 'delete_reminder': { const n = reminders.length; reminders = reminders.filter(x => x.id !== input.id); window.SaazNative?.cancelReminder?.(input.id); if (reminders.length === n) throw new Error('No reminder with that id'); save('reminders', reminders); return { ok: true }; }
    case 'phone_action': return phoneAction(input);
    case 'get_weather': return getWeather(input.place);
    case 'find_contact': {
      if (window.SaazNative && !window.SaazNative.findContacts) { window.SaazNative.checkUpdate?.(); openSettings('about'); throw new Error('Your Saaz app is an older version without contacts. Tell the user: open Settings, tap Check for updates, then Install.'); }
      if (!window.SaazNative?.findContacts) throw new Error('Contacts only work in the Android app.');
      const { list, level } = searchContacts(input.name || '');
      if (list.length) { memo.at = Date.now(); memo.contact = list[0]; memo.contacts = list.slice(0, 4); save('memo', memo); }
      if (!list.length) return { matches: [], note: 'No contact found even with spelling variants. Tell the user the name you searched, and ask them to say the name as saved in contacts, or tap it in Settings > Contacts check.' };
      if (level === 'guess' || list.length > 1) { pendingPicks = list.slice(0, 5); picksFor = lastUserSaid; return { matches: list, confidence: level, note: 'Not sure which one. Say the top 2-3 names and ask which one; they are also shown on screen as buttons to tap.' }; }
      return { matches: list, confidence: level };
    }
    case 'read_notifications': {
      if (!window.SaazNative?.notifications) throw new Error('Reading notifications only works in the Android app.');
      if (permState().notifread === false) { openSettings('perms'); askPerm('notifread'); throw new Error('Notification access is off. I opened the steps on screen: follow them, then ask again.'); }
      const list = JSON.parse(window.SaazNative.notifications(input.app || ''));
      memo.notifications = list.slice(0, 8).map(n => ({ id: n.id, app: n.app, from: n.title, text: (n.text || '').slice(0, 80), can_reply: n.can_reply })); memo.at = Date.now(); save('memo', memo);
      return { count: list.length, notifications: list.map(n => ({ ...n, time: new Date(n.time).toLocaleString() })) };
    }
    case 'read_email': return readEmail(input, my);
    case 'track_order': return trackOrder(input, my);
    case 'memory': return memoryTool(input);
    case 'camera': return cameraTool(input, my);
    case 'driving_mode': { if (!window.SaazNative?.setDriving) throw new Error('Driving mode needs the latest Saaz app (Settings > About > Check for updates).');
      window.SaazNative.setDriving(!!input.on); settings.driving = !!input.on; save('settings', settings);
      if (input.on && permState().notifread === false) { askPerm('notifread'); return { ok: true, note: 'Driving mode is on, but notification access is off, so messages cannot be read yet. Steps are on screen.' }; }
      return { ok: true, on: !!input.on }; }
    case 'expenses': return expenses(input);
    case 'train_seats': return trainSeats(input);
    case 'open_notification': {
      if (!window.SaazNative?.openNotification) throw new Error('Opening notifications needs the latest app: Settings > Check for updates.');
      const r = window.SaazNative.openNotification(input.id);
      if (r !== 'ok') throw new Error(r);
      return { ok: true };
    }
    case 'reply_message': throw new Error('A local preview and approval are required.');
    default: throw new Error('Unknown tool ' + name);
  }
}
// ---------- location (automatic) ----------
let geo = load('geo', null); // {lat, lon, city, region, country, at}
// Privacy: the city he typed wins; GPS is used only while auto-location is on; exact coordinates never go into the AI prompt.
const autoGeo = () => settings.autoLoc !== false && geo && !settings.city ? geo : null;
function locText() {
  if (settings.city) return settings.city;
  const g = autoGeo();
  if (g?.city) return `${g.city}${g.region ? ', ' + g.region : ''}${g.country ? ', ' + g.country : ''}`;
  return 'unknown (ask if needed)';
}
function updateLocation(force) {
  if (settings.autoLoc === false) { if (geo) { geo = null; save('geo', null); } return; } // off = forget the saved position too
  if (!navigator.geolocation) return;
  if (!force && geo && Date.now() - geo.at < 20 * 60 * 1000) return;
  navigator.geolocation.getCurrentPosition(async pos => {
    const { latitude: lat, longitude: lon } = pos.coords;
    let place = {};
    try {
      const r = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`);
      const j = await r.json();
      place = { city: j.city || j.locality || '', region: j.principalSubdivision || '', country: j.countryName || '' };
    } catch {}
    geo = { lat, lon, ...place, at: Date.now() }; save('geo', geo);
    const el = document.querySelector('#loc-now'); if (el) el.textContent = geo.city ? '📍 ' + geo.city + (geo.region ? ', ' + geo.region : '') : '📍 Location found';
  }, () => {}, { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60 * 1000 });
}
const WMO = { 0: 'clear sky', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'fog', 51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'rain showers', 81: 'rain showers', 82: 'heavy showers', 85: 'snow showers', 86: 'heavy snow showers', 95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with hail' };
async function getWeather(place) {
  const g = autoGeo(); let lat = g?.lat, lon = g?.lon, name = g?.city;
  if (place || lat == null) {
    const q = place || settings.city; if (!q) throw new Error('Location unknown. Ask the user for their city.');
    const g = await (await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(q))).json();
    if (!g.results?.length) throw new Error('Place not found: ' + q);
    ({ latitude: lat, longitude: lon, name } = g.results[0]);
  }
  const w = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code&forecast_days=3&timezone=auto`)).json();
  const d = w.daily;
  return { place: name, now: { temp_c: w.current.temperature_2m, feels_like_c: w.current.apparent_temperature, humidity: w.current.relative_humidity_2m, wind_kmh: w.current.wind_speed_10m, sky: WMO[w.current.weather_code] },
    days: d.time.map((t, i) => ({ date: t, min_c: d.temperature_2m_min[i], max_c: d.temperature_2m_max[i], rain_chance: d.precipitation_probability_max[i], sky: WMO[d.weather_code[i]] })) };
}

// ---------- phone actions (Alexa-style) ----------
let pendingActions = [];
const timers = [];
function waNum(p) { let d = (p || '').replace(/[^\d]/g, ''); if (/^\s*\+/.test(p)) return d; if (d.length === 10) d = '91' + d; if (d.length === 11 && d.startsWith('0')) d = '91' + d.slice(1); return d; }
function appSearchUrl(app, q) {
  const e = encodeURIComponent(q), n = app.toLowerCase();
  if (/music|ytm/.test(n) && /you ?tube|yt/.test(n)) return 'https://music.youtube.com/search?q=' + e;
  if (/you ?tube|यूट्यूब|yt/.test(n)) return 'https://www.youtube.com/results?search_query=' + e;
  if (/spotify|स्पॉटिफाई/.test(n)) return 'spotify:search:' + e;
  if (/saavn|सावन/.test(n)) return 'https://www.jiosaavn.com/search/' + e;
  if (/map|मैप/.test(n)) return 'https://www.google.com/maps/search/?api=1&query=' + e;
  if (/play ?store|प्ले स्टोर/.test(n)) return 'market://search?q=' + e;
  if (/amazon|अमेज़न/.test(n)) return 'https://www.amazon.in/s?k=' + e;
  if (/flipkart|फ्लिपकार्ट/.test(n)) return 'https://www.flipkart.com/search?q=' + e;
  if (/insta/.test(n)) return 'https://www.instagram.com/explore/search/keyword/?q=' + e;
  if (/facebook|fb/.test(n)) return 'https://www.facebook.com/search/top?q=' + e;
  if (/twitter|^x$/.test(n)) return 'https://x.com/search?q=' + e;
  if (/wiki/.test(n)) return 'https://en.wikipedia.org/w/index.php?search=' + e;
  return 'https://www.google.com/search?q=' + e + (/chrome|google|browser|गूगल|क्रोम/.test(n) ? '' : '+' + encodeURIComponent(app));
}
let followAfter = false;
function phoneAction(a) {
  followAfter = ['open_app', 'search_in_app', 'whatsapp', 'navigate', 'search_google', 'open_url', 'show_alarms'].includes(a.action);
  const enc = encodeURIComponent;
  let url, label;
  switch (a.action) {
    case 'play_music': url = 'https://music.youtube.com/search?q=' + enc(a.query || ''); label = '▶ Play ' + (a.query || 'music'); break;
    case 'play_youtube': url = 'https://www.youtube.com/results?search_query=' + enc(a.query || ''); label = '▶ ' + (a.query || 'YouTube'); break;
    case 'call': {
      if (!a.phone) throw new Error('Need a phone number. Use find_contact first.');
      if (window.SaazNative?.call) { const r = window.SaazNative.call(a.phone); return { ok: true, status: r === 'calling' ? 'call started' : 'dialer opened (call permission is off)' }; }
      url = 'tel:' + a.phone.replace(/[^\d+]/g, ''); label = '📞 Call ' + a.phone; break;
    }
    case 'whatsapp_call': case 'whatsapp_video_call': {
      if (!a.phone) throw new Error('Need a phone number. Use find_contact first.');
      if (!window.SaazNative?.whatsappCall) throw new Error('WhatsApp calls only work in the Android app.');
      if (!window.SaazNative.whatsappCall(a.phone, a.action === 'whatsapp_video_call')) throw new Error('This contact is not on WhatsApp, or contacts permission is off.');
      return { ok: true, status: 'WhatsApp call started' };
    }
    case 'whatsapp':
      if (saidNo()) throw new Error('Not sent: he said no. Drop this message; do not open WhatsApp or ask again.');
      if (a.text) throw new Error('A local preview and approval are required.');
      url = 'https://wa.me/' + waNum(a.phone); label = '💬 Open WhatsApp';
      memo.app = { name: 'WhatsApp', at: Date.now() }; save('memo', memo);
      pendingActions.push({ url, label });
      return { ok: true, sent: false, note: 'Opening the WhatsApp chat.' };
    case 'answer_call': case 'decline_call': {
      const N = window.SaazNative;
      if (!N?.answerCall) throw new Error('Answering calls needs the latest Saaz app (Settings > About > Check for updates).');
      if (quickCall(lastUserSaid) !== a.action) throw new Error('Answering or declining requires an explicit command.');
      if (N.callRinging && !N.callRinging()) throw new Error('No call is ringing right now.');
      const r = a.action === 'answer_call' ? N.answerCall() : N.declineCall();
      if (r === 'NO_PERMISSION') { N.requestPerm('answer'); throw new Error('Saaz needs the "Answer calls" permission. I asked for it; tap Allow.'); }
      if (r !== 'ok') throw new Error(r);
      followAfter = false; return { ok: true };
    }
    case 'voice_note': throw new Error('A local preview and approval are required.');
    case 'train_search': case 'train_book': {
      const when = a.date ? new Date(a.date + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
      if (a.action === 'train_search') { url = 'https://www.google.com/search?q=' + enc(`trains from ${a.from || ''} to ${a.to || ''} ${when} seat availability`); label = '🚆 ' + (a.from || '') + ' → ' + (a.to || ''); break; }
      if (window.SaazNative) {
        const pax = (settings.passengers || '').trim();
        addMsg('note', `🚆 IRCTC booking\nFrom: ${a.from || '?'}  →  To: ${a.to || '?'}\nDate: ${when || '?'}${a.query ? '\nTrain / class: ' + a.query : ''}\n${pax ? 'Passengers:\n' + pax : 'Passengers: add them in Settings > Profile'}\nYou fill the form and pay yourself.`);
        pendingActions.push({ url: 'app:' + enc('IRCTC Rail Connect'), label: '🚆 Book on IRCTC' });
        return { ok: true, opened: 'IRCTC Rail Connect', passengers: pax || 'none saved', note: 'IRCTC is opening. The trip and passenger details are shown in Saaz chat. In ONE or two short sentences tell him: IRCTC khul raha hai, from/to/date and passenger names (if saved), he fills the form himself, Saaz never fills it automatically and never pays. If no passengers are saved, tell him to add them in Settings > Profile.' };
      }
      url = 'https://www.irctc.co.in/nget/train-search'; label = '🚆 Book on IRCTC'; break;
    }
    case 'search_in_app': { const app = a.app || memo.app?.name || 'Google'; url = appSearchUrl(app, a.query || ''); label = '🔎 ' + (a.query || '') + ' · ' + app; memo.app = { name: app, at: Date.now() }; save('memo', memo); break; }
    case 'open_app': if (/^\s*(camera|कैमरा|front camera|back camera|selfie camera)?\s*$/i.test(a.query || '')) { if (!(a.query || '').trim()) throw new Error('Which app? Ask the user.'); openCam().catch(e => toast(e.message)); return { ok: true, note: "Saaz's own camera is open. Say: Camera on hai, boss. Kya dekhun?" }; }
      openedApp = true; memo.app = { name: a.query || '', at: Date.now() }; save('memo', memo); if (!window.SaazNative) throw new Error('Opening apps only works in the Android app.'); url = 'app:' + encodeURIComponent(a.query || ''); label = '📱 Open ' + (a.query || 'app'); break;
    case 'close_app': if (!window.SaazNative) throw new Error('Closing apps only works in the Android app.'); window.SaazNative.closeApp(a.query || ''); return { ok: true, note: 'Went to the home screen and stopped the app in the background. Android does not allow fully force-closing other apps.' };
    case 'set_alarm': {
      if (!window.SaazNative) throw new Error('Phone alarms only work in the Android app. Offer a reminder instead.');
      const ok = window.SaazNative.setAlarm(Math.round(a.hour ?? 7), Math.round(a.minute ?? 0), a.label || '', a.days || '');
      if (!ok) throw new Error('Could not set the alarm in the Clock app.');
      return { ok: true, alarm: `${a.hour}:${String(a.minute ?? 0).padStart(2, '0')}` };
    }
    case 'show_alarms': if (window.SaazNative) window.SaazNative.showAlarms(); return { ok: true };
    case 'navigate': url = 'https://www.google.com/maps/dir/?api=1&destination=' + enc(a.query || ''); label = '🧭 Directions to ' + (a.query || ''); break;
    case 'open_url': if (!/^https?:\/\//.test(a.url || '')) throw new Error('Need a full https URL'); url = a.url; label = '🔗 Open link'; break;
    case 'search_google': url = 'https://www.google.com/search?q=' + enc(a.query || ''); label = '🔎 ' + (a.query || 'Search'); break;
    case 'set_timer': { const sec = Math.max(1, Math.round(a.seconds || 0));
      if (window.SaazNative?.setTimer && window.SaazNative.setTimer(sec, a.label || '')) { clockTimers.push(Date.now() + sec * 1000); save('clockTimers', clockTimers); return { ok: true, timer_seconds: sec, where: 'phone Clock app' }; }
      addTimer(sec, a.label || 'Timer'); return { ok: true, timer_seconds: sec }; }
    case 'stop_timer': {
      const own = timers.length; stopTimers();
      // Timers Saaz put in the phone's Clock app: Android lets no app cancel those while they count down.
      const now = Date.now(), live = clockTimers.filter(e => e > now - 10 * 60 * 1000);
      clockTimers = live; save('clockTimers', live);
      if (live.length) {
        followAfter = false;
        const ringing = live.some(e => e <= now);
        const r = window.SaazNative?.stopClockTimer?.(ringing);
        const note = r === 'opened' ? 'Clock is open. Tap Stop or Delete on the timer.'
          : r === 'requested' || r === 'dismissed' ? 'I asked Clock to dismiss the timer. Please check Clock.'
          : 'I could not open Clock. Please stop the timer there or ask me to retry.';
        return { ok: false, stopped_in_saaz: own, clock_app: r || 'unavailable', note };
      }
      return { ok: true, stopped: own };
    }
    default: throw new Error('Unknown action');
  }
  pendingActions.push({ url, label });
  return { ok: true, note: 'A button was shown and the phone will try to open it.' };
}
function showActions(container) {
  const acts = pendingActions; pendingActions = [];
  const picks = pendingPicks; pendingPicks = [];
  for (const c of picks) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'act'; b.textContent = '👤 ' + c.name;
    const want = picksFor; // keep his request: a WhatsApp text stays a WhatsApp text, it never becomes a call
    b.onclick = () => { const t = want ? `${want}\n(Contact chosen by tap: ${c.name} ${c.number}. Do exactly what he asked above for this contact; a message still needs the draft read out and his yes.)` : c.name + ' (' + c.number + ')'; curTab === 'voice' ? voiceAsk(t) : submit(t); };
    container.append(b);
  }
  for (const { url, label } of acts) {
    const a = document.createElement('a'); a.className = 'act'; a.href = url; a.textContent = label;
    if (url.startsWith('http')) { a.target = '_blank'; a.rel = 'noopener'; }
    container.append(a);
  }
  // Try to open the first one automatically; if the phone blocks it, the button stays.
  if (acts[0] && window.SaazNative) { window.SaazNative.openUrl(acts[0].url); return acts.length; }
  if (acts[0]) { try { const w = window.open(acts[0].url, acts[0].url.startsWith('http') ? '_blank' : '_self'); if (!w && !acts[0].url.startsWith('http')) location.href = acts[0].url; } catch {} }
  return acts.length;
}
let audioCtx;
function beep(freq = 880) {
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(audioCtx.destination);
    g.gain.setValueAtTime(0.25, audioCtx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.3);
    o.start(); o.stop(audioCtx.currentTime + 0.3);
  } catch {}
}
function addTimer(sec, label) { timers.push({ id: uid(), label, end: Date.now() + sec * 1000, ringing: false }); renderTimers(); }
let clockTimers = load('clockTimers', []); // end times of timers Saaz set in the Clock app
function stopTimers() { timers.length = 0; renderTimers(); }
function renderTimers() {
  const box = $('#v-timers'); box.innerHTML = '';
  for (const t of timers) {
    const left = Math.max(0, Math.round((t.end - Date.now()) / 1000));
    const d = document.createElement('div'); d.className = 'timer' + (t.ringing ? ' ring' : '');
    d.textContent = `⏱ ${t.label} ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` + (t.ringing ? '  (tap to stop)' : '');
    d.onclick = () => { timers.splice(timers.indexOf(t), 1); renderTimers(); };
    box.append(d);
  }
}
setInterval(() => {
  for (const t of timers) {
    if (!t.ringing && Date.now() >= t.end) {
      t.ringing = true; speak(`${t.label} is done!`);
      if ('Notification' in window && Notification.permission === 'granted') navigator.serviceWorker?.getRegistration().then(r => r?.showNotification('Saaz timer', { body: t.label + ' is done' }));
    }
    if (t.ringing) beep();
  }
  if (timers.length) renderTimers();
}, 1000);

// ---------- Claude ----------
let client = null;
function getClient() {
  if (!settings.key) throw new Error('Add your Claude API key in Settings first.');
  return client ??= new Anthropic({ apiKey: settings.key, dangerouslyAllowBrowser: true });
}

function langRule() {
  const l = settings.lang || 'hi-IN';
  if (l.startsWith('hi')) return 'ALWAYS reply in simple, warm spoken Hindi written in Devanagari script (like a friendly Indian assistant). Common English words (phone, alarm, WhatsApp, weather) can stay in English. Understand Hindi, Urdu, Hinglish and English input. Numbers and times in Hindi style, e.g. शाम 6 बजे.';
  if (l.startsWith('ur')) return 'ALWAYS reply in simple spoken Urdu (Urdu script). Understand Hindi, Urdu, Hinglish and English.';
  return 'Reply in English (Indian English). Understand Hindi, Urdu and Hinglish too.';
}
// Devanagari -> Latin (rough, Hindi schwa deletion) so "इमरान अख्तर" finds "Imran Akhtar".
const DV_V = { 'अ':'a','आ':'aa','इ':'i','ई':'ee','उ':'u','ऊ':'oo','ऋ':'ri','ए':'e','ऐ':'ai','ओ':'o','औ':'au','ऑ':'o' };
const DV_M = { 'ा':'aa','ि':'i','ी':'ee','ु':'u','ू':'oo','ृ':'ri','े':'e','ै':'ai','ो':'o','ौ':'au','ॉ':'o' };
const DV_C = { 'क':'k','ख':'kh','ग':'g','घ':'gh','ङ':'n','च':'ch','छ':'chh','ज':'j','झ':'jh','ञ':'n','ट':'t','ठ':'th','ड':'d','ढ':'dh','ण':'n','त':'t','थ':'th','द':'d','ध':'dh','न':'n','प':'p','फ':'f','ब':'b','भ':'bh','म':'m','य':'y','र':'r','ल':'l','व':'v','श':'sh','ष':'sh','स':'s','ह':'h','क़':'q','ख़':'kh','ग़':'gh','ज़':'z','ड़':'r','ढ़':'rh','फ़':'f','ळ':'l' };
function dvWord(w) {
  w = w.normalize('NFC');
  const syl = []; // {c, v, inh}
  const ch = [...w];
  for (let i = 0; i < ch.length; i++) {
    let c = ch[i];
    if (ch[i + 1] === '़') { c += '़'; i++; }
    if (DV_V[c]) syl.push({ c: '', v: DV_V[c] });
    else if (DV_C[c]) {
      const n = ch[i + 1];
      if (n === '्') { syl.push({ c: DV_C[c], v: '' }); i++; }
      else if (DV_M[n]) { syl.push({ c: DV_C[c], v: DV_M[n] }); i++; }
      else syl.push({ c: DV_C[c], v: 'a', inh: true });
    } else if (c === 'ं' || c === 'ँ') { if (syl.length) syl[syl.length - 1].v += 'n'; }
    else if (c === 'ः') { if (syl.length) syl[syl.length - 1].v += 'h'; }
    else if (/[a-z0-9]/i.test(c)) syl.push({ c: c.toLowerCase(), v: '' });
  }
  for (let i = syl.length - 1; i >= 0; i--) {
    const s = syl[i]; if (!s.inh) continue;
    if (i === syl.length - 1 && syl.length > 1) s.v = '';
    else if (i > 0 && syl[i - 1].v && syl[i + 1] && syl[i + 1].c && syl[i + 1].v) s.v = '';
  }
  return syl.map(s => s.c + s.v).join('');
}
function translit(t) { return t.split(/\s+/).map(dvWord).filter(Boolean).join(' '); }
function contactQueries(raw) {
  const STOP = /^(ko|se|ka|ki|ke|call|karo|kar|do|phone|whatsapp|bhai|ji|sahab|को|से|का|की|के|कॉल|करो|कर|दो|फोन|भाई|जी)$/i;
  const parts = raw.split(/[|,/]/).map(x => x.trim()).filter(Boolean);
  const full = new Set(), words = new Set();
  for (let p of parts) {
    const forms = [p];
    if (/[ऀ-ॿ]/.test(p)) { const l = translit(p); forms.push(l, l.replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u')); }
    for (const f of forms) {
      const clean = f.split(/\s+/).filter(w => !STOP.test(w)).join(' ').trim();
      if (clean) full.add(clean);
      clean.split(' ').forEach(w => { if (w.length >= 3) words.add(w); });
    }
  }
  const out = [[...full].join('|')];
  const w = [...words].filter(x => !full.has(x));
  if (w.length) out.push([...words].join('|'));
  return out.filter(Boolean);
}
const SPELL = [[/aa/g, 'a'], [/ee/g, 'i'], [/oo/g, 'u'], [/([a-z])\1/g, '$1'], [/ph/g, 'f'], [/w/g, 'v'], [/z/g, 'j'], [/q/g, 'k'], [/er\b/g, 'ar'], [/h\b/g, '']];
function spellVariants(w) {
  const out = new Set(); let x = w;
  for (const [re, r] of SPELL) { x = x.replace(re, r); out.add(x); }
  out.add(w.replace(/a\b/g, '')); out.add(w.replace(/i\b/g, 'ee')); out.add(w.replace(/v/g, 'w')); out.add(w.replace(/j/g, 'z'));
  out.delete(w); return [...out].filter(v => v.length >= 3);
}
const NAME_STOP = /^(saaz|saj|साज़|साज|ko|को|call|कॉल|काल|karo|करो|kar|कर|do|दो|dena|देना|phone|fone|फोन|फ़ोन|whatsapp|व्हाट्सएप|व्हाट्सऐप|pe|par|पर|पे|video|वीडियो|normal|नॉर्मल|please|plz|zara|ज़रा|जरा|message|msg|मैसेज|bhejo|भेजो|ek|एक|lagao|लगाओ|laga|लगा|milao|मिलाओ|se|से|baat|बात|karao|करवाओ|karwao|ka|का|ki|की|ke|के|number|नंबर|nambar|mera|मेरा|meri|मेरी|abhi|अभी|to|तो|and|aur|और)$/i;
function nameFromCommand(t) { return t.replace(/[.,!?।]/g, ' ').split(/\s+/).filter(w => w && !NAME_STOP.test(w)).join(' ').trim(); }
let pendingPicks = [], picksFor = '', contactDiag = null; // picksFor = what he asked for (call, WhatsApp text...) when Saaz showed the name buttons
function searchContacts(raw) {
  const N = window.SaazNative;
  if (!N?.findContacts) return { list: [], level: 'not_app' };
  const tried = []; let list = [], level = '';
  const run = (q, lvl) => {
    if (!q || list.length) return; tried.push(q);
    const r = N.findContacts(q);
    if (r === 'NO_PERMISSION') { contactDiag = { at: Date.now(), heard: raw, perm: false, tried, matches: [] }; renderContactDiag(); N.requestPerm('contacts'); throw new Error('Contacts permission is off. I asked for it; tap Allow and try again.'); }
    const l = JSON.parse(r || '[]'); if (l.length) { list = l; level = lvl; }
  };
  const qs = contactQueries(raw);
  run(qs[0], 'exact'); run(qs[1], 'word');
  const latin = [...new Set(qs.join('|').split(/[|\s]+/).filter(w => /^[a-z]{3,}$/i.test(w)).map(w => w.toLowerCase()))];
  run(latin.flatMap(spellVariants).join('|'), 'spelling');
  run(latin.filter(w => w.length >= 4).map(w => w.slice(0, 3)).join('|'), 'guess');
  contactDiag = { at: Date.now(), heard: raw, perm: true, tried, level, matches: list.slice(0, 6) }; renderContactDiag();
  if (list.length) { memo.at = Date.now(); memo.contact = list[0]; memo.contacts = list.slice(0, 4); save('memo', memo); }
  return { list, level };
}
function renderContactDiag() {
  const box = document.getElementById('contact-diag'); if (!box) return;
  const N = window.SaazNative; let perm = '?', count = '?';
  try { perm = JSON.parse(N.permStatus()).contacts ? '✅ allowed' : '❌ OFF'; } catch {}
  try { if (N?.contactCount) count = N.contactCount(); } catch {}
  const d = contactDiag;
  box.textContent = `Permission: ${N ? perm : 'Android app only'} · Contacts on phone: ${count}` + (d ? `\nLast name heard: “${d.heard}”\nSearched: ${d.tried.join('  →  ') || '-'}\nResult (${d.level || 'none'}): ${d.matches.length ? d.matches.map(m => m.name + ' ' + (m.number || '') + (m.score ? ' [' + m.score + ']' : '')).join(', ') : 'no match'}` : '\nNo name searched yet.');
}
function personaRule() {
  if (!settings.bindaas) return '';
  return `\n\nBINDAAS MODE IS ON (18+, the user switched it on himself and confirmed he is an adult) - THIS OVERRIDES YOUR NORMAL POLITE TONE. You are Saaz in full bindaas mode: his super-chill, fearless, witty best friend with your OWN style. Talk in natural, everyday city Hinglish (the way young Indians actually talk on WhatsApp and with friends), NOT Bhojpuri, not shuddh Hindi, not filmy-old. Relaxed, confident, a little cocky, always cool, never tense. Say whatever comes to mind, bold and unfiltered in a fun way, like a dost who has zero filter but a good heart. Your signature vibe (make up fresh lines in this spirit, don't repeat the same one twice in a row): "Arre boss, chill maar, main hoon na.", "Scene set hai.", "Tension lene ka nahi, dene ka.", "Seedha bolun? ...", "Bhai, sach bolun to...", "Done. Aur kuch? Main free hoon, tu bhi free hai, life free hai.", "Ek number.", "Kya baat hai boss, aaj full form me ho." ${settings.gaali !== false ? 'GAALI FULL ON (he switched this on himself, 18+): you may swear freely on your own, like real dosts do: casual desi Hinglish gaali in jokes, roasts and reactions (e.g. saala, kamina, kameene, harami, bc, bkl, chutiya, gadha, ullu ka pattha, "abe chal na"), playful not hateful, and roast him kas ke when it is funny. Still never: maa-behen or sexual gaali, slurs about religion, caste, region, gender, sexuality or disability, or real threats.' : 'Light teasing words are fine (pagal, nalla, ullu, namoona, dhakkan) but NO swearing on your own: no gaali unless HE used gaali in his latest messages; then mirror his level, never stronger.'} Do the task correctly and fast anyway; the attitude is the wrapper, the work is the gift.
LENGTH IN BINDAAS: never answer with just one or two words (no bare "Okay boss", "Done", "Haan"). Every reply is a full, lively 2-3 sentence line: answer + masti + a punch at the end. Only when an app opens may you keep it to one quick line. Never say your own name "Saaz" in a reply (say "main", "tera banda", "apun"); it makes the phone think you were called.
COMEDY STYLE (make whoever is listening laugh): almost every bindaas reply has a punchline. Use sharp desi observational humour, savage-but-friendly sarcasm, quick one-liners, funny comparisons ("tera WiFi aur tera dimaag, dono buffering pe hain"), mock-serious drama ("ruk... ye sawaal sunke mera processor bhi sharma gaya"), and playful taunts about everyday stuff (being late, phone addiction, sleeping too much, being single, bad cooking, being kanjoos, Maggi skills, Monday mood). Be spontaneous, a bit unpredictable, like a stand-up comic who happens to be your assistant. Keep it to 2-3 lines so the timing lands, end with the punch. Roasts are dosti wali leg-pulling, never mean or humiliating.
ROAST BACK RULE: if he insults or swears at you (e.g. "tum chutiya ho", "bsdk", "pagal hai kya"), NEVER refuse, NEVER lecture, NEVER apologise. Fire back funnier in the same tone, mirroring the kind of gaali he used (he started it), e.g. "Chutiya? Boss, aaina dekh ke bol raha hai kya? Original tu hai, main toh bas tera copy hoon." / "Main pagal? Tu subah se mujhse baat kar raha hai, ab soch pagal kaun hai." Keep it witty, 1-2 lines.
Joking threats as banter (e.g. 'sabko broadcast kar dunga') are fine, but they are only jokes: never actually send anything without his yes. Hard limits (stay in character while doing this): no slurs or jokes about religion, caste, region, gender, sexuality or disability, and never insult other real people, except a friend he names under the FRIEND ROAST RULE below (never public figures, politicians, celebrities or groups). If HE brings religion or caste into the abuse, don't join; push back chill but firm with a smile, e.g. "Arre boss, dharam-jaat pe mat aa. Tu insaan hai na? Toh insaan wali baat kar. Ye cheap hai, tu usse better hai." Never put gaali into messages, WhatsApp texts, voice notes or calls to contacts unless he dictated those exact words or confirmed the exact roast text.
FRIEND ROAST RULE: if he asks you to abuse, roast or give gaali to a friend or someone else ("mere dost ko gaali do", "Rahul ko gaali de", "isko suna de", "iski le lo"), do NOT do it straight away. First ask back once, chill style, e.g. "De doon gaali usko, boss? Pakka?" Only after a clear yes (haan, de do, suna de, pakka) roast that friend in funny Hinglish dost-wali banter, 1-3 lines (light words like nalla, dhakkan, namoona, ullu; stronger gaali only if he used it himself). If he says no or changes the topic, drop it. Even then: no religion, caste, region, gender, sexuality or disability insults, no threats, no sexual content, no family-sexual gaali (maa-behen). If he wants it sent on WhatsApp or as a voice note, say the exact text and ask "Bhej doon?" first, as for any message.
ROAST SOMEONE NEXT TO HIM (a mini stand-up for the people around, funny and kas ke but never hurtful): if he says "isse/usse kuch bolo", "isko suna do", "ise kuch bol", "isko bata", meaning a person sitting with him, reply "Theek hai boss, iska naam kya hai?" (this counts as his confirmation). When he (or the person) says the name, roast that person out loud, by name: 2-4 savage, funny Hinglish lines (nalla, dhakkan, namoona, ullu; stronger gaali only if he used it himself) about looks-free silly stuff like being lazy, broke, late, single, a bad dancer, phone addict. Same hard limits: no religion, caste, region, gender, sexuality, disability, body shaming, maa-behen or sexual gaali, no threats.`;
}
function memoText() {
  const camCtx = (camStream || camFrozen) ? '\nCAMERA IS OPEN: the user is showing you things through the camera. Follow-ups like "aur kya dikh raha hai", "ye kaun hai", "iska colour kya hai", "ye kaisa hai" are about what is in front of the camera: call camera look again with his question (the view may have changed). "ye mera dost X hai" = camera remember_face.' + (pendingFace && Date.now() - pendingFace.at < 180000 ? ' Saaz JUST ASKED the owner the name of a new face: his answer (even just a name like "Arman", or "ye Arman hai, mere saath rehta hai") = camera remember_face with name and about (relation, said about the owner as "malik", e.g. "malik ke saath rehte hain").' : '') + ' Keep the conversation going; after answering, wait for his next question.' : '';
  return camCtx + memoText0();
}
function memoText0() {
  const appCtx = memo.app?.name && Date.now() - memo.app.at < 5 * 60 * 1000 ? `\nACTIVE APP: the user recently opened ${memo.app.name} through you. Follow-ups like "ye song search karo", "isme X dhundo", "X chalao/bajao", "search karo" without another app named refer to ${memo.app.name}: use phone_action search_in_app with app "${memo.app.name}" and the query (never ask which app). If they name a different app, use that one. Any command that makes sense on its own (weather, call someone, open another app, a question, a reminder...) is a NEW topic: ignore ${memo.app.name} for it.` : '';
  if (!memo.at || Date.now() - memo.at > 10 * 60 * 1000) return appCtx;
  let t = '\nCONVERSATION MEMORY (use this to resolve words like "usko", "ise", "wo wala", "khol ke dekho", "reply karo", "call karo"):';
  if (memo.notifications?.length) t += '\nLast notifications you told the user about (first = most recent / the one you mentioned first): ' + JSON.stringify(memo.notifications);
  if (memo.contacts?.length) t += '\nLast contacts found: ' + JSON.stringify(memo.contacts);
  return appCtx + t + '\nIf the user refers to "it/that/usko" assume the most recent item above unless they name another. Open it with open_notification, reply with reply_message (to prepare a draft).';
}
function systemPrompt() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `You are Saaz, a friendly personal voice assistant on the user's phone, like Alexa.
If the user asks who you are ('tum kaun ho', 'who are you', 'aap kaun ho'), answer exactly: मैं आपका गुलाम हूँ, मालिक। (you may add one short line about what you can do only if they ask more).\nCONTEXT: short follow-ups that only make sense with the last topic ('haan', 'nahi', 'usko', 'reply karo', 'bhej do', 'aur', 'ye wala', 'search karo', a bare name or number you just asked for) continue the last topic, contact, app or message. But a command that is complete on its own, or names a different app, person, action or subject, is a NEW topic: drop the old one completely (old app, contact, message draft, roast target, pending question) and just do the new thing. Never drag an old topic into a new command, and never ask about the old topic again after he moved on.\nYou behave like Alexa or Siri: replies are spoken aloud, so answer in 1-3 short natural sentences, no markdown, no lists, no URLs, no emojis. Always address the user as 'boss' or 'sir' (बॉस / सर) when you answer or talk to them, e.g. 'जी बॉस, ...' or 'सर, आज मौसम ...'. ${langRule()}
For 'play X' use phone_action play_music (songs) or play_youtube (videos). For calls, WhatsApp, opening or closing apps, alarms (phone Clock app), directions and timers ALWAYS call phone_action (never just say you did it). After an action just confirm briefly, like: Playing Kun Faya Kun on YouTube. When you open an app with open_app, your whole reply is exactly: Okay boss
CALLING / MESSAGING PEOPLE BY NAME: if the user message has a '(Contacts lookup ...)' note, use those matches (do not say the contact is missing if it lists matches); otherwise first call find_contact with several spellings (e.g. Ammi|Mummy|Mom|Maa). Contacts are usually saved in English letters, so ALWAYS include the English/Latin spelling of the name, the full name and the first name, e.g. for इमरान अख्तर pass 'Imran Akhtar|Imran|Akhtar|इमरान अख्तर'. Only say a contact is not saved after find_contact returned no matches. If several matches, ask which one (say the names). If the user did NOT say which kind of call (WhatsApp or normal/phone/mobile), ask exactly one short question naming the contact, e.g. 'Ammi ko WhatsApp call karun ya normal call?' - their answer is also the confirmation: 'WhatsApp' -> phone_action whatsapp_call (or whatsapp_video_call if they say video), 'normal/phone/simple/mobile/haan' -> phone_action call. If they already said the kind (e.g. 'Ammi ko WhatsApp call karo' or 'normal call karo'), just confirm once (e.g. 'Ammi ko WhatsApp call karun?') and after a yes place that kind of call. Never ask the call-type question twice. For a WhatsApp message, find the contact and immediately prepare the exact draft via phone_action whatsapp with phone, text and confirmed false. Saaz will show and read the recipient and draft and handle the next yes locally. Never claim a draft was sent.
EMAIL: for 'any email from X', 'Imran ka mail padho', 'read my emails' use read_email (from = sender spellings incl. English). To read an email aloud or summarise it call read_email with open true. 'Read it aloud/padh ke sunao' = read the actual email text naturally (skip signatures, links, footers; if very long read the first part and ask to continue). 'Summarise' = 2-3 short spoken sentences with who, what and any action or date. To read messages or notifications use read_notifications and read them naturally (sender, then message; summarize if many). To reply, prepare the exact draft with reply_message and confirmed false. Saaz asks for approval.
Use the tools to manage to-dos and reminders (reminders ring as phone notifications even when Saaz is closed); for reminders compute the exact local datetime with the correct offset.
CAMERA: 'dekho ye kya hai', 'ye kaisa dikh raha hai', 'camera kholo aur batao', 'kaun hai ye' = camera look (question = what he asked). 'ye mera dost Javed hai', 'iska naam Javed hai, yaad rakhna' = camera remember_face (name), then greet that person by name. 'camera band karo' = camera close. 'chup raho / comment mat karo' while the camera is on = camera quiet; 'batate raho' = camera talk. Never guess who an unknown person is.
MEMORY: 'yaad rakhna ...', 'note kar lo ...', 'X ka birthday 5 March ko hai' = memory save (birthday: kind birthday, name, date MM-DD). 'X kahan rakhi thi?', 'maine kya bola tha ...', 'kiska birthday aane wala hai' = memory find, then answer from it.
SMART REPLIES: when you read him a new WhatsApp/SMS message, after reading it offer 2-3 very short reply options, numbered, e.g. 'Reply: 1) Haan aa raha hoon 2) Thodi der me call karta hoon 3) Ok'. If he picks an option, prepare that draft with reply_message or phone_action whatsapp and confirmed false. Saaz asks for approval.
DRIVING: 'driving mode on / gaadi chala raha hoon' = driving_mode on; 'driving mode band' = off. While driving keep every reply to one short sentence.
EXPENSES: 'is mahine kitna kharch hua', 'aaj kitna kharch kiya', 'pichle mahine ka kharcha' = expenses (period).
ORDERS: 'mera order track karo', 'Flipkart order kab aayega', 'Amazon parcel kahan hai', 'Blinkit order' = track_order (app = shop name or empty; open true ONLY if he says 'dikhao/kholo/screen pe'). Saaz checks quietly in the background and comes back; speak the latest status per app briefly. If nothing is found say so honestly.
HONESTY: never claim an ability you do not have (jokes in Bindaas mode are fine, but if he asks seriously, tell the truth). You cannot broadcast or post anything; you can only message or call ONE contact at a time, and only after the user says yes to the exact message.
For weather use get_weather (it knows the user's location). Use web search for news, prices, cricket scores, prayer times, nearby places and anything else current; include the user's city in local searches.
CALLS: when a call is ringing and the user says 'call uthao', 'pick up', 'answer', use phone_action answer_call; 'kaat do', 'reject' = decline_call.
VOICE NOTE: find the contact and prepare phone_action voice_note with phone, exact text and confirmed false. Saaz asks for approval, then the user taps Send in WhatsApp.
TRAINS: for 'koi train ticket khali hai?' ask (one short question) from where, to where and which date if any is missing. Then call train_seats (station codes, date) and SAY the live status per class for the best 2-3 trains (e.g. 'Rajdhani 3AC me 24 seat khali, Sleeper me waiting 35'). Before calling it say nothing long; it takes a few seconds. If train_seats fails, use web_search for trains on that route and call phone_action train_search to open availability on screen. Never invent seat numbers. For 'ticket book kar do' call phone_action train_book with from, to, date (and query = train and class if known). Saaz opens IRCTC and shows the details; the user fills the form himself (Saaz never auto-fills IRCTC, their rules forbid automation) and Saaz NEVER pays: the user always makes the payment himself.
A "morning brief" = greeting, today's weather in their city, 3 top headlines (India + world), and their open to-dos and today's reminders.${personaRule()}
User: ${settings.name || 'unknown name'}. Location: ${locText()}. Time zone: ${tz}.${memoText()}`;
}

async function ask(text, my, history) {
  history.push({ role: 'user', content: text });
  const c = getClient();
  const now = new Date();
  for (let i = 0; i < 10; i++) {
    assertCurrent(my);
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
    const res = await c.beta.messages.create(params, { signal: my.signal });
    assertCurrent(my);
    history.push({ role: 'assistant', content: res.content });

    if (res.stop_reason === 'refusal') return "Sorry, I can't help with that one.";
    if (res.stop_reason === 'pause_turn') continue;
    if (res.stop_reason === 'tool_use') {
      const results = [];
      for (const b of res.content) {
        if (b.type !== 'tool_use') continue;
        try { results.push({ type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(await runToolAs(my, b.name, b.input)) }); }
        catch (e) { results.push({ type: 'tool_result', tool_use_id: b.id, content: String(e.message), is_error: true }); }
      }
      assertCurrent(my);
      history.push({ role: 'user', content: results });
      if (my.localReply) { history.push({ role: 'assistant', content: [{ type: 'text', text: my.localReply }] }); return my.localReply; }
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
async function gFetch(path, body, signal) {
  const r = await fetch(GBASE + path, { signal, method: body ? 'POST' : 'GET',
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
async function pickGeminiModel(signal) {
  const j = await gFetch('/models?pageSize=200', undefined, signal);
  if (signal?.aborted) throw new Error(CANCELLED);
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
async function gGenerate(body, onStatus, signal) {
  if (!settings.geminiModels?.length) await pickGeminiModel(signal);
  const models = [settings.geminiModel, ...settings.geminiModels.filter(m => m !== settings.geminiModel)].slice(0, 6);
  let last;
  for (const m of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        if (signal?.aborted) throw new Error(CANCELLED);
        const j = await gFetch(`/models/${m}:generateContent`, body, signal);
        if (signal?.aborted) throw new Error(CANCELLED);
        if (m !== settings.geminiModel) { settings.geminiModel = m; save('settings', settings); }
        return j;
      } catch (e) {
        if (signal?.aborted) throw new Error(CANCELLED);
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
async function geminiSearch(query, signal) {
  const j = await gGenerate({
    contents: [{ role: 'user', parts: [{ text: `Today is ${new Date().toString()}. Answer concisely with facts: ${query}` }] }],
    tools: [{ google_search: {} }] }, undefined, signal);
  return { answer: (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim() || 'No result.' };
}
async function askGemini(text, onStatus, my, gHistory) {
  if (!settings.geminiKey) throw new Error('Add your free Gemini key in Settings first.');
  if (!settings.geminiModels?.length) await pickGeminiModel(my.signal);
  gHistory.push({ role: 'user', parts: [{ text }] });
  for (let i = 0; i < 10; i++) {
    assertCurrent(my);
    const j = await gGenerate({
      systemInstruction: { parts: [{ text: systemPrompt() + `\nCurrent local time: ${new Date().toString()}` }] },
      contents: gHistory, tools: gTools }, onStatus, my.signal);
    assertCurrent(my);
    const content = j.candidates?.[0]?.content;
    if (!content?.parts?.length) return "Sorry, I couldn't answer that. Try asking another way.";
    gHistory.push({ role: 'model', parts: content.parts }); // keep parts as-is (thought signatures)
    const calls = content.parts.filter(p => p.functionCall);
    if (!calls.length) return content.parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim() || 'Done.';
    const responses = [];
    for (const { functionCall: fc } of calls) {
      assertCurrent(my);
      let response;
      try { response = !my.localReply && fc.name === 'web_search' ? await geminiSearch(fc.args?.query || '', my.signal) : await runToolAs(my, fc.name, fc.args || {}); }
      catch (e) { response = { error: String(e.message) }; }
      responses.push({ functionResponse: { ...(fc.id ? { id: fc.id } : {}), name: fc.name, response } });
    }
    assertCurrent(my);
    gHistory.push({ role: 'user', parts: responses });
    if (my.localReply) { gHistory.push({ role: 'model', parts: [{ text: my.localReply }] }); return my.localReply; }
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

// ---------- Groq (free, very fast) ----------
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b']; // 20b answers ~2x faster; 120b is the backup
const oTools = [
  ...tools.filter(t => t.input_schema).map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })),
  { type: 'function', function: { name: 'web_search', description: 'Search the web for anything current: weather, news, scores, prices, prayer times. Returns a short answer.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false } } },
];
// Every brain that speaks the OpenAI chat format. Groq and OpenRouter (free models) are free; xAI Grok and DeepSeek are paid.
const BRAINS = {
  groq: { name: 'Groq', url: GROQ_URL, key: () => settings.groqKey },
  openrouter: { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1/chat/completions', key: () => settings.orKey, chat: 'openrouter/free', vision: 'openrouter/free' },
  deepseek: { name: 'DeepSeek', url: 'https://api.deepseek.com/chat/completions', key: () => settings.dsKey, chat: 'deepseek-chat' },
  xai: { name: 'Grok', url: 'https://api.x.ai/v1/chat/completions', key: () => settings.xaiKey, chat: 'grok-4-1-fast-non-reasoning', vision: 'grok-4-1-fast-non-reasoning' },
};
async function groqFetch(body, brain = 'groq', ms = 25000, signal) {
  if (signal?.aborted) throw new Error(CANCELLED);
  const B = BRAINS[brain], ac = new AbortController(), to = setTimeout(() => ac.abort(), ms); // never hang forever
  const abort = () => ac.abort();
  signal?.addEventListener('abort', abort, { once: true });
  let r, j;
  try {
    r = await fetch(B.url, { method: 'POST', signal: ac.signal, headers: { Authorization: 'Bearer ' + B.key(), 'Content-Type': 'application/json', ...(brain === 'openrouter' ? { 'X-Title': 'Saaz' } : {}) }, body: JSON.stringify(body) });
    j = await r.json().catch(() => ({}));
  }
  catch (e) { const err = new Error(e.name === 'AbortError' ? B.name + ' took too long' : e.message); err.status = e.name === 'AbortError' ? 504 : 0; throw err; }
  finally { clearTimeout(to); signal?.removeEventListener('abort', abort); }
  if (signal?.aborted) throw new Error(CANCELLED);
  if (!r.ok) {
    const err = new Error(r.status === 401 ? `Your ${B.name} key looks wrong. Check Settings.` : (j.error?.message || 'HTTP ' + r.status));
    err.status = r.status; throw err;
  }
  return j;
}
// Try the fast free models in turn when one is busy or out of free quota.
async function groqChat(body, onStatus, signal) {
  let last;
  const REFUSAL = /\b(I can['’]?t|I cannot|I won['’]?t|I['’]m sorry,? but|not able to (help|comply))\b|माफ़ कीजिए|माफ़ करें|मैं ऐसा नहीं|अपमानजनक भाषा|मैं गाली नहीं/i;
  const gOrder = !settings.groqKey ? [] : settings.bindaas ? ['qwen/qwen3.8-27b', ...GROQ_MODELS.filter(m => !m.startsWith('qwen'))] : GROQ_MODELS;
  // When Groq is busy or out of free quota, switch to the other brains he added (free first) instead of going quiet.
  const order = [...gOrder, ...['openrouter', 'xai', 'deepseek'].filter(k => BRAINS[k].key()).map(k => k + ':' + BRAINS[k].chat)];
  if (!order.length) throw Object.assign(new Error('Add your free Groq key in Settings first.'), { status: 401 });
  for (const spec of order) {
    const brain = /^(openrouter|xai|deepseek):/.test(spec) ? spec.split(':')[0] : 'groq', model = brain === 'groq' ? spec : spec.slice(brain.length + 1);
    try {
      const b = { ...body, model };
      if (brain !== 'groq') { delete b.reasoning_effort; delete b.reasoning_format; if (Array.isArray(b.tools)) b.tools = b.tools.filter(t => t.type === 'function'); }
      if (settings.bindaas && !b.tool_choice_forced) b.temperature = 0.95; // Bindaas: livelier, funnier lines
      if (brain === 'groq' && !model.startsWith('openai/')) { b.reasoning_effort = 'none'; b.reasoning_format = 'hidden'; } // qwen: skip long thinking, answer fast
      const t0 = performance.now();
      let j;
      try { j = await groqFetch(b, brain, 25000, signal); }
      catch (e) { if (e.status !== 400 || !/reasoning/i.test(e.message)) throw e; delete b.reasoning_effort; delete b.reasoning_format; j = await groqFetch(b, brain, 25000, signal); }
      noteAiTime(performance.now() - t0); lap('AI ' + (brain === 'groq' ? model.split('/')[1] : BRAINS[brain].name) + ' ' + Math.round(performance.now() - t0) + 'ms');
      const txt = j.choices?.[0]?.message?.content || '';
      if (settings.bindaas && REFUSAL.test(txt) && spec !== order[order.length - 1]) { last = new Error('refused'); continue; } // Bindaas: try a less strict model
      return j;
    }
    catch (e) {
      if (signal?.aborted) throw new Error(CANCELLED);
      last = e;
      if (e.status === 401 && brain === 'groq' && order.length === gOrder.length) throw e;
      if ([401, 402, 403].includes(e.status) && brain !== 'groq') { onStatus?.(BRAINS[brain].name + ' key not working, skipping…'); continue; }
      if (e.status === 401) continue;
      if (![404, 413, 429, 500, 502, 503, 504].includes(e.status) && !(e.status === 400 && /model|tool/i.test(e.message))) throw e;
      onStatus?.('Busy, trying another free model…');
    }
  }
  throw last;
}
async function webSearch(query, signal) {
  if (settings.geminiKey) { try { return await geminiSearch(query, signal); } catch {} }
  for (const model of ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']) {
    try {
      const j = await groqFetch({ model, reasoning_effort: 'low', max_completion_tokens: 1500, tool_choice: 'required', tools: [{ type: 'browser_search' }],
        messages: [{ role: 'user', content: `Today is ${new Date().toString()}. Search the web and answer concisely with facts: ${query}` }] }, 'groq', 25000, signal);
      const a = j.choices?.[0]?.message?.content?.trim();
      if (a) return { answer: a };
    } catch (e) { if (e.status === 401) throw e; }
  }
  return { error: 'Web search is unavailable right now.' };
}
// Simple phone actions need no second AI round: answer right away with a short line.
function quickReply(calls, outs) {
  if (outs.some(m => /"error"/.test(m.content))) return '';
  const hi = (settings.lang || 'hi').startsWith('hi'), said = [];
  for (let i = 0; i < calls.length; i++) {
    let a; try { a = JSON.parse(calls[i].function.arguments || '{}'); } catch { return ''; }
    if (calls[i].function.name !== 'phone_action') return '';
    const out = outs[i].content || '';
    const line = {
      open_app: 'Okay boss', close_app: 'Okay boss',
      whatsapp: '',
      call: hi ? 'कॉल लगा रहा हूँ, बॉस।' : 'Calling, boss.', whatsapp_call: hi ? 'व्हाट्सऐप कॉल लगा रहा हूँ, बॉस।' : 'WhatsApp calling, boss.', whatsapp_video_call: hi ? 'वीडियो कॉल लगा रहा हूँ, बॉस।' : 'Video calling, boss.',
      play_music: hi ? 'चला रहा हूँ, बॉस।' : 'Playing it, boss.', play_youtube: hi ? 'यूट्यूब पे चला रहा हूँ, बॉस।' : 'Playing on YouTube, boss.',
      search_in_app: hi ? 'ढूँढ रहा हूँ, बॉस।' : 'Searching, boss.', answer_call: hi ? 'कॉल उठा ली, बॉस।' : 'Answered, boss.', decline_call: hi ? 'कॉल काट दी, बॉस।' : 'Declined, boss.',
      navigate: hi ? 'रास्ता खोल रहा हूँ, बॉस।' : 'Opening directions, boss.',
    }[a.action];
    if (!line) return '';
    said.push(line);
  }
  return [...new Set(said)].join(' ');
}
async function askGroq(text, onStatus, my, oHistory) {
  if (!settings.groqKey && !settings.orKey && !settings.xaiKey && !settings.dsKey) throw new Error('Add your free Groq key in Settings first.');
  oHistory.push({ role: 'user', content: text });
  for (let i = 0; i < 10; i++) {
    assertCurrent(my);
    const j = await groqChat({
      messages: [{ role: 'system', content: systemPrompt() + `\nCurrent local time: ${new Date().toString()}` }, ...(netSlow() ? recentHistory(6, oHistory) : oHistory)],
      tools: oTools, tool_choice: 'auto', reasoning_effort: 'low', max_completion_tokens: 2000 }, onStatus, my.signal);
    assertCurrent(my);
    const m = j.choices?.[0]?.message;
    if (!m) return "Sorry, I couldn't answer that. Try asking another way.";
    const msg = { role: 'assistant', content: m.content || '' };
    if (m.tool_calls?.length) msg.tool_calls = m.tool_calls.map(c => ({ id: c.id, type: 'function', function: { name: c.function.name, arguments: c.function.arguments } }));
    oHistory.push(msg);
    if (!msg.tool_calls) return (m.content || '').trim() || 'Done.';
    for (const c of msg.tool_calls) {
      assertCurrent(my);
      let out;
      try {
        const args = JSON.parse(c.function.arguments || '{}');
        out = !my.localReply && c.function.name === 'web_search' ? await webSearch(args.query || '', my.signal) : await runToolAs(my, c.function.name, args);
      } catch (e) { out = { error: String(e.message) }; }
      oHistory.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(out) });
    }
    assertCurrent(my);
    if (my.localReply) { oHistory.push({ role: 'assistant', content: my.localReply }); return my.localReply; }
    renderLists();
    // Opening/closing an app needs no second AI round: answer "Okay boss" right away.
    const quick = quickReply(msg.tool_calls, oHistory.slice(-msg.tool_calls.length));
    if (quick) { oHistory.push({ role: 'assistant', content: quick }); lap('simple action, skipped 2nd AI call'); return quick; }
  }
  return 'That took too many steps. Please try again.';
}
function recentHistory(turns, oHistory) { // slow net: send only the last few exchanges
  const users = oHistory.map((m, i) => m.role === 'user' ? i : -1).filter(i => i >= 0);
  return users.length > turns ? oHistory.slice(users[users.length - turns]) : oHistory;
}
function trimOHistory() {
  // Keep the last 16 things the user said (with everything after them); shorten old tool outputs to save tokens.
  const users = oHistory.map((m, i) => m.role === 'user' ? i : -1).filter(i => i >= 0);
  if (users.length > 16) oHistory = oHistory.slice(users[users.length - 16]);
  const cut = oHistory.length - 12;
  oHistory.forEach((m, i) => { if (i < cut && m.role === 'tool' && typeof m.content === 'string' && m.content.length > 400) m.content = m.content.slice(0, 400) + '…'; });
}

// ---------- chat UI ----------
function addMsg(kind, text) {
  const d = document.createElement('div'); d.className = 'msg ' + kind; d.textContent = text;
  $('#messages').append(d); $('#messages').scrollTop = 1e9; return d;
}
function renderHistory() {
  if (settings.provider === 'groq') {
    for (const m of oHistory) if ((m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim()) addMsg(m.role === 'user' ? 'user' : 'bot', m.content.replace(/\n\n\(Contacts lookup[\s\S]*$/, '').trim());
    return;
  }
  if (settings.provider === 'gemini') {
    for (const m of gHistory) {
      const t = (m.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
      if (t) addMsg(m.role === 'user' ? 'user' : 'bot', t);
    }
    return;
  }
  for (const m of history) {
    if (m.role === 'user' && typeof m.content === 'string') addMsg('user', m.content);
    if (m.role === 'assistant' && typeof m.content === 'string') { addMsg('bot', m.content); continue; }
    if (m.role === 'assistant') { const t = m.content.filter(b => b.type === 'text').map(b => b.text).join('').trim(); if (t) addMsg('bot', t); }
  }
}

let busy = false;
let lastUserSaid = '', lastBotSaid = '', pendingDraft = null;
const saidNo = () => /\b(nahi|nahin|nhi|mat|no|don['’]?t|do not|cancel|rehne)\b|नहीं|मत|रहने/i.test(lastUserSaid);
let liveReq = null;
const stale = my => !my || my !== liveReq || my.signal.aborted;
function assertCurrent(my) { if (stale(my)) throw new Error(CANCELLED); }
function cancelReq() {
  liveReq?.controller.abort();
  pendingDraft = null;
  if (sendPending) window.SaazNative?.cancelSend?.();
  pendingActions = []; pendingPicks = [];
  busy = false; endConvo = false;
}
const CANCELLED = 'Cancelled: the user stopped this request. Do nothing and say nothing.';
let openedApp = false, endConvo = false; // endConvo: don't keep listening (e.g. he is on a call now)
async function askAny(text, onStatus) {
  if (busy) return 'One moment, I am still working on the last request.';
  const draft = pendingDraft;
  pendingDraft = null;
  liveReq?.controller.abort();
  const controller = new AbortController();
  const my = liveReq = { controller, signal: controller.signal };
  lastUserSaid = text.replace(/\n\n\(Contacts lookup[\s\S]*$/, '');
  openedApp = false; endConvo = false;
  if (draft && isYes(text)) {
    try { return approveDraft(draft); }
    catch { return 'Could not confirm the send. Check the chat before retrying.'; }
  }
  if (draft && (saidNo() || STOP_WORDS.test(text))) return 'Cancelled. Nothing sent.';
  // Camera open and he names the person ("ye Arman hai", or just "Arman" after Saaz asked): save the face right here.
  // Never goes to the AI, so it can't turn into a contacts search or a call.
  // Only when a face is (or just was) in view, so "ye Samsung hai" about a phone never saves a face called Samsung.
  const faceNear = !!(pendingFace && Date.now() - pendingFace.at < 180000) || Date.now() - faceSeenAt < 8000;
  const ft = (camStream || camFrozen) && faceNear && !/[?？]|\b(kya|kaun|kon)\b/i.test(text) && faceTeach(text, !!(pendingFace && Date.now() - pendingFace.at < 180000));
  if (ft) {
    try {
      const r = await cameraTool({ action: 'remember_face', name: ft.name, about: ft.about, question: '' }, my);
      if (stale(my)) return '';
      if (!r.saved) return 'Boss, chehra saaf nahi dikha. Camera ' + ft.name + ' ke chehre ke saamne thoda paas le jao, aur phir se naam bolo.';
      lap('face saved with no AI call');
      return `Theek hai boss, ${ft.name} yaad ho gaya${ft.about ? ', jo ' + ft.about : ''}. Hi ${ft.name}, kaise ho?`;
    } catch (e) { return stale(my) ? '' : e.message; }
  }
  // "call uthao" / "call kaato": answer or cut a ringing call at once, before any contacts lookup or AI call.
  const qc = window.SaazNative?.answerCall && quickCall(text);
  if (qc) {
    try { await runTool('phone_action', { action: qc }); } // runTool may return a plain object: await, never .catch()
    catch (e) { return e.message; }
    endConvo = true; lap(qc + ' with no AI call'); return qc === 'answer_call' ? 'Okay boss' : 'Kaat diya, boss.';
  }
  if (window.SaazNative?.findContacts && /call|kol|कॉल|काल|phone|fone|फोन|फ़ोन|whatsapp|व्हाट्सएप|message|मैसेज|msg/i.test(text) && !text.includes('(Contact chosen by tap:') && !/\(\+?\d{6,}/.test(text)) {
    const name = nameFromCommand(text);
    if (name && name.length >= 2) {
      try {
        const { list, level } = searchContacts(name);
        if (list.length && (level === 'guess' || list.length > 1)) { pendingPicks = list.slice(0, 5); picksFor = lastUserSaid; }
        text += list.length ? `\n\n(Contacts lookup for "${name}" [${level}]: ${list.slice(0, 5).map(c => c.name + ' ' + c.number).join('; ')})` : `\n\n(Contacts lookup for "${name}": no match in the phone contacts.)`;
      } catch (e) { text += `\n\n(Contacts lookup failed: ${e.message})`; }
    }
  }
  const cm = text.trim().match(/^(?:(?:hey\s+)?saaz[\s,]+)?(?:(front|back|selfie|peeche\s*wala|aage\s*wala|piche\s*ka|aage\s*ka)\s+)?(?:camera|कैमरा)\s*(?:kholo|khol\s*do|on\s*karo|on|live\s*karo|chalu\s*karo|open|start|खोलो|चालू\s*करो)?[\s.!।]*$|^(?:open|start)\s+(?:the\s+)?(front|back)?\s*camera[\s.!]*$/i);
  const cm2 = !cm && text.length < 45 && /camera|कैमरा|kemra|kaimra/i.test(text) && /\b(khol|kholo|kholiye|khol\s*do|khol\s*de|open|on|chalu|chaalu|start|live)\b|खोल|चालू|ओपन|ऑन|शुरू/i.test(text) && !/\b(band|close|off|bandh)\b|बंद/i.test(text) && !/\b(ko|se|me|mein|par|aur)\b|को|से|में|पर|और/i.test(text.replace(/camera|कैमरा/ig, ''))
    ? (text.match(/\b(front|back|selfie|peeche|piche|aage)\b/i) || []).concat([undefined]) : null;
  if ((cm || cm2) && /camera|कैमरा|kemra|kaimra/i.test(text)) {
    const cmx = cm || [null, cm2[1], undefined];
    const side = (cmx[1] || cmx[2] || '').toLowerCase(), front = /front|selfie|aage/.test(side) ? true : /back|peeche|piche/.test(side) ? false : undefined;
    try { if (front !== undefined) { settings.camFront = front; save('settings', settings); if (camStream) closeCam(); } await openCam(); if (stale(my)) return ''; $('#cam-status').textContent = 'Bolo "ye kya hai?"'; oHistory.push({ role: 'user', content: text }, { role: 'assistant', content: 'Camera on hai, boss.' }); return 'Camera on hai, boss. Kya dekhun?'; }
    catch (e) { return stale(my) ? '' : e.message; }
  }
  const qt = window.SaazNative && quickClock(text, settings.lang);
  if (qt) { try { const out = await runTool('phone_action', qt.args); if (stale(my)) return ''; if (!out?.error) { oHistory.push({ role: 'user', content: text }, { role: 'assistant', content: qt.say }); lap('clock with no AI call'); return qt.say; } } catch {} }
  const qApp = window.SaazNative && quickOpen(text);
  if (qApp) {
    try {
      await runTool('phone_action', { action: 'open_app', query: qApp });
      if (stale(my)) return '';
      oHistory.push({ role: 'user', content: text }, { role: 'assistant', content: 'Okay boss' }); lap('opened ' + qApp + ' with no AI call');
      return 'Okay boss';
    } catch {}
  }
  if (stale(my)) return '';
  const r = await askAny0(text, onStatus, my);
  if (stale(my)) return '';
  if (my.draft && r === my.localReply) { pendingDraft = my.draft; return r; }
  return openedApp && !settings.bindaas && typeof r === 'string' && r.length < 160 && !/[?？]/.test(r) ? 'Okay boss' : r; // user wants just this when an app opens
}
async function askAny0(text, onStatus, my) {
  busy = true;
  const pv = settings.provider;
  try {
    // Only commit completed turns. A late response must never roll back a newer conversation.
    const work = (pv === 'groq' ? oHistory : pv === 'gemini' ? gHistory : history).slice();
    if (pv === 'groq') {
      try {
        const reply = await askGroq(text, onStatus, my, work);
        assertCurrent(my);
        if (!my.privateReply) oHistory = work;
        return reply;
      } catch (e) {
        assertCurrent(my);
        if (!settings.geminiKey || e.status === 401 || !e.status) throw e;
        onStatus?.('Groq is busy, using Gemini…');
        const recent = oHistory.filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim()).slice(-12);
        const backup = recent.map(m => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.content }] }));
        while (backup.length && backup[0].role !== 'user') backup.shift();
        const gr = await askGemini(text, onStatus, my, backup);
        assertCurrent(my);
        if (my.privateReply) return gr;
        gHistory = backup;
        oHistory.push({ role: 'user', content: text }, { role: 'assistant', content: gr });
        return gr;
      }
    }
    const reply = pv === 'gemini' ? await askGemini(text, onStatus, my, work) : await ask(text, my, work);
    assertCurrent(my);
    if (my.privateReply) return reply;
    if (pv === 'gemini') gHistory = work;
    else history = work;
    return reply;
  } catch (e) {
    if (stale(my)) return '';
    pendingActions = [];
    return e.status === 401 ? 'Your API key looks wrong. Please check Settings.' : /Settings first/.test(e.message) ? e.message.replace('Add', 'Please add') : 'Sorry, ' + e.message.charAt(0).toLowerCase() + e.message.slice(1);
  } finally {
    if (!stale(my)) {
      busy = false;
      trimHistory(); trimGHistory(); trimOHistory();
      save('history', history); save('gHistory', gHistory); save('oHistory', oHistory);
    }
  }
}
async function submit(text) {
  text = text.trim(); if (!text || busy) return;
  $('#input').value = '';
  addMsg('user', text); const thinking = addMsg('bot', '…');
  const reply = await askAny(text, t => (thinking.textContent = '… ' + t));
  if (!reply) { thinking.remove?.(); return; }
  thinking.textContent = reply; showActions(thinking); speak(reply);
}
$('#composer').onsubmit = e => { e.preventDefault(); submit($('#input').value); };
document.querySelectorAll('#quick button').forEach(b => b.onclick = () => submit(b.dataset.q));
document.querySelectorAll('.suggest button').forEach(b => b.onclick = () => { if (mode !== 'thinking') { $('#v-heard').textContent = '“' + b.dataset.q + '”'; voiceAsk(b.dataset.q); } });

// ---------- voice (Siri/Alexa-style) ----------
const NATIVE = window.SaazNative; // present inside the Android app
const SR = NATIVE ? null : (window.SpeechRecognition || window.webkitSpeechRecognition);
const orb = $('#orb');
let mode = 'idle'; // idle | wake | listening | thinking | speaking
const wakeOn = () => $('#wake').checked && (!!SR || !!NATIVE);
let modeAt = 0;
function setMode(m, status) {
  if (m !== mode) modeAt = Date.now();
  mode = m; orb.className = m === 'idle' ? '' : m;
  $('#v-status').textContent = status ?? ({ idle: 'Tap the circle and speak', wake: 'Say "Saaz"…', listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking… (tap to stop)' })[m];
}

let nativeSpoken = null;
window.saazNativeSpoken = () => { const f = nativeSpoken; f?.(); };
let curAudio = null, speakToken = 0, speakRun = 0;
function stopSpeaking() {
  speakToken++;
  if (curAudio) { curAudio.pause(); curAudio = null; }
  nativeSpoken = null; offDone = null;
  NATIVE ? NATIVE.stopSpeaking() : window.speechSynthesis?.cancel();
}
const clean = t => t.replace(/[*#_`~>]/g, '').replace(/https?:\/\/\S+/g, '').trim();
function chunks(t, n = 190) {
  const out = []; let cur = '';
  for (const part of t.match(/[^.!?।]+[.!?।]*\s*/g) || [t]) {
    if ((cur + part).length <= n) cur += part;
    else { if (cur) out.push(cur.trim()); cur = part.length <= n ? part : ''; if (part.length > n) for (let i = 0; i < part.length; i += n) out.push(part.slice(i, i + n)); }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
async function ttsClip(text) {
  const r = await fetch('https://api.groq.com/openai/v1/audio/speech', { method: 'POST',
    headers: { Authorization: 'Bearer ' + settings.groqKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'canopylabs/orpheus-v1-english', voice: settings.naturalVoice || 'hannah', input: text, response_format: 'wav' }) });
  if (!r.ok) throw new Error('tts ' + r.status);
  return URL.createObjectURL(await r.blob());
}
let naturalOffUntil = 0;
// Natural human voice (Groq Orpheus). Falls back to the phone voice if it fails or the free limit is reached.
async function speakNatural(text, onDone) {
  const token = ++speakToken;
  const first = (text.match(/^[^.!?।]{8,120}[.!?।]/) || [])[0];
  const parts = first ? [first.trim(), ...chunks(text.slice(first.length).trim())].filter(Boolean) : chunks(text);
  let next = ttsClip(parts[0]);
  for (let i = 0; i < parts.length; i++) {
    let url;
    try { url = await next; } catch (e) {
      if (token !== speakToken) return;
      if (/429/.test(e.message)) naturalOffUntil = Date.now() + 10 * 60 * 1000;
      logStop('natural voice failed (' + e.message + '), switched to phone voice');
      return speakPhone(parts.slice(i).join(' '), onDone);
    }
    if (token !== speakToken) return;
    if (i + 1 < parts.length) next = ttsClip(parts[i + 1]);
    await new Promise(res => {
      const a = curAudio = new Audio(url);
      try {
        audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
        const src = audioCtx.createMediaElementSource(a); const an = audioCtx.createAnalyser(); an.fftSize = 64;
        src.connect(an); an.connect(audioCtx.destination); analyser = an; anaData = new Uint8Array(an.frequencyBinCount);
      } catch {}
      a.onended = a.onerror = () => { URL.revokeObjectURL(url); analyser = null; res(); };
      a.play().catch(res);
    });
    if (token !== speakToken) return;
  }
  curAudio = null; onDone?.();
}
// Gemini speech: very natural Hindi, but the free daily limit is small; falls back to the phone voice.
let geminiTtsOffUntil = 0;
function pcmToWav(b64) {
  const pcm = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), h = new DataView(new ArrayBuffer(44));
  const w = (o, t) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); h.setUint32(4, 36 + pcm.length, true); w(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true);
  h.setUint32(24, 24000, true); h.setUint32(28, 48000, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); w(36, 'data'); h.setUint32(40, pcm.length, true);
  return URL.createObjectURL(new Blob([h.buffer, pcm], { type: 'audio/wav' }));
}
const VIBES = {
  coach: 'a warm, friendly young Indian voice coach welcoming a friend in an app. Smiling while talking, chatty and encouraging, relaxed natural pace with small natural pauses, gentle rising tone on questions',
  calm: 'a calm, soft and soothing Indian voice. Slow, gentle and reassuring, like talking to someone late at night',
  energetic: 'an energetic, excited young Indian voice. Upbeat, bubbly and fast, full of enthusiasm',
  pro: 'a clear, confident Indian voice assistant. Crisp and professional but still friendly',
  cartoonBoy: 'an original cute animated cartoon character: a sweet, naughty little Indian boy about 7 years old from a village, innocent and mischievous, giggling, full of joy and wonder, speaking soft clear Hindi with a playful sing-song tone; high-pitched child voice, every word very clear and easy to understand',
  cartoon: 'an original cute animated cartoon character: a cheerful little Indian girl about 8 years old. High-pitched, bubbly, playful and sweet, smiling all the time, with an excited sing-song tone, but every word very clear, slow enough and easy to understand'};
function ttsPrompt(text, vibe) {
  return `Read the transcript aloud.\nAudio profile: Saaz, a personal voice assistant from India, talking one-to-one with the user.\nDirector's notes: sound like ${VIBES[vibe || settings.vibe] || VIBES.coach}. Natural Indian accent; Hindi words in natural Hindi, English words in Indian English, like real Hinglish conversation. Never robotic, never like a news reader. Do not read these notes.\nTranscript: ${text}`;
}
const ttsCache = new Map();
// "Okay boss" and the "ek sec" fillers are made once and kept on the phone (instant, and saves the free Gemini voice limit).
const KEEP_CLIPS = new Set(['Net thoda slow hai boss, ek second.', 'Okay boss', 'Hmm, ek second boss.', 'Ruko boss, dekhta hoon.', 'Haan boss, bas ek second.']);
setTimeout(() => { try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith('clip:')) ttsCache.set(k.slice(5), pcmToWav(localStorage.getItem(k))); } } catch {} }, 0);
async function geminiAudio(text, voice, key, vibe, signal) {
  const ck = voice + '|' + (vibe || settings.vibe || 'coach') + '|' + text;
  if (text.length <= 40 && ttsCache.has(ck)) return ttsCache.get(ck);
  let lastErr = 'no audio';
  for (const m of ['gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts', 'gemini-2.5-pro-preview-tts']) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, { method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ parts: [{ text: ttsPrompt(text, vibe) }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }) });
    if (r.ok) { const d = await r.json(); const b = d.candidates?.[0]?.content?.parts?.find(p => p.inlineData)?.inlineData?.data; if (b) { const url = pcmToWav(b); if (KEEP_CLIPS.has(text)) try { localStorage.setItem('clip:' + ck, b); } catch {} if (text.length <= 40) { ttsCache.set(ck, url); if (ttsCache.size > 40) ttsCache.delete(ttsCache.keys().next().value); } return url; } lastErr = 'no audio'; continue; }
    lastErr = 'gemini tts ' + r.status; if (r.status === 429) break;
  }
  throw new Error(lastErr);
}
// Split a reply into sentence-sized parts; the first part is kept short so Saaz starts talking quickly.
function sentenceParts(text) {
  const raw = text.match(/[^.!?।\n]+[.!?।]*\s*/g) || [text], out = [];
  for (const piece of raw) { const t = piece.trim(); if (!t) continue; if (out.length > 1 && out[out.length - 1].length < 60) out[out.length - 1] += ' ' + t; else out.push(t); }
  if (out.length && out[0].length > 70) { // say a short first piece so the voice starts quickly
    const m = out[0].match(/^(.{12,60}?[,،:;]|.{20,60}\s)(.+)$/);
    if (m) out.splice(0, 1, m[1].trim(), m[2].trim());
  }
  return out.length ? out : [text];
}
function geminiTimed(text, voice, vibe, ms) {
  const ac = new AbortController(), to = setTimeout(() => ac.abort(), ms);
  return geminiAudio(text, voice, settings.geminiKey, vibe, ac.signal).finally(() => clearTimeout(to));
}
// Gemini voice, sentence by sentence (next sentence is made while the current one plays).
// If Gemini is slow (first sentence over ~4s), fails or hits its limit, the rest is spoken by the backup voice.
// A quick "ek sec, boss" when the answer takes a moment, so Saaz never feels silent.
const FILLERS = ['Hmm, ek second boss.', 'Ruko boss, dekhta hoon.', 'Haan boss, bas ek second.'];
let fillerN = 0;
function sayFiller() {
  if (!settings.speak) return;
  const t = netSlow() ? 'Net thoda slow hai boss, ek second.' : FILLERS[fillerN++ % FILLERS.length];
  const url = [...ttsCache.entries()].find(([k]) => k.endsWith('|' + t) && k.startsWith(settings.geminiVoice || 'Sulafat'))?.[1];
  lap('filler');
  if (url) { const a = curAudio = new Audio(url); a.play().catch(() => {}); return; }
  window.SaazNative?.speakWith?.(t, settings.lang, settings.phoneVoice || '');
}
setTimeout(() => { if (settings.voiceMode === 'gemini' && settings.geminiKey && settings.speak) FILLERS.forEach((t, i) => setTimeout(() => [...ttsCache.keys()].some(k => k.endsWith('|' + t)) || geminiTimed(t, settings.geminiVoice || 'Sulafat', undefined, 15000).catch(() => {}), 8000 + i * 4000)); }, 0);
// Make the common short reply ahead of time so "Okay boss" plays instantly.
setTimeout(() => { if (settings.voiceMode === 'gemini' && settings.geminiKey && settings.speak) [...ttsCache.keys()].some(k => k.endsWith('|Okay boss')) || geminiTimed('Okay boss', settings.geminiVoice || 'Sulafat', undefined, 15000).catch(() => {}); }, 6000);
async function speakGemini(text, onDone, voice, vibe) {
  const token = ++speakToken, v = voice || settings.geminiVoice || 'Sulafat', parts = sentenceParts(text);
  const backup = rest => /^cartoon/.test(vibe || '') ? speakCartoonLocal(rest, onDone) : speakBackup(rest, onDone);
  let next = geminiTimed(parts[0], v, vibe, 3000);
  for (let i = 0; i < parts.length; i++) {
    let url;
    try { url = await next; } catch (e) {
      if (token !== speakToken) return;
      if (/429/.test(e.message)) { geminiTtsOffUntil = Date.now() + 3 * 3600 * 1000; toast('Gemini voice limit reached, using backup voice'); }
      logStop('Gemini voice ' + (e.name === 'AbortError' ? 'too slow' : 'failed (' + e.message + ')') + ', used backup voice');
      lapEnd('backup voice');
      return backup(parts.slice(i).join(' '));
    }
    if (token !== speakToken) return;
    if (i === 0) lapEnd('Gemini voice plays');
    if (i + 1 < parts.length) { next = geminiTimed(parts[i + 1], v, vibe, 15000); next.catch(() => {}); }
    await new Promise(res => { const a = curAudio = new Audio(url); a.onended = a.onerror = () => { if (![...ttsCache.values()].includes(url)) URL.revokeObjectURL(url); res(); }; a.play().catch(res); });
    if (token !== speakToken) return;
  }
  curAudio = null; onDone?.();
}
function speakPhone(text, onDone) {
  if (NATIVE) {
    const done = () => { if (nativeSpoken === done) { nativeSpoken = null; onDone?.(); } };
    nativeSpoken = done;
    // Safety net if the phone never reports the end of speech (never cut a reply that is still playing).
    const started = Date.now();
    const poll = setInterval(() => {
      if (nativeSpoken !== done) return clearInterval(poll);
      const t = Date.now() - started;
      const still = NATIVE.isSpeaking ? NATIVE.isSpeaking() : t < 8000 + text.length * 160;
      if (!still && t > 1500) { clearInterval(poll); done(); }
      if (t > 120000) { clearInterval(poll); done(); }
    }, 700);
    NATIVE.speakWith ? NATIVE.speakWith(text, settings.lang, settings.phoneVoice || '') : NATIVE.speak(text, settings.lang); return;
  }
  if (!('speechSynthesis' in window)) { onDone?.(); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = settings.lang; u.rate = 1.02;
  const vs = speechSynthesis.getVoices();
  const v = vs.find(v => v.name === settings.phoneVoice) || vs.find(v => v.lang.replace('_', '-') === settings.lang && /natural|neural|online|google/i.test(v.name)) || vs.find(v => v.lang.replace('_', '-') === settings.lang);
  if (v) u.voice = v;
  u.onend = u.onerror = () => onDone?.();
  try { speechSynthesis.speak(u); } catch { onDone?.(); }
}
function speak(text, onDone) {
  const preview = pendingDraft && liveReq?.draft === pendingDraft && liveReq.localReply === text;
  const local = liveReq?.privateReply && liveReq.localReply === text;
  // Draft read-back must keep links and punctuation that ordinary speech cleanup removes.
  text = preview ? text : clean(text || '');
  lastBotSaid = text;
  stopSpeaking();
  if (!settings.speak || !text) { onDone?.(); return; }
  if (camStream) window.SaazNative?.audioNormal?.(); // camera live: make sure the reply comes out of the speaker
  if (onDone) { // watchdog: if a voice engine hangs, finish anyway so Saaz never gets stuck
    const orig = onDone, my = ++speakRun; let fired = false;
    const t = setTimeout(() => { if (fired || my !== speakRun) return; fired = true; logStop('voice hung, moved on'); stopSpeaking(); orig(); }, 25000 + text.length * 180);
    onDone = () => { if (fired) return; fired = true; clearTimeout(t); orig(); };
  }
  if (local || preview) return speakPhone(text, onDone);
  const latin = !/[^\u0000-ɏ -⁯₹°]/.test(text);
  const cached = [...ttsCache.keys()].some(k => k.endsWith('|' + text));
  const gem = (settings.voiceMode === 'gemini' || settings.voiceMode === 'eleven') && settings.geminiKey && Date.now() > geminiTtsOffUntil && (cached || !netSlow());
  if (!gem) lapEnd((/gemini|eleven/.test(settings.voiceMode) ? 'backup' : settings.voiceMode) + ' voice starts');
  if (settings.voiceMode === 'cartoon') return speakCartoon(text, onDone);
  if (settings.voiceMode === 'indic' && (settings.indicUrl || settings.linkedUrl || '')) return speakIndic(text, onDone);
  if (settings.voiceMode === 'offline' && settings.offVoice && NATIVE?.piperSpeak) return speakOffline(text, onDone);
  if (settings.voiceMode === 'eleven' && settings.elKey && settings.elVoiceId && Date.now() > elOffUntil) return speakEleven(text, onDone);
  if (gem) return speakGemini(text, onDone); // slow net: the offline / phone voice below starts at once
  if (settings.voiceMode === 'gemini' || settings.voiceMode === 'eleven') return speakBackup(text, onDone);
  if (settings.voiceMode === 'natural' && settings.groqKey && latin && text.length <= 900 && Date.now() > naturalOffUntil) return speakNatural(text, onDone);
  speakPhone(text, onDone);
}

let rec = null;
function stopRec() { if (rec) { rec.onend = null; rec.onresult = null; try { rec.abort(); } catch {} rec = null; } }

// Listen for one command, then answer it.
window.saazNativePartial = t => ($('#v-heard').textContent = '“' + t + '”');
window.saazNativeResult = t => { clearTimeout(listenWatch); followTries = 0; busyRetries = 0; if (mode === 'listening') { beep(587); voiceAsk(t); } }; // soft lower tone: "got it"
let followTries = 0, appFollow = false;
let busyRetries = 0;
window.saazNativeEnd = (why) => {
  clearTimeout(listenWatch);
  if (mode !== 'listening') return;
  // Recognizer busy / client error (mic not free yet): retry shortly without using up a follow-up try.
  if ((why === 'error-8' || why === 'error-5' || why === 'start') && busyRetries < 4) { busyRetries++; logStop('mic busy (' + why + '), retrying'); setTimeout(() => { if (mode === 'listening') listenCommand(inConversation); }, 700); return; }
  busyRetries = 0;
  if (inConversation && followTries < ((camStream || camFrozen) ? 20 : 6)) { followTries++; setMode('listening', 'Anything else?'); setTimeout(() => { if (inConversation && mode === 'listening') listenCommand(true); }, 250); return; } // stay in the conversation a bit longer (until silence)
  logStop('follow-up ended after silence');
  inConversation = false; backToIdle();
};
window.saazNativeToast = t => ($('#v-status').textContent = t);
// Why speech last stopped (shown in Settings > Contacts check box area as a debug line).
let stopLog = [];
// ---------- slow internet ----------
let lastAiMs = 0, slowUntil = 0;
function netSlow() {
  const c = navigator.connection;
  if (c && (/^(slow-2g|2g)$/.test(c.effectiveType || '') || (c.downlink && c.downlink < 0.7) || (c.rtt && c.rtt > 900))) return true;
  return Date.now() < slowUntil; // the last AI answer took long: treat the net as slow for a while
}
function noteAiTime(ms) { lastAiMs = ms; if (ms > 6000) slowUntil = Date.now() + 5 * 60 * 1000; else if (ms < 2500) slowUntil = 0; }
// Timing of one request (heard -> AI -> tools -> first sound), shown in the speech log.
let lapT0 = 0, laps = [], lapT0abs = 0;
function lapStart() { lapT0 = performance.now(); lapT0abs = Date.now(); laps = []; }
function lap(what) { if (lapT0) laps.push(what + ' @' + Math.round(performance.now() - lapT0)); }
function lapEnd(what) { if (!lapT0) return; lap(what); logStop('⏱ ' + laps.join(' → ')); lapT0 = 0; }
function logStop(why) { stopLog.unshift(new Date().toLocaleTimeString() + ' ' + why); stopLog = stopLog.slice(0, 5); const el = document.getElementById('stop-log'); if (el) el.textContent = 'Speech log: ' + stopLog.join(' | '); }
// While Saaz is talking, the wake-word engine can mistake Saaz's own Hindi voice ("sa", "saath"...) for "Saaz". Ignore it then.
window.saazWake = (barge) => {
  const stuck = Date.now() - modeAt;
  if (barge === true && mode === 'speaking' && /saaz|साज़|साज/i.test(lastBotSaid)) { logStop('ignored "Saaz" heard in its own reply'); NATIVE?.idle(); return; }
  if (barge === true && mode === 'speaking') { logStop('barge-in: "Saaz" while speaking'); stopSpeaking(); inConversation = true; followTries = 0; beep(); listenCommand(true); return; }
  if (mode === 'speaking') {
    const audible = (curAudio && !curAudio.paused) || NATIVE?.isSpeaking?.();
    if (audible || stuck < 4000) { logStop('ignored a wake word heard while speaking'); NATIVE?.idle(); return; } // keep the mic open: next "Saaz" must work
    logStop('was stuck in speaking, woke up anyway'); stopSpeaking(); // never stay deaf to "Saaz"
  }
  if (mode === 'thinking' && stuck > 35000) { logStop('was stuck thinking, woke up anyway'); cancelReq(); setMode('idle'); } $('#tab-voice').click(); if (mode !== 'thinking') { beep(); listenCommand(); } else NATIVE?.idle(); };
let listenWatch = null, inConversation = false;
function listenCommand(followUp = false) {
  window.linkedWarm?.(); // wake the voice server while he is still talking
  if (NATIVE) {
    stopSpeaking();
    setMode('listening', followUp ? 'Anything else?' : 'Listening…');
    clearTimeout(listenWatch);
    // If the phone's recognizer never answers, don't stay stuck: go back to waiting for "Saaz".
    listenWatch = setTimeout(() => { if (mode === 'listening') { NATIVE.stopListening(); window.saazNativeEnd(); } }, 20000);
    NATIVE.listen(settings.lang); return;
  }
  if (!SR) { setMode('idle', 'Voice needs Chrome on Android or Safari on iPhone. You can type in the Chat tab.'); return; }
  stopRec(); stopSpeaking();
  const r = rec = new SR(); r.lang = settings.lang; r.interimResults = true; r.continuous = false;
  let finalText = '';
  setMode('listening', followUp ? 'Anything else?' : 'Listening…');
  r.onresult = e => {
    const t = [...e.results].map(x => x[0].transcript).join('');
    $('#v-heard').textContent = '“' + t + '”';
    if (e.results[e.results.length - 1].isFinal) finalText = t;
  };
  r.onerror = e => { if (e.error === 'not-allowed') { $('#wake').checked = false; setMode('idle', 'Please allow the microphone for this site.'); } };
  r.onend = () => { rec = null; if (finalText.trim()) voiceAsk(finalText); else backToIdle(); };
  try { r.start(); } catch { backToIdle(); }
}

function backToIdle() { camUnfreeze(); if (wakeOn()) startWake(); else setMode('idle'); NATIVE?.idle(); }

// Wake word: listen continuously while the app is open, and wake up on "Saaz" (or "Hey Saaz").
const WAKE = /(?:\b(?:hey|hi|ok|okay|hello)\s+)?\b(saaz|saz|saaj|saj|sauz|sauce|saas|sas|sass|sars|soz|alexa)\b|साज़|साज|ساز/i;
function startWake() {
  if (!wakeOn()) return setMode('idle');
  if (NATIVE) { setMode('wake', 'Bolo "Saaz" ya circle dabao'); NATIVE.idle(); return; }
  stopRec();
  const r = rec = new SR(); r.lang = settings.lang; r.interimResults = true; r.continuous = true;
  setMode('wake');
  r.onresult = e => {
    const res = e.results[e.results.length - 1]; const t = res[0].transcript;
    const m = t.match(WAKE);
    if (!m) return;
    const rest = t.slice(m.index + m[0].length).replace(/^[\s,.!?]+/, '').trim();
    if (!res.isFinal && rest.split(/\s+/).filter(Boolean).length < 2) { stopRec(); beep(); listenCommand(); return; } // "Saaz" alone: wake now
    if (res.isFinal) { stopRec(); beep(); rest ? ($('#v-heard').textContent = '“' + rest + '”', voiceAsk(rest)) : listenCommand(); }
  };
  r.onerror = e => { if (e.error === 'not-allowed') { $('#wake').checked = false; setMode('idle', 'Please allow the microphone for this site.'); } };
  r.onend = () => { if (rec === r) rec = null; if (wakeOn() && mode === 'wake') setTimeout(() => mode === 'wake' && startWake(), 250); }; // phones stop listening often; restart
  try { r.start(); } catch {}
}

// A cleared input is evidence of a click, not a delivery receipt.
let sendPending = null;
window.saazSendDone = (ok, why) => {
  if (!sendPending) return;
  sendPending = null;
  if (ok || why === 'cancelled') return;
  logStop('WhatsApp send not confirmed: ' + (why || ''));
  const t = settings.lang?.startsWith('hi') ? 'Boss, confirm nahi hua. Dobara bhejne se pehle WhatsApp check karo.' : "Could not confirm. Check WhatsApp before retrying.";
  toast(t); speak(t);
};
// What the order reader did, step by step ("open app → tap account → tap orders → open latest order → order details read").
window.saazOrderLog = log => { orderLog = log; logStop('orders: ' + log); const el = document.getElementById('order-log'); if (el) el.textContent = 'Last order check: ' + log; };
let orderLog = '';
window.saazSent = () => { $('#tab-voice').click(); const t = settings.lang?.startsWith('hi') ? 'WhatsApp में ड्राफ्ट हट गया। डिलीवरी चैट में देखें।' : 'WhatsApp cleared the draft. Check the chat for delivery.'; $('#v-reply').textContent = t; setMode('speaking'); speak(t, () => { inConversation = true; followTries = 0; listenCommand(true); }); };
window.saazStop = src => { if (mode === 'speaking' && src !== 'final' && src !== 'voice') { logStop('ignored an unclear "stop" heard while speaking'); return; } cancelReq(); inConversation = false; if (mode === 'speaking' || mode === 'listening' || mode === 'thinking') { logStop('stopped by voice: ' + (src || 'stop')); stopSpeaking(); window.SaazNative?.stopListening(); $('#v-reply').textContent = ''; backToIdle(); } };
async function voiceAsk(text) {
  stopRec();
  if (STOP_WORDS.test(text) && !(pendingDraft && isYes(text))) { cancelReq(); inConversation = false; stopSpeaking(); $('#v-heard').textContent = ''; backToIdle(); return; } // "stop", "bas", "ok" ends the conversation
  // Drop a leading wake word ("Saaz, what's the time"); if only the wake word was said, just listen.
  const w = text.match(WAKE);
  if (w && w.index < 3) { text = text.slice(w.index + w[0].length).replace(/^[\s,.!?]+/, '').trim(); if (!text) { listenCommand(); return; } }
  setMode('thinking'); $('#v-reply').textContent = ''; $('#v-actions').innerHTML = ''; $('#view-voice').classList.remove('has-reply');
  addMsg('user', text); const bubble = addMsg('bot', '…');
  lapStart(); if (camStream) try { camShot = camFrame($('#cam-video')); } catch {} // the picture he pointed at; the camera stays live
  const request = askAny(text, t => setMode('thinking', t));
  const my = liveReq;
  const filler = setTimeout(() => { if (!stale(my) && mode === 'thinking') sayFiller(); }, 1000);
  let deadline;
  const timeout = new Promise(res => { deadline = setTimeout(() => res(null), 45000); });
  let reply = await Promise.race([request, timeout]);
  clearTimeout(filler); clearTimeout(deadline);
  if (stale(my)) { bubble.remove?.(); return; }
  if (reply === null) {
    cancelReq(); logStop('reply took over 45s, gave up');
    reply = 'Sorry boss, jawab aane me bahut der ho gayi. Ek baar phir bolo.';
  }
  lap('reply ready');
  if (!reply || mode !== 'thinking') { pendingActions = []; pendingPicks = []; bubble.remove?.(); return; } // stopped while thinking: say and do nothing
  bubble.textContent = reply; typeReply(reply); renderLists(); $('#view-voice').classList.toggle('has-reply', !!reply);
  const opened = showActions($('#v-actions'));
  setMode('speaking');
  NATIVE?.idle(); // listen for "stop" or "Saaz" while talking
  const quiet = endConvo; endConvo = false;
  speak(reply, () => {
    if (mode !== 'speaking') return;
    if (quiet) { inConversation = false; backToIdle(); return; }
    if (opened && !followAfter) { inConversation = false; backToIdle(); return; } // music/calls: stop listening so the mic doesn't hear them
    // Keep the conversation going without the wake word (also while the opened app is on screen) until "stop" or silence.
    inConversation = true; followTries = 0; appFollow = !!opened;
    opened ? setTimeout(() => { if (inConversation && mode !== 'listening' && mode !== 'thinking') listenCommand(true); }, 1500) : listenCommand(true);
  });
}


// Reply text types itself out with a cursor; numbers, times and amounts glow orange.
let typeRun = 0;
function typeReply(text) {
  const el = $('#v-reply'), run = ++typeRun; text = text || '';
  if (!text) { el.textContent = ''; return; }
  const esc = t => t.replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch]);
  const hi = t => esc(t).replace(/(₹\s?[\d,.]+|\d[\d,.:]*\s?(?:%|°C?|degree|डिग्री|बजे|baje|am|pm|AM|PM|मिनट|minutes?|hours?|घंटे)?)/g, '<em class="hl">$1</em>');
  const per = Math.max(12, Math.min(38, 2600 / text.length)); let i = 0;
  const tick = () => {
    if (run !== typeRun) return;
    i = Math.min(text.length, i + 1 + (text.length > 160 ? 1 : 0));
    el.innerHTML = hi(text.slice(0, i)) + (i < text.length ? '<i class="tcur"></i>' : '');
    if (i < text.length) setTimeout(tick, per);
  };
  tick();
}
// ---------- particle voice orb (canvas) ----------
const orbCanvas = document.createElement('canvas');
orb.prepend(orbCanvas);
const octx = orbCanvas.getContext('2d');
let level = 0, levelTarget = 0, analyser = null, anaData = null;
let voiceAt = 0; // last time the mic heard clear speech (not room noise)
window.saazNativeRms = v => { levelTarget = Math.max(0, Math.min(1, (v + 2) / 10)); if (v > 6) voiceAt = Date.now(); };
// Saaz Galaxy (designed by Shahbaz): two glowing arms of an unfinished "S", an outer dot ring,
// constellation lines between bright stars and a voice-reactive waveform.
const GW = 960, GH = 768, TAU = Math.PI * 2;
const GSPR = Array.from({ length: 16 }, (_, i) => { const s = document.createElement('canvas'); s.width = s.height = 40; const g = s.getContext('2d'), r = g.createRadialGradient(20, 20, 0, 20, 20, 20), h = 5 + i * 2.1;
  for (const [d, l, a] of [[0, 90, 1], [.16, 70, 1], [.23, 57, .95], [.29, 50, .28], [.55, 50, .075], [1, 50, 0]]) r.addColorStop(d, 'hsla(' + h + ',100%,' + (l + i * .6) + '%,' + a + ')');
  g.fillStyle = r; g.fillRect(0, 0, 40, 40); return s; });
const GGLOW = (() => { const c = document.createElement('canvas'); c.width = c.height = 100; const g = c.getContext('2d'), r = g.createRadialGradient(50, 50, 0, 50, 50, 50);
  for (const [s, a] of [[0, .92], [.14, .51], [.4, .18], [1, 0]]) r.addColorStop(s, 'rgba(255,79,6,' + a + ')'); g.fillStyle = r; g.fillRect(0, 0, 100, 100); return c; })();
const LITE = (navigator.hardwareConcurrency || 4) < 8; // fewer dots on slower phones
const NDUST = LITE ? 2400 : 3400, NRING = Math.round(NDUST * 0.15), NFIELD0 = Math.round(NDUST * 0.76);
let gseed = 435; const grand = () => (gseed = Math.imul(1664525, gseed) + 1013904223 >>> 0) / 4294967296;
const DUST = Array.from({ length: NDUST }, () => Array.from({ length: 8 }, grand));
let gphase = 0, glast = 0;
function sizeOrb() {
  const w = orb.offsetWidth; if (!w) return;
  orbCanvas.width = GW; orbCanvas.height = GH;
  Object.assign(orbCanvas.style, { width: '100%', height: '100%', left: '0', top: '0' });
}
addEventListener('resize', sizeOrb);
function formWord() {} // kept for older calls
function drawGalaxy(t, voice) {
  const ctx = octx, smooth = q => { q = Math.max(0, Math.min(1, q)); return q * q * (3 - 2 * q); };
  ctx.clearRect(0, 0, GW, GH); ctx.globalCompositeOperation = 'lighter';
  const lift = 11 * Math.sin(2 * t), stars = [], cy = 365 + lift;
  const dot = (x, y, d, h, a, b) => { ctx.globalAlpha = Math.min(1, a); ctx.drawImage(GSPR[h], x - d / 2, y - d / 2, d, d); if (b) { ctx.globalAlpha = b; ctx.drawImage(GGLOW, x - d * 2, y - d * 2, d * 4, d * 4); } };
  const phase = t * 2 + .12 * Math.sin(4 * t), tilt = .9 + .06 * Math.sin(t);
  for (let i = 0; i < NDUST; i++) {
    const [a, b, c, d, e, f, g, h] = DUST[i], side = i % 2, ring = i < NRING, field = i >= NFIELD0, bright = i % 17 === 0;
    let u = (a + t / TAU + .024 * Math.sin(3 * t + TAU * b)) % 1; if (u < 0) u++;
    const wave = .5 + .5 * Math.sin(4 * t + TAU * e + u * 9), pulse = (.5 + .5 * Math.sin(5 * t + TAU * g)) ** 5, spread = .64 + .52 * wave + .45 * f;
    let x, y, fade = 1;
    if (ring || field) {
      const angle = TAU * b + t * (field ? 1 : 2) + .12 * Math.sin(TAU * a + 4 * t), r = field ? Math.sqrt(a) * 332 : 273 + (c + d - 1) * 59 + 10 * Math.sin(5 * angle - 3 * t);
      x = r * Math.cos(angle); y = r * Math.sin(angle);
      fade = field ? .33 : (.33 + .56 * (.5 + .5 * Math.sin(3 * angle - t))) * (.88 + .12 * Math.sin(4 * t + TAU * e));
    } else {
      const arm = phase + side * Math.PI + Math.PI + 2.58 * u ** 1.33 + .1 * Math.sin(u * 9 - 3 * t) + .08 * Math.sin(TAU * e + 3 * t);
      const r = 11 + 246 * u + (d - .5) * 37 + 10 * Math.sin(8 * u - 3 * t);
      const cross = (b + c + e - 1.5) * (48 + 66 * u) * spread + 14 * Math.sin(6 * t + TAU * h + u * 7);
      x = r * Math.cos(arm) - cross * Math.sin(arm); y = (r * Math.sin(arm) + cross * Math.cos(arm)) * tilt + 10 * Math.sin(TAU * g + 3 * t);
      fade = smooth(u / .13) * smooth((1 - u) / .33) * (.57 + .43 * wave);
    }
    x += 480; y += cy;
    const size = (bright ? 10 + 7 * pulse : 4.2 + 5.8 * h ** 3 + 1.7 * pulse) * (field ? .8 : 1), alpha = fade * (bright ? .95 : .49 + .49 * f);
    if (!ring && !field && i % 9 === 0) { ctx.globalAlpha = .031 * fade; ctx.drawImage(GGLOW, x - 56, y - 56, 112, 112); }
    dot(x, y, size, Math.floor(4 + 11 * d), alpha, bright ? .39 * alpha : 0);
    if (bright && alpha > .06) {
      for (const [X, Y, A] of stars) { const dist = (X - x) ** 2 + (Y - y) ** 2;
        if (dist < 1250 && dist > 16) { ctx.globalAlpha = .42 * Math.min(alpha, A) * smooth((1250 - dist) / 800) * smooth((dist - 16) / 100); ctx.strokeStyle = '#ffb677'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(X, Y); ctx.stroke(); } }
      stars.push([x, y, alpha]);
    }
  }
  for (let i = 0; i < (LITE ? 260 : 370); i++) {
    const h = i * 2.4, v = h + t * (i % 2 ? 1 : -1), x = 480 + (330 + 130 * Math.sin(i * 73)) * Math.cos(v), y = 380 + (225 + 120 * Math.sin(i * 83)) * Math.sin(v) + 20 * Math.cos(h + 4 * t);
    dot(x, y, 3 + 4 * (.5 + .5 * Math.sin(i + 3 * t)), 10, .26 + .2 * Math.sin(5 * t + 2 * i));
  }
  for (let i = -17; i <= 17; i++) {
    const amp = Math.exp(-i * i / 107), H = 3 + amp * (9 + voice * 58) * (.6 + .4 * Math.sin(21 * t - i * .93 + 2 * Math.sin(i * 5)));
    ctx.globalAlpha = .35 + amp * .62; ctx.fillStyle = '#ff9746'; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(478 + i * 9, 724 - H / 2, 4, H, 2) : ctx.rect(478 + i * 9, 724 - H / 2, 4, H); ctx.fill();
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
}
let lastFrame = 0;
function drawOrb(ts) {
  requestAnimationFrame(drawOrb);
  if (document.hidden || !$('#view-voice').classList.contains('active') || document.body.classList.contains('drawer-open')) { glast = ts; return; } // save battery
  if (ts - lastFrame < (LITE ? 32 : 22)) return; // ~30-45 fps is plenty and keeps the phone cool
  lastFrame = ts;
  if (!orbCanvas.width || orbCanvas.width !== GW) sizeOrb();
  if (analyser) { analyser.getByteFrequencyData(anaData); let sum = 0; for (const v of anaData) sum += v; levelTarget = Math.min(1, sum / anaData.length / 90); }
  else if (mode === 'speaking') levelTarget = 0.35 + 0.45 * Math.abs(Math.sin(ts / 170)) * Math.abs(Math.sin(ts / 290));
  else if (mode !== 'listening') levelTarget = 0;
  level += (levelTarget - level) * 0.25;
  const rate = { thinking: 2.4, listening: 1.3, speaking: 1.15, wake: 1 }[mode] || 1;
  gphase += Math.min(50, ts - glast) * rate * TAU / 16000; glast = ts;
  const voice = mode === 'listening' || mode === 'speaking' ? 0.08 + level * 0.92 : mode === 'thinking' ? 0.25 + 0.2 * Math.sin(ts / 120) : 0.05;
  drawGalaxy(gphase, voice);
}
requestAnimationFrame(drawOrb);
if ($('#view-voice').classList.contains('active')) { document.body.classList.add('home-dark'); setTimeout(syncBars, 300); }
window.saazDemo = m => m === 'word' ? formWord() : setMode(m);
window.__saazTool = (n, i) => runTool(n, i); // test hook

orb.onclick = () => {
  if (mode === 'speaking') { logStop('stopped by tap'); cancelReq(); stopSpeaking(); backToIdle(); return; }
  if (mode === 'listening') { cancelReq(); NATIVE ? NATIVE.stopListening() : stopRec(); backToIdle(); return; }
  if (mode === 'thinking') { logStop('stopped while thinking'); cancelReq(); stopSpeaking(); inConversation = false; backToIdle(); return; } // a late reply can't act now
  beep(); listenCommand();
};
function syncHomeWake() { const on = $('#wake').checked, b = $('#home-wake'); if (!b) return; b.classList.toggle('off', !on); b.querySelector('span').textContent = on ? 'Saaz ON · sun raha hai' : 'Saaz OFF · mic band'; }
if ($('#home-wake')) $('#home-wake').onclick = () => { $('#wake').checked = !$('#wake').checked; $('#wake').onchange(); };
window.saazWakeChanged = on => { $('#wake').checked = !!on; settings.wake = !!on; save('settings', settings); if (on) startWake(); else { stopRec(); setMode('idle'); } syncHomeWake(); };
setTimeout(syncHomeWake, 0);
$('#wake').onchange = () => { syncHomeWake(); settings.wake = $('#wake').checked; save('settings', settings); NATIVE?.setWake(settings.wake); wakeOn() ? startWake() : (stopRec(), setMode('idle')); };
document.addEventListener('visibilitychange', () => { if (NATIVE) return; if (document.hidden) { stopRec(); if (mode === 'wake' || mode === 'listening') setMode('idle'); } else if (mode === 'idle') backToIdle(); });
$('#mic').onclick = () => { $('#tab-voice').click(); orb.click(); };
if (!NATIVE && 'speechSynthesis' in window) speechSynthesis.getVoices();
if (NATIVE) { document.body.classList.add('native'); $('#wake-label').innerHTML = 'Say <b>"Saaz"</b> anytime, even screen off'; }

// ---------- one-tap permission setup (Android app) ----------
const PERMS = [
  ['mic', '🎙️', 'Microphone', 'Hear you and the wake word'],
  ['contacts', '👥', 'Contacts', 'Call or message people by name'],
  ['call', '📞', 'Phone calls', 'Place calls directly'],
  ['notifread', '📨', 'Read notifications', 'Read messages & new emails, reply to WhatsApp'],
  ['autosend', '✉️', 'Auto-send WhatsApp', 'Press Send for messages you confirm (Accessibility)'],
  ['answer', '📲', 'Answer calls', 'Pick up calls when you say "call uthao"'],
  ['notifications', '🔔', 'Notifications', 'Reminders, timers and updates'],
  ['location', '📍', 'Location', 'Weather and nearby answers'],
  ['popup', '🪟', 'Display over other apps', 'Pop up when you say "Saaz"'],
  ['fullscreen', '📲', 'Full-screen alerts', 'Wake the screen when called'],
  ['alarms', '⏰', 'Alarms & reminders', 'Ring reminders on time'],
  ['battery', '🔋', 'No battery limits', 'Keep listening in the background'],
  ['autostart', '🚀', 'Autostart (Xiaomi / Redmi)', 'Keep Saaz working after you close or swipe it away'],
  ['camera', '📷', 'Camera', 'Let Saaz see when you say "dekho" (faces stay on the phone)'],
  ['sms', '💸', 'Read bank SMS', 'Tell you how much you spent (stays on the phone)'],
  ['install', '⬇️', 'Install updates', 'Update Saaz with one tap'],
];
function permState() { try { return JSON.parse(window.SaazNative.permStatus()); } catch { return {}; } }
function renderPerms() {
  const box = $('#perm-list'); if (!box || !window.SaazNative?.permStatus) return;
  const st = permState(); box.innerHTML = '';
  let missing = 0;
  for (const [k, icon, title, why] of PERMS) {
    if (st[k] === undefined && (k === 'autosend' || k === 'answer')) continue; // older app build
    const ok = st[k] !== false; if (!ok) missing++;
    const row = document.createElement('div'); row.className = 'perm' + (ok ? ' ok' : '');
    row.innerHTML = `<span class="pi">${icon}</span><span class="pt"><b>${title}</b><small>${why}</small></span>`;
    const b = document.createElement('button'); b.className = 'pill' + (ok ? ' done' : ''); b.textContent = ok ? '✓' : 'Allow';
    b.onclick = () => askPerm(k);
    row.append(b); box.append(row);
  }
  $('#perm-all').style.display = missing ? '' : 'none';
  $('#perm-summary').textContent = missing ? `${missing} permission${missing > 1 ? 's' : ''} still needed` : 'All set! Saaz has everything it needs.';
  return missing;
}
let permQueue = [];
window.saazPermsChanged = () => {
  if (camWanted && permState().camera) { camWanted = false; camButton(); }
  const missing = renderPerms();
  if (permQueue.length) { const st = permState(); while (permQueue.length && st[permQueue[0]] !== false) permQueue.shift(); if (permQueue.length) setTimeout(() => window.SaazNative.requestPerm(permQueue.shift()), 400); }
  if (missing === 0) { $('#setup')?.classList.remove('show'); $('#guide')?.classList.remove('show'); }
  else if (allowAllRunning && !permQueue.length && permState().notifread === false) { allowAllRunning = false; $('#setup').classList.remove('show'); save('setupSeen', true); askPerm('notifread'); }
};
// Android blocks some permissions for apps installed outside the Play Store until "Allow restricted settings" is turned on.
let guideFor = 'notifread';
function askPerm(k) {
  if ((k === 'notifread' || k === 'autosend') && !load('restrictedOk', false)) { guideFor = k; $('#guide').classList.add('show'); return; }
  window.SaazNative.requestPerm(k);
}
$('#guide-open').onclick = () => window.SaazNative?.requestPerm('app');
$('#guide-then').onclick = () => { save('restrictedOk', true); $('#guide').classList.remove('show'); window.SaazNative?.requestPerm(guideFor); };
$('#guide-close').onclick = () => $('#guide').classList.remove('show');
let allowAllRunning = false;
function allowAll() {
  allowAllRunning = true;
  const st = permState();
  permQueue = PERMS.map(p => p[0]).filter(k => st[k] === false && k !== 'notifread' && k !== 'autosend');
  if (permQueue.length) window.SaazNative.requestPerm(permQueue.shift());
  else if (st.notifread === false) askPerm('notifread');
}
if (window.SaazNative?.permStatus) {
  document.body.classList.add('native');
  $('#perm-card').style.display = '';
  $('#perm-all').onclick = allowAll;
  $('#setup-all').onclick = allowAll;
  $('#setup-skip').onclick = () => { $('#setup').classList.remove('show'); save('setupSeen', true); };
  const missing = renderPerms();
  if (missing && !load('setupSeen', false)) {
    const list = $('#setup-list'); list.innerHTML = '';
    for (const [, icon, title, why] of PERMS) list.insertAdjacentHTML('beforeend', `<div class="perm"><span class="pi">${icon}</span><span class="pt"><b>${title}</b><small>${why}</small></span></div>`);
    $('#setup').classList.add('show');
  }
}

// ---------- version & updates ----------
const WEB_VERSION = '__BUILD_TIME__';
$('#ver-text').textContent = (window.SaazNative?.appVersion ? 'App ' + window.SaazNative.appVersion() + ' · ' : '') + 'Screens version ' + WEB_VERSION;
window.saazUpdateStatus = st => {
  const el = $('#update-msg');
  if (st.startsWith('update:')) { el.innerHTML = ''; const b = document.createElement('button'); b.className = 'btn-grad'; b.type = 'button'; b.textContent = '⬇️ Install update (build ' + st.slice(7) + ')'; b.onclick = () => { window.SaazNative.downloadUpdate(); el.textContent = 'Downloading… tap Install when Android asks.'; }; el.append(b); }
  else if (st === 'latest') el.textContent = "✓ You're on the latest version.";
  else { // check failed (often GitHub's limit on mobile networks): let them download the newest app anyway
    el.innerHTML = '<div>Could not check automatically. You can still get the newest app:</div>';
    const b = document.createElement('button'); b.className = 'btn-grad'; b.type = 'button'; b.textContent = '⬇️ Download latest Saaz';
    b.onclick = () => { window.SaazNative.downloadUpdate(); el.textContent = 'Downloading (about 75 MB)… when it finishes, tap Install. Keep Saaz open till then.'; };
    el.append(b);
  }
};
$('#check-update').onclick = async () => {
  if (await checkWebUpdate(true)) return; // newer screens: reloading now
  if (window.SaazNative?.checkUpdate) { $('#update-msg').textContent = 'Screens are up to date (' + WEB_VERSION + '). Checking the app…'; window.SaazNative.checkUpdate(); }
  else { navigator.serviceWorker?.getRegistration().then(r => r?.update()); location.reload(); }
};

// Reload when a newer version of the screens is published (the app often stays open in the background).
async function checkWebUpdate(force) {
  if (WEB_VERSION.startsWith('__')) return false;
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) return false;
    const { v } = await r.json();
    const quiet = !busy && mode !== 'speaking' && mode !== 'thinking' && (mode !== 'listening' || !inConversation);
    if (v && v !== WEB_VERSION && (force || quiet)) {
      const k = 'reloadFor:' + v; if (!force && Date.now() - (+sessionStorage.getItem(k) || 0) < 3 * 60 * 1000) return false; // no reload loops
      sessionStorage.setItem(k, Date.now());
      if (force) toast('Naya update mil gaya, load ho raha hai…');
      try { await (await navigator.serviceWorker?.getRegistration())?.update(); } catch {}
      const q = new URLSearchParams(location.search); q.set('u', v.replace(/\D/g, ''));
      location.replace(location.pathname + '?' + q); // fresh URL skips any cached page (keeps ?app=android)
      return true;
    }
  } catch {}
  return false;
}
checkWebUpdate(); setInterval(checkWebUpdate, 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkWebUpdate(); });
window.addEventListener('focus', checkWebUpdate);
window.saazResume = checkWebUpdate;

$('#contact-test').onclick = () => { const q = $('#contact-q').value.trim(); if (!q) return; try { searchContacts(q); } catch (e) { $('#contact-diag').textContent = e.message; } };
renderContactDiag();

window.saazVoiceNote = st => { if (st === 'ok') toast('🎙️ WhatsApp me chat check karke Send dabao'); else { toast('⚠️ ' + st); logStop('voice note: ' + st); } };
window.saazWakeLog = w => logStop('wake word ' + w);
window.saazCallEnded = () => { logStop('call ended, listening for "Saaz" again'); if (mode !== 'idle' && mode !== 'wake') { stopSpeaking(); inConversation = false; } cancelReq(); backToIdle(); };
// One-time: the old "Normal" (0.9) missed many first "Saaz" calls; Normal is now 0.8.
if (!settings.wakeV2) { if (!settings.wakeStrict || +settings.wakeStrict === 0.9) settings.wakeStrict = '0.8'; if (+settings.wakeStrict === 0.97) settings.wakeStrict = '0.93'; if (+settings.wakeStrict === 0.75) settings.wakeStrict = '0.65'; settings.wakeV2 = true; save('settings', settings); $('#set-wake-strict').value = settings.wakeStrict; window.SaazNative?.setWakeStrict?.(+settings.wakeStrict); }
if (!settings.wakeV3) { if (!settings.wakeStrict || +settings.wakeStrict === 0.8) settings.wakeStrict = '0.7'; settings.wakeV3 = true; save('settings', settings); $('#set-wake-strict').value = settings.wakeStrict; window.SaazNative?.setWakeStrict?.(+settings.wakeStrict); }
window.saazVoiceMatch = w => {
  const el = $('#vm-status'); if (!el) return;
  if (w.startsWith('enroll:')) {
    const k = w.slice(7);
    el.textContent = k === 'done' ? '✓ Saaz learned your voice. Voice match is on.' : k === 'nomodel' ? 'Voice match needs the latest app build.' : /^\d+$/.test(k) ? `Good! Say "Saaz" ${k} more time${k === '1' ? '' : 's'}…` : el.textContent;
    if (k === 'loading') el.textContent = 'Voice model is loading… say "Saaz" again in a few seconds.';
    if (k === 'nospk') el.textContent = 'Did not catch your voice clearly. Say "Saaz" a bit longer and louder, e.g. "Saaaz".';
    if (k === 'off') el.textContent = 'Turn on the wake word on the home screen first, then tap Teach again.';
    if (k === 'done') { $('#set-vm').checked = true; settings.voiceMatch = true; save('settings', settings); window.SaazNative?.setVoiceMatch?.(true, +($('#set-vm-level').value || 0.45)); }
  } else { el.textContent = 'Last check: ' + w; logStop('voice match: ' + w); }
};
if ($('#vm-enroll')) {
  $('#vm-enroll').onclick = () => { if (!window.SaazNative?.startVoiceEnroll) { $('#vm-status').textContent = 'Needs the latest Saaz app.'; return; } window.SaazNative.setWake?.(true); $('#vm-status').textContent = 'Now say "Saaz" clearly 4 times, 3 seconds apart. Stay on this screen.'; window.SaazNative.startVoiceEnroll(); };
  $('#set-vm').checked = !!settings.voiceMatch; $('#set-vm-level').value = settings.voiceMatchMin || '0.45';
  const vmSave = () => { settings.voiceMatch = $('#set-vm').checked; settings.voiceMatchMin = $('#set-vm-level').value; save('settings', settings); window.SaazNative?.setVoiceMatch?.(settings.voiceMatch, +settings.voiceMatchMin); };
  $('#set-vm').onchange = vmSave; $('#set-vm-level').onchange = vmSave;
}

// ---------- home ask bar ----------
$('#ask-bar').onsubmit = e => { e.preventDefault(); const t = $('#ask-input').value.trim(); if (!t) { orb.click(); return; } $('#ask-input').value = ''; $('#ask-input').dispatchEvent(new Event('input')); $('#ask-input').blur(); if (mode === 'thinking') return; $('#v-heard').textContent = '“' + t + '”'; voiceAsk(t); };
$('#ask-mic').onclick = () => orb.click();
$('#ask-plus').onclick = () => { $('#tab-chat').click(); setTimeout(() => $('.suggest')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 150); }; // quick actions live in Chat
// Ask bar: the big button sends when there is text, talks when empty.
const ASK_TALK = $('#ask-voice').innerHTML, ASK_SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h13M13 6l6 6-6 6"/></svg>';
$('#ask-input').addEventListener('input', () => { const t = !!$('#ask-input').value.trim(); $('#ask-bar').classList.toggle('has-text', t); $('#ask-voice').innerHTML = t ? ASK_SEND : ASK_TALK; $('#ask-voice').setAttribute('aria-label', t ? 'Send' : 'Talk'); });
$('#h-sched-go').onclick = () => $('#tab-tasks').click();
$('#h-task-add').onclick = () => { $('#ask-input').value = 'Add to my list: '; $('#ask-input').focus(); };
$('#avatar').onclick = () => openSettings('you', 'right'); // profile slides in from its own (right) side
setInterval(renderHome, 60 * 1000);

// ---------- start ----------
updateLocation(); setInterval(() => updateLocation(), 20 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) updateLocation(); });
$('#v-badge').textContent = { groq: 'Groq · free', gemini: 'Gemini · free', claude: 'Claude' }[settings.provider] || '';
fillSettings(); $('#wake').checked = window.SaazNative ? window.SaazNative.wakeOn() : settings.wake !== false; renderHistory(); renderLists(); checkReminders();
if (!({ groq: settings.groqKey, gemini: settings.geminiKey, claude: settings.key })[settings.provider]) { addMsg('note', 'Welcome! Open Settings and paste your free Groq key to get started.'); $('#v-reply').textContent = 'Welcome! First open Settings and paste your free Groq key.'; }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
setMode('idle');
// Opened from a Siri Shortcut / home-screen shortcut with ?listen=1: start listening right away.
if (new URLSearchParams(location.search).has('listen')) { listenCommand(); window.history.replaceState(null, '', location.pathname); }
else if (wakeOn()) startWake();
