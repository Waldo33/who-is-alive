import { PAL } from '@kto/assets';
import { F } from '../sprites';
import { canvas } from '../pixels';
import type { Ctx } from '../pixels';
import { CR_W, critterFrame } from './critters';
import type { CritterId } from './critters';
import { R, cap, orbit, put, say, star } from './stickers';
import type { Art } from './stickers';

/**
 * Стикеры наборов-«темпераментов» (Капибара, Гусь, Бобр): холст 96×96, 20 кадров, фигурка ×2 — как у
 * Кот-банана (stickers.ts). Подписи — в словарях (`shop.stickers`).
 */

/** Середина холста: числом — модуль грузится раньше stickers.ts (циклический импорт). */
const MID = 48;
const CX = MID - CR_W;
const fr = (id: CritterId, f: number) => critterFrame(id, f);

/** Фигурка лёжа (повёрнута на бок), как «Шмяк!» у Кот-банана. */
function lying(h: HTMLCanvasElement): HTMLCanvasElement {
  const r = canvas(h.height, h.width);
  r.g.translate(r.c.width, 0);
  r.g.rotate(Math.PI / 2);
  r.g.drawImage(h, 0, 0);
  return r.c;
}

/** Нота ♪ цвета `c` с низом в (x, y). */
const note = (g: Ctx, x: number, y: number, c: string) => {
  R(g, x, y - 2, 4, 3, c);
  R(g, x + 3, y - 10, 1, 9, c);
  R(g, x + 4, y - 10, 3, 1, c);
  R(g, x + 6, y - 9, 1, 2, c);
};
/** Сердечко 7×6. */
const heart = (g: Ctx, x: number, y: number, c: string = PAL.red) => {
  R(g, x + 1, y, 2, 1, c);
  R(g, x + 4, y, 2, 1, c);
  R(g, x, y + 1, 7, 2, c);
  R(g, x + 1, y + 3, 5, 1, c);
  R(g, x + 2, y + 4, 3, 1, c);
  R(g, x + 3, y + 5, 1, 1, c);
};
/** Вода источника: полоса с бегущими бликами. */
const water = (g: Ctx, y: number, t: number) => {
  R(g, 8, y, 80, 16, PAL.blue);
  R(g, 8, y + 14, 80, 2, PAL.navy);
  for (let x = 10; x < 86; x += 8) R(g, x + ((t * 2) % 8 > 5 ? 1 : 0), y, 4, 1, PAL.cyan);
};
/** Пар над водой: столбики, плывут вверх. */
const steam = (g: Ctx, t: number) => {
  for (const [x, ph] of [[16, 0], [78, 9]]) {
    for (let i = 0; i < 4; i++) {
      const y = 44 - ((t * 2 + ph + i * 6) % 24);
      R(g, x + (i % 2) * 2, y, 2, 3, PAL.mist);
    }
  }
};

export const CRITTER_ART: Art[] = [
  // ── Капибара: флегматик ──
  {
    id: 'capyCalm',
    draw(g, t, lang) {
      put(g, fr('capybara', Math.floor(t / 6) % 3 === 2 ? F.D + 1 : F.D), CX, 8);
      water(g, 50, t);
      for (const [x, y] of [[18, 52], [70, 54]]) {
        R(g, x, y + (t % 10 < 5 ? 0 : 1), 6, 5, PAL.orange);
        R(g, x + 2, y - 1 + (t % 10 < 5 ? 0 : 1), 2, 1, PAL.green);
      }
      steam(g, t);
      cap(g, 'capyCalm', lang, 84);
    },
  },
  {
    id: 'capySit',
    draw(g, t, lang) {
      put(g, fr('capybara', t % 10 < 5 ? F.WAVE : F.WAVE + 1), CX, 12);
      // птичка на мандаринке: подпрыгивает
      const by = 6 - (t % 8 < 2 ? 2 : 0);
      R(g, 44, by, 8, 6, PAL.blue);
      R(g, 42, by + 2, 2, 3, PAL.navy);
      R(g, 50, by + 1, 2, 2, PAL.ink);
      R(g, 52, by + 3, 3, 2, PAL.amber);
      R(g, 45, by + 4, 5, 2, PAL.cyan);
      R(g, 46, by + 6, 1, 2, PAL.amber);
      R(g, 49, by + 6, 1, 2, PAL.amber);
      cap(g, 'capySit', lang, 76);
    },
  },
  {
    id: 'capyCut',
    draw(g, t, lang) {
      put(g, lying(fr('capybara', F.D + 1)), 50 - 30, 44);
      // Zzz
      const z = Math.floor(t / 4) % 3;
      for (let i = 0; i <= z; i++) say(g, 'z', 70 + i * 6, 34 - i * 8, PAL.mist, 1 + (i === 2 ? 1 : 0));
      cap(g, 'capyCut', lang, 84);
    },
  },
  {
    id: 'capyFine',
    draw(g, t, lang) {
      put(g, fr('capybara', F.D + 1), CX, 16);
      // травинка во рту качается
      const sw = Math.floor(t / 5) % 2;
      for (let i = 0; i < 8; i++) R(g, 52 + i * 2, 52 - i * 2 - (i > 4 ? sw : 0), 2, 2, i % 3 === 2 ? PAL.forest : PAL.green);
      cap(g, 'capyFine', lang, 84);
    },
  },
  {
    id: 'capyWin',
    draw(g, t, lang) {
      put(g, fr('capybara', F.D + 1), CX, 18);
      // корона на мандаринке, без суеты
      const cy = 12;
      for (const [x, y, w, h] of [[MID - 7, cy + 4, 14, 4], [MID - 7, cy, 2, 4], [MID - 1, cy - 1, 2, 5], [MID + 5, cy, 2, 4]]) R(g, x, y, w, h, PAL.yellow);
      R(g, MID - 1, cy + 5, 2, 2, PAL.red);
      if (Math.floor(t / 4) % 2) star(g, 78, 22);
      cap(g, 'capyWin', lang, 84);
    },
  },
  {
    id: 'capyZen',
    draw(g, t, lang) {
      put(g, fr('capybara', F.FREEZE), CX, 16);
      // ореол и бабочки
      for (let i = 0; i < 2; i++) {
        const a = (t / 20) * Math.PI * 2 + i * Math.PI;
        const x = Math.round(MID + Math.cos(a) * 30);
        const y = Math.round(40 + Math.sin(a) * 10);
        const flap = (t + i) % 2;
        R(g, x - 3, y - (flap ? 2 : 1), 3, flap ? 3 : 2, PAL.orchid);
        R(g, x + 1, y - (flap ? 2 : 1), 3, flap ? 3 : 2, PAL.orchid);
        R(g, x, y - 1, 1, 3, PAL.ink);
      }
      cap(g, 'capyZen', lang, 84);
    },
  },
  {
    id: 'capySee',
    draw(g, t, lang) {
      put(g, fr('capybara', F.S), CX, 16);
      say(g, '!', 76, 8 + (Math.floor(t / 4) % 2), PAL.yellow, 2);
      cap(g, 'capySee', lang, 84);
    },
  },

  // ── Гусь: холерик ──
  {
    id: 'gooseAaa',
    draw(g, t, lang) {
      const sh = t % 2 ? 1 : -1;
      put(g, fr('goose', F.STARTLE), CX + sh, 22);
      // клюв нараспашку: красная пасть между половинками
      R(g, CX + sh + 2 * 7, 22 + 2 * 11, 2 * 4, 2, PAL.red);
      if (t % 2) for (const [x, y, w] of [[14, 30, 6], [12, 40, 7], [14, 50, 6], [76, 30, 6], [77, 40, 7], [76, 50, 6]]) R(g, x, y, w, 2, PAL.yellow);
      cap(g, 'gooseAaa', lang, 4, PAL.yellow);
    },
  },
  {
    id: 'gooseWho',
    draw(g, t, lang) {
      put(g, fr('goose', F.FREEZE), CX, 16);
      if (Math.floor(t / 3) % 2 === 0) say(g, '!', 80, 6, PAL.red, 2);
      cap(g, 'gooseWho', lang, 84);
    },
  },
  {
    id: 'gooseCut',
    draw(g, t, lang) {
      put(g, fr('goose', F.STUN), CX, 18);
      orbit(g, MID, 16, t);
      // пар из ушей — злится даже в нокауте
      if (t % 4 < 2) for (const x of [22, 70]) R(g, x, 20, 4, 3, PAL.white);
      cap(g, 'gooseCut', lang, 84);
    },
  },
  {
    id: 'gooseRematch',
    draw(g, t, lang) {
      const stomp = t % 4 < 2;
      put(g, fr('goose', stomp ? F.D + 3 : F.D + 5), CX, 16 - (stomp ? 0 : 1));
      if (stomp) for (const [x, y] of [[20, 74], [72, 74], [24, 70], [68, 70]]) R(g, x, y, 3, 2, PAL.sand);
      cap(g, 'gooseRematch', lang, 84);
    },
  },
  {
    id: 'gooseMine',
    draw(g, t, lang) {
      const run = Math.floor(t / 2) % 2;
      const x = CX - 6 + ((t * 2) % 12) - 6;
      put(g, fr('goose', run ? F.S + 3 : F.S + 5), x, 16);
      // украденный банан в клюве
      const bx = x + 2 * 13;
      const by = 16 + 2 * 9;
      for (const [dx, dy] of [[0, 0], [2, 2], [3, 4], [3, 6], [2, 8], [0, 10]]) R(g, bx + dx + 4, by + dy, 3, 2, PAL.yellow);
      R(g, bx + 4, by - 2, 2, 2, PAL.umber);
      for (const [y, l] of [[30, 10], [44, 14], [56, 8]]) R(g, x - l - 4, y, l, 2, PAL.mist);
      cap(g, 'gooseMine', lang, 84);
    },
  },
  {
    id: 'gooseCalm',
    draw(g, t, lang) {
      put(g, fr('goose', F.D), CX, 16);
      // дёргается глаз
      if (t % 5 === 0) R(g, CX + 2 * 6, 16 + 2 * 9, 4, 2, PAL.red);
      if (t % 5 === 0) R(g, CX + 2 * 6 + 1, 16 + 2 * 8, 2, 1, PAL.ink);
      cap(g, 'gooseCalm', lang, 84);
    },
  },
  {
    id: 'gooseGotcha',
    draw(g, t, lang) {
      put(g, fr('goose', F.WAVE + 1), CX, 16);
      // крыло указывает: мишень
      const r = t % 6 < 3 ? 6 : 7;
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        R(g, Math.round(84 + Math.cos(ang) * r), Math.round(16 + Math.sin(ang) * r), 2, 2, PAL.red);
      }
      R(g, 83, 15, 3, 3, PAL.red);
      cap(g, 'gooseGotcha', lang, 84);
    },
  },

  // ── Бобр: сангвиник ──
  {
    id: 'beaverSit',
    draw(g, t, lang) {
      const i = Math.floor(t / 3) % 2;
      put(g, fr('beaver', F.DANCE + 1), CX + (i ? 1 : -1), 8);
      // стол и кружка чая
      R(g, 4, 58, 88, 6, PAL.brick);
      R(g, 4, 64, 88, 2, PAL.umber);
      R(g, 10, 66, 4, 10, PAL.umber);
      R(g, 82, 66, 4, 10, PAL.umber);
      R(g, 64, 46, 12, 12, PAL.white);
      R(g, 66, 46, 8, 2, PAL.umber);
      R(g, 76, 49, 3, 6, PAL.white);
      for (let k = 0; k < 3; k++) R(g, 67 + k * 3, 40 - ((t + k * 3) % 8), 1, 3, PAL.mist);
      cap(g, 'beaverSit', lang, 84);
    },
  },
  {
    id: 'beaverFive',
    draw(g, t, lang) {
      put(g, fr('beaver', F.WAVE + 1), CX, 16);
      if (t % 6 < 3) star(g, 78, 12);
      if (t % 6 >= 3) star(g, 84, 22, PAL.white);
      cap(g, 'beaverFive', lang, 84);
    },
  },
  {
    id: 'beaverOops',
    draw(g, t, lang) {
      put(g, fr('beaver', F.STUN), CX, 18);
      orbit(g, MID, 16, t);
      cap(g, 'beaverOops', lang, 84);
    },
  },
  {
    id: 'beaverRetake',
    draw(g, t, lang) {
      put(g, fr('beaver', F.WAVE + (t % 8 < 4 ? 0 : 1)), CX, 16);
      // хлопушка в лапе щёлкает
      const lift = t % 8 < 2 ? 3 : 0;
      R(g, 70, 30, 16, 10, PAL.ink);
      R(g, 71, 31, 14, 8, PAL.night);
      for (let x = 0; x < 16; x++) R(g, 70 + x, 26 - Math.round((x / 16) * lift), 1, 4, Math.floor(x / 3) % 2 ? PAL.white : PAL.ink);
      cap(g, 'beaverRetake', lang, 84);
    },
  },
  {
    id: 'beaverDance',
    draw(g, t, lang) {
      const i = Math.floor(t / 2) % 4;
      put(g, fr('beaver', F.DANCE + i), CX + [-2, 0, 2, 0][i], 14 - (i % 2) * 2);
      note(g, 12, 30 + (i % 2) * 2, PAL.cyan);
      note(g, 78, 24 - (i % 2) * 2, PAL.yellow);
      if (i === 3) heart(g, 80, 50);
      cap(g, 'beaverDance', lang, 84);
    },
  },
  {
    id: 'beaverPlan',
    draw(g, t, lang) {
      put(g, fr('beaver', F.D), CX + 8, 16);
      // плотина из брёвен растёт
      const n = Math.min(4, Math.floor(t / 4) + 1);
      for (let k = 0; k < n; k++) {
        R(g, 6, 70 - k * 7, 30, 6, k % 2 ? PAL.umber : PAL.brick);
        R(g, 6, 70 - k * 7, 3, 6, PAL.tan);
      }
      cap(g, 'beaverPlan', lang, 84);
    },
  },
  {
    id: 'beaverFound',
    draw(g, t, lang) {
      put(g, fr('beaver', F.S), CX, 16);
      // лупа
      const bob = Math.floor(t / 4) % 2;
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        R(g, Math.round(80 + Math.cos(ang) * 7), Math.round(30 + bob + Math.sin(ang) * 7), 2, 2, PAL.ink);
      }
      R(g, 76, 26 + bob, 6, 6, PAL.cyan);
      R(g, 72, 37 + bob, 3, 3, PAL.umber);
      R(g, 69, 40 + bob, 3, 3, PAL.umber);
      cap(g, 'beaverFound', lang, 84);
    },
  },
];
