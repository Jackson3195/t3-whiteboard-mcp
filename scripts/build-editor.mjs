import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { getAssetUrls } from '@tldraw/assets/selfHosted.js';

const license = process.env.TLDRAW_LICENSE_KEY;
const mode = process.env.NODE_ENV ?? (license ? 'production' : 'development');
if (mode === 'production' && !license) throw new Error('Production builds need TLDRAW_LICENSE_KEY.');

const files = {};
const types = { woff2: 'font/woff2', svg: 'image/svg+xml', png: 'image/png' };
getAssetUrls((path) => {
  // tldraw has built-in English strings. A sandbox cannot fetch other catalogs.
  const type = types[path.split('.').pop()];
  if (type) {
    const bytes = readFileSync('node_modules/@tldraw/assets/' + path);
    files[path] = 'data:' + type + ';base64,' + bytes.toString('base64');
  }
  return path;
});
const { outputFiles } = await build({
  entryPoints: ['editor/main.jsx'], outdir: 'dist', bundle: true, write: false,
  minify: true, jsx: 'automatic', target: 'es2022', format: 'iife',
  define: {
    'process.env.NODE_ENV': JSON.stringify(mode),
    TLDRAW_KEY: JSON.stringify(license ?? ''),
    LOCAL_FILES: JSON.stringify(files),
  },
});
const css = outputFiles.find((file) => file.path.endsWith('.css')).text;
const js = outputFiles.find((file) => file.path.endsWith('.js')).contents;
// T3 accepts a single document up to 5 MiB. Inflate locally without eval,
// blob scripts, network requests or a separate asset server.
const payload = gzipSync(js, { level: 9 }).toString('base64');
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Whiteboard</title><style>${css}</style></head>
<body><div id="root"><p>Opening whiteboard…</p></div>
<script>
(async () => {
  const bytes = Uint8Array.from(atob("${payload}"), c => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const script = document.createElement('script');
  script.textContent = await new Response(stream).text();
  document.body.append(script);
})().catch(() => document.querySelector('#root').textContent = 'Unable to load the editor. Reopen this board.');
</script></body></html>`;
const size = Buffer.byteLength(html);
if (size > 5 * 1024 * 1024) throw new Error('Editor exceeds T3 Code’s 5 MiB limit.');
mkdirSync('dist', { recursive: true });
writeFileSync('dist/editor.html', html);
console.log(`Whiteboard editor • ${mode} • ${size} bytes`);
