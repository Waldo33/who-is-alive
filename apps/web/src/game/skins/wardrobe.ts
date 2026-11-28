import { PAL } from '@kto/assets';
import { DICTS, EFFECTS, STICKER_LIST, earnOnly, fmt, isEffect, priceOf, shopItem, wasOf } from '@kto/game-core';
import type { EffectId } from '@kto/game-core';
import type { Lang, ShopItemId, SkinId, StickerId } from '@kto/game-core';
import { text } from '../art';
import { canvas, dither, outlineOf } from '../pixels';
import type { Ctx } from '../pixels';
import { F } from '../sprites';
import type { View } from '../themes/types';
import { KB_W, kotBananFrame, tearArcs, wailFace } from './kot-banan';
import { SPIN_N, extinguisherFrame } from './extinguisher';
import type { ExOpts, Hose } from './extinguisher';
import { skinFigure } from './figures';
import { critterFrame, isCritter } from './critters';
import { critterScene } from './critters-card';
import { snowmanFrame } from './snowman';
import { fxOver, holoOver, holoSparks } from './shine';
import { actorFrame } from './stickers';

/**
 * Карточка набора в «Гардеробе» (за флагом shop): сцена под дождём с прожектором, маленький Кот-банан ×4
 * (тот же, что в дубле) ревёт, танцует и машет; имя, подпись, ряд из 7 стикеров в подарок
 * (выданные — ярко, остальные — под замком) и старая цена. Кнопки — разметкой страницы.
 * Холст 180×CARD_H логических пикселей; масштаб — целый в пикселях экрана (рисует зовущий через scale).
 */
export const CARD_W = 180;
export const CARD_H = 246;
const FONT = '"Press Start 2P"';

interface Pose {
  f: number;
  v: View;
  s?: number;
  hop?: number;
  ms: number;
  cry?: number;
}

// стоит → ревёт (слёзы дугами, как в меме) → танцует → машет; поворачивать не даём (решение владельца)
const SEQ: Pose[] = [
  { f: F.D, v: 'D', ms: 700 },
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ f: F.D, v: 'D' as View, cry: i, hop: i % 2 ? -1 : 0, ms: 130 })),
  { f: F.D, v: 'D', ms: 300 },
  ...[0, 1, 2].flatMap(() => [
    { f: F.DANCE, v: 'D' as View, s: -1, ms: 160 },
    { f: F.DANCE + 1, v: 'D' as View, hop: -1, ms: 160 },
    { f: F.DANCE + 2, v: 'D' as View, s: 1, ms: 160 },
    { f: F.DANCE + 3, v: 'D' as View, hop: -1, ms: 160 },
  ]),
  { f: F.D, v: 'D', ms: 300 },
  ...[0, 1, 0, 1].map((i) => ({ f: F.WAVE + i, v: 'D' as View, ms: 200 })),
];
const SEQ_MS = SEQ.reduce((a, p) => a + p.ms, 0);

function poseAt(ms: number): { p: Pose; k: number } {
  let t = ms % SEQ_MS;
  for (const [k, p] of SEQ.entries()) {
    if (t < p.ms) return { p, k };
    t -= p.ms;
  }
  return { p: SEQ[0], k: 0 };
}

/** Иконка стикера в ряду подарков: маленький кот в позе стикера, белая обводка. */
const ICON: Record<string, () => HTMLCanvasElement> = {
  justBanana: () => kotBananFrame(F.U, 'U'),
  splat: () => kotBananFrame(F.STUN, 'D'),
  allGood: () => kotBananFrame(F.D, 'D'),
  aaa: () => wailFace(kotBananFrame(F.STARTLE, 'D')),
  happyTears: () => kotBananFrame(F.DANCE + 2, 'D'),
  freeze: () => {
    const h = kotBananFrame(F.FREEZE, 'D');
    const q = h.getContext('2d') as Ctx;
    q.globalCompositeOperation = 'source-atop';
    q.fillStyle = 'rgba(115,239,247,0.55)';
    q.fillRect(0, 0, h.width, h.height);
    return h;
  },
  meow: () => kotBananFrame(F.S, 'S'),
  asPlanned: () => extinguisherFrame(F.D),
  spray: () => extinguisherFrame(F.D, { hose: 'front', face: 'wide' }),
  fine: () => extinguisherFrame(F.D, { soot: true, face: 'blink' }),
  noDisturb: () => extinguisherFrame(F.D + 1),
  sfx: () => extinguisherFrame(F.DANCE + 3),
  takeOn: () => extinguisherFrame(F.WAVE + 1),
  intended: () => extinguisherFrame(F.WAVE, { face: 'happy', foam: null }),
  capyCalm: () => critterFrame('capybara', F.D + 1),
  capySit: () => critterFrame('capybara', F.WAVE),
  capyCut: () => critterFrame('capybara', F.STUN),
  capyFine: () => critterFrame('capybara', F.D + 1),
  capyWin: () => critterFrame('capybara', F.DANCE + 1),
  capyZen: () => critterFrame('capybara', F.FREEZE),
  capySee: () => critterFrame('capybara', F.S),
  gooseAaa: () => critterFrame('goose', F.STARTLE),
  gooseWho: () => critterFrame('goose', F.FREEZE),
  gooseCut: () => critterFrame('goose', F.STUN),
  gooseRematch: () => critterFrame('goose', F.D + 3),
  gooseMine: () => critterFrame('goose', F.S + 3),
  gooseCalm: () => critterFrame('goose', F.D),
  gooseGotcha: () => critterFrame('goose', F.WAVE + 1),
  beaverSit: () => critterFrame('beaver', F.DANCE + 1),
  beaverFive: () => critterFrame('beaver', F.WAVE + 1),
  beaverOops: () => critterFrame('beaver', F.STUN),
  beaverRetake: () => critterFrame('beaver', F.WAVE),
  beaverDance: () => critterFrame('beaver', F.DANCE),
  beaverPlan: () => critterFrame('beaver', F.D),
  beaverFound: () => critterFrame('beaver', F.S),
};
const icons = new Map<string, HTMLCanvasElement>();
function icon(id: StickerId): HTMLCanvasElement {
  let o = icons.get(id);
  if (!o) {
    const c = (ICON[id] ?? ICON.allGood)();
    const w = canvas(c.width + 2, c.height + 2);
    outlineOf(c.getContext('2d') as Ctx, c.width, c.height, w.g, 0, 0, PAL.white);
    w.g.drawImage(c, 1, 1);
    icons.set(id, (o = w.c));
  }
  return o;
}

export interface CardState {
  lang: Lang;
  item: ShopItemId;
  /** Выданные стикеры (ярко), остальные — под замком. */
  issued: Set<string>;
  /** Надетый скин: эффект на витрине — на нём (эффект надевается и на своего персонажа). */
  skin?: SkinId | null;
}

/** Нарисовать кадр карточки на `ms` от начала. `g` уже в масштабе (setTransform(k…)). */
export function drawCard(g: Ctx, ms: number, st: CardState): void {
  const t = DICTS[st.lang].shop;
  const R = (x: number, y: number, w: number, h: number, c: string) => {
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
  };
  g.imageSmoothingEnabled = false;
  R(0, 0, CARD_W, CARD_H, PAL.night);
  const SY = 0;
  const SH = 146;
  const FLOOR = SY + SH - 8;
  const k = Math.floor(ms / 100);
  if (st.item === 'extinguisher') exScene(g, ms, SY, SH, FLOOR);
  else if (isCritter(st.item)) critterScene(g, st.item, ms, SY, SH, FLOOR);
  else rainScene(g, k, R, SY, SH, FLOOR, st.item === 'snowman');
  // ярлык «НОВОЕ» — у новых наборов (каталог: isNew)
  if (shopItem(st.item)?.isNew) {
    const tw = text(g, t.isNew, 0, -100, PAL.white, FONT, { outline: null });
    R(CARD_W - tw - 12, SY + 6, tw + 6, 12, PAL.magenta);
    text(g, t.isNew, CARD_W - 9 - tw / 2, SY + 8, PAL.white, FONT, { outline: null });
  }
  if (isEffect(st.item)) return fxCard(g, k, st.item, t, R, SY + SH, st.skin ?? null);
  if (st.item === 'snowman') snowmanScene(g, ms, FLOOR);
  else if (st.item === 'kotBanan') catScene(g, ms, k, FLOOR);
  R(0, SY + SH, CARD_W, 1, PAL.yellow);
  giftRow(g, st, t, R);
}

type Rect = (x: number, y: number, w: number, h: number, c: string) => void;

/** Сцена Кот-банана и эффектов: дождь, прожектор, лужа; у Снеговика вместо дождя — медленный снег. */
function rainScene(g: Ctx, k: number, R: Rect, SY: number, SH: number, FLOOR: number, snowy = false): void {
  R(0, SY, CARD_W, SH, PAL.navy);
  dither(g, 0, SY + 40, CARD_W, 40, PAL.night);
  R(0, SY + 80, CARD_W, SH - 80, PAL.night);
  for (let i = 0; i < 70; i++) {
    const x = (i * 37 + (snowy ? Math.floor((k + i * 5) / 6) % 3 : 0)) % CARD_W;
    const y = SY + ((i * 53 + k * (snowy ? 1 + (i % 2) : 6)) % (SH - 20));
    if (snowy) R(x, y, i % 4 ? 1 : 2, i % 4 ? 1 : 2, i % 3 ? PAL.white : PAL.mist);
    else R(x, y, 1, 3, i % 3 ? PAL.blue : PAL.cyan);
  }
  g.fillStyle = 'rgba(254,231,97,0.10)';
  g.beginPath();
  g.moveTo(74, SY);
  g.lineTo(106, SY);
  g.lineTo(150, FLOOR + 4);
  g.lineTo(30, FLOOR + 4);
  g.fill();
  R(0, FLOOR, CARD_W, SY + SH - FLOOR, PAL.dusk);
  R(46, FLOOR - 2, 88, 6, PAL.navy);
  R(56, FLOOR - 1, 68, 4, PAL.blue);
  R(66, FLOOR, 18, 1, PAL.cyan);
}

// Огнетушка: стоит → моргает → машет шлангом → мотает шлангом, как слонёнок хоботом (и трубит пеной) → «танцует»
type ExPose = { f: number; ms: number; o?: ExOpts };
const TRUNK = (hose: Hose, ms: number, foam: number | null = null): ExPose => ({ f: F.D, ms, o: { hose, face: 'happy', foam } });
const EX_SEQ: ExPose[] = [
  { f: F.D, ms: 900 },
  { f: F.D + 1, ms: 150 },
  { f: F.D, ms: 500 },
  ...[0, 1, 0, 1].map((i) => ({ f: F.WAVE + i, ms: 220 })),
  { f: F.D, ms: 300 },
  TRUNK('out', 140),
  TRUNK('curl', 140),
  // крутит шлангом по часовой, как слонёнок хоботом: два круга, потом трубит пеной
  ...Array.from({ length: SPIN_N * 2 }, (_, i): ExPose => ({ f: F.D, ms: 70, o: { face: 'happy', foam: null, spin: i % SPIN_N } })),
  ...[0, 1, 2, 3].map((i) => TRUNK('upR', 110, i)),
  TRUNK('curl', 140),
  TRUNK('out', 140),
  { f: F.D, ms: 400 },
  ...[0, 1, 2].flatMap(() => [0, 1, 2, 3].map((i) => ({ f: F.DANCE + i, ms: 160 }))),
  { f: F.D, ms: 300 },
];
const EX_MS = EX_SEQ.reduce((a, p) => a + p.ms, 0);

// Язык пламени крупным пикселем (клетка = пиксель костюма): r — край, o — середина, y — сердцевина; два кадра — дрожит
const FIRE: Record<'big' | 'small', [string[], string[]]> = {
  big: [
    ['..r....', '..rr..r', '.rorr.r', '.roorrr', 'rrooyor', 'royyyor', 'royyyyr', 'oyyyyyo'],
    ['....r..', 'r..rr..', 'r.rror.', 'rrroor.', 'royoorr', 'royyyor', 'ryyyyor', 'oyyyyyo'],
  ],
  small: [
    ['.r...', '.rr.r', 'rorrr', 'royor', 'oyyyo'],
    ['...r.', 'r.rr.', 'rrror', 'royor', 'oyyyo'],
  ],
};
const FIRE_COL: Record<string, string> = { r: PAL.red, o: PAL.orange, y: PAL.yellow };

/** Витрина Огнетушки: тёмный павильон, горят фанерные декорации, прожектор, на полу — пена.
 *  Всё, кроме костюма, — в его же крупном пикселе (×4), чтобы фон не был мельче героя. */
function exScene(g: Ctx, ms: number, SY: number, SH: number, FLOOR: number): void {
  const k = Math.floor(ms / 100);
  const P = 4;
  // сетка фона совпадает с сеткой костюма: он стоит с x = 54 → сдвиг 2
  const OX = -2;
  const W = Math.ceil((CARD_W - OX) / P);
  const H = Math.ceil(SH / P);
  const fl = Math.round((FLOOR - SY) / P);
  const { c, g: b } = canvas(W, H);
  const R = (x: number, y: number, w: number, h: number, col: string) => {
    b.fillStyle = col;
    b.fillRect(x, y, w, h);
  };
  R(0, 0, W, H, PAL.night);
  dither(b, 0, 0, W, 4, PAL.ink);
  // дым под потолком: комки по 2–3 клетки, плывут медленно
  const SMOKE: [number, number][] = [[0, 0], [1, 0], [2, 0], [-1, 1], [0, 1], [1, 1], [2, 1], [3, 1], [0, 2], [1, 2], [2, 2]];
  for (let i = 0; i < 5; i++) {
    const x = ((i * 11 + Math.floor(ms / 600)) % (W + 6)) - 3;
    const y = 2 + (i % 2) * 2;
    for (const [dx, dy] of SMOKE) R(x + dx, y + dy, 1, 1, dy === 0 && dx < 2 ? PAL.slate : PAL.dusk);
  }
  // фанерные декорации по бокам — горят
  for (const x of [1, W - 10]) {
    R(x, 13, 9, fl - 13, PAL.brick);
    R(x, 13, 9, 1, PAL.clay);
    for (let i = 2; i < 9; i += 3) R(x + i, 14, 1, fl - 14, PAL.umber);
  }
  const flames: [number, 'big' | 'small'][] = [[0, 'small'], [3, 'big'], [W - 11, 'big'], [W - 5, 'small']];
  flames.forEach(([x, kind], i) => {
    const spr = FIRE[kind][Math.floor(ms / 150 + i) % 2];
    spr.forEach((row, y) => [...row].forEach((ch, dx) => ch !== '.' && R(x + dx, fl - spr.length + y, 1, 1, FIRE_COL[ch])));
  });
  // искры: по клетке вверх от огня
  for (let i = 0; i < 6; i++) {
    const x = i % 2 ? W - 7 + (i % 3) : 4 + (i % 3);
    const y = fl - 9 - ((i * 5 + Math.floor(ms / 200)) % 14);
    R(x, y, 1, 1, i % 3 ? PAL.amber : PAL.yellow);
  }
  // прожектор: ступеньками по строкам
  b.fillStyle = 'rgba(254,231,97,0.10)';
  for (let y = 0; y <= fl; y++) {
    const hw = 4 + Math.floor((y * 9) / fl);
    b.fillRect(Math.round(W / 2) - hw, y, hw * 2, 1);
  }
  // пол и лужа пены у ног
  R(0, fl, W, H - fl, PAL.dusk);
  R(13, fl, 20, 1, PAL.steel);
  for (let x = 15; x < 31; x++) if (x % 3) R(x, fl - 1 + ((x + (k >> 2)) % 2), 1, 1, x % 4 ? PAL.white : PAL.mist);
  g.save();
  g.beginPath();
  g.rect(0, SY, CARD_W, SH);
  g.clip();
  g.drawImage(c, OX, SY, W * P, H * P);
  g.restore();
  // сама Огнетушка ×4
  let t = ms % EX_MS;
  let pose = EX_SEQ[0];
  for (const p of EX_SEQ) {
    if (t < p.ms) {
      pose = p;
      break;
    }
    t -= p.ms;
  }
  const h = extinguisherFrame(pose.f, pose.o);
  const hs = 4;
  const x0 = Math.round(CARD_W / 2 - (h.width * hs) / 2);
  const y0 = FLOOR + 2 - h.height * hs;
  holoOver(h.getContext('2d') as Ctx, k, { x: 0, y: 0, w: h.width, h: h.height, k: 1 }, 0.12);
  g.drawImage(h, x0, y0, h.width * hs, h.height * hs);
  holoSparks(g, k, { x: x0, y: y0, w: h.width * hs, h: h.height * hs, k: hs }, 2);
}

/** Кот-банан ×4 под дождём: ревёт, танцует, машет. */
function catScene(g: Ctx, ms: number, k: number, FLOOR: number): void {
  const { p, k: pk } = poseAt(ms);
  const hs = 4;
  const h = kotBananFrame(p.f, p.v, p.s ?? 0);
  if (p.cry !== undefined) wailFace(h);
  const x0 = Math.round(CARD_W / 2 - (KB_W * hs) / 2);
  const y0 = FLOOR + 2 - h.height * hs + (p.hop ?? 0) * hs;
  // премиальный скин — голограмма по силуэту и искры вокруг (кадр витрины — 100 мс)
  // на витрине кот крупный (×4) — радуга тише, чтобы не спорить с самим костюмом
  holoOver(h.getContext('2d') as Ctx, k, { x: 0, y: 0, w: h.width, h: h.height, k: 1 }, 0.16);
  g.drawImage(h, x0, y0, h.width * hs, h.height * hs);
  if (p.cry !== undefined) tearArcs(g, x0, y0, hs, pk, 6 + p.cry * 4);
  holoSparks(g, k, { x: x0, y: y0, w: h.width * hs, h: h.height * hs, k: hs }, 2);
}

/** Снеговик ×4 под снегом: стоит, танцует, машет (не ревёт — на ходу подпрыгивает). */
function snowmanScene(g: Ctx, ms: number, FLOOR: number): void {
  const { p } = poseAt(ms);
  const hs = 4;
  const h = snowmanFrame(p.f, p.v, p.s ?? 0);
  const x0 = Math.round(CARD_W / 2 - (h.width * hs) / 2);
  const y0 = FLOOR + 2 - h.height * hs + (p.hop ?? 0) * hs;
  g.drawImage(h, x0, y0, h.width * hs, h.height * hs);
}

/** Имя набора, подпись и ряд из 7 стикеров в подарок. */
function giftRow(g: Ctx, st: CardState, t: (typeof DICTS)['ru']['shop'], R: Rect): void {
  // имя, подпись, подарок
  text(g, t.items[st.item].name, 90, 152, PAL.yellow, FONT, { size: 2 });
  text(g, t.items[st.item].tagline, 90, 172, PAL.white, FONT);
  // награда премьеры: стикеров в наборе нет — вместо ряда подарков две строки «за что»
  if (earnOnly(st.item)) {
    text(g, t.earnGift, 90, 196, PAL.yellow, FONT);
    text(g, t.earnHow, 90, 212, PAL.mist, FONT);
    return;
  }
  text(g, t.gift, 90, 187, PAL.yellow, FONT);
  const list = STICKER_LIST.filter((s) => s.set === st.item);
  const TW = 20;
  const TH = 32;
  const TY = 199;
  const TX = Math.round((CARD_W - (TW * list.length + list.length - 1)) / 2);
  list.forEach((s, i) => {
    const x = TX + i * (TW + 1);
    const open = st.issued.has(s.id);
    R(x, TY, TW, TH, open ? PAL.dusk : PAL.navy);
    const c = icon(s.id);
    g.drawImage(c, x + Math.round((TW - c.width) / 2), TY + TH - c.height + 1);
    if (!open) {
      g.fillStyle = 'rgba(24,20,37,0.42)';
      g.fillRect(x, TY, TW, TH);
      // замочек
      const lx = x + TW - 7;
      const ly = TY + 2;
      R(lx + 1, ly, 3, 1, PAL.mist);
      R(lx, ly + 1, 1, 2, PAL.mist);
      R(lx + 4, ly + 1, 1, 2, PAL.mist);
      R(lx - 1, ly + 3, 7, 4, PAL.mist);
      R(lx + 2, ly + 4, 1, 2, PAL.ink);
    }
  });
  text(g, t.giftHow, 90, 236, PAL.mist, FONT);
}

/** Актёр (или надетый скин) в эффекте: кадр `frame`, эффект на шаге `k` (тот же, что в стикере: пиксель спрайта — 1). */
function fxActor(fx: EffectId, frame: number, k: number, skin: SkinId | null = null): HTMLCanvasElement {
  const a = skin ? skinFigure(skin, frame) : actorFrame(frame);
  const o = canvas(a.width, a.height);
  o.g.drawImage(a, 0, 0);
  fxOver(o.g, fx, k, { x: 0, y: 0, w: a.width, h: a.height, k: 1 });
  return o.c;
}

/** Карточка эффекта: свой персонаж (актёр или надетый скин) ×4 в эффекте машет и танцует, под ним — ещё три позы. */
function fxCard(g: Ctx, k: number, fx: EffectId, t: (typeof DICTS)['ru']['shop'], R: Rect, top: number, skin: SkinId | null): void {
  const cat = skin === 'kotBanan';
  // у кота руки спрятаны в банане — он не машет, а танцует
  const seq = cat ? [F.D, F.D, F.DANCE, F.DANCE + 1, F.DANCE + 2, F.DANCE + 3] : [F.D, F.D, F.WAVE, F.WAVE + 1, F.WAVE + 2, F.WAVE + 1, F.D, F.DANCE, F.DANCE + 1, F.DANCE + 2, F.DANCE + 3];
  const fr = seq[Math.floor(k / 3) % seq.length];
  const h = fxActor(fx, fr, k, skin);
  const hs = 4;
  const x0 = Math.round(CARD_W / 2 - (h.width * hs) / 2);
  const y0 = top - 10 - h.height * hs;
  g.drawImage(h, x0, y0, h.width * hs, h.height * hs);
  R(0, top, CARD_W, 1, PAL.yellow);
  text(g, t.items[fx].name, 90, 152, PAL.yellow, FONT, { size: 2 });
  text(g, t.items[fx].tagline, 90, 172, PAL.white, FONT);
  text(g, t.fxGift, 90, 187, PAL.yellow, FONT);
  // ещё три позы в эффекте маленькими, ×2 — эффект накидывается на любой стикер
  const poses = [cat ? F.DANCE + 1 : F.WAVE + 1, F.STARTLE, F.JUMP];
  poses.forEach((f, i) => {
    const c = fxActor(fx, f, k + i * 3, skin);
    const cx = 36 + i * 54;
    g.drawImage(c, cx - c.width, 236 - c.height * 2, c.width * 2, c.height * 2);
  });
}

/** Старая цена зачёркнутой строкой для кнопки: «275». */
export function oldPrice(item: ShopItemId): string {
  const w = wasOf(shopItem(item), Date.now());
  return w ? String(w) : '';
}

/** Подпись кнопки покупки: «Купить 199». */
export function buyLabel(lang: Lang, item: ShopItemId): string {
  const it = shopItem(item);
  return fmt(DICTS[lang].shop.buy, { n: it ? priceOf(it, Date.now()) : 0 });
}

/**
 * Звезда Telegram (валюта Stars) в пикселях игры: пятиконечная, золотой ободок, светлая серединка.
 * Рисуется по многоугольнику звезды в 15×15 (с контуром — 17×17), цвета — только из палитры.
 */
export function starsIcon(): HTMLCanvasElement {
  const N = 15;
  const { c, g } = canvas(N, N);
  const pts = (scale: number) =>
    Array.from({ length: 10 }, (_, i) => {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = (i % 2 ? 0.58 : 1) * scale;
      return [7.5 + Math.cos(a) * r, 8.4 + Math.sin(a) * r] as const;
    });
  const inside = (p: readonly (readonly [number, number])[], x: number, y: number) => {
    let s = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [xi, yi] = p[i];
      const [xj, yj] = p[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) s = !s;
    }
    return s;
  };
  const outer = pts(7.6);
  const mid = pts(5.2);
  const core = pts(2.4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      if (!inside(outer, px, py)) continue;
      g.fillStyle = inside(core, px, py) ? PAL.white : inside(mid, px, py) ? PAL.yellow : py > 9 ? PAL.orange : PAL.amber;
      g.fillRect(x, y, 1, 1);
    }
  }
  // тёмный контур — чтобы звезда читалась и на оранжевой кнопке
  const o = canvas(N + 2, N + 2);
  outlineOf(g, N, N, o.g, 0, 0, PAL.ink);
  o.g.drawImage(c, 1, 1);
  return o.c;
}

/** Значок набора в списке гардероба: маленький персонаж набора (×1, с контуром). */
export function itemIcon(item: ShopItemId): HTMLCanvasElement {
  const ICONS: Record<ShopItemId, () => HTMLCanvasElement> = { kotBanan: () => kotBananFrame(F.D, 'D'), extinguisher: () => extinguisherFrame(F.D), snowman: () => snowmanFrame(F.D, 'D'), capybara: () => critterFrame('capybara', F.D), goose: () => critterFrame('goose', F.D), beaver: () => critterFrame('beaver', F.D), ...(Object.fromEntries(EFFECTS.map((fx) => [fx, () => fxActor(fx, F.D, 6)])) as Record<EffectId, () => HTMLCanvasElement>) };
  return ICONS[item]();
}
