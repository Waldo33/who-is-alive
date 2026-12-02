import type { DailyId } from './locale';

/**
 * Задание дня: одно на день, одинаковое у всех — выбор по дате (YYYY-MM-DD). Здесь, в ядре, потому что
 * им пользуются и клиент (прогресс в браузере), и бот (напоминание о задании дня).
 */
export const DAILY_TASKS: readonly { id: DailyId; n: number }[] = [
  { id: 'win', n: 1 },
  { id: 'kill', n: 15 },
  { id: 'harv', n: 3000 },
  { id: 'build', n: 6 },
  { id: 'play', n: 2 },
];

export function dailyPick(day: string): { id: DailyId; n: number } {
  let h = 0;
  for (const c of day) h = (h * 31 + c.charCodeAt(0)) | 0;
  return DAILY_TASKS[Math.abs(h) % DAILY_TASKS.length];
}
