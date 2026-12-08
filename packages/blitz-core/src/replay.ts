import type { RoundKind } from './match';
import type { Puzzle } from './puzzle';

/**
 * «Видео партии»: какие ходы героя попадут в ролик (apps/blitz-web/src/replay.ts рисует его, монтирует
 * сервер — apps/blitz-server/src/replays.ts). Данные — только серверные: события матча, а не слова телефона.
 */

/** Раунд, который взял герой. */
export interface ReplayWin {
  n: number;
  kind: RoundKind;
  /** Задачи раунда (у «Молнии» — три, в ролике — последняя). */
  puzzles: Puzzle[];
  /** Время героя, мс от показа доски. */
  ms: number;
  bonus: string[];
  /** Счёт до раунда. */
  before: number[];
}

/** Всё, что нужно ролику: состав, итог и до трёх ходов героя. */
export interface ReplayData {
  hero: number;
  players: { nick: string; rating: number }[];
  target: number;
  scores: number[];
  winner: number;
  rating0: number;
  rating: number;
  moments: ReplayWin[];
  /** Какой из моментов — крючок «Найдёшь мат?» (самый быстрый). */
  hook: number;
}

/** Сколько ходов в ролике (длина — от партии: 1 ход ≈ 13 с, 3 — ≈ 21 с). */
export const REPLAY_MOMENTS = 3;

const loud = (w: ReplayWin) => w.bonus.length + (w.kind !== 'normal' ? 1 : 0);

/**
 * Ходы для ролика: самый быстрый (он же крючок), самый «громкий» (бонус или особый раунд), решающий
 * (последний взятый) — по порядку партии. Нет взятых раундов — ролика нет (null).
 */
export function pickMoments(wins: readonly ReplayWin[]): { moments: ReplayWin[]; hook: number } | null {
  if (!wins.length) return null;
  const fastest = wins.reduce((a, b) => (b.ms < a.ms ? b : a));
  const rest = wins.filter((w) => w !== fastest);
  const top = [...rest].sort((a, b) => loud(b) - loud(a) || a.ms - b.ms)[0];
  const last = rest.filter((w) => w !== top).at(-1);
  const moments = [fastest, top, last].filter((w): w is ReplayWin => !!w).slice(0, REPLAY_MOMENTS).sort((a, b) => a.n - b.n);
  return { moments, hook: moments.indexOf(fastest) };
}
