/* global window, Buffer */
// Картинки для Telegram-бота «Блиц-клуба»: стикеры (ru/en, 512×512) и значки статусов (100×100) —
// рисует код клиента (src/stickers.ts) в Chromium, файлы — в apps/blitz-server/stickers (едут с выкладкой).
//   pnpm --filter @kto/blitz-web art
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
execFileSync(process.execPath, ['scripts/build.mjs', '--single'], { cwd: root, stdio: 'inherit' });
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const b = await chromium.launch();
const p = await b.newPage();
await p.goto(pathToFileURL(resolve(root, 'dist/blitz.html')).href + '?art');
await p.waitForFunction(() => window.__art, null, { timeout: 15000 });
const art = await p.evaluate(() => window.__art);
await b.close();
const out = resolve(root, '../blitz-server/stickers');
// картинки профиля бота (ставит владелец в @BotFather) — не в выкладку, а рядом: apps/blitz-web/bot-art
const botOut = resolve(root, 'bot-art');
let n = 0;
for (const [k, url] of Object.entries(art)) {
  const svg = k.endsWith('-svg');
  const name = svg ? `${k.slice(0, -4)}.svg` : `${k}.png`;
  // web/ — картинки сайта (превью ссылки og.png): apps/blitz-web/public, копируются в dist при сборке
  const f = k.startsWith('bot/') ? resolve(botOut, name.slice(4)) : k.startsWith('web/') ? resolve(root, 'public', name.slice(4)) : resolve(out, name);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, Buffer.from(url.split(',')[1], 'base64'));
  n++;
}
console.log(`${n} картинок → ${out}`);
