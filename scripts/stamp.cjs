// After esbuild: stamp the build time into app.js and version.json, and give index.html cache-busting links
// so phones never keep an old app.js / style.css from the CDN cache after an update.
const f = require('fs');
const v = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC', q = v.replace(/\D/g, '');
f.writeFileSync('app.js', f.readFileSync('app.js', 'utf8').replace('__BUILD_TIME__', v));
f.writeFileSync('version.json', JSON.stringify({ v }));
f.writeFileSync('index.html', f.readFileSync('index.html', 'utf8')
  .replace(/src="app\.js(\?v=\d+)?"/, `src="app.js?v=${q}"`).replace(/href="style\.css(\?v=\d+)?"/, `href="style.css?v=${q}"`));
