import { createTransfer, readTransfer, mergeTransfer, additions } from './transfer.js';

export function setupTransfer({ current, commit, personal }) {
  const el = id => document.getElementById('transfer-' + id);
  let operation = 0;
  let pending = null;
  const status = text => { el('status').textContent = text; };
  const count = (t, n) => t + ' task' + (t === 1 ? '' : 's') + ' and ' + n + ' note' + (n === 1 ? '' : 's');
  function clear() {
    operation++;
    pending = null;
    el('confirm').hidden = true;
    el('result').hidden = true;
    el('copy').disabled = false;
    el('make').disabled = false;
    el('preview').disabled = false;
    el('payload').value = el('input').value = el('pin').value = '';
    el('code').textContent = '';
    status('');
  }
  function choose(receive) {
    clear();
    el('out').hidden = receive;
    el('in').hidden = !receive;
    el('export').setAttribute('aria-pressed', String(!receive));
    el('import').setAttribute('aria-pressed', String(receive));
  }
  el('export').onclick = () => choose(false);
  el('import').onclick = () => choose(true);
  el('make').onclick = async () => {
    clear();
    const id = operation;
    el('make').disabled = true;
    status('Encrypting on this device…');
    try {
      const { tasks, notes } = current();
      const data = await createTransfer(tasks, notes);
      if (id !== operation) return;
      el('code').textContent = data.code.match(/.{4}/g).join(' ');
      el('payload').value = data.payload;
      el('result').hidden = false;
      status(count(data.tasks, data.notes) + ' ready to copy.');
    } catch (e) {
      if (id === operation) status(e.message || 'Could not make a copy on this device.');
    } finally {
      if (id === operation) el('make').disabled = false;
    }
  };
  el('copy').onclick = async () => {
    const id = operation;
    try {
      await navigator.clipboard.writeText(el('payload').value);
      if (id === operation) status('Copied. Open Saaz Personal → Settings → Transfer data → Receive.');
    } catch {
      if (id !== operation) return;
      el('manual').open = true;
      el('payload').focus();
      el('payload').select();
      status('Long-press the selected text and tap Copy.');
    }
  };
  el('pin').oninput = el('input').oninput = () => {
    operation++;
    pending = null;
    el('confirm').hidden = true;
    el('preview').disabled = false;
    status('');
  };
  el('preview').onclick = async () => {
    const id = ++operation;
    pending = null;
    el('confirm').hidden = true;
    el('preview').disabled = true;
    status('Checking the copy…');
    try {
      const data = await readTransfer(el('input').value, el('pin').value);
      if (id !== operation) return;
      const { tasks, notes } = current();
      const t = additions(tasks, data.tasks).length, n = additions(notes, data.notes).length;
      if (!t && !n) { status('Already imported. Nothing to add.'); return; }
      if (n + notes.length > 300) { status('Not enough room for these notes. Nothing imported.'); return; }
      pending = data;
      el('confirm').hidden = false;
      status('Ready to add ' + count(t, n) + '. Existing items will stay unchanged.');
    } catch {
      if (id === operation) status('Check the copied text and the 12-digit code. Nothing imported.');
    } finally {
      if (id === operation) el('preview').disabled = false;
    }
  };
  el('confirm').onclick = () => {
    if (!pending) return;
    const { tasks, notes } = current();
    let merged;
    try {
      merged = mergeTransfer(localStorage, tasks, notes, pending);
    } catch {
      status('Could not save. Check device storage and retry.');
      return;
    }
    clear();
    commit(merged);
    status('Added ' + count(merged.tasks.length - tasks.length, merged.notes.length - notes.length) + '. Check Tasks or ask “my notes”.');
  };
  return { open: () => choose(personal), clear };
}
