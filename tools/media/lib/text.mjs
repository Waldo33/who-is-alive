// Надписи, карточки и постеры: HTML с пиксельным шрифтом игры → PNG в Chromium (кириллица без возни со шрифтами ffmpeg).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { probe } from './ff.mjs';
import { ROOT, color, fit, safe as safeOf } from './presets.mjs';

const FONT_DIR = resolve(ROOT, 'apps/web/node_modules/@fontsource/press-start-2p/files');
let fontCss = null;
function font() {
  if (fontCss) return fontCss;
  const face = (subset, range) =>
    `@font-face{font-family:'PS2P';src:url(data:font/woff2;base64,${readFileSync(`${FONT_DIR}/press-start-2p-${subset}-400-normal.woff2`).toString('base64')}) format('woff2');unicode-range:${range}}`;
  fontCss = face('cyrillic', 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116') + face('latin', 'U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC,U+2122,U+2190-2193,U+2212');
  return fontCss;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/\n/g, '<br>');
/** Кегль пиксельного шрифта — кратный 8, иначе буквы мылятся. */
export const snap = (px) => Math.max(8, Math.round(px / 8) * 8);

/** Текст: строка или { text, size, color, box, border, shadow }. box: false — без плашки (только обводка). */
function textBlock(t, defaults) {
  if (t == null || t === '') return '';
  const o = typeof t === 'string' ? { text: t } : t;
  const size = snap(o.size ?? defaults.size);
  const col = color(o.color ?? defaults.color);
  const box = o.box ?? defaults.box;
  const border = o.border ?? defaults.border;
  const shadowCol = color(o.shadowColor ?? 'ink');
  const k = Math.max(2, size / 8);
  const shadow = (o.shadow ?? defaults.shadow) && !box ? `text-shadow:${[[-k, 0], [k, 0], [0, -k], [0, k], [k, k], [-k, k], [k, -k], [-k, -k]].map(([x, y]) => `${x}px ${y}px 0 ${shadowCol}`).join(',')};` : '';
  const bg = box ? `background:${color(box)};padding:${size * 0.5}px ${size * 0.6}px;${border ? `border:${k}px solid ${color(border)};` : ''}` : '';
  return `<div class="t" style="font-size:${size}px;line-height:${Math.round(size * 1.5)}px;color:${col};${shadow}${bg}">${esc(o.text)}</div>`;
}

async function imgTag(file, bw, bh, scale) {
  const { w, h } = probe(file);
  const f = fit(w, h, bw, bh, scale);
  const data = readFileSync(file).toString('base64');
  return `<img src="data:image/${/\.jpe?g$/i.test(file) ? 'jpeg' : 'png'};base64,${data}" style="width:${f.w}px;height:${f.h}px;${f.flags === 'neighbor' ? 'image-rendering:pixelated;' : ''}display:block">`;
}

const page = (W, H, bg, body) => `<!doctype html><html><head><meta charset="utf-8"><style>${font()}
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:${W}px;height:${H}px;background:${bg};overflow:hidden}
body{font-family:'PS2P',monospace;-webkit-font-smoothing:none;text-rendering:optimizeSpeed}
.t{text-align:center;white-space:pre-line;word-break:normal;overflow-wrap:break-word;max-width:100%}
.col{position:absolute;display:flex;flex-direction:column;align-items:center;gap:var(--gap)}
</style></head><body>${body}</body></html>`;

async function shoot(browser, html, W, H, out, transparent) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.setContent(html, { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready); // eslint-disable-line no-undef
  await p.screenshot({ path: out, omitBackground: transparent });
  await ctx.close();
  return out;
}

/** Прозрачный слой надписей поверх части ролика: top / middle / bottom внутри безопасной зоны. */
// по умолчанию — плотная плашка с рамкой: поверх пёстрой игры (HUD, доска) обводки мало, текст сливается
export async function overlay(browser, { W, H, safe, top, middle, bottom, size = 48, color: col = 'white', box = 'ink', border = 'amber', shadow = true, pad = 24 }, out) {
  if (!top && !middle && !bottom) return null;
  const s = safeOf(safe);
  const d = { size, color: col, box, border, shadow };
  const left = s.left + pad;
  const width = W - s.left - s.right - pad * 2;
  const body = [
    top ? `<div class="col" style="left:${left}px;width:${width}px;top:${s.top + pad}px">${textBlock(top, d)}</div>` : '',
    middle ? `<div class="col" style="left:${left}px;width:${width}px;top:50%;transform:translateY(-50%)">${textBlock(middle, d)}</div>` : '',
    bottom ? `<div class="col" style="left:${left}px;width:${width}px;bottom:${s.bottom + pad}px">${textBlock(bottom, d)}</div>` : '',
  ].join('');
  return shoot(browser, page(W, H, 'transparent', body), W, H, out, true);
}

/**
 * Карточка: фон, картинка (снимок или файл), заголовок, подзаголовок, низ — колонкой по центру безопасной зоны.
 * Подходит для финальной карточки ролика, обложки, og, «что умеет бот», постов.
 */
export async function card(browser, { W, H, safe, bg = 'night', image, imageHeight = 0.5, scale = 'pixel', title, sub, foot, size = 56, color: col = 'white', subColor = 'amber', footColor = 'mist', gap = 40 }, out) {
  const s = safeOf(safe);
  const pad = 32;
  const width = W - s.left - s.right - pad * 2;
  const parts = [];
  if (image) parts.push(await imgTag(image, width, Math.round((H - s.top - s.bottom) * imageHeight), scale));
  parts.push(textBlock(title, { size, color: col }));
  parts.push(textBlock(sub, { size: size * 0.6, color: subColor }));
  parts.push(textBlock(foot, { size: size * 0.45, color: footColor }));
  const body = `<div class="col" style="--gap:${gap}px;left:${s.left + pad}px;width:${width}px;top:${s.top}px;bottom:${s.bottom}px;justify-content:center">${parts.join('')}</div>`;
  return shoot(browser, page(W, H, color(bg), body), W, H, out, false);
}

/**
 * Постер для стора / предпросмотра Telegram: подпись сверху (или снизу), под ней снимок экрана,
 * вписанный в оставшееся место (целым увеличением, если влезает, иначе плавно).
 */
export async function poster(browser, { W, H, safe, bg = 'night', image, caption, sub, at = 'top', size = 56, color: col = 'white', subColor = 'amber', scale = 'smooth', frame = 'dusk', gap = 32 }, out) {
  const s = safeOf(safe);
  const pad = 48;
  const width = W - s.left - s.right - pad * 2;
  const capH = (caption ? Math.round(snap(size) * 1.5) * 2 : 0) + (sub ? Math.round(snap(size * 0.6) * 1.5) * 2 : 0) + gap * 2;
  const imgBox = H - s.top - s.bottom - pad * 2 - capH;
  const text = `<div class="col" style="--gap:${gap / 2}px;position:static">${textBlock(caption, { size, color: col })}${textBlock(sub, { size: size * 0.6, color: subColor })}</div>`;
  const img = image ? `<div style="border:8px solid ${color(frame)};border-radius:24px;overflow:hidden">${await imgTag(image, width - 16, imgBox - 16, scale)}</div>` : '';
  const body = `<div class="col" style="--gap:${gap}px;left:${s.left + pad}px;width:${width}px;top:${s.top + pad}px;bottom:${s.bottom + pad}px;justify-content:center">${at === 'bottom' ? img + text : text + img}</div>`;
  return shoot(browser, page(W, H, color(bg), body), W, H, out, false);
}
