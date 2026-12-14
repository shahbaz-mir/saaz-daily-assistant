import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('only the isolated signing job gets signing credentials and publishing requires its success', () => {
  const ci = readFileSync('.github/workflows/android.yml', 'utf8');
  const [build, after] = ci.split('\n  sign:\n');
  const [sign, publish] = after.split('\n  publish:\n');
  assert.doesNotMatch(ci, /actions\/cache@|keytool -genkey|schedule:/);
  assert.doesNotMatch(build + publish, /SAAZ_KEYSTORE/);
  assert.doesNotMatch(sign, /gradle |contents: write/);
  assert.match(sign, /environment: android-release/);
  assert.match(sign, /secrets\.SAAZ_KEYSTORE_B64/);
  assert.match(sign, /secrets\.SAAZ_KEYSTORE_PASS/);
  assert.match(publish, /needs: sign/);
  assert.match(publish, /github.event_name == 'workflow_dispatch'/);
  assert.match(publish, /!inputs\.verify_only/);
  assert.doesNotMatch(readFileSync('android/app/build.gradle', 'utf8'), /signingConfigs\.debug/);
});

test('no automatic or manual voice-server deployment in the zero-budget release', () => {
  for (const name of ['hf-voice', 'modal-voice']) {
    const config = readFileSync('.github/workflows/' + name + '.yml', 'utf8');
    assert.match(config, /deploy:\s+(?:#[^\n]+\s+)?if: \$\{\{ false \}\}/);
  }
});

test('the release script rejects missing secrets and non-upgrade versions before signing', t => {
  const dir = mkdtempSync(join(tmpdir(), 'saaz-sign-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'result.apk');
  const run = env => spawnSync('bash', ['scripts/sign-android.sh', 'package.json', target], {
    env: { PATH: process.env.PATH, ...env }, encoding: 'utf8',
  });
  const missing = run({ GITHUB_RUN_NUMBER: '52' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Signing secrets missing/);
  const old = run({ GITHUB_RUN_NUMBER: '51', SAAZ_KEYSTORE_B64: 'unused', SAAZ_KEYSTORE_PASS: 'unused' });
  assert.equal(old.status, 1);
  assert.match(old.stderr, /must exceed 51/);
  assert.equal(existsSync(target), false);
});
