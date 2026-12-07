/**
 * Рейтинг решения задач (Эло против рейтинга задачи, как считает Lichess для задач — упрощённо).
 * Игроку показываем не число, а шахматный разряд (решение: тон «шахматный клуб»).
 */
export const START_RATING = 700;

/** Результат раунда для игрока: решил первым — 1, ошибся — 0, не успел — 0,5 (сведений нет). */
export function rateRound(rating: number, games: number, puzzle: number, result: 0 | 0.5 | 1): number {
  const k = games < 30 ? 40 : games < 200 ? 24 : 16;
  const e = 1 / (1 + 10 ** ((puzzle - rating) / 400));
  return Math.max(100, Math.min(3200, Math.round(rating + k * (result - e))));
}

export interface Rank {
  id: string;
  /** С какого рейтинга. */
  from: number;
  /** Фигура значка разряда (статус в Telegram, бейдж в профиле). */
  piece: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
}

export const RANKS: readonly Rank[] = [
  { id: 'novice', from: 0, piece: 'p' },
  { id: 'r3', from: 800, piece: 'p' },
  { id: 'r2', from: 1000, piece: 'n' },
  { id: 'r1', from: 1200, piece: 'b' },
  { id: 'cm', from: 1500, piece: 'r' },
  { id: 'master', from: 1800, piece: 'q' },
  { id: 'gm', from: 2100, piece: 'k' },
];

export function rankOf(rating: number): number {
  let i = 0;
  while (i + 1 < RANKS.length && rating >= RANKS[i + 1].from) i++;
  return i;
}

/** Доля пути до следующего разряда, 0..1 (полоска в профиле). */
export function rankProgress(rating: number): number {
  const i = rankOf(rating);
  if (i + 1 >= RANKS.length) return 1;
  const a = RANKS[i].from;
  const b = RANKS[i + 1].from;
  return Math.max(0, Math.min(1, (rating - a) / (b - a)));
}
