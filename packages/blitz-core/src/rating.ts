/** Одинаковое начальное значение для двух независимых рейтингов. */
export const START_RATING = 700;

interface Standing {
  rating0: number;
  score: number;
}

const clampRating = (rating: number) => Math.max(100, Math.min(3200, rating));
const expected = (rating: number, other: number) => 1 / (1 + 10 ** ((other - rating) / 400));

/** Один матч — один пересчёт. Усредняем попарные результаты, включая ничьи по очкам. */
export function matchRatings(players: readonly Standing[]): number[] {
  return players.map(({ rating0, score }, i) => {
    if (players.length < 2) return rating0;
    let sum = 0;
    let first = true;
    for (const [j, rival] of players.entries()) {
      if (j === i) continue;
      if (score <= rival.score) first = false;
      const result = score === rival.score ? 0.5 : score > rival.score ? 1 : 0;
      sum += result - expected(rating0, rival.rating0);
    }
    const change = Math.round(48 * sum / (players.length - 1));
    return clampRating(rating0 + (first ? Math.max(1, change) : change));
  });
}

/** Скрытая оценка тактики. Опоздание без ошибки пропускаем целиком. */
export function rateRound(rating: number, games: number, puzzle: number, result: 0 | 1): number {
  const k = games < 30 ? 40 : games < 200 ? 24 : 16;
  return clampRating(Math.round(rating + k * (result - expected(rating, puzzle))));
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
