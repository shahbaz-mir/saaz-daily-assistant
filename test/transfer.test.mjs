import test from 'node:test';
import assert from 'node:assert/strict';
import { createTransfer, readTransfer, mergeTransfer } from '../src/lib/transfer.js';
import { readFileSync } from 'node:fs';

const tasks = [
  { id: 't1', text: 'Practise SQL', done: true, created: '2026-12-12T17:00:00.000Z' },
  { id: 't2', text: 'दूध लो', done: false, created: '2026-12-13T17:00:00.000Z' },
];
const notes = [{ id: 'n1', kind: 'note', text: '❤️ परीक्षा सोमवार', name: '', date: '', at: 11000 }];
const storage = () => {
  const m = new Map();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
};

test('encrypted clipboard round trip preserves task progress, Hindi and emoji, excludes metadata and birthdays', async () => {
  const a = await createTransfer(tasks.map(t => ({ ...t, access: 'do-not-move' })),
    [...notes.map(n => ({ ...n, apiKey: 'old', name: 'private' })), { id: 'n2', kind: 'birthday', text: 'unrelated' }]);
  assert.match(a.code, /^\d{12}$/);
  assert.equal(a.notes, 1);
  assert.equal(a.tasks, 2);
  assert.doesNotMatch(a.payload, /SQL|private|unrelated|परीक्षा/);
  assert.deepEqual(await readTransfer(a.payload, a.code.match(/.{4}/g).join(' ')), { tasks, notes });
});

test('a wrong code, damaged ciphertext and oversized input all fail closed', async () => {
  const a = await createTransfer(tasks, notes);
  const other = String((Number(a.code[0]) + 1) % 10) + a.code.slice(1);
  await assert.rejects(readTransfer(a.payload, other));
  const broken = a.payload.slice(0, 55) + (a.payload[55] === 'A' ? 'B' : 'A') + a.payload.slice(56);
  await assert.rejects(readTransfer(broken, a.code));
  await assert.rejects(readTransfer('SAAZ1.' + 'a'.repeat(350000), a.code));
  await assert.rejects(createTransfer([], []));
});

test('repeat imports preserve the new app’s own edits and credentials', () => {
  const s = storage();
  s.setItem('settings', 'untouched');
  const t = [{ ...tasks[0], done: false }];
  const one = mergeTransfer(s, t, [], { tasks, notes });
  const two = mergeTransfer(s, one.tasks, one.notes, { tasks, notes });
  assert.deepEqual(one, two);
  assert.equal(two.tasks.length, 2);
  assert.equal(two.tasks[0].done, false);
  assert.equal(s.getItem('settings'), 'untouched');
  assert.throws(() => mergeTransfer(s, [{...t[0], text:'Different'}], [], { tasks, notes }));
  assert.throws(() => mergeTransfer(s, [], Array.from({length:300}, (_,i)=>({id:'old'+i})), { tasks, notes }));
});

test('if the second write fails, the previous task list is restored', () => {
  const s = storage();
  s.setItem('tasks', '[]');
  const limited = { ...s, setItem(k,v) { if (k === 'notes') throw Error('Storage full'); s.setItem(k,v); } };
  assert.throws(() => mergeTransfer(limited, [], [], { tasks, notes }), /Storage full/);
  assert.equal(s.getItem('tasks'), '[]');
  assert.equal(s.getItem('notes'), null);
});

test('Personal and the original release have different package IDs and update channels', () => {
  const gradle = readFileSync('android/app/build.gradle', 'utf8');
  assert.match(gradle, /applicationId personal \? 'io\.github\.shahbazmir\.saaz\.personal' : 'io\.github\.shahbazmir\.saaz'/);
  assert.match(gradle, /personal \? null : System.getenv\('SAAZ_KEYSTORE'\)/);
  const updater = readFileSync('android/app/src/main/java/io/github/shahbazmir/saaz/Updater.java','utf8');
  assert.ok(updater.includes('PERSONAL ? "android-personal-latest" : "android-latest"'));
  assert.match(updater, /PERSONAL \? "Saaz-Personal.apk" : "Saaz.apk"/);
});
