import { PAL } from '@kto/assets';
import { THEME_RULES } from '@kto/game-core';
import type { MyPose, ThemeId } from '@kto/game-core';
import { CH_H, CH_W, F, PARK_CHARS, makeCharacterSheets } from '../sprites';
import type { CharSheets } from '../sprites';
import { canvas, outlineOf } from '../pixels';
import type { Ctx } from '../pixels';
import { text } from '../art';
import type { CharStyle, Pose } from '../themes/types';
import { isThemeLoaded, themeLook, themePack } from '../themes';
import { kotBananFrame, tearArcs, wailFace } from './kot-banan';
import { extinguisherFrame, fire } from './extinguisher';
import type { ExOpts } from './extinguisher';
import { critterFrame } from './critters';
import type { CritterId } from './critters';

/**
 * Свои жесты фигурок для «Своего стикера» (решение владельца 28.11.2026: жесты под переписку и мемы, у каждой
 * фигурки — свои, `MY_FIG_POSES`) и сцены мемов пака («Вычислил», «Всё, я спать», «Последний раз»).
 *
 * Сцена рисуется в своей сетке (пиксель фигурки ×k, холст 96×96) тремя слоями: подложка, «чернила» (их обводит
 * чёрный контур — фигурка с предметами одним силуэтом) и искры поверх. Подписи сцена не рисует: подпись своего
 * стикера ставит my-sticker.ts, мема — stickers-play.ts. Костюмы тем — из пакетов тем (`loadAllThemes` заранее).
 * Модуль не импортирует stickers.ts (тот сам тянет сцены мемов через stickers-play.ts) — шрифт и кадр актёра свои.
 */

const SZ = 96;
const ST_FRAMES = 20;
const NONE = 'rgba(0,0,0,0)';
/** Шрифт подписей стикеров (как `stickers.ts › FONT`; второе семейство — латиница на сервере). */
const FONT = '"Press Start 2P", "Press Start 2P Latin"';

/** Надпись игровым шрифтом без сглаживания (как `stickers.ts › say`). */
function say(g: Ctx, s: string, x: number, y: number, col: string, size = 1): void {
  const tmp = canvas(SZ, SZ);
  text(tmp.g, s, x, y, col, FONT, { size });
  const img = tmp.g.getImageData(0, 0, SZ, SZ);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = img.data[i] > 100 ? 255 : 0;
  tmp.g.putImageData(img, 0, 0);
  g.drawImage(tmp.c, 0, 0);
}

/** Кадр человечка из ленты с чёрным контуром (как `stickers.ts › actorFrame`). */
function actorFrame(frame: number, sheets: CharSheets): HTMLCanvasElement {
  const one = canvas(CH_W, CH_H);
  one.g.drawImage(sheets.body, frame * CH_W, 0, CH_W, CH_H, 0, 0, CH_W, CH_H);
  const o = canvas(CH_W + 2, CH_H + 2);
  outlineOf(one.g, CH_W, CH_H, o.g, 0, 0, PAL.ink);
  o.g.drawImage(one.c, 1, 1);
  return o.c;
}

// ───────────── слой сцены ─────────────

/** Холсты одного кадра: bg — подложка, ink — то, что обводится чёрным, fx — искры поверх. Единица — пиксель фигурки. */
interface L {
  bg: Ctx;
  ink: Ctx;
  fx: Ctx;
  N: number;
  t: number;
  /** Надписи-значки в координатах 96×96. */
  text: { s: string; x: number; y: number; col: string; size: number }[];
  /** Всё нарисованное — в серый (по яркости, серыми цветами палитры); надписи — как есть. */
  gray?: boolean;
}
type Draw = (l: L) => void;
/** Сцена: рисует кадр t со сдвигом по вертикали dy (экранные пиксели). */
export type Scene = (g: Ctx, t: number, dy?: number) => void;

/** Сцена в сетке ×k (пиксель фигурки — k экранных). */
function scene(k: number, draw: Draw): Scene {
  const N = SZ / k;
  const f = (g: Ctx, t: number, dy = 0) => {
    const mk = () => canvas(N, N);
    const bg = mk();
    const ink = mk();
    const fx = mk();
    const l: L = { bg: bg.g, ink: ink.g, fx: fx.g, N, t, text: [] };
    draw(l);
    if (l.gray) for (const c of [bg, ink, fx]) grayOut(c.g, N);
    const o = mk();
    outlineOf(ink.g, N, N, o.g, -1, -1, PAL.ink);
    g.imageSmoothingEnabled = false;
    for (const c of [bg.c, o.c, ink.c, fx.c]) g.drawImage(c, 0, dy, SZ, SZ);
    for (const s of l.text) say(g, s.s, s.x, s.y + dy, s.col, s.size);
  };
  return f;
}

const P = (g: Ctx, x: number, y: number, c: string, w = 1, h = 1) => {
  g.fillStyle = c;
  g.fillRect(Math.round(x), Math.round(y), w, h);
};

/** Нарисовать кадр-ленту (без контура) в слой: поворот кратно 90°, разворот. */
function blit(g: Ctx, src: HTMLCanvasElement, sx: number, sw: number, sh: number, x: number, y: number, o: { flip?: boolean; rot?: number } = {}) {
  g.save();
  g.translate(Math.round(x) + sw / 2, Math.round(y) + sh / 2);
  if (o.rot) g.rotate((o.rot * Math.PI) / 2);
  if (o.flip) g.scale(-1, 1);
  g.drawImage(src, sx, 0, sw, sh, -sw / 2, -sh / 2, sw, sh);
  g.restore();
}

/** Человечек из ленты `sh` (кадр `fr`) с левым верхним углом в (x, y). */
const man = (g: Ctx, sh: CharSheets, fr: number, x: number, y: number, o: { flip?: boolean; rot?: number } = {}) => blit(g, sh.body, fr * CH_W, CH_W, CH_H, x, y, o);

const GRAYS = [PAL.ink, PAL.night, PAL.dusk, PAL.steel, PAL.slate, PAL.mist, PAL.white].map((h) => {
  const v = parseInt(h.slice(1), 16);
  const [r, g, b] = [v >> 16, (v >> 8) & 255, v & 255];
  return { r, g, b, y: 0.3 * r + 0.59 * g + 0.11 * b };
});
function grayOut(g: Ctx, N: number) {
  const img = g.getImageData(0, 0, N, N);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const y = 0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2];
    let best = GRAYS[0];
    for (const c of GRAYS) if (Math.abs(c.y - y) < Math.abs(best.y - y)) best = c;
    d[i] = best.r;
    d[i + 1] = best.g;
    d[i + 2] = best.b;
  }
  g.putImageData(img, 0, 0);
}

// ───────────── мелочи ─────────────

const spark = (g: Ctx, x: number, y: number, c: string = PAL.yellow) => {
  P(g, x, y - 1, c, 1, 3);
  P(g, x - 1, y, c, 3, 1);
};
const heart = (g: Ctx, x: number, y: number, c: string = PAL.red) => {
  P(g, x, y, c, 2, 1);
  P(g, x + 3, y, c, 2, 1);
  P(g, x - 1 + 1, y + 1, c, 5, 1);
  P(g, x + 1, y + 2, c, 3, 1);
  P(g, x + 2, y + 3, c, 1, 1);
};
const note = (g: Ctx, x: number, y: number, c: string = PAL.white) => {
  P(g, x + 2, y, c, 1, 4);
  P(g, x + 3, y, c, 1, 1);
  P(g, x, y + 3, c, 2, 2);
};
const flame = (g: Ctx, x: number, y: number, h: number, t: number) => {
  // язык пламени высотой h: красный край, оранжевое тело, жёлтая сердцевина
  for (let i = 0; i < h; i++) {
    const w = Math.max(1, Math.round((h - i) * 0.6));
    const sway = Math.round(Math.sin((t + i) * 1.3) * (i / h) * 1.5);
    P(g, x - Math.floor(w / 2) + sway, y - i, i > h * 0.7 ? PAL.red : PAL.orange, w, 1);
    if (i < h * 0.5 && w > 2) P(g, x - Math.floor((w - 2) / 2) + sway, y - i, PAL.yellow, w - 2, 1);
  }
};
const coin = (g: Ctx, x: number, y: number, f: number) => {
  const w = [3, 2, 1, 2][f % 4];
  P(g, x + (3 - w) / 2, y, PAL.amber, w, 3);
  if (w > 1) P(g, x + (3 - w) / 2, y, PAL.yellow, w - 1, 2);
};

/** Большая кружка 5×6 с ручкой справа (left — слева); (x, y) — левый верхний угол тела кружки. */
const mug = (g: Ctx, x: number, y: number, left = false) => {
  P(g, x, y, PAL.umber, 5, 1);
  P(g, x, y + 1, PAL.white, 5, 5);
  P(g, x + 4, y + 1, PAL.mist, 1, 5);
  P(g, x + 1, y + 2, PAL.red, 3, 2);
  P(g, x + 2, y + 2, PAL.coral, 1, 1);
  const h = left ? -1 : 5;
  const o = left ? -2 : 6;
  P(g, x + h, y + 2, PAL.white, 1, 1);
  P(g, x + o, y + 2, PAL.white, 1, 3);
  P(g, x + h, y + 4, PAL.white, 1, 1);
};

/** Пустая банановая кожура, раскрытая на полу: центр низа (cx, y). `bounce` — подскок на пиксель. */
const peel = (g: Ctx, cx: number, y: number, bounce = 0) => {
  const yy = y - bounce;
  // лепесток: полоса толщиной 3 (светлый верх, жёлтая середина, тёмная кромка снизу), коричневый кончик
  const petal = (pts: [number, number][]) => {
    pts.forEach(([dx, dy], i) => {
      const last = i === pts.length - 1;
      P(g, cx + dx, yy + dy, last ? PAL.umber : PAL.yellow, 3, last ? 2 : 3);
      if (!last) P(g, cx + dx, yy + dy + 2, PAL.amber, 3, 1);
    });
  };
  // стоящая часть: низ банана с хвостиком
  P(g, cx - 3, yy - 9, PAL.yellow, 6, 8);
  P(g, cx + 1, yy - 9, PAL.amber, 2, 8);
  P(g, cx - 2, yy - 11, PAL.yellow, 4, 2);
  P(g, cx - 1, yy - 13, PAL.umber, 2, 2);
  P(g, cx - 2, yy - 6, PAL.amber, 1, 4);
  // внутри — тёмная пустота: кота нет
  P(g, cx - 2, yy - 4, PAL.night, 4, 2);
  // лепестки: влево, вправо и вперёд
  petal([[-5, -3], [-7, -2], [-9, -1], [-11, 0], [-13, 0]]);
  petal([[2, -3], [4, -2], [6, -1], [8, 0], [10, 0]]);
  petal([[-2, -1], [-1, 1], [-1, 2]]);
};

// ───────────── костюмы ─────────────

const sheetCache = new Map<string, CharSheets>();
function sheets(key: string, chars: CharStyle, poses: Pose[] = []): CharSheets {
  let s = sheetCache.get(key);
  if (!s) sheetCache.set(key, (s = makeCharacterSheets(chars, poses)));
  return s;
}
/** Лента героя площадки: его позы + наши (номер нашей позы i → `extra(theme, i)`). */
const themeSheets = (theme: number, look = 0, mine: Pose[] = []) => {
  const l = themeLook(theme, look);
  // пока пакет темы не загружен, themeLook отдаёт парк — такую ленту под именем темы не запоминаем
  return sheets(`t${theme}.${look}.${mine.length}.${isThemeLoaded(theme) ? 1 : 0}`, l.chars, [...(l.poses ?? []), ...mine]);
};
const own = (theme: number, i: number, look = 0) => F.COUNT + (themeLook(theme, look).poses?.length ?? 0) + i;
const tp = (i: number) => F.COUNT + i;

const set = (m: string[][], x: number, y: number, ch: string) => {
  if (y >= 0 && y < m.length && x >= 0 && x < m[y].length) m[y][x] = ch;
};

/** Общие правки поз. */
const POSE = {
  /** Руки скрещены на груди. */
  crossed: { view: 'D', patch: (m) => { for (let x = 2; x <= 9; x++) set(m, x, 10, x % 2 ? 'a' : 'b'); set(m, 2, 11, 'B'); set(m, 9, 11, 'B'); } } as Pose,
  /** Ладонь закрывает глаза (фейспалм), рука от груди. */
  palm: { view: 'D', face: 'blink', patch: (m) => { for (let x = 3; x <= 8; x++) { set(m, x, 4, 'a'); set(m, x, 5, 'a'); } set(m, 9, 6, 'a'); set(m, 9, 7, 'b'); set(m, 9, 8, 'b'); set(m, 9, 9, 'b'); set(m, 9, 10, 'b'); set(m, 9, 11, 'B'); } } as Pose,
  /** Ладонь у рта (поцелуй / микрофон / тсс). */
  mouth: { view: 'D', patch: (m) => { set(m, 6, 7, 'a'); set(m, 7, 7, 'a'); set(m, 7, 8, 'a'); set(m, 8, 9, 'b'); set(m, 9, 10, 'b'); set(m, 9, 11, 'B'); } } as Pose,
  /** Рука вытянута в сторону ладонью (после поцелуя пальцев), лицо довольное. */
  flick: { view: 'D', arms: 'rightUp', face: 'happy' } as Pose,
  /** Руки вперёд, держит что-то перед собой у груди. */
  hold: { view: 'D', patch: (m) => { set(m, 3, 11, 'a'); set(m, 8, 11, 'a'); set(m, 2, 11, 'B'); set(m, 9, 11, 'B'); } } as Pose,
  /** Испуг с руками у щёк. */
  panic: { view: 'D', face: 'wide', arms: 'up' } as Pose,
  /** Обе руки вверх, довольный. */
  yay: { view: 'D', face: 'happy', arms: 'up' } as Pose,
  /** Рука у шлема/виска. */
  temple: { view: 'D', patch: (m) => { set(m, 11, 4, 'a'); set(m, 11, 5, 'b'); set(m, 10, 6, 'b'); set(m, 10, 7, 'b'); set(m, 9, 10, 'b'); set(m, 9, 11, 'B'); } } as Pose,
  /** Сонный, глаза закрыты. */
  sleepy: { view: 'D', face: 'blink' } as Pose,
  /** Подозревает: брови домиком вниз, глаза-щёлки, рот ровный. */
  sus: { view: 'D', patch: (m) => { set(m, 3, 5, 's'); set(m, 8, 5, 's'); for (const x of [2, 3, 8, 9]) set(m, x, 6, 'e'); set(m, 2, 4, 'e'); set(m, 3, 4, 'e'); set(m, 4, 5, 'e'); set(m, 9, 4, 'e'); set(m, 8, 4, 'e'); set(m, 7, 5, 'e'); set(m, 5, 7, 'e'); set(m, 6, 7, 'e'); } } as Pose,
} satisfies Record<string, Pose>;
const MINE: Pose[] = Object.values(POSE);
const M = Object.fromEntries(Object.keys(POSE).map((k, i) => [k, i])) as Record<keyof typeof POSE, number>;


// ───────────── жесты ─────────────

const GESTURES: Partial<Record<MyPose, Scene>> = {};
const MEMES: Partial<Record<'busted' | 'sleep' | 'lastTime', Scene>> = {};

/** Индекс площадки по id (индексы THEME_RULES уходят в сеть, но здесь надёжнее по имени). */
const ti = (id: ThemeId) => THEME_RULES.findIndex((r) => r.id === id);

const OX = 10;
const OY = 5;
/** Какие темы были загружены, когда собирали сцены ('' — ещё не собирали). */
let built = '';

/**
 * Собрать сцены. Костюмы тем берутся в момент сборки, поэтому, если с тех пор догрузилась тема, сцены
 * собираются заново: иначе мем, нарисованный раньше `loadAllThemes` (например, наградой в «Съёмочном плане»),
 * навсегда оставлял героев площадок в костюме актёра.
 */
function build(): void {
  const now = THEME_RULES.map((_, i) => (isThemeLoaded(i) ? 1 : 0)).join('');
  if (built === now) return;
  built = now;
  const actor = sheets('actor', PARK_CHARS, MINE);
  const mine = (i: number) => F.COUNT + i;
  const add = (pose: MyPose, draw: Draw, k = 3) => (GESTURES[pose] = scene(k, draw));

  // ═══ Актёр ═══
  add('snap', (l) => {
    const { t, ink, fx } = l;
    if (t < 10) {
      man(ink, actor, F.WAVE, OX, OY);
      // хлопушка в поднятой руке: доска и палка; палка падает на 6-м кадре
      const bx = OX + 11;
      const by = OY + 1;
      // доска: чёрная, две белые строки «сцена / дубль»
      P(ink, bx, by + 3, PAL.night, 9, 6);
      P(ink, bx + 1, by + 5, PAL.white, 3, 1);
      P(ink, bx + 5, by + 5, PAL.white, 3, 1);
      P(ink, bx + 1, by + 7, PAL.white, 7, 1);
      // палка в косую полоску: открыта (наклон) или захлопнута
      const stick = (i: number) => (Math.floor(i / 2) % 2 ? PAL.white : PAL.night);
      if (t < 6) for (let i = 0; i < 9; i++) P(ink, bx + i, by + 2 - Math.floor(i / 2), stick(i), 1, 2);
      else {
        for (let i = 0; i < 9; i++) P(ink, bx + i, by + 1, stick(i), 1, 2);
        if (t < 9) for (const [dx, dy] of [[-2, -1], [10, -1], [4, -2], [11, 3]]) spark(fx, bx + dx, by + dy, PAL.yellow);
      }
    } else {
      man(ink, actor, F.WAVE + 2, OX, OY);
      // большой палец вверх: кулак с костяшками и палец, крупно сбоку
      const hx = OX + 11;
      const hy = OY + 4;
      P(ink, hx, hy + 2, PAL.peach, 4, 4);
      P(ink, hx + 1, hy + 3, PAL.fawn, 3, 1);
      P(ink, hx + 1, hy + 5, PAL.fawn, 3, 1);
      P(ink, hx, hy - 1, PAL.peach, 2, 3);
      P(ink, hx + 1, hy, PAL.fawn, 1, 2);
      P(ink, hx + 1, hy + 6, PAL.orange, 2, 3);
      if (t % 4 < 2) spark(fx, OX + 18, OY + 1, PAL.yellow);
      if (t % 4 >= 2) spark(fx, OX - 3, OY + 4, PAL.yellow);
    }
  });

  add('facepalm', (l) => {
    const { t, ink, fx } = l;
    if (t < 4) man(ink, actor, F.D, OX, OY);
    else {
      const sway = t >= 8 ? [0, 0, 1, 1, 0, 0, -1, -1][(t - 8) % 8] : 0;
      man(ink, actor, F.D, OX + sway, OY + 1);
      const x0 = OX + sway;
      const y0 = OY + 1;
      // рука от плеча вверх к лицу, ладонь поперёк глаз — шире головы, видна обводкой
      P(ink, x0 + 10, y0 + 7, PAL.orange, 2, 4);
      P(ink, x0 + 11, y0 + 6, PAL.rust, 1, 1);
      P(ink, x0 + 2, y0 + 4, PAL.peach, 10, 3);
      P(ink, x0 + 1, y0 + 4, PAL.peach, 1, 2);
      for (const fxx of [3, 5, 7]) P(ink, x0 + fxx, y0 + 4, PAL.fawn, 1, 2);
      P(ink, x0 + 2, y0 + 7, PAL.ink, 9, 1);
      P(ink, x0 + 2, y0 + 3, PAL.ink, 9, 1);
      if (t >= 8) for (let i = 0; i < 3; i++) if (Math.floor((t - 8) / 2) > i) P(fx, OX + 13 + i * 2, OY - 1, PAL.white);
      if (t % 6 < 3 && t >= 6) P(fx, OX + 1, OY + 1, PAL.cyan, 1, 2);
    }
  });

  add('wait', (l) => {
    const { t, ink, fx } = l;
    // руки скрещены, носком отбивает ритм, над головой песочные часы
    const fr = mine(M.crossed);
    man(ink, actor, fr, OX, OY);
    if (t % 4 < 2) { ink.clearRect(OX + 7, OY + 15, 2, 1); ink.clearRect(OX + 7, OY + 14, 2, 1); P(ink, OX + 7, OY + 14, PAL.night, 2, 1); }
    const hx = OX + 13;
    const hy = OY - 3;
    const flip = t >= 10;
    const sand = flip ? t - 10 : t;
    P(ink, hx, hy, PAL.umber, 5, 1);
    P(ink, hx, hy + 6, PAL.umber, 5, 1);
    for (let y = 1; y <= 5; y++) {
      const w = y === 3 ? 1 : 3;
      P(ink, hx + (5 - w) / 2, hy + y, PAL.mist, w, 1);
    }
    const top = Math.max(0, 2 - Math.floor(sand / 4));
    // песок сыплется сверху вниз; на 10-м кадре часы перевернулись — снова сверху
    if (top > 0) P(ink, hx + 1, hy + 1, PAL.sand, 3, top > 1 ? 2 : 1);
    P(ink, hx + 2, hy + 3, PAL.sand);
    const bot = Math.min(2, Math.floor(sand / 4) + 1);
    P(ink, hx + 1, hy + 6 - bot, PAL.sand, 3, bot);
    if (t % 10 === 9) spark(fx, hx + 2, hy - 2, PAL.white);
  });

  // ═══ Кот-банан ═══
  const KO = 15;
  const KY = 3;
  const kot = (fr: number) => kotBananFrame(fr, 'D', 0, 0, NONE);
  add('sob', (l) => {
    const { t, ink, fx } = l;
    const sh = t % 2 ? 1 : 0;
    const h = wailFace(kot(F.D));
    ink.drawImage(h, KO + sh, KY);
    tearArcs(fx, KO + sh, KY, 1, t, 4 + t * 2, true);
  }, 2);

  add('hide', (l) => {
    // «Меня нет»: от кота осталась одна кожура — лежит раскрытой звёздочкой, следы лапок уходят за край
    const { t, ink, fx } = l;
    // кожура повыше: под ней помещаются две строки подписи
    peel(ink, 15, 21, t >= 2 && t < 4 ? 1 : 0);
    // пыль от того, кто только что выскочил
    if (t < 4) for (const [dx, dy] of [[-8, -1], [8, -2], [-5, -4], [6, -5]]) P(fx, 16 + dx - (dx < 0 ? t : -t), 21 + dy - t, PAL.mist, 1, 1);
    // следы: пара точек за парой, вправо за край
    const steps = Math.min(5, Math.floor(t / 2));
    for (let i = 0; i < steps; i++) {
      const x = 20 + i * 3;
      const y = 24 + (i % 2);
      P(l.bg, x, y, PAL.steel, 2, 1);
    }
    // «...» и «?» — пусто
    if (t >= 10 && t % 6 < 4) l.text.push({ s: '?', x: 72, y: 12, col: PAL.white, size: 2 });
  }, 3);

  add('plead', (l) => {
    // «Ну пжлст»: крупный план, глаза-блюдца с бликами, лапки сложены под подбородком, сердечки
    const { t, ink, fx } = l;
    const tilt = [0, 0, 1, 1, 1, 0, 0, 0][Math.floor(t / 2) % 8];
    const h = kot(F.D);
    const g = h.getContext('2d') as Ctx;
    const C = (x: number, y: number, w: number, hh: number) => g.clearRect(x, y, w, hh);
    // убрать опущенные лапки по бокам
    C(0, 19, 3, 6);
    C(15, 19, 3, 6);
    // мордочка заново: светлая, без слёз
    P(g, 5, 15, PAL.mist, 8, 6);
    // глаза-блюдца 3×4: тёмные, блик сверху слева, снизу — влажный отсвет (мигает)
    for (const ex of [5, 10]) {
      P(g, ex, 15, PAL.ink, 3, 4);
      P(g, ex, 15, PAL.white, 1, 2);
      P(g, ex + 1, 15, PAL.white, 1, 1);
      P(g, ex + 1, 18, t % 6 < 3 ? PAL.cyan : PAL.blue, 2, 1);
    }
    // носик, ротик и румянец
    P(g, 8, 19, PAL.coral, 2, 1);
    P(g, 8, 20, PAL.ink, 2, 1);
    P(g, 4, 19, PAL.coral, 1, 1);
    P(g, 13, 19, PAL.coral, 1, 1);
    // лапки сложены под подбородком
    P(g, 5, 21, PAL.mist, 4, 2);
    P(g, 9, 21, PAL.mist, 4, 2);
    P(g, 8, 21, PAL.steel, 2, 2);
    P(g, 5, 22, PAL.white, 2, 1);
    P(g, 11, 22, PAL.white, 2, 1);
    ink.drawImage(h, 7 + tilt, 1);
    // сердечки поднимаются по очереди
    for (const [x0, ph] of [[3, 0], [26, 5]] as const) {
      const k = (t + ph) % 10;
      if (k < 7) heart(fx, x0, 10 - k, PAL.coral);
    }
  }, 3);

  // ═══ Платные скины: Огнетушка, Капибара, Гусь, Бобр (сетка ×2, фигурка 18×30 в (FX, FY)) ═══
  const FX = 15;
  const FY = 4;
  const MUG_X = 18;
  const MUG_Y = 10;
  const exo = (fr: number, o: ExOpts = {}) => extinguisherFrame(fr, o);
  const cr = (id: CritterId, fr: number) => critterFrame(id, fr, NONE);

  // «Всё норм»: вокруг горит, а Огнетушка спокойно пьёт кофе
  add('thisFine', (l) => {
    const { t, ink, bg, fx } = l;
    fire(bg, 0, 36, 'tall', t);
    fire(bg, 38, 36, 'tall', t + 1);
    fire(bg, 9, 36, 'big', t + 1);
    fire(bg, 31, 36, 'big', t);
    // кружку держит шлангом: шланг-хобот выгнут наружу, ручка кружки — на наконечнике
    ink.drawImage(exo(F.D, { hose: 'out', face: t % 10 < 8 ? 'happy' : 'blink', soot: true }), FX - 3, FY);
    const mx = FX - 3 + MUG_X;
    const my = FY + MUG_Y;
    mug(ink, mx, my, true);
    for (let i = 0; i < 2; i++) {
      const k = (t + i * 4) % 8;
      P(fx, mx + 1 + i * 2 + (Math.floor(k / 2) % 2), my - 2 - k, PAL.white, 1, 2);
    }
  }, 2);

  // «Остынь»: прицельно заливает пеной огонёк, тот гаснет — пар и довольное лицо
  add('coolIt', (l) => {
    const { t, ink, fx } = l;
    const out = t >= 12;
    ink.drawImage(exo(out ? F.D : F.D, { hose: 'aim', jet: out ? 0 : 1, face: out ? 'happy' : 'normal' }), FX - 6, FY);
    if (!out) {
      // струя пены от наконечника к огню
      for (let x = FX + 7; x < 36; x += 2) P(fx, x, FY + 15 + Math.round((x - FX - 7) / 5) + ((x + t) % 4 === 0 ? 1 : 0), PAL.white, 2, 1);
      fire(fx, 34, 34, t < 6 ? 'big' : 'small', t);
      // пена ложится на огонь
      for (let i = 0; i < Math.min(6, t); i++) P(fx, 33 + ((i * 5) % 9), 30 - ((i * 3) % 6), PAL.white, 2, 2);
    } else {
      // погасло: пенная горка и пар
      P(ink, 33, 32, PAL.white, 8, 2);
      P(ink, 35, 30, PAL.white, 4, 2);
      for (let i = 0; i < 3; i++) P(fx, 34 + i * 2, 27 - ((t - 12 + i * 2) % 8), PAL.mist, 1, 2);
      if (t % 2) spark(fx, 30, FY + 4, PAL.yellow);
    }
  }, 2);

  // «Дедлайн»: шланг торчит вверх, на нём горит фитиль; трясётся, пот, «!»
  add('deadline', (l) => {
    const { t, ink, fx } = l;
    const dx = t % 2 ? 1 : -1;
    ink.drawImage(exo(F.STARTLE, { hose: 'up' }), FX + dx, FY);
    // искрящий огонёк на конце шланга, сползает вниз
    const fy = FY + Math.min(6, Math.floor(t / 3));
    fire(fx, FX + 14 + dx, fy + 3, 'small', t);
    for (const [sx, sy] of [[-2, -2], [3, -3], [5, 1], [-3, 2]]) if ((t + sx) % 3 === 0) P(fx, FX + 16 + dx + sx, fy - 2 + sy, PAL.yellow, 1, 1);
    // пот
    if (t % 4 < 3) P(fx, FX + 3, FY + 9 + (t % 4) * 2, PAL.cyan, 1, 2);
    if (t % 6 < 4) l.text.push({ s: '!', x: 12, y: 18, col: PAL.red, size: 2 });
  }, 2);

  // «Дзен»: Капибара сидит в горячем источнике с мандарином на голове, пар, глаза закрыты
  add('zen', (l) => {
    const { t, ink, fx } = l;
    ink.drawImage(cr('capybara', F.STUN), FX, FY + 1);
    // деревянная кадушка: вода по плечи, доски с тёмными щелями, два обруча
    P(fx, 9, 24, PAL.cyan, 30, 1);
    P(fx, 9, 25, PAL.blue, 30, 1);
    for (let y = 26; y < 38; y++) {
      const inset = y > 34 ? y - 34 : 0;
      for (let x = 8 + inset; x < 40 - inset; x++) P(fx, x, y, (x - 8) % 5 === 0 ? PAL.umber : (x - 8) % 5 === 1 ? PAL.tan : PAL.clay, 1, 1);
    }
    P(fx, 8, 28, PAL.steel, 32, 1);
    P(fx, 9, 34, PAL.steel, 30, 1);
    P(fx, 8, 24, PAL.umber, 1, 2);
    P(fx, 39, 24, PAL.umber, 1, 2);
    // круги на воде
    if (t % 8 < 4) P(fx, 14 + (t % 8), 24, PAL.white, 2, 1);
    // пар
    for (let i = 0; i < 4; i++) {
      const k = (t + i * 5) % 10;
      P(fx, 6 + i * 11 + (Math.floor(k / 2) % 2), 22 - k, PAL.white, 1, 2);
    }
  }, 2);

  // «Мне норм»: на Капибару садятся птички, она не шевелится
  add('birds', (l) => {
    const { t, ink } = l;
    ink.drawImage(cr('capybara', F.D), FX, FY);
    // птичка 5×4 (в слое с контуром): тельце, голова с глазом и клювом, крыло
    const bird = (x: number, y: number, flap: boolean, flip = false) => {
      const f = (dx: number) => (flip ? x + 4 - dx : x + dx);
      P(ink, f(0), y + 1, PAL.blue, 1, 1);
      P(ink, Math.min(f(1), f(3)), y + 1, PAL.blue, 3, 2);
      P(ink, f(3), y, PAL.blue, 1, 1);
      P(ink, f(4), y, PAL.yellow, 1, 1);
      P(ink, f(3), y, PAL.white, 1, 1);
      if (flap) P(ink, f(2), y - 2, PAL.cyan, 1, 3);
      else P(ink, f(2), y + 1, PAL.cyan, 1, 1);
      P(ink, f(2), y + 3, PAL.orange, 1, 1);
    };
    // три птички прилетают по очереди: на голову, на спину, на мандарин
    const spots: [number, number, number, number, number][] = [
      [-6, 6, FX + 4, FY + 4, 0],
      [52, 10, FX + 12, FY + 15, 5],
      [-6, -4, FX + 8, FY - 1, 10],
    ];
    spots.forEach(([x0, y0, x1, y1, at], i) => {
      const k = Math.min(1, Math.max(0, (t - at) / 4));
      if (t < at) return;
      const x = Math.round(x0 + (x1 - x0) * k);
      const y = Math.round(y0 + (y1 - y0) * k - Math.sin(k * Math.PI) * 6);
      bird(x, y, k < 1 && t % 2 === 0, i === 1);
    });
  }, 2);

  // «Подъехала»: в тёмных очках, покачивает головой в такт, ноты
  add('pullUp', (l) => {
    const { t, ink, fx } = l;
    const bob = [0, 1, 0, 1][Math.floor(t / 2) % 4];
    const h = cr('capybara', F.D);
    const g = h.getContext('2d') as Ctx;
    // очки: два тёмных стекла с перемычкой и бликом
    P(g, 3, 9, PAL.ink, 5, 3);
    P(g, 10, 9, PAL.ink, 5, 3);
    P(g, 8, 9, PAL.ink, 2, 1);
    P(g, 4, 9, PAL.slate, 1, 1);
    P(g, 11, 9, PAL.slate, 1, 1);
    ink.drawImage(h, FX + (bob ? 1 : 0), FY + bob);
    if (t % 6 < 3) spark(fx, FX + 5, FY + 9, PAL.white);
    note(fx, 4, 12 - (t % 8), PAL.yellow);
    note(fx, 40, 16 - ((t + 4) % 8), PAL.yellow);
  }, 2);

  // «В атаку!»: как в меме — сначала гусь крупно, с недоумением («?»), потом срывается
  // и бежит: шея вытянута низко, клюв раскрыт с шипением, лапы мелькают
  const GOOSE_Q = [
      '................................................',
      '...........................wwmm.................',
      '.........................wwwwwwmm...............',
      '.......................wwwwwwwwwwmm.............',
      '......................wwwwwwwwwwwwmm............',
      '.....................wwwwwwkkwwwwwwmm...........',
      '.....................wwwwwwkkwwwwwwmm...........',
      '.....................wwoowwwwwwwwwwmm...........',
      '.................aaaaaaoowwwwwwwwwwwmm..........',
      '...............aaoooooooowwwwwwwwwwwmm..........',
      '..............ooooorooooowwwwwwwwwwwmm..........',
      '.............oooooooooooowwwwwwwwwwmm...........',
      '.............orrrrrrrrrrwwwwwwwwwwwmm...........',
      '.............cccccccccccwwwwwwwwwwwmm...........',
      '..............ccccccccccwwwwwwwwwwmm............',
      '................cccccccwwwwwwwwwwmm.............',
      '.......................mmmwwwwwmm...............',
      '......................wwmmwwwwmm................',
      '......................wwwwwwwmmm................',
      '......................wwwwwwwmmm................',
      '......................wwwwwwwmmm................',
      '.....................wwwwwwwwmmm................',
      '.....................wwwwwwwwmmm................',
      '.....................wwwwwwwwmmm................',
      '....................wwwwwwwwwwmmm...............',
      '....................wwwwwwwwwwmmm...............',
      '....................wwwwwwwwwwwmmm..............',
      '...................wwwwwwwwwwwwwmmm.............',
      '...................wwwwwwwwwwwwwwmmm............',
      '..................wwwwwwwwwwwwwwwwmmm...........',
      '..................wwwwwwwwwwwwwwwwwmmm..........',
      '.................wwwmwwwmwwwmwwwmwwwmmmm........',
      '.................mwwwmwwwmwwwmwwwmwwwmmmm.......',
      '................wwwwwwwwwwwwwwwwwwwwwwwwmmm.....',
  ];
  const GOOSE_RUN = [
    [
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '...........................wwwwwwww.............',
      '........................wwwwwwwwwwwwww.....wm...',
      '.......................wwwwwwwmmmmwwwww.wwwwm...',
      '.....................wwwwwwwmmwwwwmmwwwwwwww....',
      '....................wwwwwwwmwwwwwwwwmmwwwwww....',
      '...................wwwwwwwwwwwwwwmmwwwmwwwmm....',
      '..................wwwwwwwwwwwwwwwwwmmwmwwwmm....',
      '.................wwwwwwwwwwwwwwwwwwwwmwwwm......',
      '................wwwwwwwwwwwwwwwwmmmmmwwwwm......',
      '.........ww...wwwwwwwwmwwwwwwwwwwwwwwwwmm.......',
      '.......wwwkwwwwwwwwwmmmmwwwwwwwwwwwwwwmmm.......',
      '.oooooowwwkkkwwwwwwmmm.mmmmwwwwwwwwmmmm.........',
      'ooooooowwwwkkwwwwwmm....mmmmmmmmmmmmmm..........',
      '.rrrrrrwwwwkkwwwwmm........mmmmmmmm.............',
      '...RRRRwwwwwwwmmm........cc....oo...............',
      'cccccccmmwwmmm..........cc......oo..............',
      '...cccc..mm............cc.......oo..............',
      '.......................cc........oo.............',
      '......................cc..........oo............',
      '.....................cc...........oo............',
      '....................cc.............oo...........',
      '.................cccccc.........oooooo..........',
      '................................................',
      '................................................',
      '................................................',
    ],
    [
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '................................................',
      '...........................wwwwwwww.............',
      '........................wwwwwwwwwwwwww.....wm...',
      '.......................wwwwwwwmmmmwwwww.wwwwm...',
      '.....................wwwwwwwmmwwwwmmwwwwwwww....',
      '....................wwwwwwwmwwwwwwwwmmwwwwww....',
      '...................wwwwwwwwwwwwwwmmwwwmwwwmm....',
      '..................wwwwwwwwwwwwwwwwwmmwmwwwmm....',
      '.................wwwwwwwwwwwwwwwwwwwwmwwwm......',
      '................wwwwwwwwwwwwwwwwmmmmmwwwwm......',
      '.........ww...wwwwwwwwmwwwwwwwwwwwwwwwwmm.......',
      '.......wwwkwwwwwwwwwmmmmwwwwwwwwwwwwwwmmm.......',
      '.oooooowwwkkkwwwwwwmmm.mmmmwwwwwwwwmmmm.........',
      'ooooooowwwwkkwwwwwmm....mmmmmmmmmmmmmm..........',
      '.rrrrrrwwwwkkwwwwmm........mmmmmmmm.............',
      '...RRRRwwwwwwwmmm........cc....oo...............',
      'cccccccmmwwmmm...........cc....oo...............',
      '...cccc..mm...............cc...oo...............',
      '..........................cc...oo...............',
      '..........................cc..oo................',
      '...........................cc.oo................',
      '...........................cc.oo................',
      '........................cccoooooo...............',
      '................................................',
      '................................................',
    ],
  ];
  const GOOSE_COL: Record<string, string> = {
    w: PAL.white, m: PAL.mist, k: PAL.ink, o: PAL.orange, a: PAL.amber, c: PAL.clay, r: PAL.rust, R: PAL.red,
  };
  const goose = (g: Ctx, map: string[], dx: number, dy: number) => {
    for (let y = 0; y < map.length; y++)
      for (let x = 0; x < map[y].length; x++) {
        const c = GOOSE_COL[map[y][x]];
        if (c) P(g, x + dx, y + dy, c, 1, 1);
      }
  };
  add('charge', (l) => {
    const { t, ink, fx } = l;
    if (t < 9) {
      // недоумение: смотрит, на 6-м кадре склоняет голову, моргает
      goose(ink, GOOSE_Q, 0, t >= 6 ? 1 : 0);
      if (t === 4) {
        P(ink, 27, 5, PAL.white, 2, 2);
        P(ink, 27, 6, PAL.ink, 2, 1);
      }
      if (t >= 2) l.text.push({ s: '?', x: 82, y: t >= 6 ? 2 : 4, col: PAL.white, size: 2 });
      return;
    }
    // бег: два кадра лап, полосы скорости и пыль позади
    const ph = t % 2;
    goose(ink, GOOSE_RUN[ph], 1, 0);
    for (const [x, y, w] of [[42, 20, 5], [44, 24, 4], [40, 28, 6]]) P(fx, x + ph * 2, y, PAL.white, w - ph, 1);
    const puff = ph ? 28 : 33;
    P(fx, puff, 31, PAL.mist, 3, 2);
    P(fx, puff + 3, 30, PAL.mist, 2, 1);
  }, 2);

  // «Га!»: крылья в стороны, клюв раскрыт, волны крика
  add('honk', (l) => {
    const { t, ink, fx } = l;
    const loud = t % 8 >= 2;
    const h = cr('goose', loud ? F.DANCE + 3 : F.D);
    const g = h.getContext('2d') as Ctx;
    if (loud) {
      P(g, 7, 13, PAL.ink, 4, 1);
      P(g, 8, 13, PAL.red, 2, 1);
    }
    const sh = loud ? (t % 2 ? 1 : -1) : 0;
    ink.drawImage(h, FX + sh, FY);
    if (loud) {
      // лучи крика от клюва в стороны
      const o = t % 2;
      for (const [dx, dy, w, hh] of [[-6 - o, -1, 3, 1], [-5 - o, -4, 2, 1], [-5 - o, 2, 2, 1], [16 + o, -1, 3, 1], [16 + o, -4, 2, 1], [16 + o, 2, 2, 1]]) P(fx, FX + dx, FY + 12 + dy, PAL.white, w, hh);
      l.text.push({ s: '!', x: 46, y: 0, col: PAL.yellow, size: 2 });
    }
  }, 2);

  // «Стащил»: бежит с тапком в клюве, пыль и полосы скорости
  add('steal', (l) => {
    const { t, ink, bg, fx } = l;
    const step = Math.floor(t / 2) % 2;
    ink.drawImage(cr('goose', F.S + 1 + step * 2), FX, FY - step);
    // тапок свисает из клюва: подошва носком вниз, ремешок в клюве, качается на бегу
    const sx = FX + 15 + step;
    const sy = FY + 11 - step;
    P(ink, sx, sy, PAL.white, 4, 2);
    P(ink, sx, sy + 2, PAL.coral, 4, 7);
    P(ink, sx + 1, sy + 9, PAL.coral, 2, 1);
    P(ink, sx + 3, sy + 2, PAL.wine, 1, 7);
    P(ink, sx + 1, sy + 4, PAL.peach, 1, 3);
    // пыль сзади и полосы скорости
    for (let i = 0; i < 3; i++) P(fx, FX - 2 - ((t * 2 + i * 5) % 14), FY + 27 - (i % 2) * 2, PAL.mist, 2, 2);
    for (let i = 0; i < 3; i++) P(bg, 2 + ((t * 3 + i * 9) % 12), FY + 8 + i * 6, PAL.steel, 6, 1);
  }, 2);

  // «Ааа!»: стоит на камне на фоне гор и орёт в небо, эхо расходится
  add('scream', (l) => {
    const { t, ink, fx } = l;
    // камень
    P(ink, 9, 33, PAL.steel, 26, 4);
    P(ink, 12, 31, PAL.slate, 20, 2);
    P(ink, 10, 33, PAL.mist, 4, 1);
    const h = cr('beaver', F.STARTLE);
    const g = h.getContext('2d') as Ctx;
    // рот раскрыт под носом, резцы свисают с верхней губы, внизу язык
    P(g, 6, 18, PAL.ink, 6, 3);
    P(g, 8, 18, PAL.white, 2, 2);
    P(g, 7, 20, PAL.red, 4, 1);
    ink.drawImage(h, FX + (t % 2), FY - 3);
    // крик: лучи от головы веером, мигают через кадр
    const o = t % 2;
    for (const [dx, dy, w, hh] of [[-5 - o, 2, 3, 1], [-3 - o, -3, 2, 2], [8, -6 - o, 2, 3], [19, -3 - o, 2, 2], [21 + o, 2, 3, 1]]) P(fx, FX + dx, FY + dy, PAL.white, w, hh);
  }, 2);

  // «Грызу»: грызёт карандаш, тот укорачивается, летят щепки
  add('gnaw', (l) => {
    // «Грызу»: крупный план — бобр вгрызается в бревно, выемка «огрызком» растёт, летят щепки
    const { t, ink, fx } = l;
    const sh = t % 2;
    const bx = 7;
    const by = -4;
    ink.drawImage(cr('beaver', F.D), bx, by + sh);
    // бревно: кора с тёмными бороздами, справа — срез с годовыми кольцами
    const ly = 16;
    const mid = bx + 9;
    const depth = Math.min(3, 1 + Math.floor(t / 5));
    for (let x = 1; x < 26; x++) {
      const dist = Math.abs(x - mid + 0.5);
      const d = dist < 4 ? Math.max(0, depth - Math.floor(dist)) : 0;
      const top = ly + d;
      const bot = ly + 7 - d;
      // кора тёмная, чтобы бревно не сливалось с бобром: светлый верх, бороздки
      P(ink, x, top, PAL.umber, 1, bot - top);
      P(ink, x, top, d ? PAL.sand : PAL.clay, 1, 1);
      if (d) P(ink, x, bot - 1, PAL.sand, 1, 1);
      else if (x % 3 === 0) P(ink, x, top + 2, PAL.night, 1, 3);
    }
    // срез справа: годовые кольца
    P(ink, 26, ly, PAL.tan, 4, 7);
    P(ink, 25, ly + 1, PAL.tan, 1, 5);
    P(ink, 30, ly + 1, PAL.tan, 1, 5);
    P(ink, 26, ly + 1, PAL.sand, 4, 5);
    P(ink, 27, ly + 2, PAL.clay, 2, 3);
    P(ink, 27, ly + 3, PAL.sand, 2, 1);
    // резцы вгрызаются в бревно сверху
    P(ink, mid - 1, ly - 2 + sh, PAL.white, 2, 3);
    P(ink, mid - 1, ly + 1 + sh, PAL.mist, 2, 1);
    // щепки летят в стороны
    for (let i = 0; i < 5; i++) {
      const k = (t + i * 2) % 6;
      const side = i % 2 ? 1 : -1;
      P(fx, mid + side * (2 + k * 2), ly - 1 - k + Math.floor((k * k) / 3), i % 3 ? PAL.sand : PAL.tan, 2, 1);
    }
  }, 3);

  // «Стройка»: в каске складывает брёвна в плотину
  add('build', (l) => {
    const { t, ink } = l;
    const bx = FX - 7;
    const hold = t % 6 < 3;
    const h = cr('beaver', hold ? F.WAVE + 1 : F.D);
    const g = h.getContext('2d') as Ctx;
    // каска
    P(g, 4, 2, PAL.yellow, 10, 3);
    P(g, 5, 1, PAL.yellow, 8, 1);
    P(g, 3, 5, PAL.amber, 12, 1);
    P(g, 8, 1, PAL.amber, 2, 4);
    ink.drawImage(h, bx, FY);
    // брёвна: торец светлый с кольцом, пирамидка растёт
    const log = (x: number, y: number) => {
      P(ink, x, y, PAL.umber, 8, 4);
      P(ink, x + 1, y, PAL.clay, 7, 1);
      P(ink, x + 6, y, PAL.tan, 3, 4);
      P(ink, x + 7, y + 1, PAL.fawn, 1, 2);
    };
    const spots: [number, number][] = [[28, 31], [37, 31], [32, 27], [28, 23], [37, 27], [33, 23]];
    const n = Math.min(spots.length, 1 + Math.floor(t / 3));
    for (let i = 0; i < n; i++) log(spots[i][0], spots[i][1]);
  }, 2);

  // ═══ Повар ═══
  const CHEF = ti('chefs');
  const chef = themeSheets(CHEF, 0, MINE);
  add('chefKiss', (l) => {
    const { t, ink, fx } = l;
    if (t < 8) {
      man(ink, chef, own(CHEF, M.mouth), OX, OY);
      if (t >= 4) P(fx, OX + 6, OY + 7, PAL.coral, 1, 1);
    } else {
      man(ink, chef, own(CHEF, M.flick), OX, OY);
      // пальцы веером
      for (const [dx, dy] of [[12, 4], [13, 5], [12, 6]]) P(ink, OX + dx, OY + dy, PAL.peach);
      const k = t - 8;
      heart(fx, OX + 14 + Math.floor(k / 3), OY + 2 - k, PAL.red);
      if (k % 4 < 2) spark(fx, OX + 18, OY + 6, PAL.yellow);
      if (k % 4 >= 2) spark(fx, OX - 3, OY + 3, PAL.yellow);
    }
  });

  add('onFire', (l) => {
    const { t, ink, fx } = l;
    const hop = t % 4 < 2 ? 0 : -1;
    man(ink, chef, own(CHEF, M.hold), OX, OY + hop);
    // сковорода в руках, на ней пламя до головы
    P(ink, OX + 1, OY + 11 + hop, PAL.night, 10, 2);
    P(ink, OX + 11, OY + 11 + hop, PAL.umber, 4, 1);
    const hgt = 6 + (t % 3) + Math.min(4, Math.floor(t / 3));
    flame(fx, OX + 3, OY + 10 + hop, hgt - 2, t);
    flame(fx, OX + 6, OY + 10 + hop, hgt, t + 1);
    flame(fx, OX + 9, OY + 10 + hop, hgt - 3, t + 2);
    if (t % 4 < 2) P(fx, OX + 11, OY + 2 + hop, PAL.cyan, 1, 2);
    // дым
    for (let i = 0; i < 3; i++) {
      const y = OY - 2 - ((t * 1 + i * 6) % 14);
      if (y > -2) P(fx, OX + 4 + i * 3 + (i % 2), y, PAL.slate, 2, 2);
    }
  });

  add('orderUp', (l) => {
    const { t, ink, fx } = l;
    const down = t % 10 >= 4 && t % 10 < 7;
    man(ink, chef, down ? own(CHEF, M.hold) : F.WAVE, OX, OY);
    // стойка раздачи и звонок
    P(ink, OX - 4, OY + 13, PAL.mist, 20, 3);
    P(ink, OX - 4, OY + 13, PAL.white, 20, 1);
    P(ink, OX + 7, OY + 10, PAL.amber, 4, 3);
    P(ink, OX + 8, OY + 9, PAL.yellow, 2, 1);
    P(ink, OX + 8, OY + 8, PAL.amber, 2, 1);
    P(ink, OX + 6, OY + 12, PAL.umber, 6, 1);
    if (down) {
      // «дзынь»: дуги над звонком
      for (const [dx, dy] of [[4, 6], [13, 6], [3, 4], [14, 4]]) P(fx, OX + dx, OY + dy, PAL.yellow, 1, 2);
      spark(fx, OX + 9, OY + 4, PAL.white);
    }
  });

  // ═══ Пингвин ═══
  const PEN = ti('penguins');
  const pen = themeSheets(PEN, 0, MINE);
  add('shiver', (l) => {
    const { t, ink, fx } = l;
    const dx = t % 2 ? 1 : -1;
    man(ink, pen, own(PEN, M.crossed), OX + dx, OY);
    // сосулька под клювом и пар изо рта
    P(ink, OX + 6 + dx, OY + 9, PAL.cyan, 1, 2);
    if (t % 6 < 4) P(fx, OX + 13 + (t % 6), OY + 6 - (t % 6), PAL.white, 2, 1);
    for (let i = 0; i < 4; i++) {
      const y = (t * 1 + i * 7) % 30;
      P(fx, (i * 9 + 3) % 30, y, PAL.white);
    }
  });

  add('leave', (l) => {
    const { t, ink, fx } = l;
    if (t < 7) man(ink, pen, F.WAVE + (t % 2), OX, OY);
    else if (t < 9) man(ink, pen, F.D, OX, OY + 1);
    else {
      // на пузе вправо, за край
      const x = OX + (t - 9) * 4;
      man(ink, pen, F.S, x - 2, OY + 6, { rot: 1 });
      for (let i = 1; i < 4; i++) if (x - i * 4 > 0) P(fx, x - i * 4, OY + 17 + (i % 2), PAL.white, 3, 2);
    }
  });

  add('flop', (l) => {
    const { t, ink, fx } = l;
    if (t < 4) man(ink, pen, F.STUN, OX + (t % 2), OY);
    else if (t < 6) man(ink, pen, F.STUN, OX + 2, OY + 2, { rot: 1 });
    else {
      // лежит лицом в снег, белый флажок «сдаюсь»
      man(ink, pen, F.U, OX - 1, OY + 7, { rot: 1 });
      if (t < 8) for (const [dx, dy] of [[-3, 15], [15, 14], [5, 17], [11, 17]]) P(fx, OX + dx, OY + dy, PAL.white, 2, 1);
      const fy = OY + 6 - Math.min(4, t - 6);
      P(ink, OX + 16, fy, PAL.umber, 1, 8);
      const wv = t % 4 < 2 ? 0 : 1;
      P(ink, OX + 17, fy + wv, PAL.white, 4, 3);
    }
  });

  // ═══ Космонавт ═══
  const COS = ti('cosmonauts');
  const cos = themeSheets(COS, 0, MINE);
  add('liftoff', (l) => {
    const { t, ink, fx } = l;
    const up = t < 4 ? 1 : -Math.round(Math.sin(((t - 4) / 16) * Math.PI) * 4);
    man(ink, cos, t < 4 ? F.D : F.WAVE + 1, OX, OY + up);
    // ранец и пламя под ногами
    if (t >= 3) {
      flame(fx, OX + 4, OY + 19 + up + 2, 3 + (t % 2), -t);
      flame(fx, OX + 8, OY + 19 + up + 2, 3 + ((t + 1) % 2), -t);
      for (const sx of [2, 26, 5, 23]) P(fx, sx, (t * 3 + sx) % 30, PAL.white, 1, 2);
    }
  });

  add('float', (l) => {
    const { t, ink, fx } = l;
    const a = (t / ST_FRAMES) * Math.PI * 2;
    const x = OX + Math.round(Math.cos(a) * 3);
    const y = OY + Math.round(Math.sin(a) * 2) - 1;
    man(ink, cos, F.D, x, y, { rot: Math.floor(t / 5) % 4 });
    for (const [sx, sy, ph] of [[2, 3, 0], [27, 6, 1], [4, 20, 1], [26, 22, 0], [15, 0, 1]]) if ((Math.floor(t / 3) + ph) % 2) spark(fx, sx, sy, ph ? PAL.white : PAL.yellow);
  });

  add('ping', (l) => {
    const { t, ink, fx } = l;
    const knock = t % 4 < 2;
    man(ink, cos, own(COS, M.temple), OX + (knock ? 0 : 0), OY);
    // антенна с мигалкой и волны сигнала
    P(ink, OX + 3, OY - 3, PAL.mist, 1, 3);
    P(fx, OX + 3, OY - 4, t % 4 < 2 ? PAL.red : PAL.wine);
    const r = t % 6;
    if (r > 0) {
      P(fx, OX + 3 - r - 1, OY - 4 - r, PAL.cyan, 1, 2);
      P(fx, OX + 3 + r + 1, OY - 4 - r, PAL.cyan, 1, 2);
    }
    // стук по шлему: штрихи удара
    if (knock) for (const [dx, dy] of [[14, 2], [15, 4], [14, 6]]) P(fx, OX + dx, OY + dy, PAL.white, 2, 1);
  });

  // ═══ Клерк ═══
  const OFF = ti('office');
  const off = themeSheets(OFF, 0, MINE);
  const basement = themeSheets(OFF, 1);
  add('call', (l) => {
    const { t, ink } = l;
    man(ink, off, tp([6, 7][Math.floor(t / 2) % 2]), OX, OY);
    // облачко «бла-бла»
    P(ink, OX - 8, OY - 3, PAL.white, 9, 5);
    P(ink, OX - 2, OY + 2, PAL.white, 2, 1);
    for (let i = 0; i < 3; i++) if ((Math.floor(t / 2) + i) % 3 !== 0) P(ink, OX - 7 + i * 3, OY - 1, PAL.dusk, 2, 1);
  });

  add('coffee', (l) => {
    // «Кофе»: сонный держит большую кружку с паром, отхлёбывает — и проснулся
    const { t, ink, fx } = l;
    const sip = t >= 9 && t < 14;
    const awake = t >= 14;
    man(ink, off, sip ? own(OFF, M.mouth) : awake ? own(OFF, M.flick) : own(OFF, M.sleepy), OX, OY);
    // кружка: белая, с ручкой и коричневым кофе сверху; у рта при глотке
    const mx = sip ? OX + 7 : OX + 9;
    const my = sip ? OY + 5 : OY + 8;
    if (!awake) mug(ink, mx, my);
    else mug(ink, OX + 12, OY);
    // пар: три волнистые струйки над кружкой
    const sx = awake ? OX + 12 : mx;
    const sy = awake ? OY : my;
    if (!sip)
      for (let i = 0; i < 3; i++) {
        const k = (t + i * 3) % 9;
        const wv = Math.floor((k + i) / 2) % 2;
        P(fx, sx + i * 2 - 1 + wv, sy - 2 - k, k < 6 ? PAL.white : PAL.mist, 1, 2);
      }
    if (t < 9 && t % 6 < 4) l.text.push({ s: 'z', x: 10, y: 10 - (t % 4), col: PAL.white, size: 1 });
    if (awake) {
      spark(fx, OX - 3, OY + 2, PAL.yellow);
      if (t % 2) spark(fx, OX + 4, OY - 3, PAL.yellow);
    }
  });

  add('typing', (l) => {
    const { t, ink } = l;
    man(ink, off, tp(0), OX + (t % 2), OY);
    // летящие буквы
    const glyphs = ['A', '!', '#', '?', 'W', '@', '%', '$'];
    for (let i = 0; i < 3; i++) {
      const k = (t + i * 3) % 9;
      const g = glyphs[(Math.floor((t + i * 3) / 9) * 3 + i) % glyphs.length];
      l.text.push({ s: g, x: [14, 82, 20][i], y: [44, 40, 20][i] - k * 3, col: [PAL.white, PAL.yellow, PAL.cyan][i], size: 1 });
    }
  });

  add('frame25', (l) => {
    const { t, ink, bg, N } = l;
    if (t === 13) {
      // мелькнул подвал: бетон, красная лампа, боец бьёт в камеру
      for (let y = 0; y < 25; y++) for (let x = 0; x < N; x++) {
        if (Math.hypot(x - N / 2, (y - 12) * 1.2) > 15) continue;
        P(bg, x, y, y % 4 === 0 || (x + Math.floor(y / 4) * 3) % 8 === 0 ? PAL.night : PAL.dusk);
      }
      P(bg, 15, 0, PAL.red, 3, 2);
      P(bg, 13, 2, PAL.wine, 7, 1);
      man(ink, basement, F.JAB, OX, OY);
      P(ink, OX + 5, OY + 6, PAL.white, 2, 1);
    } else {
      man(ink, off, tp([2, 3, 3, 2][Math.floor(t / 3) % 4]), OX, OY);
    }
  });

  // ═══ Майами ═══
  const MIA = ti('miami');
  const day = themeSheets(MIA, 0, MINE);
  const night = themeSheets(MIA, 1);
  const pack = themePack(MIA);
  const dress = pack.dressUp ? sheets('miaDress', pack.dressUp.look.chars, pack.dressUp.look.poses ?? []) : night;
  add('shades', (l) => {
    const { t, ink, fx } = l;
    man(ink, day, t < 12 ? F.D : own(MIA, M.sleepy), OX, OY);
    const gy = t < 12 ? OY - 10 + Math.round((t / 11) * 15) : OY + 5;
    P(ink, OX + 2, gy, PAL.ink, 8, 1);
    P(ink, OX + 2, gy + 1, PAL.ink, 3, 1);
    P(ink, OX + 7, gy + 1, PAL.ink, 3, 1);
    if (t >= 12) {
      const gx = OX + 2 + ((t - 12) % 8);
      if (gx < OX + 10) P(fx, gx, gy, PAL.white);
      if (t >= 14 && t < 18) spark(fx, OX + 13, OY + 3, PAL.white);
    }
  });

  add('cocktail', (l) => {
    const { t, ink, fx } = l;
    man(ink, day, tp(Math.floor(t / 5) % 2 ? 6 : 5), OX, OY);
    // солнце и марево
    P(fx, 1, 1, PAL.yellow, 4, 4);
    if (t % 4 < 2) for (const [dx, dy] of [[6, 2], [2, 6], [5, 5]]) P(fx, dx, dy, PAL.amber);
    for (let i = 0; i < 2; i++) {
      const y = OY + 17 - ((t + i * 5) % 10);
      P(fx, OX - 3 + i * 18, y, PAL.orange, 2, 1);
    }
  });

  add('friday', (l) => {
    const { t, ink, fx } = l;
    man(ink, day, tp(3 + (Math.floor(t / 3) % 2)), OX, OY - (Math.floor(t / 3) % 2));
    const cols = [PAL.magenta, PAL.cyan, PAL.yellow, PAL.orange];
    for (const [sx, sy, ph] of [[3, 4, 0], [27, 3, 1], [2, 18, 1], [28, 17, 0]]) if ((Math.floor(t / 3) + ph) % 2) spark(fx, sx, sy, cols[(sx + t) % 4]);
  });

  add('mask', (l) => {
    const { t, ink, bg, N } = l;
    // день: улыбается и машет; надевает маску; ночь: неон и голова набок
    if (t < 6) {
      man(ink, day, F.WAVE + (Math.floor(t / 2) % 2), OX, OY);
    } else if (t < 9) {
      man(ink, dress, tp(t < 7 ? 0 : t < 8 ? 1 : 1), OX, OY);
    } else {
      const neon = Math.floor(t / 2) % 2 ? PAL.magenta : PAL.grape;
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const d = Math.hypot(x - N / 2, y - N / 2 + 3);
        if (d < 14) P(bg, x, y, d < 13 ? (y % 3 === 0 ? PAL.night : neon) : PAL.cyan);
      }
      man(ink, night, tp(t < 14 ? 4 : t < 16 ? 0 : 5), OX, OY);
    }
  });

  // ═══ Корпоратив ═══
  const PAR = ti('party');
  const par = themeSheets(PAR, 0, MINE);
  const confetti = (fx: Ctx, t: number) => {
    const cols = [PAL.red, PAL.yellow, PAL.cyan, PAL.green, PAL.magenta];
    for (let i = 0; i < 7; i++) P(fx, (i * 11 + 3) % 30, (t * 2 + i * 9) % 30, cols[i % 5], 1, 1);
  };
  add('toast', (l) => {
    const { t, ink, fx } = l;
    man(ink, par, tp(0), OX, OY - (t % 10 < 2 ? 1 : 0));
    for (let i = 0; i < 3; i++) {
      const k = (t + i * 3) % 8;
      P(fx, OX + 10 + (i % 2), OY - 3 - k, PAL.yellow);
    }
    confetti(fx, t);
  });

  add('gift', (l) => {
    const { t, ink, fx } = l;
    man(ink, par, tp(t % 10 < 5 ? 2 : 1), OX, OY);
    if (t % 10 >= 5) {
      heart(fx, OX + 14, OY - 2 - (t % 5), PAL.red);
      heart(fx, OX - 6, OY - (t % 5), PAL.coral);
    }
  });

  add('karaoke', (l) => {
    const { t, ink, fx } = l;
    const sw = [0, 1, 0, -1][Math.floor(t / 3) % 4];
    man(ink, par, own(PAR, M.mouth), OX + sw, OY);
    // микрофон у рта
    P(ink, OX + 6 + sw, OY + 6, PAL.night, 3, 3);
    P(ink, OX + 6 + sw, OY + 6, PAL.steel, 1, 1);
    P(ink, OX + 7 + sw, OY + 9, PAL.ink, 1, 3);
    P(ink, OX + 4 + sw, OY + 7, PAL.ink, 2, 1);
    for (let i = 0; i < 3; i++) {
      const k = (t + i * 4) % 12;
      note(fx, OX + 12 + i * 4 + sw, OY + 4 - k, [PAL.white, PAL.yellow, PAL.cyan][i]);
    }
  });

  // ═══ Купала ═══
  const KUP = ti('kupala');
  const kup = themeSheets(KUP, 0, MINE);
  const firefly = (fx: Ctx, t: number) => {
    for (let i = 0; i < 4; i++) {
      const a = t / 3 + i * 1.7;
      if ((t + i) % 4 < 3) P(fx, Math.round(15 + Math.cos(a) * (10 + i)), Math.round(10 + Math.sin(a * 1.3) * 8), PAL.yellow);
    }
  };
  add('shh', (l) => {
    const { t, ink, fx } = l;
    man(ink, kup, tp(2), OX, OY);
    firefly(fx, t);
    // шёпот: волна от пальца у губ
    if (t % 10 < 6) for (let i = 0; i < 3; i++) P(fx, OX + 13 + i * 2, OY + 6 - i, PAL.mist, 1, 1 + i);
  });

  add('fireJump', (l) => {
    const { t, ink, fx } = l;
    // костёр по центру; прыжок туда и обратно: присел — резко взлетел — приземлился с пылью
    P(ink, 12, 22, PAL.umber, 8, 1);
    P(ink, 13, 21, PAL.umber, 6, 1);
    const back = t >= 10;
    const k = t % 10;
    const L0 = -1;
    const R0 = 21;
    const from = back ? R0 : L0;
    const to = back ? L0 : R0;
    // 0–1 присел, 2–6 полёт, 7 приземление, 8–9 стоит
    const air = k >= 2 && k <= 6 ? (k - 2 + 0.5) / 5 : -1;
    const x = air < 0 ? (k < 2 ? from : to) : Math.round(from + (to - from) * air);
    const y = air < 0 ? OY + 3 + (k === 1 || k === 7 ? 1 : 0) : Math.round(OY + 3 - Math.sin(air * Math.PI) * 8);
    // след в полёте
    if (air > 0) for (let i = 1; i <= 2; i++) P(fx, x + 6 - Math.sign(to - from) * i * 3, y + 8 + i, PAL.yellow, 1, 1);
    man(ink, kup, air >= 0 ? F.JUMP : F.D, x, y, { flip: back });
    // пламя тянется за прыгуном, над огнём — сноп искр
    const lean = air >= 0 ? Math.sign(to - from) : 0;
    flame(fx, 14 + lean, 21, 6 + (t % 2) + (air > 0.3 && air < 0.7 ? 2 : 0), t);
    flame(fx, 17 + lean, 21, 8 + ((t + 1) % 2) + (air > 0.3 && air < 0.7 ? 2 : 0), t + 2);
    if (air > 0.3 && air < 0.8) for (const [dx, dy] of [[-3, -6], [4, -8], [0, -10]]) spark(fx, 16 + dx, 14 + dy + k, PAL.yellow);
    if (k === 7 || k === 8) for (const dx of [-2, 13]) P(fx, to + dx, OY + 18, PAL.mist, 2, 1);
  });

  add('daisy', (l) => {
    const { t, ink, fx } = l;
    man(ink, kup, own(KUP, M.hold), OX, OY);
    // ромашка в руках: лепестки отлетают по одному, в конце — сердце
    const cx = OX + 14;
    const cy = OY + 4;
    P(ink, OX + 10, OY + 10, PAL.white, 2, 1);
    for (let i = 0; i < 6; i++) P(ink, cx - Math.floor(i / 2), cy + 2 + i, PAL.forest);
    const PET: [number, number][] = [[-4, -1], [-3, -4], [0, -5], [3, -4], [4, -1], [2, 2], [-2, 2]];
    const left = Math.max(0, PET.length - Math.floor(t / 2));
    for (let i = 0; i < left; i++) P(ink, cx + PET[i][0], cy + PET[i][1], PAL.white, 2, 2);
    P(ink, cx - 1, cy - 1, PAL.yellow, 3, 3);
    P(ink, cx, cy, PAL.amber, 1, 1);
    // оторванный лепесток летит вниз
    const k = t % 2;
    if (left > 0 && left < PET.length) P(fx, cx + PET[left][0] + 2 + k, cy + PET[left][1] + 4 + k * 3, PAL.white, 2, 1);
    if (t >= 15) heart(fx, cx - 2, cy - 6 - (t - 15), PAL.red);
    // «любит — не любит»: сердечко и крестик по очереди
    if (t < 15) {
      if (Math.floor(t / 2) % 2) for (let i = 0; i < 4; i++) { P(fx, 2 + i, 3 + i, PAL.mist); P(fx, 5 - i, 3 + i, PAL.mist); }
      else heart(fx, 1, 3, PAL.coral);
    }
  });

  // ═══ Ва-банк ═══
  const CAS = ti('casino');
  const cas = themeSheets(CAS, 0, MINE);
  add('lever', (l) => {
    const { t, ink, fx } = l;
    man(ink, cas, tp(Math.floor(t / 2) % 2), OX, OY + 3);
    // окно барабанов над головой
    P(ink, 6, 0, PAL.wine, 20, 7);
    P(ink, 7, 1, PAL.white, 18, 5);
    const sym = ['7', 'X', '$', '7', '#'];
    const stop = [8, 12, 16];
    for (let i = 0; i < 3; i++) {
      const s = t >= stop[i] ? '7' : sym[(t + i * 2) % sym.length];
      l.text.push({ s, x: 30 + i * 18, y: 5, col: s === '7' ? PAL.red : PAL.ink, size: 1 });
    }
    if (t >= 17) spark(fx, 28, 2, PAL.yellow);
  });

  add('allIn', (l) => {
    // «Ва-банк!» (сетка ×2): за покерным столом двигает на зрителя все фишки — три высокие стопки, пот на лбу
    const { t, ink, fx } = l;
    const push = Math.min(4, Math.max(0, Math.floor((t - 4) / 2)));
    man(ink, cas, own(CAS, M.hold), 18, 4 + (push ? 1 : 0));
    // стол: тёмный деревянный борт, зелёное сукно
    P(ink, 0, 19, PAL.umber, 48, 2);
    P(ink, 0, 19, PAL.clay, 48, 1);
    P(ink, 0, 21, PAL.green, 48, 1);
    P(ink, 0, 22, PAL.forest, 48, 14);
    // фишка — круглая, вид сверху-сбоку: ребро в цвет с белыми насечками, сверху овал с белым кантом
    const chip = (x: number, y: number, col: string, dark: string) => {
      P(ink, x, y, col, 7, 1);
      P(ink, x, y + 1, dark, 7, 1);
      P(ink, x + 1, y, PAL.white, 1, 1);
      P(ink, x + 5, y, PAL.white, 1, 1);
      P(ink, x + 3, y + 1, PAL.white, 1, 1);
    };
    const top = (x: number, y: number, col: string) => {
      P(ink, x + 1, y - 2, col, 5, 1);
      P(ink, x, y - 1, col, 7, 1);
      P(ink, x + 2, y - 2, PAL.white, 3, 1);
      P(ink, x + 3, y - 1, PAL.white, 1, 1);
    };
    const stack = (x: number, base: number, n: number, col: string, dark: string, light: string) => {
      for (let i = 0; i < n; i++) chip(x, base - i * 2, col, dark);
      top(x, base - (n - 1) * 2, light);
    };
    // кучка у самых рук игрока: задний ряд выше, передний ниже и чуть ближе; вся кучка едет вперёд
    const b0 = 25 + push;
    stack(13, b0, 4, PAL.blue, PAL.navy, PAL.cyan);
    stack(20, b0 - 1, 6, PAL.night, PAL.ink, PAL.steel);
    stack(27, b0, 5, PAL.red, PAL.wine, PAL.coral);
    stack(16, b0 + 4, 3, PAL.red, PAL.wine, PAL.coral);
    stack(24, b0 + 4, 4, PAL.green, PAL.forest, PAL.white);
    // рассыпанные фишки рядом
    top(10, b0 + 6, PAL.coral);
    top(32, b0 + 5, PAL.cyan);
    // две карты рубашкой вверх
    P(ink, 1, 26, PAL.white, 6, 5);
    P(ink, 2, 27, PAL.red, 4, 3);
    P(ink, 40, 27, PAL.white, 6, 5);
    P(ink, 41, 28, PAL.red, 4, 3);
    // верхние фишки слетают со стопок
    if (t >= 12) {
      const k = t - 12;
      P(fx, 26 + k * 2, 14 + Math.min(16, k * k), PAL.steel, 4, 1);
      P(fx, 14 - k * 2, 18 + Math.min(12, k * k), PAL.coral, 4, 1);
    }
    // пот со лба и блеск
    if (t % 6 < 4) P(fx, 19, 8 + (t % 6), PAL.cyan, 1, 2);
    if (t >= 12 && t % 2) for (const [x, y] of [[6, 18], [40, 20], [24, 12]]) spark(fx, x, y, PAL.yellow);
  }, 2);

  add('payday', (l) => {
    const { t, ink, fx } = l;
    man(ink, cas, tp(2), OX, OY - [2, 3, 1][Math.floor(t / 2) % 3] + 2);
    for (let i = 0; i < 8; i++) {
      const y = (t * 2 + i * 7) % 32 - 4;
      coin(fx, (i * 7 + 2) % 29, y, t + i);
    }
  });

  // «Вычислил»: обычный кадр — резкие склейки ближе и ближе — глаза-щёлки на красном; без подписи, кадр во весь стикер
  MEMES.busted = (g: Ctx, t: number) => {
        g.imageSmoothingEnabled = false;
        // без подписи: квадратный кадр во весь стикер, склейки ближе и ближе
        const shot = t < 6 ? 0 : t < 9 ? 1 : t < 12 ? 2 : 3;
        const fr = actorFrame(shot === 0 ? (t % 6 === 3 ? F.D + 1 : F.D) : mine(M.sus), actor);
        const K = [4, 5, 6, 7][shot];
        const [cx, cy] = [[7, 9], [7, 8], [7, 7], [7, 6]][shot];
        const B = 4;
        const W = 88;
        g.fillStyle = shot === 3 ? PAL.wine : PAL.night;
        g.fillRect(B, B, W, W);
        if (shot === 3) {
          g.fillStyle = PAL.red;
          for (let i = 0; i < 14; i++) {
            const a = (i / 14) * Math.PI * 2 + (t % 2) * 0.12;
            for (let r = 34; r < 80; r += 2) {
              const x = Math.round(48 + Math.cos(a) * r);
              const y = Math.round(48 + Math.sin(a) * r);
              if (x >= B && x < B + W && y >= B && y < B + W) g.fillRect(x - 1, y - 1, 3, 3);
            }
          }
        }
        g.save();
        g.beginPath();
        g.rect(B, B, W, W);
        g.clip();
        const shake = shot === 3 ? (t % 2 ? 1 : -1) * 2 : 0;
        g.drawImage(fr, 48 - cx * K + shake, 48 - cy * K, fr.width * K, fr.height * K);
        g.restore();
        if (t === 6 || t === 9 || t === 12) {
          g.fillStyle = PAL.white;
          for (let y = B; y < B + W; y += 2) for (let x = B + ((y / 2) % 2) * 2; x < B + W; x += 4) g.fillRect(x, y, 2, 2);
        }
  };

  // 2. «Всё, я спать»: комната, на тумбочке часы 23:00, пингвин засыпает; щёлк — темно, на часах 03:00,
  // а одеяло стоит горкой и светится изнутри: из щели смотрят глаза в голубом свете экрана
  MEMES.sleep = scene(2, (l) => {
      const { t, ink, fx, bg } = l;
      const dark = t >= 10;
      const DIG: Record<string, string[]> = {
        '0': ['111', '101', '101', '101', '111'],
        '2': ['111', '001', '111', '100', '111'],
        '3': ['111', '001', '111', '001', '111'],
        ':': ['0', '1', '0', '1', '0'],
      };
      const led = (g: Ctx, str: string, x: number, y: number, c: string) => {
        let cx = x;
        for (const ch of str) {
          const d = DIG[ch];
          d.forEach((row, yy) => [...row].forEach((b, xx) => b === '1' && P(g, cx + xx, y + yy, c)));
          cx += d[0].length + 1;
        }
      };
      // комната: стена и пол
      const WALL = dark ? PAL.night : PAL.sand;
      for (let y = 2; y < 37; y++) for (let x = 1; x < 47; x++) {
        const floor = y >= 32;
        P(bg, x, y, floor ? (dark ? PAL.ink : PAL.clay) : (x + y) % 2 === 0 && y % 4 === 0 ? (dark ? PAL.navy : PAL.tan) : WALL);
      }
      // кровать: спинка слева, матрас, ножки
      const WOOD = dark ? PAL.plum : PAL.umber;
      P(ink, 2, 14, WOOD, 3, 20);
      P(ink, 2, 13, dark ? PAL.ink : PAL.rust, 3, 1);
      P(ink, 2, 26, WOOD, 27, 5);
      P(ink, 3, 27, dark ? PAL.ink : PAL.rust, 25, 1);
      P(ink, 4, 31, WOOD, 2, 3);
      P(ink, 25, 31, WOOD, 2, 3);
      // тумбочка с часами
      P(ink, 31, 24, dark ? PAL.plum : PAL.clay, 14, 10);
      P(ink, 32, 28, dark ? PAL.ink : PAL.umber, 12, 1);
      P(ink, 37, 30, dark ? PAL.steel : PAL.sand, 2, 1);
      P(ink, 28, 16, PAL.ink, 19, 8);
      P(ink, 29, 17, dark ? PAL.ink : PAL.night, 17, 6);
      led(ink, dark ? '03:00' : '23:00', 29, 18, dark && t % 6 < 3 ? PAL.coral : PAL.red);
      if (dark) for (let x = 28; x < 47; x++) if (x % 2 === 0) P(fx, x, 15, PAL.wine);
      // подушка
      P(ink, 6, 20, dark ? PAL.dusk : PAL.white, 9, 6);
      P(ink, 7, 19, dark ? PAL.dusk : PAL.white, 7, 1);
      P(ink, 6, 25, dark ? PAL.night : PAL.mist, 9, 1);
      if (!dark) {
        // голова пингвина на подушке, одеяло по шею
        const fr = t < 4 ? F.D : F.D + 1;
        ink.drawImage(pen.body, fr * CH_W, 0, CH_W, 9, 5, 13, CH_W, 9);
        P(ink, 13, 21, PAL.blue, 16, 6);
        P(ink, 15, 20, PAL.blue, 13, 1);
        P(ink, 13, 21, PAL.cyan, 16, 1);
        for (let x = 16; x < 28; x += 4) for (let y = 23; y < 26; y += 2) P(ink, x + ((y >> 1) % 2) * 2, y, PAL.navy);
        // «z» поднимаются по одной
        if (t >= 4) for (let i = 0; i < 3; i++) if (t - 4 >= i * 2) l.text.push({ s: 'z', x: 40 + i * 10, y: 24 - i * 9 - ((t - 4 - i) % 2), col: PAL.night, size: 1 });
      } else {
        // одеяло горкой над головой (поднято коленками и рукой с телефоном)
        const BL = PAL.navy;
        for (let x = 4; x < 29; x++) {
          const h = x < 18 ? 13 - Math.round(Math.abs(x - 11) * 0.7) : 6 - Math.round((x - 18) * 0.15);
          P(ink, x, 26 - h, BL, 1, h);
          P(ink, x, 26 - h, PAL.blue, 1, 1);
        }
        if (t >= 11) {
          // щель спереди — арка; внутри в мягком свете экрана круглая голова пингвина
          const on = t % 5 !== 4;
          const R = (x: number, y: number) => Math.hypot(x - 11.5, (y - 21.5) * 1.15);
          for (let y = 16; y < 26; y++) for (let x = 6; x < 18; x++) {
            const d = R(x, y);
            if (d > 6) continue;
            // свет: ярче снизу, у телефона; к краям — дизерингом в тень
            const lit = Math.hypot(x - 11.5, y - 25) ;
            P(ink, x, y, d > 5.2 ? PAL.ink : lit < 4 ? (on ? PAL.cyan : PAL.blue) : lit < 6 ? ((x + y) % 2 ? PAL.blue : PAL.navy) : PAL.night);
          }
          // голова: чёрная, белая маска лица, подсвеченная снизу голубым
          for (let y = 17; y < 25; y++) for (let x = 8; x < 16; x++) {
            const d = Math.hypot(x - 11.5, (y - 21) * 1.1);
            if (d > 4) continue;
            const face = Math.hypot(x - 11.5, (y - 21.6) * 1.3) < 3;
            P(ink, x, y, face ? (y >= 22 ? (on ? PAL.white : PAL.mist) : PAL.mist) : y >= 22 ? PAL.dusk : PAL.night);
          }
          // глаза: широко открытые, к концу — уставшие щёлочки
          const tired = t >= 18;
          for (const ex of [10, 13]) {
            if (tired) P(ink, ex - 1, 21, PAL.ink, 2, 1);
            else {
              P(ink, ex - 1, 20, PAL.white, 2, 2);
              P(ink, ex - (t % 6 < 3 ? 1 : 0), 21, PAL.ink);
            }
          }
          P(ink, 11, 22, PAL.orange, 2, 1);
          P(ink, 11, 23, PAL.rust, 2, 1);
          // телефон снизу: виден торец и свет над ним
          P(ink, 9, 24, PAL.ink, 6, 2);
          P(ink, 9, 24, on ? PAL.white : PAL.mist, 6, 1);
          // свет из щели ложится на край одеяла вокруг арки
          for (let x = 4; x < 20; x++) {
            const h = x < 18 ? 13 - Math.round(Math.abs(x - 11) * 0.7) : 6;
            const y = 26 - h;
            if (Math.abs(x - 11.5) < 7.5) P(fx, x, y, Math.abs(x - 11.5) < 4 ? PAL.cyan : PAL.blue);
          }
          for (const [x, y] of [[5, 19], [5, 22], [18, 21], [18, 24]]) P(fx, x, y, on ? PAL.blue : PAL.navy, 1, 2);
        }
      }
    });

  // 3. «Последний раз»: три прокрута всё быстрее, почти 777 — и мимо; финал — в бочке, из кошелька вылетает моль
  MEMES.lastTime = scene(3, (l) => {
      const { t, ink, fx } = l;
      const starts = [0, 6, 10, 13];
      const broke = t >= 15;
      const c = t < 6 ? 0 : t < 10 ? 1 : 2;
      const k = Math.min(t, 12) - starts[c];
      const len = starts[c + 1] - starts[c];
      const hold = t >= 13;
      const y0 = OY + 3;
      if (!broke) man(ink, cas, hold ? own(CAS, M.sus) : tp(k < 1 ? 1 : 0), OX + (hold && t % 2 ? 1 : 0), y0);
      else {
        // тот же смокинг — грязный и драный: пыль, дыра на рукаве, бабочка набок, волосы торчат,
        // карманы вывернуты, взгляд в пустоту
        man(ink, cas, F.D, OX, y0);
        // круги под глазами
        P(ink, OX + 3, y0 + 7, PAL.grape);
        P(ink, OX + 8, y0 + 7, PAL.grape);
        P(ink, OX + 5, y0 + 7, PAL.ink, 2, 1);
        P(ink, OX - 1, y0 + 12, PAL.white, 2, 2);
        P(ink, OX + 11, y0 + 12, PAL.white, 2, 2);
        if (t % 4 < 2) P(fx, OX + 1, y0 + 5, PAL.cyan, 1, 1);
        // раскрытый пустой кошелёк в руке, из него моль

        const m = t - 15;
        const mx = OX + 12 + Math.round(Math.sin(m * 1.5) * 2);
        const my = y0 + 10 - m * 2;
        const flap = t % 2;
        P(fx, mx, my, PAL.white, 1, 2);
        P(fx, mx - 1 - flap, my - flap, PAL.white, 1 + flap, 2 - flap);
        P(fx, mx + 1, my - flap, PAL.white, 1 + flap, 2 - flap);
      }
      P(ink, 6, 0, PAL.wine, 20, 7);
      P(ink, 7, 1, PAL.white, 18, 5);
      const sym = ['X', '$', '7', '#', '7'];
      const fin = ['7', '7', 'X'];
      for (let i = 0; i < 3; i++) {
        const stopped = hold || k >= Math.max(1, len - 3 + i);
        const ch = hold ? fin[i] : stopped ? (i < 2 ? '7' : c === 1 ? '$' : '#') : sym[(t * 3 + i * 2) % sym.length];
        // в сером финале цветной остаётся только красный «мимо»
        const col = broke ? (ch === 'X' ? PAL.red : PAL.dusk) : ch === '7' ? PAL.red : PAL.ink;
        l.text.push({ s: ch, x: 30 + i * 18, y: 5, col, size: 1 });
      }
      // табло гаснет: проигрыш
      if (broke) {
        P(fx, 7, 1, PAL.night, 18, 5);
        l.gray = true;
      }
      if (!broke) for (let i = 0; i <= c; i++) if ((t + i) % 3 < 2) P(fx, OX + 11 + i, y0 + 1 + i * 2 + (t % 3), PAL.cyan, 1, 2);
      if (!hold) l.text.push({ s: String(c + 1), x: 10, y: 30, col: PAL.yellow, size: 1 });
    });}

/** Есть ли у позы своя сцена (свой жест фигурки). */
export function hasGesture(pose: MyPose): boolean {
  build();
  return !!GESTURES[pose];
}

/**
 * Нарисовать жест. Сцены рассчитаны на подпись снизу в одну-две строки; без подписи сцена ниже, по центру,
 * со строкой сверху — тоже чуть ниже, чтобы предметы над головой не налезали на неё.
 */
export function drawGesture(g: Ctx, pose: MyPose, t: number, caption: { lines: number; head: boolean }): void {
  build();
  const s = GESTURES[pose];
  if (s) s(g, t, caption.head ? 4 : caption.lines === 0 ? 5 : 0);
}

/** Нарисовать сцену мема (без подписи). */
export function drawMeme(g: Ctx, id: 'busted' | 'sleep' | 'lastTime', t: number): void {
  build();
  MEMES[id]?.(g, t);
}
