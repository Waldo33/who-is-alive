import type { Square } from 'chess.js';
import { PAL } from '@kto/assets';
import { viewOf } from '@kto/blitz-core';
import type { Puzzle, PuzzleView } from '@kto/blitz-core';
import { FLAME, FLAME_PAL, drawMask, pieceSprite } from './art';
import { audio } from './audio';
import type { Sfx } from './audio';
import { BOARD_PX, BoardView } from './board';
import { text } from './font';
import { fx } from './fx';
import { Gfx } from './gfx';
import type { Dict } from './locale';
import { PW } from './pieces';
import { FPS, moveText } from './short';

/**
 * Ролик для TikTok «Остановись и прогрей свой аккаунт»: «Стоп!» → три мата в 1 ход по 3 секунды с градусником
 * прогрева → «Аккаунт прогрет! Пиши счёт в комменты» → «Ищи в Telegram: @бот».
 *
 * Кадр 540×960 (×2 = 1080×1920): всё важное — внутри рамки безопасной зоны TikTok (сверху шапка «Подписки / Для
 * вас», справа кнопки лайков, снизу ник и подпись), сама рамка видна в кадре. Время — своё, как в short.ts.
 */
export const WARM_W = 540;
export const WARM_H = 960;
/** Безопасная зона TikTok в точках кадра 540×960 (на 1080×1920 — вдвое больше). */
export const SAFE = { x: 28, y: 70, w: 410, h: 640 };
const CX = SAFE.x + SAFE.w / 2;

const INTRO = 2800;
const PUZ = 4700;
/** Внутри задачи (от её начала): доска падает, отсчёт, ход-ответ, мат. */
const P = { count: 500, solve: 3500, land: 3800 };
const COUNT_MS = P.solve - P.count;
const N = 3;
const CARD = INTRO + PUZ * N;
const BUTTON = CARD + 700;
const END = CARD + 4200;
const BOARD_X = Math.round(CX - BOARD_PX / 2);
const BOARD_Y = 186;

interface Cue {
  at: number;
  sfx?: Sfx;
  fn?: (now: number) => void;
  done?: boolean;
}

export class Warm {
  readonly gx: Gfx;
  readonly frames = Math.ceil((END / 1000) * FPS);
  private board = new BoardView();
  private views: PuzzleView[];
  private answers: string[];
  private cues: Cue[] = [];
  /** Сколько задач уже решено на экране (градусник). */
  private solved = 0;
  private cur = -1;

  constructor(
    root: HTMLElement,
    readonly puzzles: Puzzle[],
    readonly d: Dict,
    readonly bot: string,
  ) {
    this.gx = new Gfx(root, WARM_H, WARM_W);
    this.views = puzzles.map(viewOf);
    this.answers = puzzles.map((p, i) => moveText(this.views[i].fen, p.moves[1], d.short.pieces));
    const b = this.board;
    b.x = BOARD_X;
    b.y = BOARD_Y;
    b.mode = 'off';
    const cue = (at: number, sfx?: Sfx, fn?: (now: number) => void) => this.cues.push({ at, sfx, fn });
    cue(0, 'special', (now) => fx.shake(now, 4, 300));
    cue(500, 'whoosh');
    cue(900, 'whoosh');
    cue(1500, 'tap');
    cue(1900, 'tap');
    this.views.forEach((v, i) => {
      const s = INTRO + i * PUZ;
      cue(s, 'whoosh', (now) => {
        this.cur = i;
        b.setPosition(v.fen, v.color);
        b.last = { from: v.last.slice(0, 2), to: v.last.slice(2, 4) };
        b.reveal(now);
      });
      for (let k = 0; k < 4; k++) cue(s + 60 + k * 90, 'deal');
      for (let k = 0; k < 3; k++) {
        cue(s + P.count + k * 1000, 'tick');
        cue(s + P.count + k * 1000, 'heart');
      }
      cue(s + P.solve, 'move', (now) => b.play(puzzles[i].moves[1], now, 300));
      cue(s + P.land, 'mate', (now) => {
        const king = this.kingSquare();
        if (king) b.mated = { sq: king, at: now };
        this.solved = i + 1;
        fx.shake(now, 3, 300);
        fx.flash = { until: now + 700, c: PAL.green };
        const at = king ? b.sqXY(king) : { x: CX, y: BOARD_Y + BOARD_PX / 2 };
        fx.burst(at.x + 21, at.y + 21, now, 40, [PAL.yellow, PAL.amber, PAL.orange, PAL.red, PAL.white], 1.1);
      });
      cue(s + P.land + 250, i === N - 1 ? 'bolt' : 'roundWin');
    });
    cue(CARD, 'matchWin', (now) => fx.burst(CX, 200, now, 70, undefined, 1.4));
    cue(BUTTON, 'sticker');
    this.cues.sort((a, c) => a.at - c.at);
  }

  private kingSquare(): string | null {
    const c = this.board.chess;
    for (const row of c.board()) for (const cell of row) if (cell && cell.type === 'k' && cell.color === c.turn()) return cell.square as Square;
    return null;
  }

  private pop(now: number, at: number, h = 20): number | null {
    if (now < at) return null;
    const k = (now - at) / 200;
    if (k >= 1) return 0;
    return k < 0.7 ? Math.round(-h * (1 - k / 0.7) ** 2) : Math.round(-3 * Math.sin(((k - 0.7) / 0.3) * Math.PI));
  }

  frame(i: number): void {
    const now = (i * 1000) / FPS;
    for (const c of this.cues)
      if (!c.done && c.at <= now) {
        c.done = true;
        c.fn?.(c.at);
      }
    const gx = this.gx;
    const g = gx.g;
    gx.box(0, 0, WARM_W, WARM_H, PAL.ink);
    for (let y = 0; y < WARM_H; y += 16) for (let x = (y / 16) % 2 ? 16 : 0; x < WARM_W; x += 32) gx.box(x, y, 16, 16, PAL.night);
    const sh = fx.offset(now);
    g.save();
    g.translate(sh.x, sh.y);
    this.drawFrame(now);
    if (now < INTRO) this.drawIntro(now);
    else if (now < CARD) this.drawPuzzle(now);
    else this.drawCard(now);
    fx.draw(gx, now);
    g.restore();
  }

  /** Рамка безопасной зоны: латунь по краю, уголки, огонёк прогрева горит ярче к концу. */
  private drawFrame(now: number): void {
    const gx = this.gx;
    const { x, y, w, h } = SAFE;
    gx.box(x - 8, y - 8, w + 16, h + 16, PAL.ink);
    gx.frame(x - 6, y - 6, w + 12, h + 12, PAL.umber, 2);
    gx.frame(x - 4, y - 4, w + 8, h + 8, PAL.amber, 2);
    const hot = this.solved / N;
    const corner = hot >= 1 && (now >> 7) % 2 ? PAL.yellow : hot > 0.5 ? PAL.orange : PAL.amber;
    for (const [cx, cy] of [
      [x - 8, y - 8],
      [x + w + 2, y - 8],
      [x - 8, y + h + 2],
      [x + w + 2, y + h + 2],
    ])
      gx.box(cx, cy, 6, 6, corner);
    gx.box(x - 2, y - 2, w + 4, h + 4, PAL.ink);
  }

  private drawIntro(now: number): void {
    const g = this.gx.g;
    const w = this.d.warm;
    const blink = now < 900 && (now >> 7) % 2 ? PAL.yellow : PAL.red;
    const a = this.pop(now, 0, 30);
    if (a !== null) text(g, w.bigStop, CX, 120 + a, { scale: 6, color: blink, align: 'center' });
    const b = this.pop(now, 500);
    if (b !== null) text(g, w.bigWarm1, CX, 214 + b, { scale: 4, color: PAL.white, align: 'center' });
    const c = this.pop(now, 900);
    if (c !== null) text(g, w.bigWarm2, CX, 260 + c, { scale: 3, color: PAL.amber, align: 'center' });
    // огонь под королём
    const sway = Math.round(Math.sin(now / 200) * 2);
    g.drawImage(pieceSprite('k', 'w', 4), CX - (PW * 4) / 2, 330 + sway);
    drawMask(g, FLAME, CX - 36 + ((now >> 7) % 2), 456, FLAME_PAL, 8);
    const d1 = this.pop(now, 1500);
    if (d1 !== null) text(g, w.rule1, CX, 570 + d1, { scale: 2, color: PAL.white, align: 'center' });
    const d2 = this.pop(now, 1900);
    if (d2 !== null) text(g, w.rule2, CX, 598 + d2, { scale: 2, color: PAL.mist, align: 'center' });
  }

  private drawPuzzle(now: number): void {
    const gx = this.gx;
    const g = gx.g;
    const w = this.d.warm;
    const i = this.cur;
    const v = this.views[i];
    const s = INTRO + i * PUZ;
    const el = now - s;
    text(g, w.bigN(i + 1), SAFE.x + 14, 90, { scale: 3, color: PAL.amber });
    text(g, v.color === 'w' ? this.d.moveW : this.d.moveB, SAFE.x + 14, 124, { scale: 2, color: v.color === 'w' ? PAL.white : PAL.slate });
    text(g, this.d.mateIn(1), SAFE.x + 14, 146, { color: PAL.mist });
    // отсчёт справа
    const c = el - P.count;
    if (c >= 0 && c < COUNT_MS) {
      const n = 3 - Math.floor(c / 1000);
      const scale = c % 1000 < 80 ? 7 : 6;
      text(g, String(n), SAFE.x + SAFE.w - 34, 98 - (scale - 6) * 4, { scale, color: n === 3 ? PAL.white : n === 2 ? PAL.yellow : PAL.red, align: 'center' });
    }
    const bw = SAFE.w - 28;
    gx.box(SAFE.x + 14, 162, bw, 8, PAL.night);
    if (c < COUNT_MS) {
      const left = c < 0 ? 1 : 1 - c / COUNT_MS;
      gx.box(SAFE.x + 15, 163, Math.round((bw - 2) * left), 6, left > 0.66 ? PAL.green : left > 0.33 ? PAL.amber : PAL.red);
    }
    this.board.draw(gx, now);
    // ответ под доской
    const a = this.pop(now, s + P.land);
    if (a !== null) text(g, `${this.d.short.bigMate} ${this.answers[i]}`, CX, 548 + a, { scale: 3, color: PAL.green, align: 'center' });
    this.drawHeat(now, 600);
  }

  /** Градусник прогрева: три деления, огоньки за решённые задачи. */
  private drawHeat(now: number, y: number): void {
    const gx = this.gx;
    const g = gx.g;
    text(g, this.d.warm.heat, SAFE.x + 14, y, { scale: 2, color: PAL.orange });
    const pct = `${Math.round((this.solved / N) * 100)}%`;
    text(g, pct, SAFE.x + SAFE.w - 14, y, { scale: 2, color: this.solved === N ? PAL.yellow : PAL.white, align: 'right' });
    const bx = SAFE.x + 14;
    const bw = SAFE.w - 28;
    gx.panel(bx, y + 24, bw, 22, PAL.ink, PAL.umber, null);
    const fill = Math.round(((bw - 6) * this.solved) / N);
    const cols = [PAL.amber, PAL.orange, PAL.red];
    for (let k = 0; k < this.solved; k++) {
      const x0 = bx + 3 + Math.round(((bw - 6) * k) / N);
      const x1 = bx + 3 + Math.round(((bw - 6) * (k + 1)) / N);
      gx.box(x0, y + 27, x1 - x0, 16, cols[k]);
    }
    // язычки пламени над заполненной частью
    if (fill > 0) for (let x = bx + 6; x < bx + 3 + fill - 6; x += 18) gx.box(x + ((now >> 7) % 2) * 2, y + 22 - ((x >> 3) % 2) * 2, 4, 4, PAL.yellow);
    for (let k = 1; k < N; k++) gx.box(bx + 3 + Math.round(((bw - 6) * k) / N), y + 27, 2, 16, PAL.ink);
  }

  private drawCard(now: number): void {
    const gx = this.gx;
    const g = gx.g;
    const w = this.d.warm;
    const s = this.d.short;
    const a = this.pop(now, CARD, 30);
    if (a !== null) text(g, w.bigDone, CX, 96 + a, { scale: 3, color: (now >> 7) % 2 ? PAL.yellow : PAL.orange, align: 'center' });
    drawMask(g, FLAME, CX - 36 + ((now >> 7) % 2), 140, FLAME_PAL, 8);
    this.solved = N;
    this.drawHeat(now, 240);
    text(g, w.score1, CX, 318, { scale: 2, color: PAL.white, align: 'center' });
    text(g, w.score2, CX, 344, { scale: 2, color: PAL.yellow, align: 'center' });
    text(g, '0 · 1 · 2 · 3', CX, 376, { scale: 3, color: PAL.amber, align: 'center' });
    const b = this.pop(now, BUTTON, 24);
    if (b !== null) {
      const pulse = Math.floor((now - BUTTON) / 400) % 2 === 0 ? 0 : 2;
      gx.panel(SAFE.x + 14 - pulse, 446 + b - pulse, SAFE.w - 28 + pulse * 2, 64 + pulse * 2, PAL.amber, PAL.ink, PAL.umber);
      text(g, s.bigFind, CX, 456 + b, { scale: 2, color: PAL.ink, outline: null, align: 'center' });
      text(g, `@${this.bot}`, CX, 482 + b, { scale: 2, color: PAL.white, align: 'center' });
    }
    text(g, this.d.big.title, CX, 566, { scale: 3, color: PAL.amber, align: 'center' });
    text(g, s.sub, CX, 604, { color: PAL.mist, align: 'center' });
  }

  async sound(rate = 48000): Promise<AudioBuffer> {
    const ctx = new OfflineAudioContext(2, Math.ceil((END / 1000) * rate), rate);
    const a = audio();
    a.record(ctx);
    a.score('match', 0, CARD / 1000, (t) => {
      const ms = t * 1000 - INTRO;
      if (ms < 0) return 0.3;
      return Math.max(0, Math.min(1, ((ms % PUZ) - P.count) / COUNT_MS));
    });
    a.score('menu', (CARD + 900) / 1000, END / 1000);
    for (const c of this.cues) if (c.sfx) a.play(c.sfx, c.at / 1000);
    return ctx.startRendering();
  }

  meta(link: { shorts: string; tiktok: string }): Record<string, string> {
    return {
      id: this.puzzles.map((p) => p.id).join(','),
      answer: this.answers.join(', '),
      title: this.d.warm.caption(link.tiktok),
      description: this.d.warm.caption(link.tiktok),
      comment: this.d.warm.comment(link.tiktok),
      tiktok: this.d.warm.caption(link.tiktok),
    };
  }
}
