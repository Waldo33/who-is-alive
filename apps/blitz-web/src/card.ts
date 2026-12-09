import { PAL } from '@kto/assets';
import type { ServerMsg } from '@kto/blitz-core';
import { BOLT, BOLT_PAL, drawMask, pieceSprite } from './art';
import { measure, text, wrap } from './font';
import { canvas } from './gfx';
import type { Dict } from './locale';

/**
 * Картинка результата для Telegram (Вызов, Задачник дня): 360×450 тем же пиксельным шрифтом и фигурами, что
 * экран, целым увеличением ×2 без сглаживания → JPEG 720×900 (4:5 — крупно в ленте чата). Цифры на картинке —
 * для красоты: подпись к фото с настоящими цифрами считает сервер.
 */
export const CARD_W = 360;
export const CARD_H = 450;
const SCALE = 2;

type RunDone = Extract<ServerMsg, { t: 'runDone' }>;

const fmtS = (ms: number) => (ms / 1000).toFixed(1);

/** Строка крупно, если влезает, иначе мельче. */
function fit(g: CanvasRenderingContext2D, s: string, y: number, color: string, max: number): void {
  let k = max;
  while (k > 1 && measure(s, k) > CARD_W - 24) k--;
  text(g, s, CARD_W / 2, y, { color, scale: k, align: 'center' });
}

/** Тонкая разделительная линия пунктиром по центру. */
function gx(g: CanvasRenderingContext2D, y: number): void {
  g.fillStyle = PAL.dusk;
  for (let x = 40; x < CARD_W - 40; x += 6) g.fillRect(x, y, 3, 2);
}

export function drawResultCard(r: RunDone, nick: string, t: Dict, bot: string | undefined): HTMLCanvasElement {
  const { c, g } = canvas(CARD_W, CARD_H);
  // сукно клубного стола, как фон игры
  g.fillStyle = PAL.ink;
  g.fillRect(0, 0, CARD_W, CARD_H);
  g.fillStyle = PAL.night;
  for (let y = 0; y < CARD_H; y += 16) for (let x = (y / 16) % 2 ? 16 : 0; x < CARD_W; x += 32) g.fillRect(x, y, 16, 16);
  // рамка
  g.fillStyle = PAL.amber;
  g.fillRect(6, 6, CARD_W - 12, 3);
  g.fillRect(6, CARD_H - 9, CARD_W - 12, 3);
  g.fillRect(6, 6, 3, CARD_H - 12);
  g.fillRect(CARD_W - 9, 6, 3, CARD_H - 12);
  // шапка
  text(g, t.big.title, CARD_W / 2, 26, { scale: 3, color: PAL.amber, align: 'center' });
  text(g, (r.kind === 'daily' ? t.dailyTitle : t.challengeTitle).toUpperCase(), CARD_W / 2, 60, { scale: 2, color: PAL.mist, align: 'center' });
  gx(g, 96);
  // имя, время крупно (секунды — у нижнего края цифр), ошибки; король и ферзь — по центру строки времени
  fit(g, nick, 110, PAL.white, 2);
  const tm = fmtS(r.ms);
  const tw = measure(tm, 5) + 4 + measure(t.s, 2);
  const tx = Math.round(CARD_W / 2 - tw / 2);
  text(g, tm, tx, 136, { scale: 5, color: PAL.white });
  text(g, t.s, tx + measure(tm, 5) + 4, 136 + 5 * 7 - 2 * 7, { scale: 2, color: PAL.mist });
  g.drawImage(pieceSprite('k', 'w', 2), 20, 136 + 18 - 24);
  g.drawImage(pieceSprite('q', 'b', 2), CARD_W - 20 - 48, 136 + 18 - 24);
  text(g, t.wrongs(r.wrongs), CARD_W / 2, 186, { scale: 2, color: r.wrongs ? PAL.coral : PAL.green, align: 'center' });
  gx(g, 216);
  // середина: итог вызова, место в задачнике или правило вызова — всё по центру
  const y = 238;
  if (r.vs) {
    const beat = r.ms < r.vs.ms;
    // картинку видит весь чат: не «ты быстрее», а чем кончился вызов
    fit(g, beat ? t.cardBeaten : t.cardHeld, y, beat ? PAL.green : PAL.red, 3);
    fit(g, `${r.vs.nick}: ${fmtS(r.vs.ms)} ${t.s}`, y + 36, PAL.mist, 2);
  } else if (r.kind === 'daily') {
    drawMask(g, BOLT, CARD_W / 2 - 8, y - 6, BOLT_PAL, 2);
    fit(g, t.dailyDone(r.place, r.of), y + 30, PAL.amber, 2);
  } else {
    const lines = wrap(t.challengeHint, CARD_W - 48, 2);
    // по центру полосы между пунктирами (длинный английский текст — 4 строки)
    const top = 216 + Math.round((102 - lines.length * 20) / 2) + 3;
    lines.forEach((l, i) => text(g, l, CARD_W / 2, top + i * 20, { color: PAL.white, scale: 2, align: 'center' }));
  }
  gx(g, 318);
  // призыв и адрес бота
  fit(g, t.big.beatIt, 338, PAL.yellow, 3);
  text(g, t.cardTagline, CARD_W / 2, 380, { color: PAL.mist, align: 'center' });
  if (bot) text(g, `@${bot}`, CARD_W / 2, 410, { scale: 2, color: PAL.slate, align: 'center' });
  // ×2 целым масштабом (720×900): лёгкий файл Telegram догружает целиком — с ×3 на iPhone низ оставался серым
  const big = canvas(CARD_W * SCALE, CARD_H * SCALE);
  big.g.imageSmoothingEnabled = false;
  big.g.drawImage(c, 0, 0, CARD_W * SCALE, CARD_H * SCALE);
  return big.c;
}

/** JPEG для Telegram (photo_url — только JPEG). */
export function cardJpeg(c: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
}
