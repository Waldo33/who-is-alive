// Сборка клиента «Блиц-клуба» — статический сайт без Next: dist/index.html + dist/app-<хеш>.js.
//   node scripts/build.mjs           — для сервера (Caddy отдаёт папку dist как файлы)
//   node scripts/build.mjs --single  — один файл dist/blitz.html (превью на телефоне без выкладки)
//   node scripts/build.mjs --serve   — локально: http://localhost:3140
import { build, context } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const single = process.argv.includes('--single');
const serve = process.argv.includes('--serve');

const fontDir = 'node_modules/@fontsource/press-start-2p/files/';
const face = (subset, range) =>
  `@font-face{font-family:'Press Start 2P';font-style:normal;font-weight:400;font-display:block;src:url(data:font/woff2;base64,${readFileSync(fontDir + `press-start-2p-${subset}-400-normal.woff2`).toString('base64')}) format('woff2');unicode-range:${range}}`;
const fontCss =
  face('cyrillic', 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116') +
  face('latin', 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD');

const opts = {
  entryPoints: ['src/main.ts'],
  bundle: true,
  minify: !serve,
  format: 'iife',
  target: ['es2020', 'safari15'],
  define: { 'process.env.NODE_ENV': serve ? '"development"' : '"production"' },
  legalComments: 'none',
};

const page = (script) => `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="theme-color" content="#181425">
<meta name="robots" content="noindex">
<meta name="description" content="Шахматные задачи наперегонки с друзьями прямо в Telegram: кто первым найдёт мат, тот и взял раунд.">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Блиц-клуб">
<meta property="og:title" content="Блиц-клуб — шахматные задачи наперегонки">
<meta property="og:description" content="Кто первым найдёт мат, тот и взял раунд. Играй с друзьями прямо в Telegram.">
<meta property="og:url" content="https://blitz.benobody.app/">
<meta property="og:image" content="https://blitz.benobody.app/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<title>Блиц-клуб</title>
<style>${fontCss}
html,body{margin:0;height:100%;overflow:hidden;background:#181425;color-scheme:dark;touch-action:manipulation;-webkit-text-size-adjust:100%;text-size-adjust:100%}</style>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Ctext y='.9em' font-size='90'%3E%E2%99%9E%3C/text%3E%3C/svg%3E">
</head>
<body>
<div id="app"></div>
${script}
</body>
</html>`;

if (!single) rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
// картинки сайта (превью ссылки og.png — pnpm --filter @kto/blitz-web art)
if (!single && existsSync('public')) cpSync('public', 'dist', { recursive: true });

if (serve) {
  writeFileSync('dist/index.html', page('<script src="app.js"></script>'));
  const ctx = await context({ ...opts, outfile: 'dist/app.js' });
  await ctx.watch();
  const { port } = await ctx.serve({ servedir: 'dist', port: 3140 });
  console.log(`http://localhost:${port}`);
} else {
  const out = await build({ ...opts, write: false });
  const js = out.outputFiles[0].text;
  if (single) {
    const html = page(`<script>${js.replace(/<\/script/gi, '<\\/script')}</script>`);
    writeFileSync('dist/blitz.html', html);
    console.log(`dist/blitz.html — ${(html.length / 1024).toFixed(0)} КБ`);
  } else {
    // имя файла с хешем: новая версия не застрянет в кеше телефона, а index.html кешировать нельзя (Caddy)
    const hash = createHash('sha256').update(js).digest('hex').slice(0, 10);
    writeFileSync(`dist/app-${hash}.js`, js);
    writeFileSync('dist/index.html', page(`<script src="/app-${hash}.js"></script>`));
    console.log(`dist/index.html + app-${hash}.js — ${(js.length / 1024).toFixed(0)} КБ`);
  }
}
