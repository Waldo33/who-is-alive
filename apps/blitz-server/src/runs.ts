import { BRIEF_MS, briefOf, Rng, Solve, viewOf } from '@kto/blitz-core';
import type { Bank, Puzzle, ServerMsg } from '@kto/blitz-core';

/** Забег целиком — для передачи соседнему экземпляру при выкладке (задачи — по id банка). */
export interface RunSnap {
  kind: RunKind;
  ids: string[];
  i: number;
  total: number;
  wrongs: number;
  times: number[];
  cur: number;
  /** Сколько мс уже идёт текущая задача. */
  elapsed: number;
  delay?: number;
  coach?: boolean;
  ghost?: number[];
  code?: string;
}

/**
 * Одиночные забеги по пяти задачам: «Задачник дня» (одни задачи у всех на сутки, одна попытка)
 * и «Вызов» (свои пять задач со своим временем — друг проходит их же против «призрака»).
 * Время считает сервер от показа задачи; ошибка — +5 с, не решил за минуту — +минута и дальше.
 */
export const RUN_PUZZLE_MS = 60_000;
export const WRONG_PENALTY_MS = 5_000;
export const RUN_LEN = 5;

export type RunKind = 'daily' | 'challenge';

export class Run {
  i = 0;
  solve: Solve;
  shownAt: number;
  total = 0;
  wrongs = 0;
  /** Время по задачам, мс (со штрафами). */
  times: number[] = [];
  private cur = 0;
  private preparing = false;

  constructor(
    readonly kind: RunKind,
    readonly puzzles: Puzzle[],
    now: number,
    /** Вызов: время владельца по задачам. */
    readonly ghost?: number[],
    /** Вызов: код (принимаем чужой) или пусто (создаём свой). */
    readonly code?: string,
    readonly coach = false,
  ) {
    this.solve = new Solve(puzzles[0]);
    this.preparing = this.coach;
    this.shownAt = now + (this.coach ? BRIEF_MS : 0);
  }

  snap(now: number): RunSnap {
    return { kind: this.kind, ids: this.puzzles.map((p) => p.id), i: this.i, total: this.total, wrongs: this.wrongs, times: [...this.times], cur: this.cur, coach: this.coach, delay: Math.max(0, this.shownAt - now), elapsed: Math.max(0, now - this.shownAt), ghost: this.ghost, code: this.code };
  }

  /** Забег от соседа. null — снимок кривой или задач нет в этом банке. */
  static fromSnap(x: unknown, bank: Bank, now: number): Run | null {
    const s = x as RunSnap;
    const num = (v: unknown, max: number) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;
    const nums = (a: unknown, n: number) => Array.isArray(a) && a.length <= n && a.every((v) => num(v, 1e8));
    if (!s || (s.kind !== 'daily' && s.kind !== 'challenge') || !Array.isArray(s.ids) || s.ids.length !== RUN_LEN) return null;
    if (!num(s.i, RUN_LEN - 1) || !num(s.total, 1e8) || !num(s.wrongs, 1000) || !num(s.cur, 1e8) || !num(s.elapsed, 1e8) || !nums(s.times, RUN_LEN) || s.times.length !== s.i) return null;
    if (s.ghost !== undefined && !nums(s.ghost, RUN_LEN)) return null;
    if (s.code !== undefined && (typeof s.code !== 'string' || !/^[A-Za-z0-9]{6}$/.test(s.code))) return null;
    const ps = s.ids.map((id) => (typeof id === 'string' ? bank.get(id) : undefined));
    if (ps.some((p) => !p)) return null;
    const r = new Run(s.kind, ps as Puzzle[], now - s.elapsed, s.ghost, s.code, s.coach === true);
    r.preparing = r.coach && !!s.delay && num(s.delay, BRIEF_MS);
    r.shownAt = now - s.elapsed + (r.preparing ? s.delay! : 0);
    r.i = s.i;
    r.total = s.total;
    r.wrongs = s.wrongs;
    r.times = [...s.times];
    r.cur = s.cur;
    r.solve = new Solve(r.puzzles[r.i]);
    return r;
  }

  get done(): boolean {
    return this.i >= this.puzzles.length;
  }

  /** Текущая задача (и при возвращении после обрыва — с начала задачи, время идёт). */
  msg(now: number): ServerMsg {
    if (this.preparing && now < this.shownAt) return { t: 'prepare', brief: briefOf(this.puzzles[this.i]), ms: this.shownAt - now };
    this.preparing = false;
    this.solve = new Solve(this.puzzles[this.i]);
    return { t: 'run', kind: this.kind, i: this.i, of: this.puzzles.length, view: viewOf(this.puzzles[this.i]), ms: this.total + this.cur + Math.max(0, now - this.shownAt), ghost: this.ghost };
  }

  private next(now: number, spent: number): ServerMsg | null {
    this.times.push(spent);
    this.total += spent;
    this.cur = 0;
    this.i++;
    if (this.done) return null;
    this.solve = new Solve(this.puzzles[this.i]);
    this.preparing = this.coach;
    this.shownAt = now + (this.coach ? BRIEF_MS : 0);
    return this.msg(now);
  }

  /** Ход. Возвращает сообщения телефону; задача решена — следующая (или конец: done). */
  move(uci: string, now: number): ServerMsg[] {
    if (this.done || this.preparing) return [];
    const r = this.solve.step(uci);
    if (r.r === 'wrong') {
      this.wrongs++;
      this.cur += WRONG_PENALTY_MS;
      return [{ t: 'wrong', slot: 0, ms: 0, out: false }];
    }
    if (r.r === 'ok') return [{ t: 'reply', reply: r.reply, fen: r.fen }];
    const n = this.next(now, this.cur + Math.max(0, now - this.shownAt));
    return n ? [n] : [];
  }

  /** Минута прошла — задача не решена: штраф и следующая. */
  tick(now: number): ServerMsg[] {
    if (this.preparing && now >= this.shownAt) {
      this.shownAt = now;
      return [this.msg(now)];
    }
    if (this.done || now - this.shownAt < RUN_PUZZLE_MS) return [];
    this.wrongs++;
    const n = this.next(now, this.cur + RUN_PUZZLE_MS + WRONG_PENALTY_MS);
    return [{ t: 'timeout', n: this.i, solution: this.puzzles[this.i - 1].moves.slice(1) }, ...(n ? [n] : [])];
  }
}

/** Пять задач «Вызова» около рейтинга игрока: чуть легче и по нарастающей. */
export function challengeSet(bank: Bank, rating: number, seed: number): Puzzle[] {
  const rng = new Rng(seed);
  const used = new Set<string>();
  const out: Puzzle[] = [];
  for (let k = 0; k < RUN_LEN; k++) {
    const p = bank.pick(rating - 250 + k * 80, rng, used);
    used.add(p.id);
    out.push(p);
  }
  return out;
}
