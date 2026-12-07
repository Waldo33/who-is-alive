import { Chess } from 'chess.js';
import type { Square } from 'chess.js';
import { PAL } from '@kto/assets';
import { BOARD, SQ, boardSprite, pieceSprite } from './art';
import type { Side } from './art';
import { text } from './font';
import type { Gfx } from './gfx';
import { PH, PW } from './pieces';
import type { PieceType } from './pieces';

/**
 * Доска на экране: позиция из FEN, ход касанием «фигура → клетка» или перетаскиванием, анимация хода,
 * подсветка последнего хода и возможных ходов (рамками и точками — без полупрозрачности), «Туман»
 * (фигуры исчезают), «Найди фигуру» (касание фигуры), заморозка после ошибки. Своей стороной — вниз.
 * Правила знает chess.js; верен ли ход задаче — решает только сервер.
 */
export const BOARD_PX = SQ * 8;

interface Anim {
  type: PieceType;
  side: Side;
  from: { x: number; y: number };
  to: { x: number; y: number };
  t0: number;
  dur: number;
  sq: string;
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
  mode: BoardMode = 'off';
  frozenUntil = 0;
  /** Клетка, которая трясётся (ошибка), и когда. */
  shake: { sq: string; at: number } | null = null;
  private anims: Anim[] = [];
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
    this.last = null;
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
    let cap = false;
    try {
      const mv = this.chess.move({ from, to, promotion: (uci[4] as 'q' | undefined) ?? 'q' });
      cap = !!mv.captured;
    } catch {
      return false;
    }
    if (p) this.anims.push({ type: p.type as PieceType, side: p.color as Side, from: this.sqXY(from), to: this.sqXY(to), t0: now, dur, sq: to });
    this.last = { from, to };
    this.sel = null;
    this.targets = [];
    return cap;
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
    // рамка: орех с латунными уголками
    gx.box(this.x - 6, this.y - 6, BOARD_PX + 12, BOARD_PX + 12, BOARD.frameEdge);
    gx.box(this.x - 5, this.y - 5, BOARD_PX + 10, BOARD_PX + 10, BOARD.frame);
    gx.box(this.x - 1, this.y - 1, BOARD_PX + 2, BOARD_PX + 2, PAL.ink);
    for (const [cx, cy] of [
      [this.x - 6, this.y - 6],
      [this.x + BOARD_PX + 2, this.y - 6],
      [this.x - 6, this.y + BOARD_PX + 2],
      [this.x + BOARD_PX + 2, this.y + BOARD_PX + 2],
    ])
      gx.box(cx, cy, 4, 4, PAL.amber);
    g.drawImage(boardSprite(), this.x, this.y);
    // координаты — мелко в углах клеток
    for (let i = 0; i < 8; i++) {
      const f = String.fromCharCode(97 + (this.flip ? 7 - i : i));
      const r = String(this.flip ? i + 1 : 8 - i);
      const lightF = (7 + i) % 2 === 0;
      text(g, f, this.x + i * SQ + SQ - 8, this.y + BOARD_PX - 9, { color: lightF ? BOARD.dark : BOARD.light, outline: null });
      text(g, r, this.x + 1, this.y + i * SQ + 1, { color: i % 2 === 0 ? BOARD.dark : BOARD.light, outline: null });
    }
    if (this.last) for (const sq of [this.last.from, this.last.to]) this.ring(gx, sq, PAL.yellow, 2);
    if (this.sel) this.ring(gx, this.sel, PAL.green, 3);
    if (this.hint) this.ring(gx, this.hint, (now >> 8) % 2 ? PAL.cyan : PAL.white, 3);
    const animating = new Set(this.anims.filter((a) => now < a.t0 + a.dur).map((a) => a.sq));
    this.anims = this.anims.filter((a) => now < a.t0 + a.dur + 50);
    const board = this.chess.board();
    for (const row of board)
      for (const cell of row) {
        if (!cell) continue;
        if (animating.has(cell.square)) continue;
        if (this.drag?.moved && this.drag.sq === cell.square) continue;
        const { x, y } = this.sqXY(cell.square);
        let dx = 0;
        if (this.shake?.sq === cell.square && now - this.shake.at < 300) dx = Math.round(Math.sin((now - this.shake.at) / 25) * 3);
        const spr = pieceSprite(cell.type as PieceType, this.fog ? 'ghost' : (cell.color as Side));
        if (this.fog) continue;
        g.drawImage(spr, x + (SQ - PW) / 2 + dx, y + SQ - PH - 3);
      }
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
          gx.box(x + ox, y + oy, 6, 6, PAL.forest);
      } else {
        gx.box(x + SQ / 2 - 4, y + SQ / 2 - 4, 8, 8, PAL.ink);
        gx.box(x + SQ / 2 - 3, y + SQ / 2 - 3, 6, 6, PAL.forest);
      }
    }
    for (const a of this.anims) {
      const k = Math.min(1, (now - a.t0) / a.dur);
      const e = 1 - (1 - k) * (1 - k);
      const x = a.from.x + (a.to.x - a.from.x) * e;
      const y = a.from.y + (a.to.y - a.from.y) * e - Math.sin(k * Math.PI) * 6;
      if (k < 1 && !this.fog) g.drawImage(pieceSprite(a.type, a.side), Math.round(x + (SQ - PW) / 2), Math.round(y + SQ - PH - 3));
    }
    if (this.drag?.moved) {
      const p = this.chess.get(this.drag.sq as Square);
      if (p) g.drawImage(pieceSprite(p.type as PieceType, p.color as Side, 2), this.drag.x - PW, this.drag.y - PH * 2 + 6);
    }
    if (now < this.frozenUntil) this.drawFrost(gx, now);
  }

  private ring(gx: Gfx, sq: string, c: string, t: number): void {
    const { x, y } = this.sqXY(sq);
    gx.frame(x, y, SQ, SQ, c, t);
  }

  /** Иней по доске: узор из «снежинок» по сетке, без полупрозрачности. */
  private drawFrost(gx: Gfx, now: number): void {
    for (let i = 0; i < 64; i++) {
      const fx = this.x + (i % 8) * SQ + ((i * 13) % 23) + 6;
      const fy = this.y + Math.floor(i / 8) * SQ + ((i * 7) % 19) + 8;
      const c = (i + (now >> 7)) % 5 === 0 ? PAL.white : PAL.cyan;
      gx.box(fx, fy - 2, 1, 5, c);
      gx.box(fx - 2, fy, 5, 1, c);
    }
    gx.frame(this.x, this.y, BOARD_PX, BOARD_PX, PAL.cyan, 3);
  }
}
