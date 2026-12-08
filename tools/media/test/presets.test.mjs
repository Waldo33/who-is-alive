// Чистые помощники съёмки: вписывание, тексты по языку, палитра, зоны. Запуск: pnpm test:media
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { color, device, fit, palette, safe, size, tr } from '../lib/presets.mjs';
import { resolveUrl } from '../lib/browser.mjs';
import { snap } from '../lib/text.mjs';

test('пиксельный арт — только целое увеличение', () => {
  assert.deepEqual(fit(180, 320, 1080, 1920), { w: 1080, h: 1920, k: 6, flags: 'neighbor' });
  assert.equal(fit(360, 640, 1080, 1300).k, 2);
  // не влезает даже ×1 — плавно, чётные размеры для H.264
  const f = fit(1080, 1920, 830, 650);
  assert.equal(f.flags, 'lanczos');
  assert.ok(f.w % 2 === 0 && f.h % 2 === 0 && f.h <= 650);
});

test('fill — на всю коробку: сначала целое увеличение без сглаживания, потом ужать', () => {
  const f = fit(360, 432, 890, 1060, 'fill');
  assert.equal(f.pre, 3);
  assert.ok(f.w <= 890 && f.h <= 1060 && f.w > 360 * 2);
  assert.deepEqual(fit(180, 320, 1080, 1920, 'fill'), { w: 1080, h: 1920, k: 6, flags: 'neighbor' });
});

test('текст по языку и {lang}', () => {
  assert.equal(tr({ ru: 'Привет', en: 'Hi' }, 'en'), 'Hi');
  assert.equal(tr({ ru: 'Привет' }, 'en'), 'Привет');
  assert.equal(tr('?lang={lang}', 'ru'), '?lang=ru');
});

test('цвета только из PAL', () => {
  assert.equal(Object.keys(palette()).length, 32);
  assert.equal(color('ink'), '#181425');
  assert.throws(() => color('black'));
});

test('готовые размеры и телефоны', () => {
  const d = device('store');
  assert.deepEqual([d.width * d.dpr, d.height * d.dpr], [1080, 1920]);
  assert.deepEqual(size('og'), [1200, 630]);
  assert.ok(safe('both').bottom >= safe('tiktok').bottom && safe('both').right >= safe('shorts').right);
  assert.throws(() => device('nokia'));
});

test('кегль пиксельного шрифта кратен 8', () => {
  assert.equal(snap(50), 48);
  assert.equal(snap(3), 8);
});

test('адрес сцены', () => {
  assert.equal(resolveUrl('http://localhost:3140/', '?dev&lang=ru'), 'http://localhost:3140/?dev&lang=ru');
  assert.equal(resolveUrl('http://localhost:3124/x?a', '/sandbox?dev'), 'http://localhost:3124/sandbox?dev');
  assert.match(resolveUrl('apps/web/dist/sandbox.html', '?dev'), /^file:\/\/.*\/apps\/web\/dist\/sandbox\.html\?dev$/);
});
