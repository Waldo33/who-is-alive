import { RANKS } from './rating';

/**
 * Статусы — эмодзи-статус Telegram (WebApp.setEmojiStatus, нужен Premium), как «Значки» Массовки.
 * Набор эмодзи `blitz_badges_by_<бот>` собирает бот сам (apps/blitz-server › badges.ts).
 */
export interface BadgeDef {
  id: string;
  /** Эмодзи-заменитель в наборе. */
  emoji: string;
}

export const BADGES: readonly BadgeDef[] = [
  ...['p', 'n', 'b', 'r', 'q', 'k'].map((piece) => ({ id: `rank_${piece}`, emoji: '♟' })),
  { id: 'bolt', emoji: '⚡' },
  { id: 'daybest', emoji: '🏆' },
  { id: 'streak30', emoji: '🔥' },
];

export interface BadgeStats {
  rating: number;
  /** Решений быстрее 3 с за всё время. */
  bolts: number;
  /** Лучшее время Задачника дня — сегодня у этого игрока (на сутки). */
  dayBest: boolean;
  bestStreak: number;
}

/** Открытые статусы. Статус разряда — фигура текущего разряда и все младшие. */
export function badgesOf(s: BadgeStats): string[] {
  const out: string[] = [];
  const pieces: string[] = [];
  for (const r of RANKS) if (s.rating >= r.from && !pieces.includes(r.piece)) pieces.push(r.piece);
  for (const p of pieces) out.push(`rank_${p}`);
  if (s.bolts >= 10) out.push('bolt');
  if (s.dayBest) out.push('daybest');
  if (s.bestStreak >= 30) out.push('streak30');
  return out;
}
