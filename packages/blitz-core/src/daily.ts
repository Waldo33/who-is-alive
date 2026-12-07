import type { Bank } from './bank';
import { isMate1 } from './bank';
import type { MatchSummary } from './match';
import type { Puzzle } from './puzzle';
import { hashSeed, Rng } from './rng';

/**
 * Привычка (как «Смена» и «План на день» в Массовке, docs/casual.md): серия дней, «Задачник дня» — пять
 * задач, одинаковых у всех, и два задания дня по зерну дня. Сутки — по Москве (UTC+3), как в Массовке.
 */

const DAY = 86_400_000;
const MSK = 3 * 3_600_000;

/** Номер суток по Москве. */
export function dayOf(ms: number): number {
  return Math.floor((ms + MSK) / DAY);
}

/** Сколько мс до конца московских суток. */
export function msToDayEnd(ms: number): number {
  return (dayOf(ms) + 1) * DAY - MSK - ms;
}

/** «Задачник дня»: рейтинги задач — от мата в 1 до задачи на 1600. */
export const DAILY_RATINGS = [600, 850, 1100, 1350, 1600] as const;

export function dailySet(bank: Bank, day: number): Puzzle[] {
  const rng = new Rng(hashSeed(`daily:${day}`));
  const used = new Set<string>();
  return DAILY_RATINGS.map((r) => {
    const p = bank.pick(r, rng, used);
    used.add(p.id);
    return p;
  });
}

/**
 * Задача дня для ролика (Shorts, TikTok: «Найдёшь мат за 3 секунды?», apps/blitz-web/scripts/short.mjs):
 * мат в 1 ход рейтингом SHORT_MIN..SHORT_MAX. Задачи идут по кругу в одном перемешанном порядке — повтор
 * не раньше, чем кончится весь круг (сотни дней). Задачи Задачника этого дня пропускаем: ролик его не портит.
 */
export const SHORT_MIN = 900;
export const SHORT_MAX = 1600;

export function shortPuzzle(bank: Bank, day: number): Puzzle {
  const pool = bank.list.filter((p) => isMate1(p) && p.rating >= SHORT_MIN && p.rating <= SHORT_MAX);
  if (!pool.length) throw new Error('в банке нет матов в 1 для ролика');
  // перемешать один раз и навсегда (зерно постоянное): день N — N-я задача круга
  const rng = new Rng(hashSeed('short'));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const daily = new Set(dailySet(bank, day).map((p) => p.id));
  const n = pool.length;
  for (let k = 0; k < n; k++) {
    const p = pool[(((day + k) % n) + n) % n];
    if (!daily.has(p.id)) return p;
  }
  return pool[((day % n) + n) % n];
}

// ——— Серия дней ———

/** Отметки серии: стикеры и поздравления. */
export const STREAK_MARKS = [3, 7, 14, 30] as const;
/** «Отложенная партия» спасает пропущенный день: 1 на старте, +1 за 7 дней подряд, не больше 2. */
export const MAX_SPARE = 2;

export interface Streak {
  /** Последний засчитанный день. */
  last: number;
  days: number;
  best: number;
  spare: number;
}

export const newStreak = (): Streak => ({ last: -1, days: 0, best: 0, spare: 1 });

export interface StreakResult {
  s: Streak;
  /** День засчитан впервые сегодня. */
  counted: boolean;
  /** Отложенная партия спасла пропуск. */
  saved: boolean;
  /** Достигнута отметка (3/7/14/30). */
  mark: number;
}

/** Засчитать день (доигран матч или пройден Задачник). Чистая функция. */
export function markDay(prev: Streak, day: number): StreakResult {
  const s = { ...prev };
  if (s.last === day) return { s, counted: false, saved: false, mark: 0 };
  let saved = false;
  if (s.last === day - 1) s.days++;
  else if (s.last === day - 2 && s.spare > 0) {
    s.spare--;
    s.days++;
    saved = true;
  } else s.days = 1;
  s.last = day;
  s.best = Math.max(s.best, s.days);
  if (s.days % 7 === 0) s.spare = Math.min(MAX_SPARE, s.spare + 1);
  const mark = (STREAK_MARKS as readonly number[]).includes(s.days) ? s.days : 0;
  return { s, counted: true, saved, mark };
}

/** Серия под угрозой: вчера играл, сегодня ещё нет (для напоминания бота). */
export function streakAtRisk(s: Streak, day: number): boolean {
  return s.days >= 2 && s.last === day - 1;
}

/** Серия на экране сегодня (пропуск больше дня без запаса — уже 0). */
export function streakNow(s: Streak, day: number): number {
  if (s.last >= day - 1) return s.days;
  if (s.last === day - 2 && s.spare > 0) return s.days;
  return 0;
}

// ——— Задания дня ———

export interface TaskDef {
  id: string;
  goal: number;
  /** Сколько засчитать за матч (события вне матча — вызов — считает сервер отдельно). */
  of?: (m: MatchSummary) => number;
  social?: boolean;
}

export const TASKS: readonly TaskDef[] = [
  { id: 'fast5', goal: 1, of: (m) => (m.fastest > 0 && m.fastest <= 5000 ? 1 : 0) },
  { id: 'streak3', goal: 1, of: (m) => (m.bestStreak >= 3 ? 1 : 0) },
  { id: 'fork2', goal: 2, of: (m) => m.themes.fork ?? 0 },
  { id: 'pin2', goal: 2, of: (m) => m.themes.pin ?? 0 },
  { id: 'mate2x3', goal: 3, of: (m) => m.themes.mateIn2 ?? 0 },
  { id: 'clean', goal: 1, of: (m) => (m.wrongs === 0 && m.wins > 0 ? 1 : 0) },
  { id: 'lightning', goal: 1, of: (m) => m.kinds.lightning ?? 0 },
  { id: 'fog', goal: 1, of: (m) => m.kinds.fog ?? 0 },
  { id: 'find', goal: 1, of: (m) => m.kinds.find ?? 0 },
  { id: 'comeback', goal: 1, of: (m) => (m.comeback ? 1 : 0) },
  { id: 'wins10', goal: 10, of: (m) => m.wins },
  { id: 'friend', goal: 1, of: (m) => (m.humans >= 2 ? 1 : 0), social: true },
  { id: 'challenge', goal: 1, social: true },
];

export const DAILY_TASK = 'daily';

/** План дня: Задачник + два задания, одинаковые у всех; не больше одного «с друзьями». */
export function planFor(day: number): string[] {
  const rng = new Rng(hashSeed(`plan:${day}`));
  const first = rng.pick(TASKS);
  const rest = TASKS.filter((t) => t.id !== first.id && !(first.social && t.social));
  return [DAILY_TASK, first.id, rng.pick(rest).id];
}

export interface Plan {
  day: number;
  prog: Record<string, number>;
  /** Весь план выполнен (награда выдана). */
  done: boolean;
}

export const taskGoal = (id: string): number => (id === DAILY_TASK ? 1 : (TASKS.find((t) => t.id === id)?.goal ?? 1));

export function planToday(prev: Plan | undefined, day: number): Plan {
  return prev && prev.day === day ? { ...prev, prog: { ...prev.prog } } : { day, prog: {}, done: false };
}

export interface PlanResult {
  plan: Plan;
  /** Задания, выполненные этим шагом. */
  finished: string[];
  /** Весь план выполнен этим шагом. */
  complete: boolean;
}

function bump(plan: Plan, id: string, n: number, day: number, finished: string[]): void {
  if (n <= 0 || !planFor(day).includes(id)) return;
  const goal = taskGoal(id);
  const was = plan.prog[id] ?? 0;
  if (was >= goal) return;
  plan.prog[id] = Math.min(goal, was + n);
  if (plan.prog[id] >= goal) finished.push(id);
}

function close(plan: Plan, day: number, finished: string[]): PlanResult {
  const all = planFor(day).every((id) => (plan.prog[id] ?? 0) >= taskGoal(id));
  const complete = all && !plan.done;
  if (all) plan.done = true;
  return { plan, finished, complete };
}

/** Матч доигран: засчитать задания дня. */
export function planMatch(prev: Plan | undefined, day: number, m: MatchSummary): PlanResult {
  const plan = planToday(prev, day);
  const finished: string[] = [];
  for (const t of TASKS) if (t.of) bump(plan, t.id, t.of(m), day, finished);
  return close(plan, day, finished);
}

/** Событие вне матча: Задачник пройден (`daily`) или вызов принят (`challenge`). */
export function planEvent(prev: Plan | undefined, day: number, id: string): PlanResult {
  const plan = planToday(prev, day);
  const finished: string[] = [];
  bump(plan, id, 1, day, finished);
  return close(plan, day, finished);
}
