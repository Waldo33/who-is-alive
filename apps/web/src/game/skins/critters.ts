import { PAL } from '@kto/assets';
import type { Face, View } from '../themes/types';
import { frameSpec } from '../sprites';
import { canvas, outlineOf } from '../pixels';

/**
 * Скины-«темпераменты» гардероба: Капибара (флегматик), Гусь (холерик), Бобр (сангвиник) — к Кот-банану
 * (меланхолик). В отличие от Кот-банана это не человечек под слоем, а своя фигурка 16×28 (с контуром 18×30 —
 * тот же кадр и та же точка ног, что у Кот-банана), нарисованная по пикселям; позы общих кадров `F.*`
 * (вид, руки, ноги, лицо, сдвиг танца) накладываются правками поверх. Без DOM: холсты — из pixels.ts.
 */
export type CritterId = 'capybara' | 'goose' | 'beaver';
export const CRITTERS: readonly CritterId[] = ['capybara', 'goose', 'beaver'];
export const isCritter = (x: unknown): x is CritterId => CRITTERS.includes(x as CritterId);

export const CR_W = 18;
export const CR_H = 30;
const W = 16;
const H = 28;
/** Рисунок 16×24 стоит внизу кадра 16×28. */
const OY = 4;

/** Правка: [x, y, буква] в координатах рисунка 16×24 (y — от верха рисунка). */
type Px = [number, number, string];

interface Arm {
  /** Лапа опущена (рисуется в обычных кадрах). */
  down: Px[];
  /** Лапа вверх («замри», танец, «вверх»). */
  up: Px[];
  /** Машет: лапа в сторону и повыше (waveA) / высоко (waveB). */
  waveA: Px[];
  waveB: Px[];
  /** Чем закрасить опущенную лапу, когда она поднята (по точкам `down`). */
  restore: Px[];
}

interface CritterDef {
  map: Record<string, string>;
  /** Виды спереди, спиной, сбоку (нос в +x): 16 столбцов, до 24 строк (короче — добивается сверху). */
  D: string[];
  U: string[];
  S: string[];
  /** Левая (для смотрящего) лапа спереди; правая — зеркально. */
  arm: Arm;
  /** Лицо спереди: обычное и остальные выражения — правки левого глаза (правый — зеркально). */
  face: Record<Face, Px[]>;
  /** Вид сбоку: лапа опущена, стойка, удар; глаз при моргании. */
  side: { down: Px[]; guard: Px[]; jab: Px[]; blink: Px[] };
  /** Строка ступней (в рисунке 24 строки) и ступни сбоку: задняя и передняя — диапазоны столбцов. */
  footRow: number;
  sideFeet: { back: [number, number]; front: [number, number] };
}

const mirror = (p: Px[]): Px[] => p.map(([x, y, c]) => [W - 1 - x, y, c]);
const both = (p: Px[]): Px[] => [...p, ...mirror(p)];
const sym = (halves: string[]): string[] => halves.map((h) => h + [...h].reverse().join(''));

// ───────────────── Капибара ─────────────────
const CAPY_D = sym([
  '.......o',
  '......oo',
  '......RR',
  '..uubbff',
  '..ubffff',
  '..bfffff',
  '..bfffff',
  '..bfffff',
  '..bfffff',
  '..bfffff',
  '..bfuuuu',
  '..bfuiuu',
  '..bbuuuu',
  '...bfttt',
  '...bbtti',
  '....bbbb',
  '..bbffff',
  '.bffffff',
  '.bfffttt',
  '.bfffttt',
  '.bfffttt',
  '..bfffff',
  '..bbffff',
  '..uuu...',
]);
CAPY_D[0] = '.......oogg.....';
CAPY_D[1] = '......oaoo......';
const capybara: CritterDef = {
  map: { f: PAL.fawn, b: PAL.brick, u: PAL.umber, t: PAL.tan, o: PAL.orange, a: PAL.amber, R: PAL.rust, g: PAL.green, i: PAL.ink, w: PAL.white, d: PAL.cyan },
  D: CAPY_D,
  // спиной: та же голова без морды, спина без светлого пуза
  U: CAPY_D.map((r, y) => (y >= 5 && y < 23 ? r.replace(/[itu]/g, 'f') : r)),
  S: [
    '......oo........',
    '.....oaoog......',
    '.....RRRR.......',
    '..uu.bffffb.....',
    '.ubbbfffffffbb..',
    '..bffffffffffffb',
    '..bfffffffffffff',
    '..bffffffffffffu',
    '..bffffffffffffb',
    '..bffffffffffffb',
    '..bbffffffffffub',
    '...bbffffffttii.',
    '....bfffffbbbb..',
    '...bffffffffb...',
    '..bfffffffffb...',
    '..bffffffftb....',
    '..bffffffftb....',
    '..bffffffftb....',
    '..bbffffffbb....',
    '...bbffffbb.....',
    '...uuu..uuu.....',
  ],
  arm: {
    down: [[4, 18, 'b'], [4, 19, 'b']],
    restore: [[4, 18, 'f'], [4, 19, 'f']],
    up: [[1, 16, 'f'], [0, 15, 'f'], [0, 14, 'f'], [0, 13, 'b'], [1, 15, 'b']],
    waveA: [[0, 17, 'f'], [0, 16, 'f'], [0, 15, 'b']],
    waveB: [[1, 16, 'f'], [0, 15, 'f'], [0, 14, 'f'], [0, 13, 'f'], [0, 12, 'b'], [1, 15, 'b']],
  },
  face: {
    normal: [[4, 5, 'b'], [5, 5, 'b'], [4, 6, 'i'], [5, 6, 'i']],
    blink: [[4, 6, 'b'], [5, 6, 'b']],
    wide: [[4, 5, 'w'], [5, 5, 'w'], [4, 6, 'w'], [5, 6, 'i'], [4, 4, 'b'], [5, 4, 'b']],
    dizzy: [[4, 5, 'i'], [5, 6, 'i'], [4, 6, 'b'], [5, 5, 'b']],
    happy: [[4, 6, 'i'], [5, 5, 'i'], [4, 5, 'f'], [5, 6, 'f']],
  },
  side: {
    down: [[5, 6, 'b'], [6, 6, 'b'], [5, 7, 'i'], [6, 7, 'i'], [9, 16, 'b'], [9, 17, 'b']],
    blink: [[5, 7, 'b'], [6, 7, 'b']],
    guard: [[10, 15, 'f'], [11, 14, 'f'], [11, 13, 'b']],
    jab: [[11, 15, 'f'], [12, 15, 'f'], [13, 15, 'f'], [14, 15, 'b'], [14, 14, 'b']],
  },
  footRow: 23,
  sideFeet: { back: [3, 5], front: [8, 10] },
};

// ───────────────── Гусь ─────────────────
const GOOSE_D = sym([
  '........',
  '......ww',
  '.....www',
  '....wwww',
  '....wwww',
  '....wwww',
  '....oooo',
  '.....NNN',
  '......ww',
  '......ww',
  '......mw',
  '......mw',
  '.....mww',
  '....mmww',
  '...mmwww',
  '..mmmwww',
  '.mmlmwww',
  '.mmmmwww',
  '..mmmwww',
  '...mmmww',
  '....mmmm',
  '.....o..',
  '.....o..',
  '....oo..',
]);
const goose: CritterDef = {
  map: { w: PAL.white, m: PAL.mist, l: PAL.slate, o: PAL.orange, N: PAL.clay, i: PAL.ink, r: PAL.red, d: PAL.cyan },
  D: GOOSE_D,
  U: GOOSE_D.map((r, y) => (y < 9 ? r.replace(/[oN]/g, (c, x: number) => (x >= 6 && x <= 9 && y === 6 ? 'w' : '.')).replace(/i/g, 'w') : r)),
  S: [
    '................',
    '........www.....',
    '.......wwwww....',
    '.......wwwww....',
    '.......wwwwwoo..',
    '.......wwwwoooo.',
    '........wwwNNN..',
    '.........ww.....',
    '.........ww.....',
    '........mww.....',
    '........ww......',
    '........ww......',
    '.l.....mwww.....',
    'lmm...mwwwww....',
    'lmmmmmwwwwwww...',
    '.mmmmmmmwwwwww..',
    '..mmlmmmmwwwww..',
    '...mmmmmmmwww...',
    '....mmmmmmmm....',
    '.......o..o.....',
    '.......o..o.....',
    '......oo.oo.....',
  ],
  arm: {
    down: [],
    restore: [],
    // крыло вверх-вбок от плеча
    up: [[3, 13, 'w'], [2, 12, 'w'], [3, 12, 'w'], [1, 11, 'm'], [2, 11, 'w'], [3, 11, 'w'], [4, 12, 'w'], [1, 10, 'm'], [2, 10, 'w'], [0, 9, 'm'], [1, 9, 'm'], [0, 8, 'm']],
    waveA: [[0, 15, 'm'], [0, 14, 'm'], [1, 14, 'w'], [0, 13, 'm']],
    waveB: [[3, 13, 'w'], [2, 12, 'w'], [3, 12, 'w'], [1, 11, 'm'], [2, 11, 'w'], [1, 10, 'm'], [0, 9, 'm'], [0, 8, 'm'], [0, 7, 'm']],
  },
  face: {
    // злые брови домиком внутрь
    normal: [[4, 3, 'i'], [5, 4, 'i'], [6, 4, 'i'], [6, 5, 'i']],
    blink: [[4, 3, 'i'], [5, 4, 'i'], [6, 4, 'i'], [5, 5, 'i'], [6, 5, 'i']],
    wide: [[5, 2, 'i'], [6, 2, 'i'], [5, 4, 'i'], [6, 4, 'i'], [5, 5, 'i'], [6, 5, 'i']],
    dizzy: [[5, 4, 'i'], [6, 5, 'i']],
    happy: [[5, 5, 'i'], [6, 4, 'i']],
  },
  side: {
    down: [[9, 2, 'i'], [10, 3, 'i'], [10, 4, 'i']],
    blink: [[10, 4, 'i'], [9, 4, 'i']],
    guard: [[10, 13, 'w'], [11, 12, 'w'], [12, 11, 'm']],
    jab: [[11, 13, 'w'], [12, 13, 'w'], [13, 12, 'w'], [14, 12, 'm'], [14, 11, 'm']],
  },
  footRow: 23,
  sideFeet: { back: [6, 7], front: [9, 10] },
};

// ───────────────── Бобр ─────────────────
const BEAVER_D = sym([
  '........',
  '........',
  '..uu....',
  '..uubbbb',
  '..ubbbbb',
  '.ubbbbbb',
  '.ubbbbbb',
  '.ubbbbbb',
  '.ubbbbbb',
  '.ubbbbtt',
  '.ubbtttt',
  '.ubbttti',
  '..ubtttt',
  '..ubbttw',
  '...ubbbw',
  '...ubbbm',
  '..ubbbbb',
  '.ubbbttt',
  '.ubbtttt',
  '.ubbtttt',
  '.ubbtttt',
  '..ubbttt',
  '..uubbbb',
  '...uuu..',
]);
const beaver: CritterDef = {
  map: { b: PAL.brick, u: PAL.umber, t: PAL.tan, i: PAL.ink, w: PAL.white, m: PAL.mist, p: PAL.plum, q: PAL.dusk, d: PAL.cyan },
  D: BEAVER_D,
  // спиной: без морды, на спине — хвост-лопата
  U: BEAVER_D.map((r, y) => (y >= 5 ? r.replace(/[tiwm]/g, 'b') : r)).map((r, y) =>
    y >= 17 && y <= 22 ? r.slice(0, 5) + [...'qpqpqp'].map((c, i) => ((i + y) % 2 ? c : c === 'q' ? 'p' : 'q')).join('') + r.slice(11) : r,
  ),
  S: [
    '................',
    '................',
    '................',
    '...uu...........',
    '..ubbbbbb.......',
    '.ubbbbbbbbb.....',
    '.ubbbbbbbbbb....',
    '.ubbbbbbbbbbb...',
    '.ubbbbbbbbtttt..',
    '.ubbbbbbbtttttii',
    '..ubbbbbbttttti.',
    '..ubbbbbbbtttt..',
    '...ubbbbbbbww...',
    '...ubbbbbb.ww...',
    '...ubbbbbbb.....',
    '..ubbbbbbtt.....',
    'qpubbbbbtttt....',
    'pqubbbbbtttt....',
    'qpubbbbbtttt....',
    'pqqubbbbbttt....',
    '.qpqubbbbbb.....',
    '...uuu..uuu.....',
  ],
  arm: {
    down: [[2, 17, 'u'], [3, 17, 'u']],
    restore: [[2, 17, 'b'], [3, 17, 'b']],
    up: [[1, 16, 'b'], [0, 15, 'b'], [0, 14, 'b'], [0, 13, 't'], [1, 13, 't']],
    waveA: [[0, 17, 'b'], [0, 16, 'b'], [0, 15, 't']],
    waveB: [[1, 16, 'b'], [0, 15, 'b'], [0, 14, 'b'], [0, 13, 'b'], [0, 12, 't'], [1, 12, 't']],
  },
  face: {
    normal: [[4, 7, 'i'], [5, 7, 'w'], [4, 8, 'i'], [5, 8, 'i']],
    blink: [[4, 8, 'i'], [5, 8, 'i']],
    wide: [[4, 6, 'i'], [5, 6, 'i'], [4, 7, 'w'], [5, 7, 'w'], [4, 8, 'w'], [5, 8, 'i']],
    dizzy: [[4, 7, 'i'], [5, 8, 'i']],
    happy: [[4, 8, 'i'], [5, 7, 'i'], [6, 8, 'i']],
  },
  side: {
    down: [[8, 6, 'w'], [9, 6, 'i'], [8, 7, 'i'], [9, 7, 'i'], [8, 16, 'u'], [8, 17, 'u']],
    blink: [[8, 7, 'i'], [9, 7, 'i'], [8, 6, 'b'], [9, 6, 'b']],
    guard: [[10, 15, 'b'], [11, 14, 'b'], [11, 13, 't']],
    jab: [[11, 15, 'b'], [12, 15, 'b'], [13, 15, 'b'], [14, 15, 't'], [14, 14, 't']],
  },
  footRow: 23,
  sideFeet: { back: [3, 5], front: [8, 10] },
};

const DEFS: Record<CritterId, CritterDef> = { capybara, goose, beaver };

const pad = (rows: string[]): string[][] => {
  const m = rows.map((r) => [...r.padEnd(W, '.')]);
  while (m.length < 24) m.unshift([...'.'.repeat(W)]);
  return m;
};

/** Матрица рисунка 16×24 для кадра `frame` (без сдвига танца). */
function matrix(def: CritterDef, frame: number): { m: string[][]; view: View; shift: number } {
  const spec = frameSpec(frame);
  const { view, arms, legs, face } = spec;
  const m = pad(def[view]);
  // правки — в координатах рисунка вида как он записан (короткий добит сверху)
  const dy = 24 - def[view].length;
  const set = (p: Px[]) =>
    p.forEach(([x, y, c]) => {
      if (x >= 0 && x < W && y + dy >= 0 && y + dy < 24) m[y + dy][x] = c;
    });
  if (view === 'D') {
    set(both(def.face.normal));
    if (face !== 'normal') set(both(def.face[face]));
    const leftUp = arms === 'up' || arms === 'leftUp';
    const rightUp = arms === 'up' || arms === 'rightUp' || arms === 'waveA' || arms === 'waveB';
    set(leftUp ? [...def.arm.restore, ...def.arm.up] : def.arm.down);
    const right = !rightUp ? def.arm.down : arms === 'waveA' ? def.arm.waveA : arms === 'waveB' ? def.arm.waveB : def.arm.up;
    set(mirror(rightUp ? [...def.arm.restore, ...right] : right));
    // испуг с потом: капли у макушки
    if (frame === 23) set([[14, 2, 'd'], [14, 3, 'd'], [13, 4, 'd']]);
  } else if (view === 'S') {
    set(def.side.down);
    if (face === 'blink') set(def.side.blink);
    if (arms === 'guard') set(def.side.guard);
    if (arms === 'jab') set(def.side.jab);
  } else if (view === 'U') {
    set(def.arm.down);
    set(mirror(def.arm.down));
  }
  // шаг: поднятая ступня «уходит» вверх на строку
  const y = def.footRow;
  if (legs !== 'idle') {
    if (view === 'S') {
      const [a, b] = legs === 'liftL' ? def.sideFeet.front : def.sideFeet.back;
      for (let x = a; x <= b; x++) m[y][x] = '.';
    } else {
      const left = legs === 'liftL';
      for (let x = 0; x < W; x++) if ((x < W / 2) === left && m[y][x] !== '.') m[y][x] = '.';
    }
  }
  return { m, view, shift: spec.shift };
}

/** Кадр скина-зверька для общего кадра `frame` (F.*): 18×30 с контуром `outline`. */
export function critterFrame(id: CritterId, frame: number, outline: string = PAL.ink): HTMLCanvasElement {
  const def = DEFS[id];
  const { m, shift } = matrix(def, frame);
  const { c, g } = canvas(W, H);
  for (let y = 0; y < m.length; y++) {
    for (let x = 0; x < W; x++) {
      const col = def.map[m[y][x]];
      if (!col) continue;
      g.fillStyle = col;
      g.fillRect(x + shift, y + OY, 1, 1);
    }
  }
  const o = canvas(CR_W, CR_H);
  outlineOf(g, W, H, o.g, 0, 0, outline);
  o.g.drawImage(c, 1, 1);
  return o.c;
}
