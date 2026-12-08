import { Chess } from 'chess.js';
import type { Square } from 'chess.js';
import { PAL, PLAYER_COLORS } from '@kto/assets';
import { RANKS, rankOf, viewOf } from '@kto/blitz-core';
import type { Puzzle, PuzzleView, RoundKind } from '@kto/blitz-core';
import { rankIcon } from './art';
import { audio } from './audio';
import type { Sfx } from './audio';
import { BOARD_PX, BoardView } from './board';
import { boardTheme, setBoardTheme } from './boards';
import type { BoardId } from './boards';
import { text } from './font';
import { fx } from './fx';
import { Gfx, W } from './gfx';
import type { Dict, Lang } from './locale';

/**
 * Повтор партии (прототип): ролик 360×640 (×3 = 1080×1920) из настоящей партии — крючок «Найдёшь мат?»,
 * три хода героя с бегущим временем, итог стола, призыв. Без частиц, салюта, тряски и вспышек: движутся только
 * фигуры и цифры. Кадры — по своему времени (не по часам страницы). Собирает видео `scripts/replay.mjs`.
 */
export const REPLAY_H = 640;
export const REPLAY_FPS = 30;

export interface ReplayMoment {
  n: number;
  kind: RoundKind;
  /** Задачи раунда (у «Молнии» — три, показываем последнюю). */
  puzzles: Puzzle[];
  /** Время героя, мс от показа доски. */
  ms: number;
  bonus: string[];
  /** Счёт до раунда. */
  before: number[];
}

export interface ReplayIn {
  lang: Lang;
  bot: string;
  theme: BoardId;
  hero: number;
  players: { nick: string; rating: number }[];
  target: number;
  scores: number[];
  winner: number;
  rating0: number;
  rating: number;
  moments: ReplayMoment[];
  /** Какой из моментов — крючок (самый быстрый). */
  hook: number;
}

const TXT = {
  ru: {
    club: 'БЛИЦ-КЛУБ',
    hookMate: 'НАЙДЁШЬ МАТ?',
    hookMove: 'НАЙДЁШЬ ХОД?',
    moveW: 'Ход белых',
    moveB: 'Ход чёрных',
    mateIn: (n: number) => `мат в ${n}`,
    winIn: (n: number) => `выигрыш в ${n}`,
    round: 'РАУНД',
    s: 'с',
    third: '3-й мат подряд',
    win: 'ПОБЕДА',
    place: (k: number) => `${k} МЕСТО`,
    rating: 'Рейтинг',
    cta: 'ОБГОНИ МЕНЯ',
    sub: 'Шахматные задачи наперегонки',
    tg: 'в Telegram',
  },
  en: {
    club: 'BLITZ CLUB',
    hookMate: 'FIND THE MATE?',
    hookMove: 'FIND THE MOVE?',
    moveW: 'White to move',
    moveB: 'Black to move',
    mateIn: (n: number) => `mate in ${n}`,
    winIn: (n: number) => `win in ${n}`,
    round: 'ROUND',
    s: 's',
    third: '3rd mate in a row',
    win: 'VICTORY',
    place: (k: number) => `${k}${k === 2 ? 'ND' : k === 3 ? 'RD' : 'TH'} PLACE`,
    rating: 'Rating',
    cta: 'BEAT MY TIME',
    sub: 'Chess puzzles, first one wins',
    tg: 'in Telegram',
  },
};

/** Тайминги, мс. */
const HOOK = 3000;
const OPP = 120;
const RUN_FROM = 450;
const RUN_MAX = 1800;
const MOVE = 320;
const HOLD = 1200;
const RESULT = 3200;
const CTA = 3000;

const BOARD_Y = 196;
const TOP = 30;

const fmt = (ms: number, lang: Lang) => {
  const s = (ms / 1000).toFixed(1);
  return lang === 'ru' ? s.replace('.', ',') : s;
};

interface Seg {
  m: ReplayMoment;
  view: PuzzleView;
  /** Ходы героя и ответы (без хода соперника в начале). */
  moves: string[];
  at: number;
  run: number;
  movesAt: number;
  doneAt: number;
  end: number;
}

interface Cue {
  at: number;
  sfx?: Sfx;
  fn?: (now: number) => void;
  done?: boolean;
}

export class Replay {
  readonly gx: Gfx;
  readonly frames: number;
  readonly end: number;
  private board = new BoardView();
  private segs: Seg[] = [];
  private cues: Cue[] = [];
  private t: (typeof TXT)['ru'];
  private hookView: PuzzleView;
  private resultAt: number;
  private ctaAt: number;

  constructor(
    root: HTMLElement,
    readonly r: ReplayIn,
    readonly d: Dict,
  ) {
    setBoardTheme(r.theme);
    this.gx = new Gfx(root, REPLAY_H);
    this.t = TXT[r.lang];
    const b = this.board;
    b.x = Math.floor((W - BOARD_PX) / 2);
    b.y = BOARD_Y;
    b.mode = 'off';
    b.calm = true;
    const hookM = r.moments[r.hook];
    this.hookView = viewOf(hookM.puzzles[hookM.puzzles.length - 1]);
    const cue = (at: number, sfx?: Sfx, fn?: (now: number) => void) => this.cues.push({ at, sfx, fn });

    // крючок: позиция самого быстрого хода стоит — зритель думает
    cue(0, undefined, (now) => {
      b.setPosition(this.hookView.fen, this.hookView.color);
      b.last = { from: this.hookView.last.slice(0, 2), to: this.hookView.last.slice(2, 4) };
      b.reveal(now);
    });
    for (let k = 0; k < 5; k++) cue(60 + k * 90, 'deal');
    for (let k = 0; k < 2; k++) cue(900 + k * 600, 'heart');

    let t = HOOK;
    for (const m of r.moments) {
      const p = m.puzzles[m.puzzles.length - 1];
      const view = viewOf(p);
      const moves = p.moves.slice(1);
      const run = Math.min(m.ms, RUN_MAX);
      const movesAt = t + RUN_FROM + run;
      const doneAt = movesAt + (moves.length - 1) * MOVE;
      const seg: Seg = { m, view, moves, at: t, run, movesAt, doneAt, end: doneAt + MOVE + HOLD };
      this.segs.push(seg);
      cue(t, 'whoosh', (now) => {
        b.setPosition(view.before, view.color);
        b.play(view.last, now + OPP, 220);
      });
      cue(t + OPP, 'reply');
      moves.forEach((mv, i) => {
        const at = movesAt + i * MOVE;
        const mine = i % 2 === 0;
        cue(at, mine ? 'move' : 'reply', (now) => b.play(mv, now, mine ? 180 : 220));
      });
      const mate = this.isMate(view.fen, moves);
      cue(doneAt + 200, m.bonus.includes('bolt') ? 'bolt' : 'roundWin', (now) => {
        if (mate) {
          const king = this.kingSquare();
          if (king) b.mated = { sq: king, at: now };
        }
      });
      if (mate) cue(doneAt + 200, 'mate');
      t = seg.end;
    }
    this.resultAt = t;
    const won = r.winner === r.hero;
    cue(t, won ? 'matchWin' : 'matchLose');
    this.ctaAt = t + RESULT;
    cue(this.ctaAt, 'whoosh');
    cue(this.ctaAt + 400, 'sticker');
    this.end = this.ctaAt + CTA;
    this.frames = Math.ceil((this.end / 1000) * REPLAY_FPS);
    this.cues.sort((a, c) => a.at - c.at);
  }

  private isMate(fen: string, moves: string[]): boolean {
    const c = new Chess(fen);
    try {
      for (const mv of moves) c.move({ from: mv.slice(0, 2), to: mv.slice(2, 4), promotion: (mv[4] as 'q' | undefined) ?? 'q' });
    } catch {
      return false;
    }
    return c.isCheckmate();
  }

  private kingSquare(): string | null {
    const c = this.board.chess;
    for (const row of c.board()) for (const cell of row) if (cell && cell.type === 'k' && cell.color === c.turn()) return cell.square as Square;
    return null;
  }

  frame(i: number): void {
    const now = (i * 1000) / REPLAY_FPS;
    for (const c of this.cues)
      if (!c.done && c.at <= now) {
        c.done = true;
        c.fn?.(c.at);
      }
    const gx = this.gx;
    const th = boardTheme();
    gx.box(0, 0, W, REPLAY_H, th.bg);
    if (th.bgCell !== th.bg) for (let y = 0; y < REPLAY_H; y += 16) for (let x = (y / 16) % 2 ? 16 : 0; x < W; x += 32) gx.box(x, y, 16, 16, th.bgCell);
    if (now < this.resultAt) {
      this.drawPlay(now);
      fx.draw(gx, now);
    } else if (now < this.ctaAt) this.drawResult(now);
    else this.drawCta(now);
  }

  /** Плашка-подложка под текстом поверх узора фона. */
  private strip(y: number, h: number): void {
    const g = this.gx.g;
    g.save();
    g.globalAlpha = 0.72;
    this.gx.box(0, y, W, h, PAL.ink);
    g.restore();
  }

  private drawPlay(now: number): void {
    const gx = this.gx;
    const g = gx.g;
    const t = this.t;
    const seg = this.segs.find((s) => now >= s.at && now < s.end);
    this.strip(TOP - 6, 150);
    text(g, t.club, W / 2, TOP, { color: PAL.amber, align: 'center' });
    if (!seg) {
      // крючок
      const v = this.hookView;
      text(g, v.mate ? t.hookMate : t.hookMove, W / 2, TOP + 26, { scale: 3, color: PAL.white, align: 'center' });
      const goal = v.mate ? t.mateIn(v.n) : t.winIn(v.n);
      text(g, `${v.color === 'w' ? t.moveW : t.moveB} · ${goal}`, W / 2, TOP + 64, { scale: 1, color: PAL.mist, align: 'center' });
      this.board.draw(gx, now);
      // таймер стоит на нуле, мигает двоеточие ожидания
      this.drawClock(0, false, now);
      return;
    }
    const m = seg.m;
    // особый раунд — крупно его название, номер раунда — мелко в строке под ним
    const kind = this.d.kind[m.kind];
    text(g, kind || `${t.round} ${m.n}`, W / 2, TOP + 26, { scale: 2, color: kind ? PAL.yellow : PAL.white, align: 'center' });
    const v = seg.view;
    const goal = v.mate ? t.mateIn(v.n) : t.winIn(v.n);
    const task = m.kind === 'lightning' ? t.third : `${v.color === 'w' ? t.moveW : t.moveB} · ${goal}`;
    const roundNo = `${t.round[0]}${t.round.slice(1).toLowerCase()} ${m.n}`;
    text(g, kind ? `${roundNo} · ${task}` : task, W / 2, TOP + 52, { color: PAL.mist, align: 'center' });
    const solved = now >= seg.doneAt + 200;
    const scores = m.before.slice();
    if (solved) scores[this.r.hero] = (scores[this.r.hero] ?? 0) + 1 + m.bonus.length;
    this.drawPlayers(TOP + 72, scores, solved ? seg.doneAt + 200 : -1, now);
    this.board.draw(gx, now);
    // время героя: бежит от нуля (длинные решения — ускоренно), на ходе — замирает
    const el = now - seg.at - RUN_FROM;
    const shown = el <= 0 ? 0 : el >= seg.run ? m.ms : Math.round((el / seg.run) * m.ms);
    this.drawClock(shown, el >= seg.run, now);
    if (solved) {
      const bonus = m.bonus.map((b) => this.d.bonus[b]).filter(Boolean)[0];
      if (bonus) {
        const y = BOARD_Y + BOARD_PX + 52;
        text(g, bonus.toUpperCase(), W / 2, y, { scale: 2, color: PAL.yellow, align: 'center' });
      }
    }
  }

  /** Часы под доской: «1,8 с» крупно. */
  private drawClock(ms: number, stopped: boolean, now: number): void {
    const g = this.gx.g;
    const y = BOARD_Y + BOARD_PX + 14;
    this.strip(y - 6, 66);
    const s = `${fmt(ms, this.r.lang)} ${this.t.s}`;
    const blink = !stopped && ms === 0 && (now >> 9) % 2 === 0;
    text(g, s, W / 2, y, { scale: 3, color: stopped ? PAL.yellow : blink ? PAL.slate : PAL.white, align: 'center' });
  }

  private drawPlayers(y: number, scores: number[], bumpAt: number, now: number): void {
    const gx = this.gx;
    const g = gx.g;
    const ps = this.r.players;
    const n = ps.length;
    const w = Math.floor((W - 8) / n);
    ps.forEach((p, i) => {
      const x = 4 + i * w;
      const me = i === this.r.hero;
      const bump = bumpAt >= 0 && me ? now - bumpAt : 1e9;
      gx.panel(x + 2, y, w - 4, 36, me ? PAL.dusk : PAL.night, PLAYER_COLORS[i] ?? PAL.white);
      g.drawImage(rankIcon(RANKS[rankOf(p.rating)].piece, 'w'), x + 6, y + 5);
      text(g, [...p.nick].slice(0, 8).join(''), x + 22, y + 6, { color: me ? PAL.yellow : PAL.white });
      text(g, String(scores[i] ?? 0), x + 22, y + 18, { scale: 2, color: bump < 700 ? PAL.yellow : PAL.white });
    });
  }

  private drawResult(now: number): void {
    const gx = this.gx;
    const g = gx.g;
    const t = this.t;
    const r = this.r;
    const el = now - this.resultAt;
    const order = r.players.map((p, i) => ({ ...p, i, s: r.scores[i] ?? 0 })).sort((a, b) => b.s - a.s);
    const place = order.findIndex((o) => o.i === r.hero) + 1;
    this.strip(TOP - 6, 420);
    text(g, t.club, W / 2, TOP, { color: PAL.amber, align: 'center' });
    text(g, place === 1 ? t.win : t.place(place), W / 2, TOP + 40, { scale: 4, color: place === 1 ? PAL.yellow : PAL.white, align: 'center' });
    order.forEach((o, k) => {
      if (el < 250 + k * 180) return;
      const y = TOP + 112 + k * 40;
      const me = o.i === r.hero;
      gx.panel(30, y - 8, W - 60, 32, me ? PAL.dusk : PAL.night, PLAYER_COLORS[o.i] ?? PAL.white);
      text(g, `${k + 1}`, 44, y, { scale: 2, color: PAL.slate });
      text(g, o.nick, 72, y, { scale: 2, color: me ? PAL.yellow : PAL.white });
      text(g, String(o.s), W - 44, y, { scale: 2, color: me ? PAL.yellow : PAL.white, align: 'right' });
    });
    const ry = TOP + 112 + order.length * 40 + 24;
    if (el > 900) {
      // рейтинг набегает
      const k = Math.min(1, (el - 900) / 700);
      const cur = Math.round(r.rating0 + (r.rating - r.rating0) * k);
      const dd = cur - r.rating0;
      text(g, `${t.rating} ${cur}`, W / 2 - 20, ry, { scale: 2, color: PAL.white, align: 'center' });
      text(g, `${dd >= 0 ? '+' : ''}${dd}`, W - 50, ry, { scale: 2, color: dd >= 0 ? PAL.green : PAL.red, align: 'right' });
      const rk = rankOf(cur);
      g.drawImage(rankIcon(RANKS[rk].piece, 'w'), W / 2 - 60, ry + 30);
      text(g, this.d.ranks[rk], W / 2 - 40, ry + 32, { color: PAL.mist });
    }
  }

  private drawCta(now: number): void {
    const gx = this.gx;
    const g = gx.g;
    const t = this.t;
    const el = now - this.ctaAt;
    this.strip(120, 300);
    text(g, t.club, W / 2, 160, { scale: 4, color: PAL.amber, align: 'center' });
    text(g, t.sub, W / 2, 206, { color: PAL.mist, align: 'center' });
    if (el > 400) {
      gx.panel(24, 250, W - 48, 60, PAL.amber, PAL.ink, PAL.umber);
      text(g, t.cta, W / 2, 260, { scale: 2, color: PAL.ink, outline: null, align: 'center' });
      text(g, `@${this.r.bot}`, W / 2, 286, { scale: 1, color: PAL.ink, outline: null, align: 'center' });
    }
    text(g, t.tg, W / 2, 340, { color: PAL.slate, align: 'center' });
  }

  async sound(rate = 48000): Promise<AudioBuffer> {
    const ctx = new OfflineAudioContext(2, Math.ceil((this.end / 1000) * rate), rate);
    const a = audio();
    a.record(ctx);
    const n = this.segs.length;
    a.score('match', 0, this.resultAt / 1000, (s) => Math.max(0, Math.min(1, ((s * 1000 - HOOK) / Math.max(1, this.resultAt - HOOK)) * (n >= 3 ? 1 : 0.6))));
    a.score('menu', (this.resultAt + 900) / 1000, this.end / 1000);
    for (const c of this.cues) if (c.sfx) a.play(c.sfx, c.at / 1000);
    return ctx.startRendering();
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
