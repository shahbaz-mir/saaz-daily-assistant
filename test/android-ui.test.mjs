import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { app } from './app-harness.mjs';
import { buildAndroidUi } from '../scripts/android-ui.cjs';

const dir = mkdtempSync(join(tmpdir(), 'saaz-android-'));
after(() => rmSync(dir, { recursive: true, force: true }));
buildAndroidUi(dir);
const html = readFileSync(join(dir, 'index.html'), 'utf8');
const script = new vm.Script(readFileSync(join(dir, 'app.js'), 'utf8'));

test('Android bundles local entry points, icons and camera dependencies only', () => {
  assert.match(html, /script-src 'self' 'wasm-unsafe-eval';/);
  assert.doesNotMatch(html, /(?:src|href)="(?:https?:|\/\/)|fonts\.google|\?v=/);
  assert.deepEqual(readdirSync(dir).sort(), [
    'app.js', 'icon-192.png', 'icon-512.png', 'index.html', 'manifest.json', 'style.css',
    'tfjs-backend-wasm-simd.wasm', 'tfjs-backend-wasm-threaded-simd.wasm', 'tfjs-backend-wasm.wasm', 'vendor',
  ]);
  for (const [, file] of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
    assert.ok(statSync(join(dir, file)).size, file);
  }
  for (const file of [
    'face-api.esm.js', 'mediapipe/vision_bundle.mjs', 'mediapipe/vision_wasm_internal.js',
    'mediapipe/vision_wasm_internal.wasm', 'mediapipe/hand_landmarker.task', 'mediapipe/efficientdet_lite0.tflite',
  ]) assert.ok(statSync(join(dir, 'vendor', file)).size, file);
  for (const model of ['tiny_face_detector_model', 'face_landmark_68_tiny_model', 'face_recognition_model']) {
    const folder = join(dir, 'vendor/face-models');
    const groups = JSON.parse(readFileSync(join(folder, model + '-weights_manifest.json'), 'utf8'));
    for (const { paths } of groups) for (const file of paths) assert.ok(statSync(join(folder, file)).size);
  }
});

test('APK starts offline and only the manual update button asks Android to check', async () => {
  let checks = 0;
  const a = app({ bridge: { appVersion: () => '53', checkUpdate: () => checks++ } }, script);
  a.runStartup();
  assert.match(a.select('#ver-text').textContent, /included in APK/);
  assert.equal(checks, 0);
  assert.equal(a.ctx.saazResume, undefined);
  await a.select('#check-update').click();
  assert.equal(checks, 1);
  assert.deepEqual(a.versionChecks, []);
  assert.deepEqual(a.workers, []);
  assert.deepEqual(a.urls, []);
});

test('APK startup keeps existing data and avoids rescheduling a birthday', () => {
  const saved = {
    tasks: [{ id: 't', text: 'Read', done: false }],
    notes: [{ id: 'n', text: 'Lesson 3', kind: 'note' },
      { id: 'b', kind: 'birthday', date: '12-30', name: 'Aman', text: 'Aman' }],
    reminders: [{ id: 'r', at: '2099-12-30T09:00:00Z', text: 'Aman', bday: 'b', fired: false }],
  };
  const scheduled = [];
  const a = app({ saved, bridge: { scheduleReminder: id => scheduled.push(id) } }, script);
  a.runStartup();
  for (const [key, value] of Object.entries(saved)) {
    assert.deepEqual(JSON.parse(a.localStorage.getItem(key)), value);
  }
  assert.deepEqual(scheduled, []);
});

test('Pages still registers the web service worker, including on older Android wrappers', () => {
  const a = app();
  assert.deepEqual(a.workers, ['sw.js']);
  assert.equal(typeof a.ctx.saazResume, 'function');
  assert.match(a.select('#ver-text').textContent, /Screens version/);
});
