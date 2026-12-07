import { Chess } from 'chess.js';
import type { Square } from 'chess.js';
import { PAL } from '@kto/assets';
import { viewOf } from '@kto/blitz-core';
import type { Puzzle, PuzzleView } from '@kto/blitz-core';
import { BOLT, BOLT_PAL, drawMask, pieceSprite } from './art';
import { audio } from './audio';
import type { Sfx } from './audio';
import { BOARD_PX, BoardView } from './board';
import { text } from './font';
import { fx } from './fx';
import { Gfx, W } from './gfx';
import type { Dict } from './locale';
import { PW } from './pieces';

/**
 * Ролик дня для YouTube Shorts и TikTok: «Найдёшь мат за 3 секунды?». Кадр 360×640 (×3 = 1080×1920),
 * всё рисует код игры — та же доска, фигуры, эффекты и звук, что в партии. Кадры идут по своему времени
 * (не по часам страницы): одно зерно — один и тот же ролик. Собирает видео `scripts/short.mjs`.
 *
 * Сценарий (мс): крючок и фигуры падают на доску → ход соперника → отсчёт 3-2-1 → «Время! Пиши ход
 * в комменты» → ответ: мат, король падает, салют → карточка «Ищи в Telegram: @бот».
 */
export const SHORT_H = 640;
export const FPS = 30;

const T = {
  hook2: 250,
  reveal: 200,
  opp: 1000,
  count: 1600,
  time: 4600,
  prompt: 5000,
  solve: 6800,
  land: 7100,
  card: 10000,
  button: 10450,
  end: 13500,
};
const COUNT_MS = T.time - T.count;
const BOARD_Y = 192;
/** Сдвиг верхней части вниз: сверху кадр закрывает шапка Shorts и TikTok. */
const TOP = 22;
const MOVE_DUR = 300;

/** Запись хода для подписи: Qh7# → Фh7# (по-русски). */
export function moveText(fen: string, uci: string, pieces: Record<string, string>): string {
  const c = new Chess(fen);
  const mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: (uci[4] as 'q' | undefined) ?? 'q' });
  return mv.san.replace(/^[KQRBN]/, (p) => pieces[p] ?? p).replace(/=([QRBN])/, (_, p: string) => `=${pieces[p] ?? p}`);
}

interface Cue {
  at: number;
  sfx?: Sfx;
  fn?: (now: number) => void;
  done?: boolean;
}

export class Short {
  readonly gx: Gfx;
  readonly view: PuzzleView;
  readonly answer: string;
  readonly frames = Math.ceil((T.end / 1000) * FPS);
  private board = new BoardView();
  private cues: Cue[] = [];
  private mateText = '';

  constructor(
    root: HTMLElement,
    readonly puzzle: Puzzle,
    readonly d: Dict,
    readonly bot: string,
    readonly dayN: number,
  ) {
    this.gx = new Gfx(root, SHORT_H);
    this.view = viewOf(puzzle);
    this.answer = puzzle.moves[1];
    this.mateText = moveText(this.view.fen, this.answer, d.short.pieces);
    const b = this.board;
    b.x = Math.floor((W - BOARD_PX) / 2);
    b.y = BOARD_Y;
    b.setPosition(this.view.before, this.view.color);
    b.mode = 'off';
    const cue = (at: number, sfx?: Sfx, fn?: (now: number) => void) => this.cues.push({ at, sfx, fn });
    cue(0, 'whoosh');
    cue(T.hook2, 'whoosh');
    cue(T.reveal, undefined, (now) => b.reveal(now));
    // фигуры стучат о доску, пока падают волной
    for (let k = 0; k < 5; k++) cue(T.reveal + 60 + k * 90, 'deal');
    cue(T.opp, 'reply', (now) => b.play(this.view.last, now, 220));
    for (let k = 0; k < 3; k++) {
      cue(T.count + k * 1000, 'tick');
      cue(T.count + k * 1000, 'heart');
    }
    cue(T.time, 'wrong', (now) => {
      fx.flash = { until: now + 700, c: PAL.red };
      fx.shake(now, 2, 250);
    });
    cue(T.prompt, 'whoosh');
    // пауза перед ответом: сердце бьётся чаще
    for (let t = T.prompt + 400; t < T.solve - 200; t += 550) cue(t, 'heart');
    cue(T.solve, 'move', (now) => b.play(this.answer, now, MOVE_DUR));
    cue(T.land, 'mate', (now) => {
      const king = this.kingSquare();
      if (king) b.mated = { sq: king, at: now };
      fx.shake(now, 4, 350);
      fx.flash = { until: now + 900, c: PAL.green };
      const at = king ? b.sqXY(king) : { x: W / 2, y: BOARD_Y + BOARD_PX / 2 };
      fx.burst(at.x + 21, at.y + 21, now, 60, undefined, 1.3);
    });
    cue(T.land + 300, 'roundWin', (now) => fx.burst(W / 2, BOARD_Y + 40, now, 50));
    cue(T.card, 'whoosh');
    cue(T.button, 'sticker');
    this.cues.sort((a, b2) => a.at - b2.at);
  }

  /** Клетка короля стороны, получившей мат. */
  private kingSquare(): string | null {
    const c = this.board.chess;
    for (const row of c.board()) for (const cell of row) if (cell && cell.type === 'k' && cell.color === c.turn()) return cell.square as Square;
    return null;
  }

  /** Нарисовать кадр i (по порядку: события ролика срабатывают по мере хода времени). */
  frame(i: number): void {
    const now = (i * 1000) / FPS;
    for (const c of this.cues) if (!c.done && c.at <= now) {
      c.done = true;
      c.fn?.(c.at);
    }
    const gx = this.gx;
    const g = gx.g;
    gx.box(0, 0, W, SHORT_H, PAL.ink);
    for (let y = 0; y < SHORT_H; y += 16) for (let x = (y / 16) % 2 ? 16 : 0; x < W; x += 32) gx.box(x, y, 16, 16, PAL.night);
    const sh = fx.offset(now);
    g.save();
    g.translate(sh.x, sh.y);
    this.drawTop(now);
    this.board.draw(gx, now);
    fx.draw(gx, now);
    // подпись внизу: бот виден весь ролик (в TikTok ссылки в описании не нажимаются)
    text(g, `@${this.bot}`, W / 2, BOARD_Y + BOARD_PX + 16, { color: PAL.mist, align: 'center' });
    g.restore();
    if (now >= T.card) this.drawCard(now);
  }

  /** Подпрыгивание надписи при появлении: сдвиг по y, null — ещё не появилась. */
  private pop(now: number, at: number, h = 18): number | null {
    if (now < at) return null;
    const k = (now - at) / 200;
    if (k >= 1) return 0;
    return k < 0.7 ? Math.round(-h * (1 - k / 0.7) ** 2) : Math.round(-3 * Math.sin(((k - 0.7) / 0.3) * Math.PI));
  }

  private drawTop(now: number): void {
    const g = this.gx.g;
    const s = this.d.short;
    text(g, s.day(this.dayN), W / 2, TOP + 8, { color: PAL.slate, align: 'center' });
    if (now < T.time) {
      const a = this.pop(now, 0);
      if (a !== null) text(g, s.bigHook1, W / 2, TOP + 36 + a, { scale: 3, color: PAL.white, align: 'center' });
      const b = this.pop(now, T.hook2);
      if (b !== null) text(g, s.bigHook2, W / 2, TOP + 68 + b, { scale: 3, color: PAL.amber, align: 'center' });
    } else if (now < T.solve) {
      const a = this.pop(now, T.time);
      if (a !== null) text(g, s.bigTime, W / 2, TOP + 36 + a, { scale: 3, color: PAL.red, align: 'center' });
      const b = this.pop(now, T.prompt);
      if (b !== null) {
        text(g, s.bigComment, W / 2, TOP + 72 + b, { scale: 2, color: PAL.yellow, align: 'center' });
      }
    } else {
      const a = this.pop(now, T.land);
      if (a !== null) {
        text(g, s.bigMate, W / 2, TOP + 36 + a, { scale: 3, color: PAL.green, align: 'center' });
        text(g, `${s.answer}: ${this.mateText}`, W / 2, TOP + 72 + a, { scale: 2, color: PAL.white, align: 'center' });
      }
    }
    // строка хода и отсчёт
    const side = this.view.color === 'w' ? this.d.moveW : this.d.moveB;
    text(g, side, 14, TOP + 118, { scale: 2, color: this.view.color === 'w' ? PAL.white : PAL.slate });
    text(g, this.d.mateIn(1), 14, TOP + 138, { color: PAL.mist });
    const el = now - T.count;
    if (el >= 0 && el < COUNT_MS) {
      const n = 3 - Math.floor(el / 1000);
      const k = (el % 1000) / 1000;
      const scale = k < 0.08 ? 6 : 5;
      const col = n === 3 ? PAL.white : n === 2 ? PAL.yellow : PAL.red;
      text(g, String(n), W - 30, TOP + 112 - (scale - 5) * 4, { scale, color: col, align: 'center' });
    } else if (el >= COUNT_MS && now < T.solve && ((now - T.time) >> 7) % 2 === 0) {
      text(g, '0', W - 30, TOP + 112, { scale: 5, color: PAL.red, align: 'center' });
    }
    // полоса времени
    const bw = W - 28;
    this.gx.box(14, TOP + 152, bw, 6, PAL.ink);
    if (el < COUNT_MS) {
      const left = el < 0 ? 1 : 1 - el / COUNT_MS;
      const col = left > 0.66 ? PAL.green : left > 0.33 ? PAL.amber : PAL.red;
      this.gx.box(15, TOP + 153, Math.round((bw - 2) * left), 4, col);
    }
  }

  /** Финальная карточка: въезжает снизу, крупно — куда идти. */
  private drawCard(now: number): void {
    const gx = this.gx;
    const g = gx.g;
    const s = this.d.short;
    const k = Math.min(1, (now - T.card) / 260);
    const e = 1 - (1 - k) * (1 - k);
    const oy = Math.round(SHORT_H * (1 - e));
    g.save();
    g.translate(0, oy);
    gx.box(0, 0, W, SHORT_H, PAL.ink);
    for (let y = 0; y < SHORT_H; y += 16) for (let x = (y / 16) % 2 ? 16 : 0; x < W; x += 32) gx.box(x, y, 16, 16, PAL.night);
    gx.box(0, 0, W, 4, PAL.amber);
    // король покачивается, рядом молния
    const sway = Math.round(Math.sin(now / 260) * 2);
    g.drawImage(pieceSprite('k', 'w', 3), W / 2 - (PW * 3) / 2 - 10, 96 + sway);
    drawMask(g, BOLT, W / 2 + 30, 92, BOLT_PAL, 4);
    text(g, this.d.big.title, W / 2, 214, { scale: 4, color: PAL.amber, align: 'center' });
    text(g, s.sub, W / 2, 258, { color: PAL.mist, align: 'center' });
    const b = this.pop(now, T.button, 24);
    if (b !== null) {
      const pulse = Math.floor((now - T.button) / 400) % 2 === 0 ? 0 : 2;
      gx.panel(24 - pulse, 300 + b - pulse, W - 48 + pulse * 2, 52 + pulse * 2, PAL.amber, PAL.ink, PAL.umber);
      text(g, s.bigFind, W / 2, 308 + b, { scale: 2, color: PAL.ink, outline: null, align: 'center' });
      text(g, `@${this.bot}`, W / 2, 330 + b, { scale: 2, color: PAL.white, align: 'center' });
    }
    text(g, s.every, W / 2, 384, { color: PAL.slate, align: 'center' });
    g.restore();
  }

  /** Звук ролика: тот же синтез игры в OfflineAudioContext. */
  async sound(rate = 48000): Promise<AudioBuffer> {
    const ctx = new OfflineAudioContext(2, Math.ceil((T.end / 1000) * rate), rate);
    const a = audio();
    a.record(ctx);
    // партия — до ответа (после «Время!» — на пределе), после мата — клубный лаунж до конца
    a.score('match', T.reveal / 1000, T.solve / 1000, (t) => Math.max(0, Math.min(1, (t * 1000 - T.count) / COUNT_MS)));
    a.score('menu', (T.land + 700) / 1000, T.end / 1000);
    for (const c of this.cues) if (c.sfx) a.play(c.sfx, c.at / 1000);
    return ctx.startRendering();
  }

  /** Тексты для публикации (название, описание, закреплённый комментарий) и ответ. */
  meta(link: { shorts: string; tiktok: string }): Record<string, string> {
    const s = this.d.short;
    const side = this.view.color;
    return {
      id: this.puzzle.id,
      answer: this.mateText,
      title: s.title(this.dayN, side),
      description: s.desc(side, link.shorts),
      comment: s.comment(link.shorts),
      tiktok: s.tiktok(side),
    };
  }
}

/** AudioBuffer → WAV 16 бит (base64) — забирает scripts/short.mjs. */
export function wavBase64(buf: AudioBuffer): string {
  const ch = buf.numberOfChannels;
  const n = buf.length;
  const data = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  data.setUint32(4, 36 + n * ch * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, ch, true);
  data.setUint32(24, buf.sampleRate, true);
  data.setUint32(28, buf.sampleRate * ch * 2, true);
  data.setUint16(32, ch * 2, true);
  data.setUint16(34, 16, true);
  str(36, 'data');
  data.setUint32(40, n * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++)
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, chans[c][i]));
      data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  const bytes = new Uint8Array(data.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
