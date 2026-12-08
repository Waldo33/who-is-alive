import { PAL } from '@kto/assets';
import { BADGES } from '@kto/blitz-core';
import { BOLT, BOLT_PAL, FLAME, FLAME_PAL, drawMask, pieceSprite } from './art';
import { text } from './font';
import { canvas } from './gfx';
import type { Dict } from './locale';
import { ANGRY, CROWN, EBONY, FACE, FP, IVORY, K, TIARA, chibi, lean, piece, quarter } from './sticker-heroes';
import type { PieceType } from './pieces';

/**
 * Стикеры (Стикеры 2.0: герои-фигуры с лицами и фразы из жизни, `sticker-heroes.ts`) и значки статусов — рисует код. Стикер — 128×128 логических пикселей
 * (для Telegram — ×4 = 512, `pnpm --filter @kto/blitz-web art`), значок статуса — 50×50 (×2 = 100).
 * Белая «наклейка» вокруг рисунка — как у настоящих стикеров; подпись — крупным пиксельным шрифтом.
 */
export const STICKER = 128;
export const BADGE = 50;

const CHECK = ['.........oo', '........o#o', '.......o#o.', 'oo....o#o..', 'o#o..o#o...', '.o#oo#o....', '..o##o.....', '...oo......'];
const CHECK_PAL = { o: PAL.ink, '#': PAL.green };

/** Белая наклейка-контур вокруг всего непрозрачного на холсте (толщина 3). */
function outline(g: CanvasRenderingContext2D, w: number, h: number, t = 3): void {
  const d = g.getImageData(0, 0, w, h);
  const a = d.data;
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && a[(y * w + x) * 4 + 3] > 0;
  const out: [number, number][] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (on(x, y)) continue;
      let near = false;
      for (let oy = -t; oy <= t && !near; oy++) for (let ox = -t; ox <= t && !near; ox++) if (ox * ox + oy * oy <= t * t + 1 && on(x + ox, y + oy)) near = true;
      if (near) out.push([x, y]);
    }
  g.fillStyle = PAL.white;
  for (const [x, y] of out) g.fillRect(x, y, 1, 1);
}

/** Стикер для Telegram 512×512: рисунок целиком, крупнейший целый масштаб (×4, а если рисунок шире — ×3), по центру. */
export function stickerImage(id: string, d: Dict): HTMLCanvasElement {
  const { c: art, b } = stickerArt(id, d);
  const k = Math.max(1, Math.min(4, Math.floor(STICKER_PX / Math.max(b.w, b.h, 1))));
  const out = canvas(512, 512);
  out.g.imageSmoothingEnabled = false;
  out.g.drawImage(art, b.x, b.y, b.w, b.h, Math.round((512 - b.w * k) / 2), Math.round((512 - b.h * k) / 2), b.w * k, b.h * k);
  return out.c;
}

/** Рисунок стикера в Telegram — не больше 500 из 512 (поля по краям). */
const STICKER_PX = 500;

/** Нарисовать стикер `id` на холст 128×128 (превью в игре): рисунок по центру, не влез — уменьшен. */
export function drawSticker(g: CanvasRenderingContext2D, id: string, d: Dict): void {
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, STICKER, STICKER);
  const { c: art, b } = stickerArt(id, d);
  const k = Math.min(1, (STICKER - 2) / Math.max(b.w, b.h, 1));
  const w = Math.round(b.w * k);
  const h = Math.round(b.h * k);
  g.drawImage(art, b.x, b.y, b.w, b.h, Math.round((STICKER - w) / 2), Math.round((STICKER - h) / 2), w, h);
}

/**
 * Стикер в сетке игры (плитка size×size, 68–76): рисунок ровно вдвое меньше (герои нарисованы пикселями ×2 —
 * уменьшение без потерь), подпись — родным шрифтом ×1 под ним. Целиком уменьшенный стикер на телефоне
 * превращал крупную подпись в кашу.
 */
export function drawStickerTile(g: CanvasRenderingContext2D, id: string, d: Dict, size: number): void {
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, size, size);
  const lines = (d.sticker[id] ?? '').split('\n').filter(Boolean);
  const capY = size - lines.length * 10;
  const { c: art, b } = stickerArt(id, d, false);
  const w = Math.floor(b.w / 2);
  const h = Math.floor(b.h / 2);
  g.drawImage(art, b.x, b.y, w * 2, h * 2, Math.round((size - w) / 2), Math.max(0, capY + 1 - h), w, h);
  const red = id === 'blunder' || id === 'tilt' || id === 'resign';
  lines.forEach((l, i) => text(g, l, size / 2, capY + 1 + i * 10, { color: red ? PAL.coral : PAL.yellow, align: 'center' }));
}

/** Сцена стикера: рисунок в полосе 136×96 (ноги героев — на «полу» y=94), подпись под ней. */
const W = 136;
const ART_H = 96;
const FOOT = ART_H - 2;

/** Ножки в шаге с красными кедами (бег, прогулка) — 22×8 спрайта, сверху — под подставкой фигуры. */
const LEGS = [
  '.......oo....oo.......',
  '......ooo....ooo......',
  '.....ooo......ooo.....',
  '....ooo........ooo....',
  '...ooo..........ooo...',
  '.oooooo........oooooo.',
  'oRRRRRo........oRRRRRo',
  'oooooooo......oooooooo',
];
const GLASSES = ['ooooooooooooooooo', '.okkkwkooookkkwko', '.okkkkko..okkkko.', '..okkko....okko..'];
const FLAG = ['oooooooooooo...', 'owwwwwwwwwwwoo.', 'owwwwwwwwwwwwwo', 'owmwwwwwwwwwwwo', 'owwmmwwwwwwwwo.', 'owwwwwwwwwwwo..', 'owwwwwwwwwwwwo.', 'oooooooooooooo.'];
/** Клуб пара. */
const PUFF = ['..oooo..', '.ommmmo.', 'ommwmmmo', 'ommmmmmo', '.ooommo.', '....oo..'];
const SWEAT = ['.o.', 'oco', 'oco', '.o.'];
const BURST = ['.....o...o.....', '..o.oyo.oyo.o..', '.oyooyyoyyooyo.', '..oyyyaaayyyo..', 'oooyaapppaayooo', 'oyyyapppppayyyo', 'oooyaapppaayooo', '..oyyyaaayyyo..', '.oyooyyoyyooyo.', '..o.oyo.oyo.o..', '.....o...o.....'];
const HALO = ['...oooooooooo...', '..oyyyyyyyyyyo..', '.oyo........oyo.', '..oyyyyyyyyyyo..', '...oooooooooo...'];
const BUBBLE = ['.oooooooo.', 'owwwwwwwwo', 'owwwRRwwwo', 'owwwRRwwwo', 'owwwRRwwwo', 'owwwwwwwwo', 'owwwRRwwwo', '.oooooooo.', '..oo......', '.o........'];
/** Облачко мысли с многоточием и хвостиком из кружков к голове (внизу слева). */
const THOUGHT = [
  '....oooooooooooo..',
  '...owwwwwwwwwwwwo.',
  '..owwwwwwwwwwwwwwo',
  '..owwowwwowwwowwwo',
  '..owwwwwwwwwwwwwwo',
  '...owwwwwwwwwwwwo.',
  '....oooooooooooo..',
  '..................',
  '..ooo.............',
  '.owwwo............',
  '..ooo.............',
  '..................',
  'ooo...............',
  'owo...............',
  'ooo...............',
];
const FLOWER = ['.oRo.', 'oRyRo', '.oRo.', '..n..', '.nn..', '..nn.', '..n..'];
const HEART = ['.oo.oo.', 'oRRoRRo', 'oRwRRRo', '.oRRRo.', '..oRo..', '...o...'];
const BINDLE = ['..........oooo.', '.........oRwRRo', '........ouRRwRo', '.......ou.oRRo.', '......ou...oo..', '.....ou........', '....ou.........', '...ou..........', '..ou...........', '.ou............'];
const CONFETTI: [number, number, string][] = [[10, 10, 'R'], [24, 30, 'y'], [6, 52, 'c'], [30, 4, 'n'], [112, 8, 'y'], [124, 28, 'R'], [104, 44, 'c'], [128, 60, 'n'], [16, 74, 'a'], [120, 80, 'a'], [96, 2, 'r'], [40, 20, 'r']];
/** Галочка «сделано» — толстая, с контуром. */
const BIG_CHECK = [
  '...........ooo',
  '..........onno',
  '.........onnno',
  'ooo.....onnno.',
  'onno...onnno..',
  'onnno.onnno...',
  '.onnnonnno....',
  '..onnnnno.....',
  '...onnno......',
  '....ooo.......',
];
/** Молния «изи» — чистый зигзаг с бликом. */
const ZAP = [
  '......ooooo',
  '.....owyyyo',
  '....owyyyo.',
  '...owyyyo..',
  '..owyyyoooo',
  '.owyyyyyyyo',
  'oooooyyyyo.',
  '....oyyyo..',
  '...oyyyo...',
  '..oyyyo....',
  '..oyyo.....',
  '.oyyo......',
  '.oyo.......',
  '.oo........',
];
/** Огонь серии — языки пламени с жёлтой сердцевиной. */
const FIRE = [
  '.....o.......',
  '....oRo......',
  '....oRRo..o..',
  '...oRRRo.oRo.',
  '...oRRRRooRo.',
  '..oRRpRRRRRo.',
  '..oRRppRRRRRo',
  '.oRRpppRRpRRo',
  '.oRRppyppppRo',
  'oRRppyyyppRRo',
  'oRpppyyyypppo',
  'oRppyyyyyyppo',
  'oRppyyyyyyppo',
  '.oRppyyyyppo.',
  '..oRppppppo..',
  '...oooooooo..',
];
/** Будильник с колокольчиками. */
const ALARM = [
  '.ooo.......ooo.',
  'oaaao.....oaaao',
  'oaao.ooooo.oaao',
  '.oo.oaaaaao.oo.',
  '...oawwwwwao...',
  '..oawwwowwwao..',
  '..oawwwowwwao..',
  '..oawwwoooowao.',
  '..oawwwwwwwao..',
  '...oawwwwwao...',
  '....oaaaaao....',
  '...oo.ooo.oo...',
  '..oo.......oo..',
];
/** Голубь в профиль: грудь колесом, переливы на шее. */
const DOVE = [
  '.....ooo........',
  '....oggko.......',
  '...ooggggo......',
  '..opoggggo......',
  '...oonnggo......',
  '....onnnggoo....',
  '....ogggggggoo..',
  '...ogmmgggggggoo',
  '...ommmmggggggSo',
  '...ommmmmgggoooo',
  '....ommmmggo....',
  '.....ooooooo....',
  '.......o..o.....',
  '......oa.oa.....',
];

/** Положить холст так, чтобы его низ стоял на `y`, а центр — на `x`. */
function stand(a: CanvasRenderingContext2D, c: HTMLCanvasElement, x: number, y = FOOT): { x: number; y: number } {
  const p = { x: Math.round(x - c.width / 2), y: y - c.height };
  a.drawImage(c, p.x, p.y);
  return p;
}

/** Рисунок стикера с белой наклейкой на холсте с запасом + рамка непрозрачного. */
function stickerArt(id: string, d: Dict, withCaption = true): { c: HTMLCanvasElement; b: { x: number; y: number; w: number; h: number } } {
  const art = canvas(W + 2 * PAD, ART_H + 48 + 2 * PAD);
  const a = art.g;
  a.imageSmoothingEnabled = false;
  a.translate(PAD, PAD);
  const cx = W / 2;
  // крупные знаки (??, !?) — ×3 в Telegram; в плитке игры рисунок уменьшается вдвое, там — ×2, чтобы вышел ровный шрифт ×1
  const big = withCaption ? 3 : 2;
  switch (id) {
    case 'blunder': {
      // пешка в ужасе, а ферзь, раскинув руки-линии, падает с доски
      const q = chibi(IVORY, FACE.shock, TIARA);
      const qp = { x: W - q.width + 6, y: 14 };
      a.fillStyle = PAL.mist;
      for (const [dx, h] of [[16, 12], [28, 18], [40, 10]]) a.fillRect(qp.x + dx, qp.y - h - 2, 3, h);
      a.drawImage(q, qp.x, qp.y);
      text(a, '??', 2, 2, { color: PAL.red, scale: big });
      const p = chibi(IVORY, FACE.shock);
      drawMask(p.getContext('2d')!, SWEAT, (1 + 1) * K, (1 + 3) * K, FP, K);
      stand(a, p, 30);
      break;
    }
    case 'think': {
      // король задумался: бровь вверх, облачко с многоточием
      const k = chibi(IVORY, FACE.think, CROWN);
      const p = stand(a, k, 40);
      drawMask(a, THOUGHT, p.x + k.width - 6, 0, FP, 3);
      break;
    }
    case 'walk': {
      // король бодро уходит гулять с узелком на палке
      const k = chibi(IVORY, FACE.happy, CROWN);
      const legs = canvas(LEGS[0].length * K, LEGS.length * K);
      drawMask(legs.g, LEGS, 0, 0, FP, K);
      const at = stand(a, legs.c, cx - 8);
      const kp = stand(a, k, cx - 8, at.y + 2 * K);
      drawMask(a, BINDLE, kp.x + k.width - 8, kp.y + 2, FP, 3);
      break;
    }
    case 'mate': {
      // король лежит без сил, корона откатилась
      const k = quarter(chibi(IVORY, FACE.dead), -1);
      stand(a, k, cx - 6);
      drawMask(a, CROWN.mask, W - 44, FOOT - 16, FP, 2);
      text(a, 'Z', 18, 4, { color: PAL.mist, scale: 2 });
      text(a, 'z', 34, 18, { color: PAL.mist, scale: 2 });
      break;
    }
    case 'planned': {
      // конь в тёмных очках невозмутим, а вокруг всё горит
      drawMask(a, FIRE, 0, FOOT - 64, FP, 4);
      drawMask(a, FIRE, W - 40, FOOT - 48, FP, 3);
      drawMask(a, FIRE, W - 22, FOOT - 74, FP, 2);
      const n = piece('n');
      drawMask(n.getContext('2d')!, GLASSES, (1 + 6) * K, (1 + 5) * K, FP, K);
      stand(a, n, cx + 2);
      break;
    }
    case 'resign': {
      // король со слезами держит белый флаг
      const k = chibi(IVORY, FACE.sad, CROWN);
      const kx = Math.round(cx - k.width / 2) - 12;
      a.fillStyle = PAL.ink;
      a.fillRect(kx + k.width - 8, 6, 5, FOOT - 10);
      a.fillStyle = PAL.umber;
      a.fillRect(kx + k.width - 7, 7, 3, FOOT - 12);
      drawMask(a, FLAG, kx + k.width - 4, 4, FP, 3);
      a.drawImage(k, kx, FOOT - k.height);
      drawMask(a, ['.ooo.', 'ossso', 'ossso', '.ooo.'], kx + k.width - 12, FOOT - 50, FP, 2);
      break;
    }
    case 'knight': {
      // коня тянут два дела сразу: восклицательные облачка с двух сторон, глаза кругом, пот
      drawMask(a, BUBBLE, 0, 6, FP, 3);
      drawMask(a, BUBBLE.map((l) => [...l].reverse().join('')), W - 30, 6, FP, 3);
      const n = piece('n');
      const g = n.getContext('2d')!;
      // глаз коня — x 16, y 6..7 рисунка: вместо точки — спираль
      drawMask(g, ['.ooo.', 'owwwo', 'owoow', 'owwoo', '.ooo.'], (1 + 14) * K, (1 + 4) * K, FP, K);
      drawMask(g, SWEAT, (1 + 7) * K, (1 + 6) * K, FP, K);
      drawMask(g, SWEAT, (1 + 4) * K, (1 + 11) * K, FP, K);
      stand(a, n, cx);
      break;
    }
    case 'promo': {
      // пешку повысили: великоватая корона съехала набок, вокруг конфетти
      for (const [x, y, c] of CONFETTI) drawMask(a, [c + c + c, c + c + c], x, y, FP, 2);
      stand(a, chibi(IVORY, FACE.happy, { mask: CROWN.mask, dx: CROWN.dx + 3, dy: -6 }), cx);
      break;
    }
    case 'passant': {
      // у пешки «взрывается мозг»
      const p = chibi(IVORY, FACE.shock);
      const at = stand(a, p, cx - 6);
      drawMask(a, BURST, at.x + p.width / 2 - 22, at.y - 26, FP, 3);
      text(a, '!?', W - 34, 28, { color: PAL.yellow, scale: big });
      break;
    }
    case 'sacrifice': {
      // ладья героически бросается вперёд
      const r = piece('r');
      drawMask(r.getContext('2d')!, FACE.brave, 9 * K, 8 * K, FP, K);
      const l = lean(r, 0.22);
      stand(a, l, cx + 6);
      a.fillStyle = PAL.mist;
      for (const [x, y, w] of [[0, 30, 20], [4, 46, 24], [0, 62, 16]]) a.fillRect(x, y, w, 3);
      break;
    }
    case 'myqueen': {
      // ферзь «невинно» ахает: глазки, румянец, нимб
      const q = chibi(IVORY, FACE.innocent, TIARA);
      const p = stand(a, q, cx - 6);
      drawMask(a, HALO, p.x + 10, p.y - 16, FP, 2);
      text(a, '?', W - 26, 22, { color: PAL.yellow, scale: big });
      break;
    }
    case 'pigeon': {
      // голубь победил в споре: стоит на поверженном короле и уже примерил его корону
      const k = quarter(chibi(IVORY, FACE.dead), -1);
      const kp = stand(a, k, cx);
      drawMask(a, DOVE, cx - 22, kp.y - 36, { ...FP, g: PAL.slate, m: PAL.mist, S: PAL.steel, k: PAL.ink, p: PAL.orange }, 3);
      drawMask(a, CROWN.mask, cx - 16, kp.y - 43, FP, 1);
      break;
    }
    case 'flag': {
      // пешка бежит: будильник звенит, пот, линии скорости
      drawMask(a, ALARM, W - 46, 0, FP, 3);
      const p = chibi(IVORY, FACE.worry);
      drawMask(p.getContext('2d')!, SWEAT, (1 + 21) * K, (1 + 2) * K, FP, K);
      const legs = canvas(LEGS[0].length * K, LEGS.length * K);
      drawMask(legs.g, LEGS, 0, 0, FP, K);
      const at = stand(a, legs.c, cx - 6);
      stand(a, lean(p, 0.12), cx - 2, at.y + 2 * K);
      a.fillStyle = PAL.mist;
      for (const [x, y, w] of [[0, 34, 18], [4, 48, 20], [0, 62, 14]]) a.fillRect(x, y, w, 3);
      break;
    }
    case 'bolt': {
      // изи: молния и довольная ухмылка
      drawMask(a, ZAP, W - 50, 0, FP, 4);
      stand(a, chibi(IVORY, FACE.smug), cx - 18);
      break;
    }
    case 'tilt': {
      // король покраснел от злости, пар из ушей — «я спокоен»
      drawMask(a, PUFF, 2, 26, FP, 3);
      drawMask(a, PUFF, 14, 8, FP, 2);
      drawMask(a, PUFF, W - 26, 26, FP, 3);
      drawMask(a, PUFF, W - 30, 8, FP, 2);
      stand(a, chibi(ANGRY, FACE.mad, CROWN), cx);
      break;
    }
    case 'draw': {
      // белый король протягивает цветок чёрному, между ними сердечко
      stand(a, chibi(EBONY, FACE.shy, CROWN), W - 28);
      const w = stand(a, chibi(IVORY, FACE.shy, CROWN), 28);
      drawMask(a, FLOWER, w.x + 50, w.y + 32, FP, 3);
      drawMask(a, HEART, cx - 7, 4, FP, 2);
      break;
    }
    case 'plan': {
      // сделано: огромная галочка и довольная пешка
      drawMask(a, BIG_CHECK, W - 58, 4, FP, 4);
      stand(a, chibi(IVORY, FACE.happy), 32);
      break;
    }
    case 'lure': {
      // вся компания зовёт собирать: Пешка, Король и Ферзь, между ними — плюсик
      stand(a, chibi(IVORY, FACE.innocent, TIARA), W - 24, FOOT - 6);
      stand(a, chibi(IVORY, FACE.happy), 24, FOOT - 6);
      stand(a, chibi(IVORY, FACE.smug, CROWN), cx);
      break;
    }
    default:
      if (id.startsWith('streak')) {
        drawMask(a, FIRE, cx - 32, 12, FP, 5);
        text(a, id.slice(6), cx, withCaption ? 52 : 48, { color: PAL.white, scale: withCaption ? 3 : 4, align: 'center' });
      }
  }
  // подпись: до 2 строк; до 9 знаков — крупно (длиннее — помельче; test/locale.test.ts следит)
  const lines = withCaption ? (d.sticker[id] ?? '').split('\n').filter(Boolean) : [];
  const scale: 1 | 2 = lines.some((l) => [...l].length > 9) ? 1 : 2;
  const lh = scale === 2 ? 18 : 11;
  const red = id === 'blunder' || id === 'tilt' || id === 'resign';
  lines.forEach((l, i) => text(a, l, cx, ART_H + 4 + i * lh, { color: red ? PAL.red : PAL.yellow, scale, align: 'center' }));
  a.setTransform(1, 0, 0, 1, 0, 0);
  outline(a, art.c.width, art.c.height, 3);
  return { c: art.c, b: bbox(a, art.c.width, art.c.height) };
}

/** Запас холста стикера по краям. */
const PAD = 24;

/** Рамка непрозрачных пикселей. */
export function bbox(g: CanvasRenderingContext2D, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const a = g.getImageData(0, 0, w, h).data;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (a[(y * w + x) * 4 + 3] > 0) {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
  return x1 < 0 ? { x: 0, y: 0, w: 0, h: 0 } : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Значок статуса 50×50. */
export function drawBadge(g: CanvasRenderingContext2D, id: string): void {
  g.imageSmoothingEnabled = false;
  g.clearRect(0, 0, BADGE, BADGE);
  const ring = id.startsWith('rank_') ? PAL.amber : id === 'bolt' ? PAL.yellow : id === 'daybest' ? PAL.green : PAL.red;
  g.fillStyle = PAL.ink;
  g.fillRect(4, 2, 42, 46);
  g.fillRect(2, 4, 46, 42);
  g.fillStyle = ring;
  g.fillRect(5, 3, 40, 44);
  g.fillRect(3, 5, 44, 40);
  g.fillStyle = PAL.night;
  g.fillRect(7, 6, 36, 38);
  g.fillRect(6, 7, 38, 36);
  if (id.startsWith('rank_')) g.drawImage(pieceSprite(id.slice(5) as PieceType, 'w'), 13, 9);
  else if (id === 'bolt') drawMask(g, BOLT, 11, 3, BOLT_PAL, 4);
  else if (id === 'streak30') drawMask(g, FLAME, 7, 3, FLAME_PAL, 4);
  else drawMask(g, CHECK, 3, 9, CHECK_PAL, 4);
}

export const BADGE_IDS = BADGES.map((b) => b.id);
