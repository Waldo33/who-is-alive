/* global window, document, AudioNode, AudioDestinationNode, OfflineAudioContext, MediaRecorder, FileReader, localStorage, performance, Blob, Buffer, URL -- часть кода выполняется в браузере (page.evaluate) */
// Браузер для съёмки: Chromium (Playwright), телефон, язык, звук игры в дорожку, шаги сценария, запись холста и экрана.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, device } from './presets.mjs';

const require = createRequire(import.meta.url);

/** Playwright: в облачной среде он предустановлен глобально; иначе — playwright-core из blitz-web. */
function playwright() {
  try {
    return require('playwright');
  } catch {
    return createRequire(resolve(ROOT, 'apps/blitz-web/package.json'))('playwright-core');
  }
}

export async function launch() {
  const { chromium } = playwright();
  return chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    // WebGL без видеокарты (Phaser), звук без жеста
    args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
}

/** Адрес сцены: '?dev' и '#x' — к base, '/путь' — от base, http(s)/file — как есть, иначе — файл в репозитории. */
export function resolveUrl(base, url) {
  if (!url) return base;
  if (/^(https?|file):/.test(url)) return url;
  if (!base) return pathToFileURL(resolve(ROOT, url)).href;
  const b = /^(https?|file):/.test(base) ? base : pathToFileURL(resolve(ROOT, base)).href;
  if (url.startsWith('?') || url.startsWith('#')) return b.replace(/[?#].*$/, '') + url;
  return new URL(url, b).href;
}

/** Всё, что игра шлёт в динамики, дублируем в MediaStream — его пишет MediaRecorder (без микрофона). */
function audioTap() {
  const orig = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dst, ...rest) {
    const r = orig.call(this, dst, ...rest);
    if (dst instanceof AudioDestinationNode) {
      const c = dst.context;
      if (typeof OfflineAudioContext !== 'undefined' && c instanceof OfflineAudioContext) return r;
      if (!c.createMediaStreamDestination) return r;
      if (!c.__msd) {
        c.__msd = c.createMediaStreamDestination();
        if (!window.__msd) {
          window.__msd = c.__msd;
          // запись уже идёт, а звук появился только сейчас (игра создаёт AudioContext по первому касанию)
          window.__mediaOnAudio?.();
        }
      }
      if (c.__msd === window.__msd) orig.call(this, c.__msd);
    }
    return r;
  };
}

export async function newPage(browser, { dev, lang, storage, init }) {
  const d = device(dev);
  const ctx = await browser.newContext({
    viewport: { width: d.width, height: d.height },
    deviceScaleFactor: d.dpr,
    isMobile: d.mobile ?? true,
    hasTouch: true,
    locale: lang === 'en' ? 'en-US' : 'ru-RU',
  });
  await ctx.addInitScript(audioTap);
  if (storage) {
    await ctx.addInitScript((s) => {
      try {
        for (const [k, v] of Object.entries(s)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      } catch {
        /* file:// без хранилища */
      }
    }, storage);
  }
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return { ctx, page, errors, d };
}

/** Точка холста (во внутренних пикселях canvas) → координаты окна. */
async function canvasPoint(page, sel, [x, y]) {
  return page.evaluate(
    ([s, x, y]) => {
      const c = [...document.querySelectorAll(s)].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (!c) throw new Error(`нет холста ${s}`);
      const r = c.getBoundingClientRect();
      return { x: r.left + (x * r.width) / c.width, y: r.top + (y * r.height) / c.height };
    },
    [sel, x, y],
  );
}

// ——— звук: отдельный MediaRecorder; если AudioContext ещё нет — начнёт, когда появится (offset — задержка) ———
async function startAudio(page) {
  await page.evaluate(() => {
    const t0 = performance.now();
    const go = () => {
      const rec = new MediaRecorder(window.__msd.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 192_000 });
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.start(500);
      window.__mediaAudio = { rec, chunks, offset: (performance.now() - t0) / 1000 };
    };
    if (window.__msd) go();
    else window.__mediaOnAudio = go;
  });
}

// ——— запись холста (картинка; звук — startAudio) ———
async function startCanvas(page, { canvas = 'canvas', fps = 30 }) {
  await page.evaluate(
    ([sel, fps]) => {
      const c = [...document.querySelectorAll(sel)].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (!c) throw new Error(`нет холста ${sel}`);
      const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(c.captureStream(fps), { mimeType: mime, videoBitsPerSecond: 8_000_000 });
      const chunks = [];
      rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      rec.start(500);
      window.__mediaRec = { rec, chunks, w: c.width, h: c.height };
    },
    [canvas, fps],
  );
  await startAudio(page);
}

async function stopRecorder(page, key) {
  return page.evaluate(async (key) => {
    const r = window[key];
    window.__mediaOnAudio = null;
    if (!r) return null;
    await new Promise((ok) => {
      r.rec.onstop = ok;
      r.rec.stop();
    });
    const blob = new Blob(r.chunks, { type: r.rec.mimeType });
    const b64 = await new Promise((ok) => {
      const fr = new FileReader();
      fr.onload = () => ok(String(fr.result).slice(String(fr.result).indexOf('base64,') + 7));
      fr.readAsDataURL(blob);
    });
    delete window[key];
    return { b64, w: r.w, h: r.h, offset: r.offset ?? 0 };
  }, key);
}

// ——— запись экрана (HTML-страницы: кадры CDP screencast в пикселях телефона, звук — отдельно) ———
async function startScreen(page, d, dir) {
  mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', async (f) => {
    const file = join(dir, `f${String(frames.length).padStart(5, '0')}.jpg`);
    writeFileSync(file, Buffer.from(f.data, 'base64'));
    frames.push({ file, t: f.metadata.timestamp });
    try {
      await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId });
    } catch {
      /* страница уже закрыта */
    }
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: Math.round(d.width * d.dpr), maxHeight: Math.round(d.height * d.dpr), everyNthFrame: 1 });
  await startAudio(page);
  return { cdp, frames, dir, t0: Date.now() / 1000 };
}

async function stopScreen(page, s) {
  const end = Date.now() / 1000;
  await s.cdp.send('Page.stopScreencast').catch(() => {});
  // список кадров с длительностями для ffmpeg concat
  const lines = [];
  s.frames.forEach((f, i) => {
    const next = s.frames[i + 1]?.t ?? Math.max(end, f.t + 0.04);
    lines.push(`file '${f.file}'`, `duration ${Math.max(0.001, next - f.t).toFixed(4)}`);
  });
  if (s.frames.length) lines.push(`file '${s.frames.at(-1).file}'`);
  const list = join(s.dir, 'list.txt');
  writeFileSync(list, lines.join('\n'));
  return { list, frames: s.frames.length };
}

/**
 * Выполнить шаги сценария на странице. Возвращает снятое: { shots: {имя: файл}, recs: {имя: {...}} }.
 * Шаги — см. tools/media/README.md › «Шаги».
 */
export async function runSteps(page, steps, { base, lang, out, d, log, ff }) {
  const recs = {};
  let active = null;
  const made = [];
  for (const raw of steps) {
    const st = typeof raw === 'function' ? { js: raw } : raw;
    if (st.goto != null) {
      await page.goto(resolveUrl(base, String(st.goto).replaceAll('{lang}', lang)), { waitUntil: 'load' });
    } else if (st.wait != null) {
      await page.waitForTimeout(st.wait);
    } else if (st.waitFor != null) {
      await page.waitForFunction(st.waitFor, st.arg ?? null, { timeout: st.timeout ?? 60_000, polling: 100 });
    } else if (st.tap != null) {
      if (typeof st.tap === 'string') await page.tap(st.tap);
      else await page.touchscreen.tap(st.tap[0], st.tap[1]);
    } else if (st.tapCanvas != null) {
      const p = await canvasPoint(page, st.canvas ?? 'canvas', st.tapCanvas);
      await page.touchscreen.tap(p.x, p.y);
    } else if (st.unlock != null) {
      // звук в играх разблокируется касанием (iOS-правило): касание в безопасном месте экрана, по умолчанию — угол
      const [x, y] = Array.isArray(st.unlock) ? st.unlock : [2, 2];
      await page.touchscreen.tap(x, y);
      await page.mouse.click(x, y);
    } else if (st.hide != null) {
      // спрятать лишнее на снимках (кнопка dev, отладочные панели): CSS-селекторы
      await page.addStyleTag({ content: `${[].concat(st.hide).join(',')}{visibility:hidden!important}` });
    } else if (st.click != null) {
      if (typeof st.click === 'string') await page.click(st.click);
      else await page.mouse.click(st.click[0], st.click[1]);
    } else if (st.clickCanvas != null) {
      const p = await canvasPoint(page, st.canvas ?? 'canvas', st.clickCanvas);
      await page.mouse.click(p.x, p.y);
    } else if (st.type != null) {
      await page.fill(st.type[0], st.type[1]);
    } else if (st.eval != null) {
      await page.evaluate(st.eval);
    } else if (st.js != null) {
      await st.js({ page, lang, log });
    } else if (st.shot != null) {
      const file = join(out, `${st.shot}.png`);
      if (st.selector) await page.locator(st.selector).first().screenshot({ path: file });
      else await page.screenshot({ path: file, fullPage: !!st.fullPage });
      made.push(file);
      log(`  снимок ${st.shot}`);
    } else if (st.record != null) {
      if (active) throw new Error(`запись «${active.name}» ещё идёт — сначала { stop: '${active.name}' }`);
      const mode = st.mode ?? 'canvas';
      active = { name: st.record, mode, at: Date.now() };
      if (mode === 'canvas') await startCanvas(page, st);
      else if (mode === 'screen') active.s = await startScreen(page, d, join(out, `.${st.record}-frames`));
      else throw new Error(`record.mode — canvas или screen, а не ${mode}`);
      log(`  запись ${st.record} (${mode})…`);
    } else if (st.stop != null) {
      if (!active) throw new Error('stop без record');
      made.push(await finish(page, active, out, ff));
      recs[active.name] = true;
      log(`  запись ${active.name}: ${((Date.now() - active.at) / 1000).toFixed(1)} с`);
      active = null;
    } else {
      throw new Error(`непонятный шаг: ${JSON.stringify(st)}`);
    }
  }
  if (active) made.push(await finish(page, active, out, ff));
  return made;
}

async function saveAudio(page, out, name) {
  const r = await stopRecorder(page, '__mediaAudio');
  if (!r) return null;
  const file = join(out, `.${name}.audio.webm`);
  writeFileSync(file, Buffer.from(r.b64, 'base64'));
  return { file, offset: r.offset };
}

async function finish(page, a, out, ff) {
  const file = join(out, `${a.name}.mp4`);
  if (a.mode === 'canvas') {
    const r = await stopRecorder(page, '__mediaRec');
    const audio = await saveAudio(page, out, a.name);
    const webm = join(out, `.${a.name}.webm`);
    writeFileSync(webm, Buffer.from(r.b64, 'base64'));
    // webm из MediaRecorder без длительности и с плавающими кадрами → ровные 30 к/с, исходный размер холста
    ff.fromRecorder(webm, audio, file);
  } else {
    const r = await stopScreen(page, a.s);
    ff.fromFrames(r.list, await saveAudio(page, out, a.name), file);
  }
  return file;
}
