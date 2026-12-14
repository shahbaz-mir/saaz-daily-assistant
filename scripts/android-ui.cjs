// Build only the files the Android WebView needs. Never copy the repository root.
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const assets = [
  'style.css', 'icon-192.png', 'icon-512.png', 'manifest.json',
  'vendor/face-api.esm.js', 'vendor/face-api.LICENSE',
  'vendor/mediapipe/LICENSE', 'vendor/mediapipe/vision_bundle.mjs',
  'vendor/mediapipe/vision_wasm_internal.js', 'vendor/mediapipe/vision_wasm_internal.wasm',
  'vendor/mediapipe/hand_landmarker.task', 'vendor/mediapipe/efficientdet_lite0.tflite',
  ...['tiny_face_detector_model', 'face_landmark_68_tiny_model', 'face_recognition_model']
    .flatMap(name => ['.bin', '-weights_manifest.json'].map(suffix => 'vendor/face-models/' + name + suffix)),
];

// face-api embeds TensorFlow.js 4.22.0 and resolves the selected backend next to index.html.
const wasm = ['tfjs-backend-wasm.wasm', 'tfjs-backend-wasm-simd.wasm', 'tfjs-backend-wasm-threaded-simd.wasm'];

function buildAndroidUi(dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const file of assets) {
    const source = path.join(root, file);
    if (!fs.statSync(source).size) throw new Error('Empty UI dependency ' + file);
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }
  for (const file of wasm) {
    const source = require.resolve('@tensorflow/tfjs-backend-wasm/dist/' + file);
    if (!fs.statSync(source).size) throw new Error('Empty TensorFlow backend ' + file);
    fs.copyFileSync(source, path.join(dir, file));
  }
  fs.writeFileSync(path.join(dir, 'vendor/tfjs-backend-wasm.NOTICE'),
    '@tensorflow/tfjs-backend-wasm 4.22.0\nCopyright 2019 Google LLC. All Rights Reserved.\n' +
    'Apache License 2.0. The full license is included in mediapipe/LICENSE.\n');
  // Android uses the system font stack. Avoid Google Fonts and preconnect on cold start.
  const policy = [
    "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", "media-src 'self' blob:", "worker-src 'self' blob:",
    "manifest-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-src 'none'",
  ].join('; ');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8')
    .replace('content="connect-src ', `content="${policy}; connect-src `)
    .split('\n').filter(line => !line.includes('https://fonts.')).join('\n')
    .replace(/(app\.js|style\.css)\?v=\d+/g, '$1');
  if (!html.includes(policy)) throw new Error('Missing Android content security policy');
  if (!html.includes('src="app.js"') || !html.includes('href="style.css"')) {
    throw new Error('Android entry point must load the packaged script and stylesheet');
  }
  fs.writeFileSync(path.join(dir, 'index.html'), html);
  buildSync({
    absWorkingDir: root, entryPoints: ['src/main.js'], bundle: true, format: 'esm',
    target: 'es2020', minify: true, outfile: path.join(dir, 'app.js'),
    define: { __SAAZ_APK__: 'true' },
  });
}

module.exports = { buildAndroidUi, assets };
if (require.main === module) buildAndroidUi(path.join(process.argv[2], 'ui'));
