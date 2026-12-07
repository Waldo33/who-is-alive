import { Chess } from 'chess.js';
import type { Square } from 'chess.js';
import { PAL } from '@kto/assets';
import { SQ, bigPiece, boardSprite } from './art';
import { boardTheme } from './boards';
import type { BoardTheme } from './boards';
import type { Side } from './art';
import { text } from './font';
import type { Gfx } from './gfx';
import { fx } from './fx';
import { BH, BIG_ART, BW } from './pieces';
import type { PieceType } from './pieces';

/**
 * Доска на экране: позиция из FEN, ход касанием «фигура → клетка» или перетаскиванием, анимация хода,
 * подсветка последнего хода и возможных ходов (рамками и точками — без полупрозрачности), «Туман»
 * (фигуры исчезают), «Найди фигуру» (касание фигуры), заморозка после ошибки. Своей стороной — вниз.
 * Правила знает chess.js; верен ли ход задаче — решает только сервер.
 */
export const BOARD_PX = SQ * 8;
/** Лёд: нарастает за ICE_IN мс, трещины сами — в последние ICE_CRACK мс, осколки летят SHARD_MS мс. */
const ICE_IN = 380;
const ICE_CRACK = 650;
const SHARD_MS = 550;
/** Сколько ударов по льду до полных трещин. */
export const ICE_HITS = 8;

/** Волна появления задачи: задержка на ряд и на столбец, время падения одной фигуры (мс). */
const REVEAL_ROW = 30;
const REVEAL_COL = 6;
const REVEAL_FALL = 240;
/** Волна блеска по фигурам (темы с `shine`): как часто и сколько мс на диагональ. */
const SHINE_EVERY = 4200;
const SHINE_STEP = 70;
/** Мат: король качается, потом лежит. */
const MATE_WOBBLE = 260;
/** «Туман»: фигуры тонут в дымке за это время; клетка дымки — FOG_PX экранных пикселей. */
const FOG_IN = 700;
const FOG_PX = 4;
const FOG_N = BOARD_PX / FOG_PX;
const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];
const hex = (h: string): [number, number, number] => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

interface Anim {
  type: PieceType;
  side: Side;
  from: { x: number; y: number };
  to: { x: number; y: number };
  t0: number;
  dur: number;
  sq: string;
  /** Пыль при постановке уже поднята. */
  landed?: boolean;
}

export type BoardMode = 'move' | 'find' | 'off';

export class BoardView {
  x = 20;
  y = 100;
  chess = new Chess();
  flip = false;
  last: { from: string; to: string } | null = null;
  sel: string | null = null;
  targets: string[] = [];
  hint: string | null = null;
  fog = false;
  /** Без «воздуха» темы и волны блеска (повтор партии — src/replay.ts: двигаются только фигуры). */
  calm = false;
  mode: BoardMode = 'off';
  frozenUntil = 0;
  /** Клетка, которая трясётся (ошибка), и когда. */
  shake: { sq: string; at: number } | null = null;
  /** Появление задачи: фигуры падают на доску волной сверху вниз (с какого момента). */
  revealAt = 0;
  /** Мат: король качается и падает набок (клетка короля, когда). */
  mated: { sq: string; at: number } | null = null;
  /** Когда опустился «Туман» (0 — нет): фигуры растворяются в дымке за FOG_IN мс. */
  private fogAt = 0;
  private fogBuf: { c: HTMLCanvasElement; g: CanvasRenderingContext2D; img: ImageData } | null = null;
  private anims: Anim[] = [];
  /** Отложенные эффекты по времени доски (а не по таймеру — ролик дня рисует кадры в своём времени). */
  private later: { at: number; fn: (t: number) => void }[] = [];
  private drag: { sq: string; x: number; y: number; moved: boolean } | null = null;
  onMove: (uci: string) => void = () => undefined;
  onFind: (sq: string) => void = () => undefined;
  onSelect: () => void = () => undefined;

  /** Своя сторона — внизу. */
  get side(): Side {
    return this.flip ? 'b' : 'w';
  }

  setPosition(fen: string, side: Side): void {
    this.chess = new Chess(fen);
    this.flip = side === 'b';
    this.sel = null;
    this.targets = [];
    this.hint = null;
    this.anims = [];
    this.later = [];
    this.last = null;
    this.mated = null;
  }

  /** Фигуры падают на доску волной (ряд за рядом сверху вниз); возвращает длительность, мс. */
  reveal(now: number): number {
    this.revealAt = now;
    return REVEAL_ROW * 7 + REVEAL_COL * 7 + REVEAL_FALL;
  }

  /** Сдвиг фигуры при появлении задачи: null — ещё не упала в кадр, иначе — сколько пикселей над клеткой. */
  private dropOf(x: number, y: number, now: number): number | null {
    if (!this.revealAt) return 0;
    const row = Math.round((y - this.y) / SQ);
    const col = Math.round((x - this.x) / SQ);
    const t = now - this.revealAt - row * REVEAL_ROW - col * REVEAL_COL;
    if (t < 0) return null;
    if (t >= REVEAL_FALL) return 0;
    const k = t / REVEAL_FALL;
    // падение с отскоком: вниз за 70% времени, потом подпрыгивает на 3 пикселя
    if (k < 0.7) return Math.round(-36 * (1 - (k / 0.7) ** 2));
    return Math.round(-3 * Math.sin(((k - 0.7) / 0.3) * Math.PI));
  }

  sqXY(sq: string): { x: number; y: number } {
    const f = sq.charCodeAt(0) - 97;
    const r = Number(sq[1]) - 1;
    const col = this.flip ? 7 - f : f;
    const row = this.flip ? r : 7 - r;
    return { x: this.x + col * SQ, y: this.y + row * SQ };
  }

  sqAt(px: number, py: number): string | null {
    const col = Math.floor((px - this.x) / SQ);
    const row = Math.floor((py - this.y) / SQ);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    const f = this.flip ? 7 - col : col;
    const r = this.flip ? row : 7 - row;
    return String.fromCharCode(97 + f) + (r + 1);
  }

  /** Сыграть ход на доске (свой — сразу, ответ соперника — с анимацией). Возвращает: было ли взятие. */
  play(uci: string, now: number, dur = 140): boolean {
    const from = uci.slice(0, 2) as Square;
    const to = uci.slice(2, 4) as Square;
    const p = this.chess.get(from);
    const victim = this.chess.get(to);
    let cap = false;
    try {
      const mv = this.chess.move({ from, to, promotion: (uci[4] as 'q' | undefined) ?? 'q' });
      cap = !!mv.captured;
    } catch {
      return false;
    }
    if (p)
      this.anims.push({
        type: p.type as PieceType,
        side: p.color as Side,
        from: this.sqXY(from),
        to: this.sqXY(to),
        t0: now,
        dur,
        sq: to,
      });
    if (cap && victim && !this.fog) {
      // взятая фигура разлетается осколками — в момент, когда на неё опускается берущая
      const at = this.sqXY(to);
      const spr = bigPiece(victim.type as PieceType, victim.color as Side);
      this.later.push({ at: now + Math.max(0, dur - 40), fn: (t) => fx.shatter(spr, at.x + Math.floor((SQ - BW) / 2), at.y + SQ - BH - 1, t) });
    }
    this.last = { from, to };
    this.sel = null;
    this.targets = [];
    return cap;
  }

  /** Неверный ход: фигура отскакивает с клетки обратно (позиция уже откачена). */
  bounce(fromSq: string, toSq: string, now: number): void {
    const p = this.chess.get(toSq as Square);
    if (!p) return;
    this.anims.push({ type: p.type as PieceType, side: p.color as Side, from: this.sqXY(fromSq), to: this.sqXY(toSq), t0: now, dur: 180, sq: toSq });
  }

  private canTouch(now: number): boolean {
    return this.mode !== 'off' && now >= this.frozenUntil;
  }

  private select(sq: string | null): void {
    this.sel = sq;
    this.targets = sq ? this.chess.moves({ square: sq as Square, verbose: true }).map((m) => m.to) : [];
    if (sq) this.onSelect();
  }

  down(px: number, py: number, now: number): boolean {
    const sq = this.sqAt(px, py);
    if (!sq) return false;
    // замороженная доска: тап — удар по льду
    if (this.ice && now < this.frozenUntil && this.mode !== 'off') {
      this.crackIce(px, py, now);
      this.onChip();
      return true;
    }
    if (!this.canTouch(now)) return true;
    const p = this.chess.get(sq as Square);
    if (this.mode === 'find') {
      if (p && p.color === this.chess.turn()) this.onFind(sq);
      return true;
    }
    if (this.sel && this.targets.includes(sq)) {
      this.commit(this.sel, sq);
      return true;
    }
    if (p && p.color === this.chess.turn()) {
      this.select(sq);
      this.drag = { sq, x: px, y: py, moved: false };
    } else this.select(null);
    return true;
  }

  moveTo(px: number, py: number): void {
    if (!this.drag) return;
    if (Math.abs(px - this.drag.x) + Math.abs(py - this.drag.y) > 4) this.drag.moved = true;
    this.drag.x = px;
    this.drag.y = py;
  }

  up(px: number, py: number, now: number): void {
    const d = this.drag;
    this.drag = null;
    if (!d || !d.moved || !this.canTouch(now)) return;
    const sq = this.sqAt(px, py);
    if (sq && sq !== d.sq && this.targets.includes(sq)) this.commit(d.sq, sq);
  }

  private commit(from: string, to: string): void {
    const p = this.chess.get(from as Square);
    const promo = p?.type === 'p' && (to[1] === '8' || to[1] === '1') ? 'q' : '';
    this.sel = null;
    this.targets = [];
    this.onMove(from + to + promo);
  }

  draw(gx: Gfx, now: number): void {
    const g = gx.g;
    if (this.later.length) {
      const due = this.later.filter((l) => now >= l.at);
      this.later = this.later.filter((l) => now < l.at);
      for (const l of due) l.fn(l.at);
    }
    const th = boardTheme();
    this.drawFrame(gx, th, now);
    g.drawImage(boardSprite(th), this.x, this.y);
    // координаты — мелко в углах клеток
    for (let i = 0; i < 8; i++) {
      const f = String.fromCharCode(97 + (this.flip ? 7 - i : i));
      const r = String(this.flip ? i + 1 : 8 - i);
      const lightF = (7 + i) % 2 === 0;
      text(g, f, this.x + i * SQ + SQ - 8, this.y + BOARD_PX - 9, { color: lightF ? th.dark : th.light, outline: null });
      text(g, r, this.x + 1, this.y + i * SQ + 1, { color: i % 2 === 0 ? th.dark : th.light, outline: null });
    }
    if (this.last) for (const sq of [this.last.from, this.last.to]) this.ring(gx, sq, PAL.yellow, 2);
    if (this.sel) this.ring(gx, this.sel, th.sel ?? PAL.green, 3);
    if (this.hint) this.ring(gx, this.hint, (now >> 8) % 2 ? PAL.cyan : PAL.white, 3);
    const animating = new Set(this.anims.filter((a) => now < a.t0 + a.dur).map((a) => a.sq));
    this.anims = this.anims.filter((a) => now < a.t0 + a.dur + 50 || !a.landed);
    const board = this.chess.board();
    const shineSpark: [number, number][] = [];
    for (const row of board)
      for (const cell of row) {
        if (!cell) continue;
        if (animating.has(cell.square)) continue;
        if (this.drag?.moved && this.drag.sq === cell.square) continue;
        const { x, y } = this.sqXY(cell.square);
        let dx = 0;
        if (this.shake?.sq === cell.square && now - this.shake.at < 300) dx = Math.round(Math.sin((now - this.shake.at) / 25) * 3);
        if (this.fog && now - this.fogAt >= FOG_IN) continue;
        const drop = this.dropOf(x, y, now);
        if (drop === null) continue;
        const spr = bigPiece(cell.type as PieceType, cell.color as Side);
        const px = x + Math.floor((SQ - BW) / 2) + dx;
        const py = y + SQ - BH - 1;
        if (this.mated?.sq === cell.square) {
          this.drawMated(gx, spr, px, py, now - this.mated.at);
          continue;
        }
        this.shadow(gx, x + dx, y, drop < -8);
        // выбранная фигура приподнята и покачивается
        const lift = this.sel === cell.square ? 3 + Math.round(Math.sin(now / 120)) : 0;
        const shine = th.shine && !this.calm && drop === 0 ? this.shineAt(x, y, now) : 0;
        g.drawImage(shine ? bigPiece(cell.type as PieceType, cell.color as Side, 1, th, true) : spr, px, py - lift + drop);
        // на гребне волны — искра у макушки фигуры
        if (shine === 2) shineSpark.push([px + 10, py + BH - BIG_ART[cell.type as PieceType].length + 2]);
      }
    for (const [sx, sy] of shineSpark) {
      gx.box(sx, sy - 2, 1, 5, PAL.white);
      gx.box(sx - 2, sy, 5, 1, PAL.white);
      gx.box(sx, sy, 1, 1, PAL.yellow);
    }
    if (!this.fog && !this.calm) this.drawPlay(gx, th, now);
    // точки возможных ходов
    for (const sq of this.targets) {
      const { x, y } = this.sqXY(sq);
      if (this.chess.get(sq as Square)) {
        for (const [ox, oy] of [
          [0, 0],
          [SQ - 6, 0],
          [0, SQ - 6],
          [SQ - 6, SQ - 6],
        ])
          gx.box(x + ox, y + oy, 6, 6, th.mark ?? PAL.forest);
      } else {
        gx.box(x + SQ / 2 - 4, y + SQ / 2 - 4, 8, 8, PAL.ink);
        gx.box(x + SQ / 2 - 3, y + SQ / 2 - 3, 6, 6, th.mark ?? PAL.forest);
      }
    }
    for (const a of this.anims) {
      const k = Math.min(1, (now - a.t0) / a.dur);
      const e = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
      const x = a.from.x + (a.to.x - a.from.x) * e;
      const gy = a.from.y + (a.to.y - a.from.y) * e;
      // дуга: фигура взлетает над доской, тень скользит по клеткам
      const hop = Math.sin(k * Math.PI) * Math.min(18, 6 + Math.hypot(a.to.x - a.from.x, a.to.y - a.from.y) / 12);
      if (k < 1 && !this.fog) {
        this.shadow(gx, Math.round(x), Math.round(gy), true);
        g.drawImage(bigPiece(a.type, a.side), Math.round(x + Math.floor((SQ - BW) / 2)), Math.round(gy + SQ - BH - 1 - hop));
      }
      if (k >= 1 && !a.landed) {
        a.landed = true;
        if (!this.fog) {
          fx.dust(a.to.x, a.to.y + SQ - 3, SQ, now, th.dust);
          fx.ring(a.to.x + SQ / 2, a.to.y + SQ / 2, now, PAL.white, SQ / 2 - 2, SQ / 2 + 6, 200);
        }
      }
    }
    if (this.drag?.moved) {
      const p = this.chess.get(this.drag.sq as Square);
      if (p) g.drawImage(bigPiece(p.type as PieceType, p.color as Side), this.drag.x - BW / 2, this.drag.y - BH - 10);
    }
    if (this.fog) {
      if (!this.fogAt) this.fogAt = now;
      this.drawFog(gx, now);
    } else this.fogAt = 0;
    this.tickIce(gx, now);
    const fl = fx.flash;
    if (fl && now < fl.until && ((fl.until - now) >> 7) % 2 === 0) gx.frame(this.x - 6, this.y - 6, BOARD_PX + 12, BOARD_PX + 12, fl.c, 4);
  }

  /** Волна блеска: раз в SHINE_EVERY мс катится по диагоналям доски от левого верхнего угла. */
  /** 0 — нет, 1 — фигура светлее, 2 — гребень волны (ещё и искра). */
  private shineAt(x: number, y: number, now: number): number {
    const t = now % SHINE_EVERY;
    const d = Math.round((x - this.x) / SQ) + Math.round((y - this.y) / SQ);
    const head = Math.floor(t / SHINE_STEP);
    return head === d ? 2 : head > d && head < d + 3 ? 1 : 0;
  }

  /**
   * Частицы темы над доской: снег, светлячки, блики воды, искры фишек, неоновая развёртка, пыль Луны, пар кухни.
   * Мелко (1–2 пикселя) и редко — позицию читать не мешают; считаются из номера и времени, без состояния.
   */
  private drawPlay(gx: Gfx, th: BoardTheme, now: number): void {
    if (th.play === 'none') return;
    const g = gx.g;
    const N = BOARD_PX;
    g.save();
    g.beginPath();
    g.rect(this.x, this.y, N, N);
    g.clip();
    const X = this.x;
    const Y = this.y;
    const sparkle = (x: number, y: number, c: string, big: boolean) => {
      gx.box(x, y, 1, 1, PAL.white);
      gx.box(x - 1, y, 1, 1, c);
      gx.box(x + 1, y, 1, 1, c);
      gx.box(x, y - 1, 1, 1, c);
      gx.box(x, y + 1, 1, 1, c);
      if (big) {
        gx.box(x - 2, y, 1, 1, c);
        gx.box(x + 2, y, 1, 1, c);
        gx.box(x, y - 2, 1, 1, c);
        gx.box(x, y + 2, 1, 1, c);
      }
    };
    switch (th.play) {
      case 'snow':
        // хлопья 2×2 с тенью (видны и на светлых клетках), каждое шестое — снежинка-крестик
        for (let i = 0; i < 30; i++) {
          const sp = 12 + (i % 4) * 6;
          const y = Math.round(((i * 89 + (now / 1000) * sp) % (N + 8)) - 4);
          const x = (i * 61 + Math.round(Math.sin(now / 1300 + i * 1.3) * 5) + N) % N;
          if (i % 6 === 0) sparkle(X + x, Y + y, PAL.mist, false);
          else {
            gx.box(X + x + 1, Y + y + 1, 2, 2, PAL.slate);
            gx.box(X + x, Y + y, 2, 2, PAL.white);
          }
        }
        break;
      case 'fireflies':
        // светлячки: тёплое ядро с ореолом, мерцают и плавают
        for (let i = 0; i < 12; i++) {
          const x = X + Math.round((i * 97 + Math.sin(now / 1900 + i * 2.1) * 22 + N) % N);
          const y = Y + Math.round((i * 157 + Math.cos(now / 2400 + i * 1.4) * 18 + N) % N);
          const ph = (Math.floor(now / 200) + i * 7) % 14;
          if (ph > 9) continue;
          const hot = ph >= 2 && ph <= 7;
          if (hot) {
            gx.box(x - 2, y, 6, 2, PAL.amber);
            gx.box(x, y - 2, 2, 6, PAL.amber);
          }
          gx.box(x, y, 2, 2, hot ? PAL.yellow : PAL.amber);
          if (hot) gx.box(x, y, 1, 1, PAL.white);
        }
        break;
      case 'glints': {
        // солнечные блики на воде — на тёмных («морских») клетках вспыхивают и гаснут
        const k = Math.floor(now / 180);
        for (let i = 0; i < 8; i++) {
          const n = (k + i * 11) % 32;
          const ph = (k + i * 3) % 5;
          if (ph > 2) continue;
          const r = (n * 5 + i) % 8;
          const f = ((n * 3 + i * 5) % 4) * 2 + ((r + 1) % 2);
          const sx = X + f * SQ + 8 + ((n * 7) % 24);
          const sy = Y + r * SQ + 10 + ((n * 13) % 20);
          if (ph === 1) sparkle(sx, sy, PAL.white, true);
          else sparkle(sx, sy, PAL.cyan, false);
        }
        break;
      }
      case 'coins': {
        // искры: золотые звёздочки вспыхивают в разных местах доски
        const k = Math.floor(now / 160);
        for (let i = 0; i < 7; i++) {
          const n = Math.floor(k / 6) + i * 17;
          const ph = (k + i * 2) % 6;
          if (ph > 3) continue;
          const sx = X + 6 + ((n * 73) % (N - 12));
          const sy = Y + 6 + ((n * 131) % (N - 12));
          sparkle(sx, sy, ph === 1 || ph === 2 ? PAL.yellow : PAL.amber, ph !== 3);
        }
        break;
      }
      case 'scan': {
        // неоновая развёртка: тонкая полоса медленно идёт сверху вниз, как на экране старого монитора
        const y = Math.floor(now / 22) % (N + 120);
        if (y < N) {
          for (let x = 0; x < N; x += 2) gx.box(X + x, Y + y, 1, 1, (x >> 1) % 3 ? PAL.orchid : PAL.magenta);
          for (let x = 1; x < N; x += 4) gx.box(X + x, Y + y - 2, 1, 1, PAL.grape);
        }
        break;
      }
      case 'motes':
        // лунная пыль: медленно всплывает и дрейфует
        for (let i = 0; i < 14; i++) {
          const sp = 4 + (i % 3) * 2;
          const y = N - ((i * 109 + (now / 1000) * sp) % N);
          const x = (i * 71 + Math.round((now / 1000) * (i % 2 ? 2 : -2)) + N * 4) % N;
          gx.box(X + x, Y + Math.round(y), i % 3 ? 1 : 2, i % 3 ? 1 : 2, i % 4 ? PAL.mist : PAL.white);
        }
        break;
      case 'steam':
        // пар: струйки поднимаются снизу и тают (белый → серый)
        for (let i = 0; i < 10; i++) {
          const life = ((now / 1000) * 0.45 + i * 0.37) % 1;
          const x0 = (i * 83) % N;
          const x = x0 + Math.round(Math.sin(life * 9 + i) * 4);
          const y = N - life * N * 0.6 - 4;
          const c = life < 0.35 ? PAL.white : life < 0.7 ? PAL.mist : PAL.slate;
          gx.box(X + x, Y + Math.round(y), 2, 2, c);
          gx.box(X + x + 3, Y + Math.round(y) + 3, 1, 1, c);
        }
        break;
    }
    g.restore();
  }

  /**
   * Рамка доски в цветах темы: край, тело с бликом и тенью, нить у клеток, уголки — и украшение темы
   * (латунь клуба, фишки казино, неон Майами, гирлянда корпоратива…). Только PAL, мигание — сменой цвета.
   */
  private drawFrame(gx: Gfx, th: BoardTheme, now: number): void {
    const x0 = this.x - 6;
    const y0 = this.y - 6;
    const S = BOARD_PX + 12;
    gx.box(x0, y0, S, S, th.frameEdge);
    gx.box(x0 + 1, y0 + 1, S - 2, S - 2, th.frame);
    gx.box(x0 + 1, y0 + 1, S - 2, 1, th.frameHi);
    gx.box(x0 + 1, y0 + S - 2, S - 2, 1, th.frameLo);
    gx.frame(this.x - 2, this.y - 2, BOARD_PX + 4, BOARD_PX + 4, th.thread);
    gx.box(this.x - 1, this.y - 1, BOARD_PX + 2, BOARD_PX + 2, PAL.ink);
    // украшение — по середине рамки (полоса x0+1..x0+4), каждые `step` пикселей
    const along = (step: number, put: (x: number, y: number, k: number) => void) => {
      let k = 0;
      for (let i = 4; i <= S - 6; i += step, k++) {
        put(x0 + i, y0 + 1, k);
        put(x0 + i, y0 + S - 5, k + 1);
        put(x0 + 1, y0 + i, k + 1);
        put(x0 + S - 5, y0 + i, k);
      }
    };
    const blink = Math.floor(now / 500);
    switch (th.trim) {
      case 'chips':
        along(10, (x, y, k) => gx.box(x, y + 1, 4, 2, k % 2 ? PAL.yellow : PAL.white));
        break;
      case 'shells':
        along(24, (x, y) => {
          gx.box(x, y + 1, 4, 2, PAL.peach);
          gx.box(x + 1, y + 1, 2, 1, PAL.white);
        });
        break;
      case 'neon': {
        // неоновые трубки: розовая сверху и снизу, голубая по бокам, иногда «моргают»
        const flick = (blink * 7) % 23 === 0;
        gx.box(x0 + 2, y0 + 2, S - 4, 2, flick ? PAL.orchid : PAL.magenta);
        gx.box(x0 + 2, y0 + S - 4, S - 4, 2, PAL.magenta);
        gx.box(x0 + 2, y0 + 2, 2, S - 4, PAL.cyan);
        gx.box(x0 + S - 4, y0 + 2, 2, S - 4, PAL.cyan);
        break;
      }
      case 'garland': {
        // гирлянда: лампочки перемигиваются по кругу
        const cols = [PAL.red, PAL.yellow, PAL.green, PAL.cyan, PAL.orchid];
        along(14, (x, y, k) => {
          const on = (k + blink) % 3 !== 0;
          gx.box(x - 1, y, 5, 4, PAL.ink);
          gx.box(x, y + 1, 3, 2, on ? cols[k % cols.length] : PAL.night);
          if (on) gx.box(x, y + 1, 1, 1, PAL.white);
        });
        break;
      }
      case 'twigs':
        along(18, (x, y, k) => gx.box(x, y + 1, k % 3 ? 3 : 1, 2, k % 3 ? PAL.pine : PAL.green));
        break;
      case 'frost':
        along(16, (x, y) => {
          gx.box(x + 1, y, 1, 4, PAL.white);
          gx.box(x, y + 1, 3, 2, PAL.cyan);
        });
        break;
      case 'rivets':
        along(20, (x, y) => {
          gx.box(x + 1, y + 1, 2, 2, PAL.slate);
          gx.box(x + 1, y + 1, 1, 1, PAL.mist);
        });
        break;
      case 'steel':
        along(30, (x, y) => gx.box(x + 1, y + 1, 2, 2, PAL.dusk));
        break;
      case 'brass':
        break;
    }
    for (const [cx, cy] of [
      [x0, y0],
      [x0 + S - 4, y0],
      [x0, y0 + S - 4],
      [x0 + S - 4, y0 + S - 4],
    ])
      gx.box(cx, cy, 4, 4, th.corner);
  }

  /**
   * Поверженный король: сначала качается на месте, потом лежит на боку (поворот ровно на 90° —
   * пиксели остаются пикселями), у основания — пыль.
   */
  private drawMated(gx: Gfx, spr: CanvasImageSource, px: number, py: number, el: number): void {
    const g = gx.g;
    if (el < MATE_WOBBLE) {
      const dx = Math.round(Math.sin(el / 22) * (2 + el / 80));
      g.drawImage(spr, px + dx, py);
      return;
    }
    // лежит: корона в сторону, основание у края клетки
    g.save();
    g.translate(px + BW / 2, py + BH);
    g.rotate(Math.PI / 2);
    g.drawImage(spr, -BW + 4, -BH / 2);
    g.restore();
  }

  /** Тень под фигурой: тёмный овал у основания (цвет — темнее клетки, без полупрозрачности). */
  private shadow(gx: Gfx, x: number, y: number, flying = false): void {
    const col = Math.floor((x - this.x + SQ / 2) / SQ);
    const row = Math.floor((y - this.y + SQ / 2) / SQ);
    const light = (col + row) % 2 === 0;
    const th = boardTheme();
    const s = light ? th.lightShade : th.darkShade;
    const w = flying ? 20 : 28;
    const bx = x + Math.floor((SQ - w) / 2) + 2;
    const by = y + SQ - 4;
    gx.box(bx + 3, by, w - 6, 1, s);
    gx.box(bx, by + 1, w, 2, s);
    gx.box(bx + 3, by + 3, w - 6, 1, s);
  }

  private ring(gx: Gfx, sq: string, c: string, t: number): void {
    const { x, y } = this.sqXY(sq);
    gx.frame(x, y, SQ, SQ, c, t);
  }

  /**
   * «Туман»: клубы дымки ползут по доске (сумма медленных волн), растр Байера вместо полупрозрачности.
   * Первые FOG_IN мс плотность растёт — фигуры тонут в дымке, а не пропадают разом.
   * Рисуется в маленький буфер (клетка 4×4) и растягивается целым масштабом без сглаживания.
   */
  private drawFog(gx: Gfx, now: number): void {
    if (!this.fogBuf) {
      const c = document.createElement('canvas');
      c.width = FOG_N;
      c.height = FOG_N;
      const g = c.getContext('2d')!;
      this.fogBuf = { c, g, img: g.createImageData(FOG_N, FOG_N) };
    }
    const { c, g, img } = this.fogBuf;
    const d = img.data;
    const t = now - this.fogAt;
    const ramp = Math.min(1, t / FOG_IN);
    const thick = hex(PAL.mist);
    const thin = hex(PAL.slate);
    const glow = hex(PAL.white);
    for (let y = 0; y < FOG_N; y++)
      for (let x = 0; x < FOG_N; x++) {
        const v =
          0.42 +
          0.22 * Math.sin(x * 0.17 + t * 0.0009) +
          0.18 * Math.sin(y * 0.21 - t * 0.0006 + x * 0.06) +
          0.14 * Math.sin((x + y) * 0.09 + t * 0.0013) -
          (1 - ramp) * 0.9;
        const b = (BAYER4[y & 3][x & 3] + 0.5) / 16;
        const i = (y * FOG_N + x) * 4;
        const col = v > b + 0.45 ? glow : v > b ? thick : v > b - 0.2 ? thin : null;
        if (col) {
          d[i] = col[0];
          d[i + 1] = col[1];
          d[i + 2] = col[2];
          d[i + 3] = 255;
        } else d[i + 3] = 0;
      }
    g.putImageData(img, 0, 0);
    gx.g.drawImage(c, this.x, this.y, BOARD_PX, BOARD_PX);
  }

  /**
   * Лёд при заморозке: корка нарастает волной от клетки ошибки (ICE_IN мс), к концу — трещины от той же
   * клетки, в конце — лёд разлетается осколками. Корка — растр (без полупрозрачности), фигуры видно сквозь неё.
   */
  private ice: { from: number; until: number; ox: number; oy: number; cracks: number; rays: [number, number][][] } | null = null;
  private iceBuf: HTMLCanvasElement | null = null;
  private shards: { x: number; y: number; vx: number; vy: number; s: number; c: string; at: number }[] = [];
  /** Лёд разбит (заморозка кончилась сама или тапами) — звук и вибрация снаружи. */
  onShatter: () => void = () => undefined;

  /** Тап по льду (сервер решает, засчитан ли удар). */
  onChip: () => void = () => undefined;

  /** Удар по льду: трещины растут (каждый тап — ещё одна доля, всего ICE_HITS), из-под пальца — крошка. */
  crackIce(px: number, py: number, now: number): void {
    if (!this.ice) return;
    this.ice.cracks = Math.min(ICE_HITS, this.ice.cracks + 1);
    for (let k = 0; k < 4; k++)
      this.shards.push({
        x: px,
        y: py,
        vx: (Math.random() - 0.5) * 0.24,
        vy: -0.12 - Math.random() * 0.14,
        s: 2 + (k % 2) * 2,
        c: k % 2 ? PAL.white : PAL.cyan,
        at: now,
      });
  }

  private iceSheet(): HTMLCanvasElement {
    if (this.iceBuf) return this.iceBuf;
    const c = document.createElement('canvas');
    c.width = BOARD_PX;
    c.height = BOARD_PX;
    const g = c.getContext('2d')!;
    // растр Байера 4×4 клетками по 2 пикселя: голубая корка ~1/4, редкие белые блики косыми полосами
    for (let j = 0; j < BOARD_PX / 2; j++)
      for (let i = 0; i < BOARD_PX / 2; i++) {
        const v = BAYER4[j & 3]![i & 3]!;
        // плотность пятнами (сумма медленных волн) и гуще к краям доски — как иней на стекле
        const n = Math.sin(i * 0.21 + j * 0.07) + Math.sin(j * 0.17 - i * 0.11 + 1.3) + Math.sin((i + j) * 0.05 + 2.1);
        const edge = Math.max(0, 1 - Math.min(i, j, BOARD_PX / 2 - 1 - i, BOARD_PX / 2 - 1 - j) / 22);
        const thr = 3 + n * 1.6 + edge * 7;
        const glint = (i + j) % 37;
        if (glint < 2 && v < 8) g.fillStyle = PAL.white;
        else if (v < thr - 6) g.fillStyle = PAL.white;
        else if (v < thr) g.fillStyle = PAL.cyan;
        else continue;
        g.fillRect(i * 2, j * 2, 2, 2);
      }
    this.iceBuf = c;
    return c;
  }

  private drawIce(gx: Gfx, now: number): void {
    const g = gx.g;
    // корка: клетки покрываются по мере того, как до них доходит волна от клетки ошибки
    const el = now - this.ice!.from;
    const { ox, oy } = this.ice!;
    const sheet = this.iceSheet();
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 8; c++) {
        const cx = c * SQ + SQ / 2;
        const cy = r * SQ + SQ / 2;
        const d = Math.hypot(cx - ox, cy - oy) / BOARD_PX;
        const k = (el - d * ICE_IN) / 90;
        if (k <= 0) continue;
        // клетка «намерзает» от центра к краям за 90 мс
        const m = Math.round((SQ / 2) * Math.min(1, k));
        g.drawImage(sheet, cx - m, cy - m, m * 2, m * 2, this.x + cx - m, this.y + cy - m, m * 2, m * 2);
      }
    if (el > ICE_IN) gx.frame(this.x, this.y, BOARD_PX, BOARD_PX, PAL.cyan, 3);
    // трещины: от тапов и в последние ICE_CRACK мс сами
    const left = this.ice!.until - now;
    const part = Math.max(this.ice!.cracks / ICE_HITS, left < ICE_CRACK ? 1 - left / ICE_CRACK : 0);
    if (part <= 0) return;
    for (const ray of this.ice!.rays) {
      const n = Math.floor(ray.length * part);
      for (let i = 0; i + 1 < Math.max(2, n); i++) {
        const [x0, y0] = ray[i]!;
        const [x1, y1] = ray[i + 1]!;
        const steps = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / 2));
        for (let t = 0; t <= steps; t++) {
          const px = Math.round(x0 + ((x1 - x0) * t) / steps);
          const py = Math.round(y0 + ((y1 - y0) * t) / steps);
          gx.box(this.x + px + 1, this.y + py + 1, 2, 2, PAL.navy);
          gx.box(this.x + px, this.y + py, 2, 2, PAL.white);
        }
      }
    }
  }

  /** Лучи трещин от клетки ошибки: ломаные со сдвигом, зерно — от клетки (одинаковые на одной клетке). */
  private crackRays(ox: number, oy: number): [number, number][][] {
    let seed = (ox * 31 + oy * 17) | 1;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const rays: [number, number][][] = [];
    const N = 7;
    for (let k = 0; k < N; k++) {
      let a = (k / N) * Math.PI * 2 + rnd() * 0.6;
      let x = ox;
      let y = oy;
      const ray: [number, number][] = [[x, y]];
      for (let i = 0; i < 9; i++) {
        a += (rnd() - 0.5) * 0.9;
        const len = 14 + rnd() * 22;
        x = Math.max(0, Math.min(BOARD_PX - 2, x + Math.cos(a) * len));
        y = Math.max(0, Math.min(BOARD_PX - 2, y + Math.sin(a) * len));
        ray.push([x, y]);
      }
      rays.push(ray);
    }
    return rays;
  }

  /** Лёд в такт заморозке: появился, срок сдвинулся (тапы), кончился — разлетелся. */
  private tickIce(gx: Gfx, now: number): void {
    if (now < this.frozenUntil) {
      if (!this.ice) {
        const o = this.shake ? this.sqXY(this.shake.sq) : { x: this.x + BOARD_PX / 2 - SQ / 2, y: this.y + BOARD_PX / 2 - SQ / 2 };
        const ox = o.x - this.x + SQ / 2;
        const oy = o.y - this.y + SQ / 2;
        this.ice = { from: now, until: this.frozenUntil, ox, oy, cracks: 0, rays: this.crackRays(ox, oy) };
      }
      this.ice.until = this.frozenUntil;
      this.drawIce(gx, now);
    } else if (this.ice) {
      // кончилась сама или тапами — осколки; сброс раунда (frozenUntil = 0) — лёд просто исчезает
      if (this.frozenUntil > 0 && now - this.frozenUntil < 300) this.shatter(now);
      this.ice = null;
    }
    this.drawShards(gx, now);
  }

  private shatter(now: number): void {
    const { ox, oy } = this.ice!;
    for (let r = 0; r < 8; r++)
      for (let c = 0; c < 8; c++)
        for (let k = 0; k < 1; k++) {
          const x = c * SQ + 6 + ((r * 13 + c * 7 + k * 17) % (SQ - 12));
          const y = r * SQ + 6 + ((r * 5 + c * 11 + k * 23) % (SQ - 12));
          const dx = x - ox;
          const dy = y - oy;
          const d = Math.max(20, Math.hypot(dx, dy));
          const sp = 0.12 + Math.random() * 0.16;
          this.shards.push({
            x: this.x + x,
            y: this.y + y,
            vx: (dx / d) * sp + (Math.random() - 0.5) * 0.08,
            vy: (dy / d) * sp - 0.18 - Math.random() * 0.12,
            s: 4 + ((r * 3 + c) % 3) * 2,
            c: (r + c) % 3 === 0 ? PAL.white : PAL.cyan,
            at: now,
          });
        }
    this.onShatter();
  }

  private drawShards(gx: Gfx, now: number): void {
    if (!this.shards.length) return;
    this.shards = this.shards.filter((p) => now - p.at < SHARD_MS);
    for (const p of this.shards) {
      const t = now - p.at;
      const x = Math.round(p.x + p.vx * t);
      const y = Math.round(p.y + p.vy * t + 0.0011 * t * t);
      // к концу осколки мельчают
      const s = Math.max(1, Math.round(p.s * (1 - t / SHARD_MS) + 0.5));
      // осколок — пиксельный клин с тёмной кромкой, грань у острия светлая
      const flip = (p.s + Math.round(p.vx * 100)) % 2 === 0;
      for (let i = 0; i < s; i++) {
        const w = s - i;
        const xi = flip ? x + i : x;
        gx.box(xi - 1, y + i - 1, w + 2, 3, PAL.navy);
      }
      for (let i = 0; i < s; i++) {
        const w = s - i;
        const xi = flip ? x + i : x;
        gx.box(xi, y + i, w, 1, i === 0 ? PAL.white : p.c);
      }
    }
  }
}
