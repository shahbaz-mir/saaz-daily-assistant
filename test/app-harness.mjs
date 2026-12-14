// Run the real app with an in-memory DOM, controlled timers and no network or phone.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { build, buildSync } from 'esbuild';

const html = readFileSync('index.html', 'utf8');
const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
const options = { entryPoints: ['src/main.js'], bundle: true, write: false, target: 'es2020' };
const script = new vm.Script(buildSync(options).outputFiles[0].text);
// Keep exercising old multi-provider approval/cancellation logic with a test-only
// transport. Production chat only returns text and has no access to these tools.
const mocked = await build({
  ...options,
  plugins: [{
    name: 'simulated-providers',
    setup(builder) {
      builder.onLoad({ filter: /[\\/]lib[\\/]transport\.js$/ }, () => ({
        resolveDir: process.cwd(),
        contents: `
          import Anthropic from '@anthropic-ai/sdk';
          export const providers = {
            fetch: (...args) => fetch(...args),
            client: apiKey => new Anthropic({ apiKey, dangerouslyAllowBrowser: true, fetch }),
          };
        `,
      }));
    },
  }],
});
const mockScript = new vm.Script(mocked.outputFiles[0].text);
export const mockProviderApp = options => app(options, mockScript);
const noop = () => {};
export const flush = () => new Promise(resolve => setImmediate(resolve));

function node(id = '') {
  return {
    id, style: { setProperty: noop }, addEventListener: noop, removeEventListener: noop,
    prepend: noop, options: [], children: [], dataset: {}, innerHTML: '', value: '', textContent: '',
    classList: { toggle: noop, add: noop, remove: noop, contains: () => false },
    append(...els) { this.children.push(...els); }, appendChild(el) { this.children.push(el); },
    closest: () => node(), querySelector: () => node(), querySelectorAll: () => [],
    getContext: () => ({ createRadialGradient: () => ({ addColorStop: noop }), fillRect: noop, setTransform: noop }),
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 250, height: 250 }),
    focus: noop, blur: noop, dispatchEvent: noop, reset: noop,
    click() { return this.onclick?.({ target: this, preventDefault: noop }); },
  };
}

function storage() {
  const map = new Map();
  return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) };
}

export function app({ bridge = {}, settings = {}, saved = {} } = {}, runner = script) {
  const workers = [], versionChecks = [];
  const nodes = {}, queue = [], requests = [], options = [], urls = [], timers = new Map(), actions = [];
  function select(s) {
    if (/^#[\w-]+$/.test(s) && !ids.has(s.slice(1))) return null;
    return nodes[s] ??= node(s.slice(1));
  }
  const localStorage = storage();
  for (const [k, v] of Object.entries(saved)) localStorage.setItem(k, JSON.stringify(v));
  localStorage.setItem('settings', JSON.stringify({
    ...(runner === mockScript ? { provider: 'groq', groqKey: 'mock', model: 'claude-opus-5-5' } : {}),
    speak: false, wake: false, autoLoc: false, ...settings,
  }));
  const record = (action, result) => (...args) => { actions.push([action, ...args]); return result; };
  const SaazNative = {
    wakeOn: () => false, idle: noop, listen: noop, stopListening: noop, stopSpeaking: noop,
    answerCall: record('answer', 'ok'), declineCall: record('decline', 'ok'), callRinging: () => true,
    setTimer: record('timer', true), setAlarm: record('alarm', true), openUrl: record('open'),
    whatsappSendVerified: record('whatsapp', true), replyNotification: record('reply', 'ok'),
    shareVoiceNote: record('voice'), ...bridge,
  };
  const document = {
    querySelector: select, getElementById: s => select('#' + s), querySelectorAll: () => [],
    documentElement: node(), body: node(), addEventListener: noop, createElement: node, createTextNode: node,
  };
  async function fetch(url, opts = {}) {
    if (String(url).includes('version.json')) {
      versionChecks.push(String(url));
      return Response.json({ v: 'mock' });
    }
    urls.push(String(url));
    options.push(opts);
    requests.push(opts.body ? JSON.parse(opts.body) : null);
    const message = await (queue.shift() || { content: 'Done' });
    if (message instanceof Response) return message;
    if (String(url).includes('googleapis.com')) return Response.json({ candidates: [{ content: message }] });
    if (String(url).includes('anthropic.com')) return Response.json(message);
    return Response.json({ choices: [{ message }] });
  }
  let now = Date.now();
  const ctx = {
    TextEncoder, TextDecoder, ArrayBuffer, Blob, URL, URLSearchParams, atob, btoa, performance,
    crypto: webcrypto, Request, Response, Headers, fetch, FormData, ReadableStream, AbortController,
    AbortSignal, Event, location: { search: '?app=android', href: 'http://localhost/', pathname: '/' },
    history: {}, navigator: {
      userAgent: 'Mock Android', language: 'hi-IN',
      serviceWorker: { async register(url) { workers.push(url); }, async getRegistration() {} },
    }, innerWidth: 390,
    innerHeight: 760, devicePixelRatio: 1, localStorage, sessionStorage: storage(), document, SaazNative,
    console, Date: class extends Date { static now() { return now; } },
    setTimeout(fn, ms) { timers.set(fn, ms); return fn; }, clearTimeout: fn => timers.delete(fn),
    setInterval: noop, clearInterval: noop, requestAnimationFrame: noop, addEventListener: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop }),
  };
  ctx.window = ctx.self = ctx;
  runner.runInNewContext(ctx, { timeout: 4000 });
  async function send(text, voice = false) {
    select(voice ? '#ask-input' : '#input').value = text;
    select(voice ? '#ask-bar' : '#composer').onsubmit({ preventDefault: noop });
    await flush();
  }
  return {
    send, ctx, actions, queue, requests, options, urls, select, localStorage, workers, versionChecks,
    runStartup() {
      for (const [fn, delay] of [...timers]) if (delay <= 60000 && timers.delete(fn)) fn();
    },
    reply: () => select('#messages').children.at(-1)?.textContent,
    tick: ms => { now += ms; },
    expire: ms => [...timers].find(([, delay]) => delay === ms)[0](),
  };
}

export function tool(name, args, id = 'test-call') {
  return { content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] };
}
