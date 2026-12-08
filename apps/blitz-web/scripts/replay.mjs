/* global window, Buffer */
// Повтор партии (прототип): партия против клубных ботов считается в blitz-core (BlitzMatch, все места — ИИ,
// герой — место 0), моменты героя выбираются здесь, кадры рисует src/replay.ts в Chromium, склейка — ffmpeg.
//   node scripts/replay.mjs --seed 11 --theme club --lang ru --out папка
// Нужен собранный dist/blitz.html (scripts/build.mjs --single) — скрипт собирает его сам.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { createRequire } from 'node:module';

// Chromium: playwright-core проекта или предустановленный playwright среды
const { chromium } = await import('playwright-core').catch(() => createRequire(import.meta.url)('playwright'));
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const BOT = process.env.BLITZ_BOT_NAME || 'blitzclubchess_bot';
const seed = Number(arg('seed', '7'));
const theme = arg('theme', 'club');
const lang = arg('lang', 'ru');
const out = resolve(arg('out', 'dist/replay'));
const hero0 = arg('nick', lang === 'ru' ? 'Макс' : 'Max');

const tmp = mkdtempSync(join(tmpdir(), 'blitz-replay-'));
const coreJs = join(tmp, 'core.mjs');
await build({
  stdin: { contents: "export { Bank, fromRows, BlitzMatch, rateRound } from '@kto/blitz-core';", resolveDir: root, loader: 'ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: coreJs,
  logLevel: 'error',
});
const core = await import(pathToFileURL(coreJs).href);
const rows = JSON.parse(readFileSync(resolve(root, '../../packages/blitz-core/data/bank.json'), 'utf8'));
const bank = new core.Bank(core.fromRows(rows));

// партия: герой и два клубных бота (как стол «против ботов»), все ходы считает BlitzMatch
const nicks = lang === 'ru' ? ['Конев', 'Ферзева'] : ['Knightley', 'Queenie'];
const specs = [
  { nick: hero0, ai: true, rating: 1180, games: 60 },
  { nick: nicks[0], ai: true, rating: 1080, games: 1000 },
  { nick: nicks[1], ai: true, rating: 1260, games: 1000 },
];
const m = new core.BlitzMatch(bank, specs, seed, 0);
const wins = [];
let before = specs.map(() => 0);
let rating = specs[0].rating;
let games = specs[0].games;
for (let now = 0; m.phase !== 'end' && now < 30 * 60_000; now += 50) {
  for (const e of m.tick(now)) {
    // рейтинг героя: у ИИ он не меняется — считаем, как у человека (rateRound по каждому раунду)
    if (e.e === 'won' || e.e === 'timeout') {
      const pr = Math.round(m.round.puzzles.reduce((a, p) => a + p.rating, 0) / m.round.puzzles.length);
      rating = core.rateRound(rating, games++, pr, e.e === 'won' && e.slot === 0 ? 1 : 0);
    }
    if (e.e === 'won') {
      if (e.slot === 0) wins.push({ n: e.n, kind: m.round.kind, puzzles: m.round.puzzles, ms: e.ms, bonus: e.bonus, before });
      before = e.scores.slice();
    }
  }
}
const sum = m.summary(0);
console.log(`партия ${seed}: счёт ${m.players.map((p) => `${p.nick} ${p.score}`).join(', ')}; у героя ${wins.length} раундов`);
if (!wins.length) throw new Error('герой не взял ни одного раунда — другое зерно');

// моменты: самый быстрый (он же крючок), самый «громкий» (бонус или особый раунд), решающий (последний взятый)
const fastest = wins.reduce((a, b) => (b.ms < a.ms ? b : a));
const loud = wins.filter((w) => w !== fastest).sort((a, b) => b.bonus.length + (b.kind !== 'normal' ? 1 : 0) - (a.bonus.length + (a.kind !== 'normal' ? 1 : 0)) || a.ms - b.ms)[0];
const last = wins.filter((w) => w !== fastest && w !== loud).at(-1);
const moments = [fastest, loud, last].filter(Boolean).sort((a, b) => a.n - b.n);
const inp = {
  lang,
  bot: BOT,
  theme,
  hero: 0,
  players: m.players.map((p) => ({ nick: p.nick, rating: p.rating0 })),
  target: m.cfg.target,
  scores: m.players.map((p) => p.score),
  winner: m.winner,
  rating0: sum.rating0,
  rating,
  moments,
  hook: moments.indexOf(fastest),
};
console.log(`моменты: ${moments.map((w) => `р${w.n} ${w.kind} ${w.ms} мс ${w.bonus.join('+')}`).join('; ')}`);

if (arg('json', '')) writeFileSync(arg('json'), JSON.stringify(inp));
if (process.argv.includes('--dry')) process.exit(0);
execFileSync(process.execPath, ['scripts/build.mjs', '--single'], { cwd: root, stdio: 'inherit' });
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('страница:', e.message));
await page.addInitScript((x) => {
  window.__replayIn = x;
}, inp);
await page.goto(pathToFileURL(resolve(root, 'dist/blitz.html')).href + '?replay');
await page.waitForFunction(() => window.__replay, null, { timeout: 15000 });
const { frames, fps, w, h } = await page.evaluate(() => ({ frames: window.__replay.frames, fps: window.__replay.fps, w: window.__replay.w, h: window.__replay.h }));
const zoom = Math.round(1080 / w);

mkdirSync(out, { recursive: true });
const base = join(out, `blitz-replay-${seed}-${theme}-${lang}`);
const wav = join(tmp, 'sound.wav');
writeFileSync(join(tmp, 'raw.wav'), Buffer.from(await page.evaluate(() => window.__replay.wav()), 'base64'));
// громкость −14 LUFS, как у роликов дня
const LN = 'I=-14:TP=-1.5:LRA=11';
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(tmp, 'raw.wav'), '-af', 'acompressor=threshold=-24dB:ratio=4:attack=2:release=60:makeup=2,alimiter=limit=0.5:attack=1:release=30', join(tmp, 'pre.wav')]);
const ms = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', join(tmp, 'pre.wav'), '-af', `loudnorm=${LN}:print_format=json`, '-f', 'null', '-'], { encoding: 'utf8' });
const ln = JSON.parse(ms.stderr.slice(ms.stderr.lastIndexOf('{')));
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error', '-i', join(tmp, 'pre.wav'),
  '-af', `loudnorm=${LN}:measured_I=${ln.input_i}:measured_TP=${ln.input_tp}:measured_LRA=${ln.input_lra}:measured_thresh=${ln.input_thresh}:offset=${ln.target_offset}:linear=true,aresample=48000`,
  wav,
]);

const ff = spawn(
  'ffmpeg',
  [
    '-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
    '-i', wav,
    '-vf', `scale=${w * zoom}:${h * zoom}:flags=neighbor,format=yuv420p`,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-r', String(fps),
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
    '-shortest', '-movflags', '+faststart',
    `${base}.mp4`,
  ],
  { stdio: ['pipe', 'inherit', 'inherit'] },
);
const done = new Promise((ok, fail) => ff.on('close', (c) => (c === 0 ? ok() : fail(new Error(`ffmpeg: код ${c}`)))));
const keep = (arg('frames', '') || '').split(',').filter(Boolean).map(Number);
for (let i = 0; i < frames; i++) {
  const png = Buffer.from((await page.evaluate((k) => window.__replay.frame(k), i)).split(',')[1], 'base64');
  if (keep.includes(i)) writeFileSync(`${base}-f${i}.png`, png);
  if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
}
ff.stdin.end();
await done;
await browser.close();
rmSync(tmp, { recursive: true, force: true });
console.log(`→ ${base}.mp4 (${(frames / fps).toFixed(1)} с)`);
