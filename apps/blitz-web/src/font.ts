import { PAL } from '@kto/assets';
import { canvas } from './gfx';

/**
 * Битмап-шрифт: глифы пиксельного Press Start 2P (с кириллицей, встроен в страницу) растеризуются один раз
 * в маски 8×8, дальше текст — только из масок: цветной, с тёмным контуром, масштаб ×1 или ×2, без сглаживания.
 */
export const FONT_CHARS =
  ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~' +
  'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя«»—–…×№·’“”';

const ADV = 8;
const index = new Map<string, number>();
[...FONT_CHARS].forEach((ch, i) => index.set(ch, i));
let masks: Uint8Array[] = [];
const sheets = new Map<string, HTMLCanvasElement>();

/** Растеризовать шрифт (после document.fonts.load). */
export function initFont(family = "'Press Start 2P'"): void {
  const chars = [...FONT_CHARS];
  const { c, g } = canvas(chars.length * 8, 8);
  g.font = `8px ${family}`;
  g.textBaseline = 'top';
  g.fillStyle = '#fff';
  chars.forEach((ch, i) => g.fillText(ch, i * 8, 0));
  const d = g.getImageData(0, 0, c.width, 8).data;
  masks = chars.map((_, i) => {
    const m = new Uint8Array(64);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) m[y * 8 + x] = d[(y * c.width + i * 8 + x) * 4 + 3] > 110 ? 1 : 0;
    return m;
  });
  sheets.clear();
}

/** Лист глифов одного цвета: ячейка 10×10 (глиф 8×8 + контур). */
function sheet(color: string, outline: string | null): HTMLCanvasElement {
  const key = `${color}|${outline}`;
  let s = sheets.get(key);
  if (s) return s;
  const { c, g } = canvas(masks.length * 10, 10);
  masks.forEach((m, i) => {
    const on = (x: number, y: number) => x >= 0 && y >= 0 && x < 8 && y < 8 && m[y * 8 + x] === 1;
    for (let y = -1; y <= 8; y++)
      for (let x = -1; x <= 8; x++) {
        if (on(x, y)) {
          g.fillStyle = color;
          g.fillRect(i * 10 + 1 + x, 1 + y, 1, 1);
        } else if (outline && [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]].some(([ox, oy]) => on(x + ox, y + oy))) {
          g.fillStyle = outline;
          g.fillRect(i * 10 + 1 + x, 1 + y, 1, 1);
        }
      }
  });
  sheets.set(key, c);
  return (s = c);
}

export interface TextOpts {
  color?: string;
  /** Контур; null — без контура (тёмный текст на светлой кнопке). */
  outline?: string | null;
  scale?: 1 | 2 | 3;
  align?: 'left' | 'center' | 'right';
}

export function measure(s: string, scale = 1): number {
  return [...s].length * ADV * scale;
}

/** Строка текста; возвращает ширину. */
export function text(g: CanvasRenderingContext2D, s: string, x: number, y: number, o: TextOpts = {}): number {
  const scale = o.scale ?? 1;
  const w = measure(s, scale);
  let cx = Math.round(o.align === 'center' ? x - w / 2 : o.align === 'right' ? x - w : x);
  if (!masks.length) return w;
  const sh = sheet(o.color ?? PAL.white, o.outline === undefined ? PAL.ink : o.outline);
  for (const ch of s) {
    const i = index.get(ch) ?? index.get('?')!;
    if (ch !== ' ') g.drawImage(sh, i * 10, 0, 10, 10, cx - scale, Math.round(y) - scale, 10 * scale, 10 * scale);
    cx += ADV * scale;
  }
  return w;
}

/** Перенос по словам в ширину `maxW`. */
export function wrap(s: string, maxW: number, scale = 1): string[] {
  const out: string[] = [];
  for (const para of s.split('\n')) {
    let line = '';
    for (const word of para.split(' ')) {
      const t = line ? `${line} ${word}` : word;
      if (measure(t, scale) > maxW && line) {
        out.push(line);
        line = word;
      } else line = t;
    }
    out.push(line);
  }
  return out;
}

/** Несколько строк; возвращает высоту. */
export function para(g: CanvasRenderingContext2D, s: string, x: number, y: number, maxW: number, o: TextOpts & { lh?: number } = {}): number {
  const scale = o.scale ?? 1;
  const lh = o.lh ?? 11 * scale;
  const lines = wrap(s, maxW, scale);
  lines.forEach((l, i) => text(g, l, x, y + i * lh, o));
  return lines.length * lh;
}
