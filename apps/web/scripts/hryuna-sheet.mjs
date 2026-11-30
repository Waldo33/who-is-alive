// Лист спрайтов «Хрюны» в PNG: pnpm --filter web hryuna-sheet out.png [масштаб]
import { build } from 'esbuild';
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const out = process.argv[2] || 'hryuna-sheet.png';
const scale = Number(process.argv[3] || 4);
const js = (await build({ entryPoints: ['src/hryuna/sheet.ts'], bundle: true, write: false, format: 'iife' })).outputFiles[0].text;
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<body style="margin:0"></body>');
await page.addScriptTag({ content: js });
// eslint-disable-next-line no-undef -- выполняется в браузере
const data = await page.evaluate((s) => window.drawSheet(s).toDataURL('image/png'), scale);
const { writeFileSync } = await import('node:fs');
writeFileSync(out, Buffer.from(data.split(',')[1], 'base64'));
await browser.close();
console.log(out);
