/* global window, Buffer */
// Ролик дня «Найдёшь мат за 3 секунды?» для YouTube Shorts и TikTok: задача дня из банка (blitz-core › shortPuzzle),
// кадры рисует код клиента (src/short.ts) в Chromium, звук — тот же синтез в OfflineAudioContext, склейка — ffmpeg.
//   pnpm --filter @kto/blitz-web short [--date 2026-12-08] [--lang ru|en] [--out папка] [--kind warm]
// --kind warm — ролик для TikTok по тренду (src/warm.ts):
// «Братик, остановись, прогрей свой аккаунт»: тёмный кадр 1080×1920, фраза и тусклая доска с матом в 1, без звука.
// Результат: blitz-short-<дата>-<язык>.mp4 (1080×1920, 30 к/с, громкость под Shorts −14 LUFS), .jpg (обложка),
// .txt — название, описание и закреплённый комментарий со ссылкой с меткой источника (s_shorts / s_tiktok).
// Chromium: CHROME_PATH (в Actions — google-chrome раннера), иначе браузер Playwright.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const BOT = process.env.BLITZ_BOT_NAME || 'blitzclubchess_bot';
/** Первый ролик — 08.12.2026: «Задача дня №1». */
const FIRST = '2026-12-08';
const mskToday = new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
const date = arg('date', mskToday);
const lang = arg('lang', 'ru');
const kind = arg('kind', 'short');
if (kind !== 'short' && kind !== 'warm') throw new Error('--kind — short или warm');
const out = resolve(arg('out', 'dist/shorts'));
if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('--date — ГГГГ-ММ-ДД');
if (lang !== 'ru' && lang !== 'en') throw new Error('--lang — ru или en');

// задача дня: blitz-core на TypeScript — собрать на лету крошечный модуль
const tmp = mkdtempSync(join(tmpdir(), 'blitz-short-'));
const pickJs = join(tmp, 'pick.mjs');
await build({
  stdin: { contents: "export { Bank, fromRows, shortPuzzle, dayOf, Rng, hashSeed, isMate1 } from '@kto/blitz-core';", resolveDir: root, loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: pickJs,
  logLevel: 'error',
});
const core = await import(pathToFileURL(pickJs).href);
const rows = JSON.parse(readFileSync(resolve(root, '../../packages/blitz-core/data/bank.json'), 'utf8'));
const bank = new core.Bank(core.fromRows(rows));
const dayOfDate = (s) => core.dayOf(Date.parse(`${s}T12:00:00+03:00`));
const day = dayOfDate(date);
const dayN = day - dayOfDate(FIRST) + 1;
const puzzle = core.shortPuzzle(bank, day);
// «Прогрей аккаунт»: три мата в 1 по нарастающей, не из ролика дня
const warmRng = new core.Rng(core.hashSeed(`warm:${day}`));
const used = new Set([puzzle.id]);
const puzzles = [700, 1000, 1300].map((r) => {
  const p = bank.pick(r, warmRng, used, core.isMate1);
  used.add(p.id);
  return p;
});
const links = {
  shorts: `https://t.me/${BOT}?startapp=s_shorts`,
  tiktok: `https://t.me/${BOT}?startapp=s_tiktok`,
};
if (kind === 'short') console.log(`${date} (№${dayN}): задача ${puzzle.id}, рейтинг ${puzzle.rating}`);
else console.log(`${date}: задачи ${puzzles.map((p) => `${p.id} (${p.rating})`).join(', ')}`);

execFileSync(process.execPath, ['scripts/build.mjs', '--single'], { cwd: root, stdio: 'inherit' });
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const page = await browser.newPage();
await page.addInitScript((inp) => {
  window.__shortIn = inp;
}, { kind, puzzle, puzzles, lang, bot: BOT, dayN, links });
await page.goto(pathToFileURL(resolve(root, 'dist/blitz.html')).href + '?short');
await page.waitForFunction(() => window.__short, null, { timeout: 15000 });
const { frames, fps, meta, w, h } = await page.evaluate(() => ({
  frames: window.__short.frames,
  fps: window.__short.fps,
  meta: window.__short.meta,
  w: window.__short.w,
  h: window.__short.h,
}));
// целое увеличение до 1080 по ширине: 360 → ×3, 540 → ×2
const zoom = Math.round(1080 / w);

mkdirSync(out, { recursive: true });
const base = join(out, `blitz-${kind === 'warm' ? 'warm' : 'short'}-${date}-${lang}`);
const wav = join(tmp, 'sound.wav');
writeFileSync(join(tmp, 'raw.wav'), Buffer.from(await page.evaluate(() => window.__short.wav()), 'base64'));
if (kind === 'warm') {
  // тишина: трендовый звук ставят в TikTok
  copyFileSync(join(tmp, 'raw.wav'), wav);
} else {
// громкость под Shorts и TikTok (−14 LUFS): два прохода loudnorm — короткий ролик одним проходом выходит тише
const LN = 'I=-14:TP=-1.5:LRA=11';
// синтез «пиковый» (щелчки, удары): сначала сжать пики, иначе линейная нормализация упирается в потолок
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(tmp, 'raw.wav'), '-af', 'acompressor=threshold=-24dB:ratio=4:attack=2:release=60:makeup=2,alimiter=limit=0.5:attack=1:release=30', join(tmp, 'pre.wav')]);
const m = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', join(tmp, 'pre.wav'), '-af', `loudnorm=${LN}:print_format=json`, '-f', 'null', '-'], { encoding: 'utf8' });
const ln = JSON.parse(m.stderr.slice(m.stderr.lastIndexOf('{')));
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error', '-i', join(tmp, 'pre.wav'),
  '-af', `loudnorm=${LN}:measured_I=${ln.input_i}:measured_TP=${ln.input_tp}:measured_LRA=${ln.input_lra}:measured_thresh=${ln.input_thresh}:offset=${ln.target_offset}:linear=true,aresample=48000`,
  wav,
]);
}

// кадры 360×640 → ffmpeg: целое увеличение ×3 без сглаживания, H.264 + AAC, громкость −14 LUFS
const ff = spawn(
  'ffmpeg',
  [
    '-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
    '-i', wav,
    '-vf', `scale=${w * zoom}:${h * zoom}:flags=neighbor,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-r', String(fps),
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000',
    '-shortest', '-movflags', '+faststart',
    `${base}.mp4`,
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] },
);
const done = new Promise((ok, fail) => ff.on('close', (c) => (c === 0 ? ok() : fail(new Error(`ffmpeg: код ${c}`)))));
let cover = null;
for (let i = 0; i < frames; i++) {
  const png = Buffer.from((await page.evaluate((k) => window.__short.frame(k), i)).split(',')[1], 'base64');
  // обложка — кадр с задачей и отсчётом (до ответа)
  if (i === Math.round((kind === 'warm' ? 0 : 2.2) * fps)) cover = png;
  if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
}
ff.stdin.end();
await done;
await browser.close();
if (cover) {
  writeFileSync(join(tmp, 'cover.png'), cover);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(tmp, 'cover.png'), '-vf', `scale=${w * zoom}:${h * zoom}:flags=neighbor`, '-q:v', '3', `${base}.jpg`]);
}
const txt = kind === 'warm' ? [`Задачи ${meta.id} · ответы: ${meta.answer}`, '', '— TikTok: подпись —', meta.tiktok, '', '— Закреплённый комментарий —', meta.comment, ''].join('\n') : [
  `Задача ${meta.id} · ответ: ${meta.answer}`,
  '',
  '— YouTube Shorts: название —',
  meta.title,
  '',
  '— YouTube Shorts: описание —',
  meta.description,
  '',
  '— Закреплённый комментарий —',
  meta.comment,
  '',
  '— TikTok: подпись —',
  meta.tiktok,
  '',
].join('\n');
writeFileSync(`${base}.txt`, txt);
writeFileSync(`${base}.json`, JSON.stringify({ date, lang, dayN, puzzle: puzzle.id, rating: puzzle.rating, ...meta, links }, null, 1));
rmSync(tmp, { recursive: true, force: true });
console.log(`→ ${base}.mp4`);
