import { Rng, Solve, viewOf } from '@kto/blitz-core';
import type { Bank, Puzzle, ServerMsg } from '@kto/blitz-core';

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

  constructor(
    readonly kind: RunKind,
    readonly puzzles: Puzzle[],
    now: number,
    /** Вызов: время владельца по задачам. */
    readonly ghost?: number[],
    /** Вызов: код (принимаем чужой) или пусто (создаём свой). */
    readonly code?: string,
  ) {
    this.solve = new Solve(puzzles[0]);
    this.shownAt = now;
  }

  get done(): boolean {
    return this.i >= this.puzzles.length;
  }

  /** Текущая задача (и при возвращении после обрыва — с начала задачи, время идёт). */
  msg(now: number): ServerMsg {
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
    this.shownAt = now;
    return this.msg(now);
  }

  /** Ход. Возвращает сообщения телефону; задача решена — следующая (или конец: done). */
  move(uci: string, now: number): ServerMsg[] {
    if (this.done) return [];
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
