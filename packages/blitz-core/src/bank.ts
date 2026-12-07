import type { Puzzle } from './puzzle';
import type { Rng } from './rng';

export type PuzzleFilter = (p: Puzzle) => boolean;

export const isMate1 = (p: Puzzle) => p.themes.includes('mateIn1');
export const isShort = (p: Puzzle) => p.moves.length <= 4;

/**
 * Банк задач: отсортирован по рейтингу, выбор — ближайшие к нужной сложности, без повторов в матче.
 * Банк собирает `scripts/bank.ts` из базы Lichess (CC0), в репозитории — `data/bank.json`.
 */
export class Bank {
  readonly list: Puzzle[];
  private byId = new Map<string, Puzzle>();
  constructor(list: Puzzle[]) {
    this.list = [...list].sort((a, b) => a.rating - b.rating || (a.id < b.id ? -1 : 1));
    for (const p of this.list) this.byId.set(p.id, p);
  }
  get size(): number {
    return this.list.length;
  }
  get(id: string): Puzzle | undefined {
    return this.byId.get(id);
  }
  /** Индекс первой задачи с рейтингом ≥ r. */
  private lower(r: number): number {
    let lo = 0;
    let hi = this.list.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (this.list[m].rating < r) lo = m + 1;
      else hi = m;
    }
    return lo;
  }
  /**
   * Задача около рейтинга `target`: окно ±100, не нашлось — шире. `used` — уже показанные в матче.
   * Детерминированно при одном и том же Rng.
   */
  pick(target: number, rng: Rng, used: ReadonlySet<string> = new Set(), filter?: PuzzleFilter): Puzzle {
    for (const w of [100, 200, 400, 800, 4000]) {
      const a = this.lower(target - w);
      const b = this.lower(target + w);
      const pool: Puzzle[] = [];
      for (let i = a; i < b; i++) {
        const p = this.list[i];
        if (!used.has(p.id) && (!filter || filter(p))) pool.push(p);
      }
      if (pool.length) return rng.pick(pool);
    }
    // всё использовано — повтор лучше, чем пустой раунд
    const all = filter ? this.list.filter(filter) : this.list;
    return rng.pick(all.length ? all : this.list);
  }
}
