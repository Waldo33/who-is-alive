#!/usr/bin/env node
// Съёмка по сценарию: файл-сценарий → снимки экранов, записи со звуком, монтаж вертикали, постеры, карточки,
// листы кадров и отчёт. Подробно — tools/media/README.md.
//   pnpm media tools/media/examples/sandbox-short.mjs [--lang ru] [--out папка] [--only scenes|edit] [--scene имя]
/* global fetch, AbortSignal, setTimeout */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as ff from './lib/ff.mjs';
import { launch, newPage, runSteps } from './lib/browser.mjs';
import { ROOT, color, safe as safeOf, size as sizeOf, tr } from './lib/presets.mjs';
import { card, overlay, poster } from './lib/text.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : d;
};
const file = argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
if (!file) {
  console.error('pnpm media <сценарий.mjs|.json> [--lang ru,en] [--out папка] [--only scenes|edit] [--scene имя]');
  process.exit(1);
}
const path = resolve(process.env.INIT_CWD ?? process.cwd(), file);
const sc = path.endsWith('.json') ? JSON.parse(readFileSync(path, 'utf8')) : (await import(pathToFileURL(path).href)).default;
const name = sc.name ?? basename(path).replace(/\.\w+$/, '');
const out = resolve(process.env.INIT_CWD ?? process.cwd(), opt('out', sc.out ?? `/tmp/media/${name}`));
const langs = (opt('lang') ?? (sc.langs ?? ['ru']).join(',')).split(',');
const only = opt('only');
const onlyScene = opt('scene');
const log = (s) => console.log(s);
const t0 = Date.now();

// ——— серверы (сайт, игровой сервер) — поднять, если адрес не отвечает, и погасить в конце ———
const procs = [];
async function up(url, ms = 1500) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
    return r.status < 500;
  } catch {
    return false;
  }
}
async function serve(list) {
  for (const s of list ?? []) {
    if (await up(s.url)) {
      log(`сервер ${s.url} уже работает`);
      continue;
    }
    const [cmd, ...args] = s.cmd;
    log(`запускаю ${s.cmd.join(' ')} → ${s.url}`);
    // без shell: команда — массив
    const p = spawn(cmd, args, { cwd: resolve(ROOT, s.cwd ?? '.'), env: { ...process.env, ...(s.env ?? {}) }, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
    let err = '';
    p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    procs.push(p);
    const until = Date.now() + (s.timeout ?? 120_000);
    while (!(await up(s.url))) {
      if (p.exitCode != null) throw new Error(`${s.cmd.join(' ')} упал:\n${err}`);
      if (Date.now() > until) throw new Error(`${s.url} не ответил за ${(s.timeout ?? 120_000) / 1000} с`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}
function down() {
  for (const p of procs) {
    try {
      process.kill(-p.pid, 'SIGTERM');
    } catch {
      /* уже вышел */
    }
  }
}
process.on('exit', down);
process.on('SIGINT', () => process.exit(130));

// ——— ссылки на снятое: имя из сценария → файл этого языка; путь с / или . — файл как есть ———
const ref = (dir, v, ext) => {
  if (v == null) return null;
  if (/[/.]/.test(v)) return resolve(process.env.INIT_CWD ?? process.cwd(), v);
  for (const e of ext) if (existsSync(join(dir, `${v}${e}`))) return join(dir, `${v}${e}`);
  throw new Error(`нет «${v}» в ${dir} — сначала сними сцену (или проверь имя)`);
};

/** Вертикальный ролик из частей: клип, картинка или карточка; надписи; громкость; обложка. */
async function vertical(browser, e, dir, lang, tmp) {
  const [W, H] = sizeOf(e.format);
  const bg = color(e.bg);
  const files = [];
  let t = 0;
  let coverAt = null;
  for (const [i, p0] of e.parts.entries()) {
    const p = p0;
    const outP = join(tmp, `${e.name}-${i}.mp4`);
    const ov = await overlay(browser, { W, H, safe: e.safe, ...(e.text ?? {}), ...(p.text ?? {}), top: tr(p.top, lang), middle: tr(p.middle, lang), bottom: tr(p.bottom, lang) }, join(tmp, `${e.name}-${i}-text.png`));
    let r;
    if (p.card) {
      const c = Object.fromEntries(Object.entries(p.card).map(([k, v]) => [k, k === 'image' ? ref(dir, v, ['.png', '.jpg']) : tr(v, lang)]));
      const png = await card(browser, { W, H, safe: e.safe, bg: e.bg, ...c }, join(tmp, `${e.name}-${i}-card.png`));
      r = ff.part({ src: png, image: true, dur: p.dur ?? 3, W, H, bg, overlay: ov, out: outP });
    } else if (p.image) {
      const src = ref(dir, p.image, ['.png', '.jpg']);
      r = ff.part({ src, image: true, dur: p.dur ?? 2.5, crop: p.crop, box: p.box, W, H, bg, overlay: ov, scale: p.scale, out: outP });
    } else if (p.clip) {
      const src = ref(dir, p.clip, ['.mp4', '.webm']);
      r = ff.part({ src, from: p.from, to: p.to, crop: p.crop, box: p.box, W, H, bg, overlay: ov, speed: p.speed, scale: p.scale, out: outP });
    } else throw new Error(`часть ${i} «${e.name}»: нужен clip, image или card`);
    if (p.cover) coverAt = t + (typeof p.cover === 'number' ? p.cover : r.len / 2);
    t += r.len;
    files.push(outP);
  }
  const joined = join(tmp, `${e.name}-joined.mp4`);
  ff.concat(files, joined);
  const final = join(dir, `${e.name}.mp4`);
  if (e.loudness === false) copyFileSync(joined, final);
  else ff.normalize(joined, final, e.loudness ?? -14);
  const made = [final];
  const cv = e.cover ?? coverAt;
  if (cv != null) {
    ff.frameAt(final, cv, join(dir, `${e.name}.jpg`));
    made.push(join(dir, `${e.name}.jpg`));
  }
  return made;
}

async function edit(browser, e, dir, lang, tmp) {
  if (!e.name) throw new Error(`монтаж без name: ${JSON.stringify(e).slice(0, 80)}`);
  const [W, H] = sizeOf(e.format);
  const T = (v) => tr(v, lang);
  switch (e.make) {
    case 'vertical':
      return vertical(browser, e, dir, lang, tmp);
    case 'poster':
      return [await poster(browser, { ...e, W, H, image: ref(dir, e.image, ['.png', '.jpg']), caption: T(e.caption), sub: T(e.sub) }, join(dir, `${e.name}.png`))];
    case 'card':
      return [await card(browser, { ...e, W, H, image: ref(dir, e.image, ['.png', '.jpg']), title: T(e.title), sub: T(e.sub), foot: T(e.foot) }, join(dir, `${e.name}.png`))];
    case 'text': {
      // подписи к публикации: название, описание, закреплённый комментарий — рядом с роликом
      const body = Object.entries(e.fields ?? {}).map(([k, v]) => `— ${k} —\n${T(v)}\n`).join('\n');
      writeFileSync(join(dir, `${e.name}.txt`), body);
      return [join(dir, `${e.name}.txt`)];
    }
    default:
      throw new Error(`make: «${e.make}» — есть vertical, poster, card, text`);
  }
}

/** Отчёт: что получилось, размеры, длительность, громкость, предупреждения, ошибки страницы. */
function report(rows, errors, finals) {
  const lines = [`# ${name}`, '', `Прогон: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC, ${((Date.now() - t0) / 1000).toFixed(0)} с`, '', '| файл | размер | длит. | звук | КБ | заметки |', '|---|---|---|---|---|---|'];
  const warn = [];
  for (const f of rows) {
    const rel = f.slice(out.length + 1);
    const kb = Math.max(1, Math.round(statSync(f).size / 1024));
    if (/\.(png|jpg)$/.test(f)) {
      const p = ff.probe(f);
      lines.push(`| ${rel} | ${p.w}×${p.h} | | | ${kb} | |`);
    } else if (/\.mp4$/.test(f)) {
      const p = ff.probe(f);
      const l = ff.loudness(f);
      const notes = [];
      if (p.w === 1080 && p.h === 1920 && p.dur > 60) notes.push('длиннее 60 с — не Shorts');
      if (l && finals.has(f) && Math.abs(l.i + 14) > 1.5) notes.push(`громкость ${l.i} LUFS (цель −14)`);
      if (!p.audio) notes.push('без звука');
      if (!finals.has(f)) notes.push('сырая запись');
      const bad = notes.filter((n) => n !== 'сырая запись');
      if (bad.length) warn.push(`${rel}: ${bad.join(', ')}`);
      lines.push(`| ${rel} | ${p.w}×${p.h} | ${p.dur.toFixed(1)} с | ${l ? `${l.i} LUFS, пик ${l.tp}` : '—'} | ${kb} | ${notes.join('; ')} |`);
    } else lines.push(`| ${rel} | | | | ${kb} | |`);
  }
  if (warn.length) lines.push('', '## Предупреждения', '', ...warn.map((w) => `- ${w}`));
  if (errors.length) lines.push('', '## Ошибки страницы', '', ...[...new Set(errors)].slice(0, 30).map((e) => `- ${e.slice(0, 300)}`));
  writeFileSync(join(out, 'report.md'), lines.join('\n') + '\n');
  return { warn, errors };
}

// ——— прогон ———
mkdirSync(out, { recursive: true });
await serve(sc.serve);
const browser = await launch();
const made = [];
const finals = new Set();
const errors = [];
try {
  for (const lang of langs) {
    const dir = join(out, lang);
    const tmp = join(dir, '.tmp');
    mkdirSync(tmp, { recursive: true });
    log(`\n== ${name} · ${lang} → ${dir}`);
    if (only !== 'edit') {
      for (const s of sc.scenes ?? []) {
        if (onlyScene && s.name !== onlyScene) continue;
        log(`сцена ${s.name}`);
        const { ctx, page, errors: errs, d } = await newPage(browser, { dev: s.device ?? sc.device, lang, storage: s.storage ?? sc.storage, init: s.init ?? sc.init });
        try {
          const steps = s.url ? [{ goto: s.url }, ...(s.steps ?? [])] : (s.steps ?? []);
          made.push(...(await runSteps(page, steps, { base: s.base ?? sc.base, lang, out: dir, d, log, ff })));
        } catch (err) {
          await page.screenshot({ path: join(dir, `${s.name}.FAILED.png`) }).catch(() => {});
          throw new Error(`сцена «${s.name}» (${lang}): ${err.message}\nснимок в момент ошибки: ${join(dir, `${s.name}.FAILED.png`)}${errs.length ? `\nошибки страницы:\n  ${errs.slice(0, 5).join('\n  ')}` : ''}`);
        } finally {
          errors.push(...errs.map((e) => `${s.name}: ${e}`));
          await ctx.close();
        }
      }
    }
    if (only !== 'scenes') {
      for (const e of sc.edit ?? []) {
        log(`монтаж ${e.make} ${e.name}`);
        const files = await edit(browser, e, dir, lang, tmp);
        files.forEach((f) => finals.add(f));
        made.push(...files);
      }
    }
    // лист кадров на каждый ролик — проверить глазами одной картинкой
    for (const f of made.filter((m) => m.startsWith(dir) && m.endsWith('.mp4'))) {
      const sheet = f.replace(/\.mp4$/, '.sheet.png');
      const p = ff.probe(f);
      const isVert = p.w === 1080 && p.h === 1920;
      const edit = (sc.edit ?? []).find((e) => join(dir, `${e.name}.mp4`) === f);
      ff.sheet(f, sheet, { safe: isVert ? safeOf(edit?.safe ?? 'none') : null });
      made.push(sheet);
    }
    if (!process.env.MEDIA_KEEP_TMP) {
      rmSync(tmp, { recursive: true, force: true });
      // сырьё записей (.имя.webm, .имя.audio.webm, кадры экрана) — готовые mp4 уже собраны
      for (const f of readdirSync(dir)) if (f.startsWith('.')) rmSync(join(dir, f), { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
  down();
}
const uniq = [...new Set(made)].filter((f) => existsSync(f));
const r = report(uniq, errors, finals);
log(`\nготово за ${((Date.now() - t0) / 1000).toFixed(0)} с: ${uniq.length} файлов → ${out}`);
log(`отчёт: ${join(out, 'report.md')}`);
if (r.warn.length) log(`предупреждения:\n  ${r.warn.join('\n  ')}`);
if (r.errors.length) log(`ошибки страницы: ${r.errors.length} (в отчёте)`);
