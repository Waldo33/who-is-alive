import { Chess } from 'chess.js';
import type { Square } from 'chess.js';
import { PAL } from '@kto/assets';
import { viewOf } from '@kto/blitz-core';
import type { Puzzle, PuzzleView } from '@kto/blitz-core';
import { BOLT, BOLT_PAL, drawMask, pieceSprite } from './art';
import { audio } from './audio';
import type { Sfx } from './audio';
import { BOARD_PX, BoardView } from './board';
import { measure, text } from './font';
import { fx } from './fx';
import { Gfx } from './gfx';
import type { Dict } from './locale';
import { PW } from './pieces';
import { FPS, moveText } from './short';

/**
 * Ролики для YouTube Shorts «в рамке»: мат в 1 (3 с), мат в 2 (10 с), вилка (7 с). Кадр 540×960 (×2 = 1080×1920),
 * всё важное — внутри рамки безопасной зоны Shorts (сверху шапка, справа лайки и комментарии, снизу название и
 * канал), рамка видна в кадре. Сценарий: крючок → ход соперника → отсчёт → «Время! Пиши ход в комменты» →
 * решение разыгрывается на доске (с ответами соперника) → карточка «Ищи в Telegram». Время — своё, как в short.ts.
 */
export type YtTopic = 'mate1' | 'mate2' | 'fork';
export const YT_SEC: Record<YtTopic, number> = { mate1: 3, mate2: 10, fork: 7 };

export const YT_W = 540;
export const YT_H = 960;
/** Безопасная зона Shorts в точках кадра 540×960 (на 1080×1920 — вдвое больше). */
export const SAFE = { x: 28, y: 70, w: 410, h: 640 };
const CX = SAFE.x + SAFE.w / 2;
const BOARD_X = Math.round(CX - BOARD_PX / 2);
const BOARD_Y = 206;
/** Пауза между ходами решения. */
const STEP = 750;

interface Cue {
  at: number;
  sfx?: Sfx;
  fn?: (now: number) => void;
  done?: boolean;
}

export class Yt {
  readonly gx: Gfx;
  readonly view: PuzzleView;
  readonly frames: number;
  private board = new BoardView();
  private cues: Cue[] = [];
  private line: string;
  private T: { hook2: number; opp: number; count: number; time: number; solve: number; land: number; card: number; button: number; end: number };

  constructor(
    root: HTMLElement,
    readonly topic: YtTopic,
    readonly puzzle: Puzzle,
    readonly d: Dict,
    readonly bot: string,
  ) {
    this.gx = new Gfx(root, YT_H, YT_W);
    this.view = viewOf(puzzle);
    const sol = puzzle.moves.slice(1);
    // запись решения: Фh7+ Крg8 Лh8#
    const c = new Chess(this.view.fen);
    const caps: boolean[] = [];
    this.line = sol
      .map((u) => {
        const t = moveText(c.fen(), u, d.short.pieces);
        caps.push(!!c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: (u[4] as 'q' | undefined) ?? 'q' }).captured);
        return t;
      })
      .join(' ');
    const sec = YT_SEC[topic];
    const count = 1600;
    const time = count + sec * 1000;
    const solve = time + 1900;
    const land = solve + (sol.length - 1) * STEP + 300;
    const card = land + 2600;
    this.T = { hook2: 250, opp: 1000, count, time, solve, land, card, button: card + 450, end: card + 3500 };
    const T = this.T;
    this.frames = Math.ceil((T.end / 1000) * FPS);
    const b = this.board;
    b.x = BOARD_X;
    b.y = BOARD_Y;
    b.mode = 'off';
    b.setPosition(this.view.before, this.view.color);
    const cue = (at: number, sfx?: Sfx, fn?: (now: number) => void) => this.cues.push({ at, sfx, fn });
    cue(0, 'whoosh');
    cue(T.hook2, 'whoosh');
    cue(200, undefined, (now) => b.reveal(now));
    for (let k = 0; k < 5; k++) cue(260 + k * 90, 'deal');
    cue(T.opp, 'reply', (now) => b.play(this.view.last, now, 220));
    for (let k = 0; k < sec; k++) {
      cue(count + k * 1000, 'tick');
      // сердце — на последних трёх секундах
      if (sec - k <= 3) cue(count + k * 1000, 'heart');
    }
    cue(time, 'wrong', (now) => {
      fx.flash = { until: now + 700, c: PAL.red };
      fx.shake(now, 2, 250);
    });
    cue(time + 400, 'whoosh');
    for (let t = time + 800; t < solve - 200; t += 550) cue(t, 'heart');
    sol.forEach((u, k) => {
      const at = solve + k * STEP;
      const mine = k % 2 === 0;
      const last = k === sol.length - 1;
      cue(at, mine ? 'move' : 'reply', (now) => b.play(u, now, mine ? 300 : 220));
      if (caps[k] && !last) cue(at + 300, 'capture');
      if (last) cue(at + 300, this.isMate() ? 'mate' : 'capture', (now) => this.finale(now, u));
    });
    cue(T.land + 300, 'roundWin', (now) => fx.burst(CX, BOARD_Y + 40, now, 50));
    cue(T.card, 'whoosh');
    cue(T.button, 'sticker');
    this.cues.sort((a, z) => a.at - z.at);
  }

  private isMate(): boolean {
    return this.topic !== 'fork';
  }

  private finale(now: number, uci: string): void {
    const b = this.board;
    if (this.isMate()) {
      const ch = b.chess;
      let king: string | null = null;
      for (const row of ch.board()) for (const cell of row) if (cell && cell.type === 'k' && cell.color === ch.turn()) king = cell.square as Square;
      if (king) b.mated = { sq: king, at: now };
      const at = king ? b.sqXY(king) : { x: CX, y: BOARD_Y + BOARD_PX / 2 };
      fx.burst(at.x + 21, at.y + 21, now, 60, undefined, 1.3);
    } else {
      const at = b.sqXY(uci.slice(2, 4));
      fx.burst(at.x + 21, at.y + 21, now, 60, undefined, 1.3);
      fx.ring(at.x + 21, at.y + 21, now, PAL.yellow, 12, 70, 500);
    }
    fx.shake(now, 4, 350);
    fx.flash = { until: now + 900, c: PAL.green };
  }

  private pop(now: number, at: number, h = 18): number | null {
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
    gx.box(0, 0, YT_W, YT_H, PAL.ink);
    for (let y = 0; y < YT_H; y += 16) for (let x = (y / 16) % 2 ? 16 : 0; x < YT_W; x += 32) gx.box(x, y, 16, 16, PAL.night);
    const sh = fx.offset(now);
    g.save();
    g.translate(sh.x, sh.y);
    this.drawFrame();
    if (now < this.T.card) {
      this.drawTop(now);
      this.board.draw(gx, now);
      text(g, `@${this.bot}`, CX, 600, { scale: 2, color: PAL.mist, align: 'center' });
      text(g, this.d.short.every, CX, 630, { color: PAL.slate, align: 'center' });
    } else this.drawCard(now);
    fx.draw(gx, now);
    g.restore();
  }

  /** Рамка безопасной зоны: латунь, уголки. */
  private drawFrame(): void {
    const gx = this.gx;
    const { x, y, w, h } = SAFE;
    gx.box(x - 8, y - 8, w + 16, h + 16, PAL.ink);
    gx.frame(x - 6, y - 6, w + 12, h + 12, PAL.umber, 2);
    gx.frame(x - 4, y - 4, w + 8, h + 8, PAL.amber, 2);
    for (const [cx, cy] of [
      [x - 8, y - 8],
      [x + w + 2, y - 8],
      [x - 8, y + h + 2],
      [x + w + 2, y + h + 2],
    ])
      gx.box(cx, cy, 6, 6, PAL.yellow);
    gx.box(x - 2, y - 2, w + 4, h + 4, PAL.ink);
  }

  private drawTop(now: number): void {
    const g = this.gx.g;
    const y = this.d.yt;
    const T = this.T;
    const sec = YT_SEC[this.topic];
    if (now < T.time) {
      const a = this.pop(now, 0);
      if (a !== null) text(g, y.hook1[this.topic], CX, 80 + a, { scale: 3, color: PAL.white, align: 'center' });
      const b = this.pop(now, T.hook2);
      if (b !== null) text(g, y.hook2(sec), CX, 110 + b, { scale: 3, color: PAL.amber, align: 'center' });
    } else if (now < T.land) {
      const a = this.pop(now, T.time);
      if (a !== null) text(g, this.d.short.bigTime, CX, 80 + a, { scale: 3, color: PAL.red, align: 'center' });
      const b = this.pop(now, T.time + 400, 6);
      if (b !== null) text(g, this.d.short.bigComment, CX, 116 + b, { scale: 2, color: PAL.yellow, align: 'center' });
    } else {
      const a = this.pop(now, T.land);
      if (a !== null) {
        text(g, y.done[this.topic], CX, 80 + a, { scale: 3, color: PAL.green, align: 'center' });
        const sc = measure(this.line, 2) <= SAFE.w - 20 ? 2 : 1;
        text(g, this.line, CX, 114 + a + (sc === 1 ? 4 : 0), { scale: sc, color: PAL.white, align: 'center' });
      }
    }
    // строка хода и отсчёт
    const left = SAFE.x + 12;
    text(g, this.view.color === 'w' ? this.d.moveW : this.d.moveB, left, 146, { scale: 2, color: this.view.color === 'w' ? PAL.white : PAL.slate });
    text(g, y.task[this.topic], left, 166, { color: PAL.mist });
    const el = now - T.count;
    const total = sec * 1000;
    const right = SAFE.x + SAFE.w - 12;
    if (el >= 0 && el < total) {
      const n = sec - Math.floor(el / 1000);
      const scale = el % 1000 < 80 ? 5 : 4;
      const col = n > 3 ? PAL.white : n === 3 ? PAL.white : n === 2 ? PAL.yellow : PAL.red;
      text(g, String(n), right, 146 - (scale - 4) * 4, { scale, color: col, align: 'right' });
    } else if (el >= total && now < T.solve && ((now - T.time) >> 7) % 2 === 0) text(g, '0', right, 146, { scale: 4, color: PAL.red, align: 'right' });
    const bw = SAFE.w - 24;
    this.gx.box(left, 186, bw, 6, PAL.night);
    if (el < total) {
      const k = el < 0 ? 1 : 1 - el / total;
      this.gx.box(left + 1, 187, Math.round((bw - 2) * k), 4, k > 0.66 ? PAL.green : k > 0.33 ? PAL.amber : PAL.red);
    }
  }

  private drawCard(now: number): void {
    const gx = this.gx;
    const g = gx.g;
    const s = this.d.short;
    const T = this.T;
    const sway = Math.round(Math.sin(now / 260) * 2);
    g.drawImage(pieceSprite('k', 'w', 3), CX - (PW * 3) / 2 - 10, 130 + sway);
    drawMask(g, BOLT, CX + 30, 126, BOLT_PAL, 4);
    text(g, this.d.big.title, CX, 250, { scale: 4, color: PAL.amber, align: 'center' });
    text(g, s.sub, CX, 296, { color: PAL.mist, align: 'center' });
    const b = this.pop(now, T.button, 24);
    if (b !== null) {
      const pulse = Math.floor((now - T.button) / 400) % 2 === 0 ? 0 : 2;
      gx.panel(SAFE.x + 14 - pulse, 340 + b - pulse, SAFE.w - 28 + pulse * 2, 64 + pulse * 2, PAL.amber, PAL.ink, PAL.umber);
      text(g, s.bigFind, CX, 350 + b, { scale: 2, color: PAL.ink, outline: null, align: 'center' });
      text(g, `@${this.bot}`, CX, 376 + b, { scale: 2, color: PAL.white, align: 'center' });
    }
    text(g, s.every, CX, 450, { color: PAL.slate, align: 'center' });
  }

  async sound(rate = 48000): Promise<AudioBuffer> {
    const T = this.T;
    const ctx = new OfflineAudioContext(2, Math.ceil((T.end / 1000) * rate), rate);
    const a = audio();
    a.record(ctx);
    const total = YT_SEC[this.topic] * 1000;
    a.score('match', 0.2, T.land / 1000, (t) => Math.max(0, Math.min(1, (t * 1000 - T.count) / total)));
    a.score('menu', (T.land + 700) / 1000, T.end / 1000);
    for (const c of this.cues) if (c.sfx) a.play(c.sfx, c.at / 1000);
    return ctx.startRendering();
  }

  meta(link: { shorts: string; tiktok: string }): Record<string, string> {
    const y = this.d.yt;
    return {
      id: this.puzzle.id,
      answer: this.line,
      title: y.title(this.topic, this.view.color),
      description: y.desc(this.topic, link.shorts),
      comment: y.comment(link.shorts),
      tiktok: '',
    };
  }
}
