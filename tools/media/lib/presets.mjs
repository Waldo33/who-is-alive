// Готовые размеры, телефоны, безопасные зоны и палитра — одно место, чтобы не вспоминать цифры в каждом треде.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * Телефоны для съёмки (CSS-пиксели × dpr = размер PNG).
 * store — 360×640 ×3 = ровно 1080×1920: скрины для стора и предпросмотра мини-приложения в Telegram.
 * se — iPhone SE (самый тесный экран, правило «без прокрутки»), se-tg — он же внутри Telegram
 * (шапка Telegram отъедает ~56 px сверху, снизу ~0), iphone13, pixel7 — обычные телефоны.
 */
export const DEVICES = {
  store: { width: 360, height: 640, dpr: 3 },
  se: { width: 375, height: 667, dpr: 2 },
  'se-tg': { width: 375, height: 611, dpr: 2 },
  iphone13: { width: 390, height: 844, dpr: 3 },
  pixel7: { width: 412, height: 915, dpr: 2.625 },
};

/** Размеры готовых картинок и роликов: [ширина, высота]. */
export const SIZES = {
  vertical: [1080, 1920], // Shorts, TikTok, Reels, предпросмотр мини-приложения, скрины стора
  og: [1200, 630], // превью ссылки
  avatar: [640, 640], // аватарка бота
  'bot-cover': [640, 360], // картинка описания бота (что умеет бот)
  square: [1080, 1080], // пост в канал
};

/**
 * Безопасные зоны вертикали 1080×1920 (сколько пикселей с каждого края закрывает интерфейс площадки).
 * Цифры приблизительные, с запасом: по шаблонам TikTok и YouTube Shorts на конец 2026.
 * both — объединение: текст в нём виден везде. none — без полей (предпросмотр Telegram, стор).
 */
export const SAFE = {
  tiktok: { top: 150, bottom: 420, left: 60, right: 150 },
  shorts: { top: 200, bottom: 380, left: 60, right: 190 },
  both: { top: 200, bottom: 420, left: 60, right: 190 },
  none: { top: 0, bottom: 0, left: 0, right: 0 },
};

let pal = null;
/** Палитра PAL из packages/assets (32 цвета) — читаем исходник, чтобы не тянуть сборку TS. */
export function palette() {
  if (pal) return pal;
  const src = readFileSync(resolve(ROOT, 'packages/assets/src/palette.ts'), 'utf8');
  const body = src.slice(src.indexOf('export const PAL'), src.indexOf('}', src.indexOf('export const PAL')));
  pal = {};
  for (const m of body.matchAll(/(\w+):\s*'(#[0-9a-f]{6})'/gi)) pal[m[1]] = m[2].toLowerCase();
  return pal;
}

/** Цвет: имя из PAL (night, amber…) или #rrggbb. */
export function color(c, fallback = 'night') {
  const v = c ?? fallback;
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  const p = palette()[v];
  if (!p) throw new Error(`цвет «${v}» — нет в PAL (${Object.keys(palette()).join(', ')})`);
  return p;
}

export function device(d) {
  if (!d) return DEVICES.store;
  if (typeof d === 'object') return { dpr: 1, ...d };
  const v = DEVICES[d];
  if (!v) throw new Error(`телефон «${d}» — есть ${Object.keys(DEVICES).join(', ')} или {width, height, dpr}`);
  return v;
}

export function size(s) {
  if (Array.isArray(s)) return s;
  const v = SIZES[s ?? 'vertical'];
  if (!v) throw new Error(`размер «${s}» — есть ${Object.keys(SIZES).join(', ')} или [w, h]`);
  return v;
}

export function safe(s) {
  if (s && typeof s === 'object') return { ...SAFE.none, ...s };
  const v = SAFE[s ?? 'none'];
  if (!v) throw new Error(`безопасная зона «${s}» — есть ${Object.keys(SAFE).join(', ')}`);
  return v;
}

/** Текст на языке: строка, или { ru, en }. Подстановка {lang}. */
export function tr(v, lang) {
  if (v == null) return v;
  if (typeof v === 'string') return v.replaceAll('{lang}', lang);
  if (typeof v === 'object' && !Array.isArray(v) && (v.ru != null || v.en != null)) return tr(v[lang] ?? v.ru ?? v.en, lang);
  return v;
}

/**
 * Вписать источник w×h в коробку bw×bh.
 * pixel — только целое увеличение (правило «Пиксели»), если хоть ×1 влезает; иначе — плавно.
 * fill — на всю коробку: сначала целое увеличение «с запасом» без сглаживания, потом аккуратно ужать
 *        (pre — во сколько раз увеличить сначала): пиксели остаются чёткими, а места не теряем (×2.4 вместо ×2).
 * smooth — плавно, с сохранением пропорций.
 */
export function fit(w, h, bw, bh, mode = 'pixel') {
  const even = (x) => Math.max(2, Math.round(x / 2) * 2);
  const k = Math.min(bw / w, bh / h);
  if (mode === 'pixel') {
    const n = Math.floor(k);
    if (n >= 1) return { w: w * n, h: h * n, k: n, flags: 'neighbor' };
  }
  if (mode === 'fill' && !Number.isInteger(k)) return { w: even(w * k), h: even(h * k), k, flags: 'lanczos', pre: Math.ceil(k) };
  if (mode === 'fill') return { w: w * k, h: h * k, k, flags: 'neighbor' };
  return { w: even(w * k), h: even(h * k), k, flags: 'lanczos' };
}
