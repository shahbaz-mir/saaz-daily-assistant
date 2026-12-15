// A transfer is user-initiated and local. No settings, credentials or device actions.
const prefix = 'SAAZ1.';
const limit = 256 * 1024;
const encode = str => new TextEncoder().encode(str);
const invalid = () => { throw new Error('Invalid or incomplete transfer.'); };

function checkText(item) {
  if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) ||
      typeof item.text !== 'string' || !item.text.trim()) invalid();
}

function clean({ tasks, notes }) {
  if (!Array.isArray(tasks) || !Array.isArray(notes) || tasks.length > 3000 || notes.length > 300) invalid();
  return {
    tasks: tasks.map(t => {
      checkText(t);
      if (typeof t.done !== 'boolean') invalid();
      return { id: t.id, text: t.text, done: t.done,
        created: typeof t.created === 'string' && Number.isFinite(Date.parse(t.created))
          ? new Date(t.created).toISOString() : new Date().toISOString() };
    }),
    notes: notes.map(n => {
      checkText(n);
      if (n.kind !== 'note') invalid();
      return { id: n.id, text: n.text, kind: 'note', name: '', date: '',
        at: Number.isSafeInteger(n.at) && Number.isFinite(new Date(n.at).getTime()) ? n.at : Date.now() };
    }),
  };
}

async function keyFor(code, salt) {
  if (!/^\d{12}$/.test(code)) invalid();
  const raw = await crypto.subtle.importKey('raw', encode(code), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function createTransfer(tasks, notes) {
  const data = clean({ tasks, notes: notes.filter(n => n.kind === 'note') });
  const bytes = encode(JSON.stringify(data));
  if (!data.tasks.length && !data.notes.length) throw new Error('No tasks or regular notes to copy yet.');
  if (bytes.length > limit) throw new Error('Too much data for a single clipboard transfer.');
  const code = Array.from(crypto.getRandomValues(new Uint32Array(3)), x => String(x % 10000).padStart(4, '0')).join('');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFor(code, salt);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
  const packet = new Uint8Array(28 + encrypted.byteLength);
  packet.set(salt);
  packet.set(iv, 16);
  packet.set(new Uint8Array(encrypted), 28);
  let str = '';
  for (let i = 0; i < packet.length; i += 8192) str += String.fromCharCode(...packet.subarray(i, i + 8192));
  return { code, payload: prefix + btoa(str), tasks: data.tasks.length, notes: data.notes.length };
}

export async function readTransfer(payload, code) {
  const str = payload.trim();
  if (!str.startsWith(prefix) || str.length > 350000) invalid();
  const packet = Uint8Array.from(atob(str.slice(prefix.length)), c => c.charCodeAt(0));
  if (packet.length < 45 || packet.length > limit + 44) invalid();
  const key = await keyFor(code.replace(/\s/g, ''), packet.slice(0, 16));
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: packet.slice(16, 28) }, key, packet.slice(28));
  return clean(JSON.parse(new TextDecoder().decode(bytes)));
}

export function additions(current, incoming) {
  const seen = new Map(current.map(x => [x.id, x.text]));
  return incoming.filter(item => {
    if (seen.has(item.id)) {
      if (seen.get(item.id) !== item.text) throw new Error('Conflicting entries. Nothing imported.');
      return false;
    }
    seen.set(item.id, item.text);
    return true;
  });
}

export function mergeTransfer(storage, tasks, notes, data) {
  const moreTasks = additions(tasks, data.tasks);
  const moreNotes = additions(notes, data.notes);
  if (moreNotes.length + notes.length > 300) throw new Error('Not enough space for all notes. Nothing imported.');
  const result = { tasks: [...tasks, ...moreTasks], notes: [...moreNotes, ...notes] };
  const prev = storage.getItem('tasks');
  if (moreTasks.length) storage.setItem('tasks', JSON.stringify(result.tasks));
  try {
    if (moreNotes.length) storage.setItem('notes', JSON.stringify(result.notes));
  } catch (e) {
    if (moreTasks.length) {
      if (prev === null) storage.removeItem('tasks');
      else storage.setItem('tasks', prev);
    }
    throw e;
  }
  return result;
}
