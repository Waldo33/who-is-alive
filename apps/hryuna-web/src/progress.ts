import type { DailyId } from '@kto/hryuna-core';

/**
 * Прогресс игрока между матчами — повод вернуться (docs/hryuna.md › Возвращение):
 *  - «Слава»: копится за каждый матч (за поражение тоже), уровни дают звания;
 *  - задание дня: одно на день, одинаковое у всех (выбор по дате), за выполнение — бонус славы;
 *  - цели первых матчей («за руку»): 5 шагов, пройденные не повторяются;
 *  - выбранная сложность ботов.
 * Хранится в браузере (localStorage): это не деньги и не рейтинг, подделка ничего не даёт.
 */
export type BotsLevel = 0 | 1 | 2;

export interface Progress {
  glory: number;
  matches: number;
  wins: number;
  /** День задания (YYYY-MM-DD по местному времени) и прогресс по нему. */
  day: string;
  dp: number;
  dd: boolean;
  /** Сколько целей первых матчей пройдено (из GOALS_N). */
  goals: number;
  bots?: BotsLevel;
}

export interface MatchStats {
  win: boolean;
  killed: number;
  harv: number;
  built: number;
}

export interface MatchReward {
  gain: number;
  levelUp: boolean;
  /** Задание дня выполнено этим матчем. */
  dailyNow: boolean;
  daily: { id: DailyId; n: number; p: number; done: boolean };
}

const KEY = 'hry:prog';
export const GOALS_N = 5;
export const DAILY_BONUS = 50;
/** Порог славы для уровня i+1 (уровень 1 — с нуля). */
export const LEVELS = [0, 50, 150, 300, 500, 800, 1200, 1700, 2300, 3000] as const;

const DAILIES: { id: DailyId; n: number; of: (s: MatchStats) => number }[] = [
  { id: 'win', n: 1, of: (s) => (s.win ? 1 : 0) },
  { id: 'kill', n: 15, of: (s) => s.killed },
  { id: 'harv', n: 3000, of: (s) => s.harv },
  { id: 'build', n: 6, of: (s) => s.built },
  { id: 'play', n: 2, of: () => 1 },
];

const fresh = (): Progress => ({ glory: 0, matches: 0, wins: 0, day: '', dp: 0, dd: false, goals: 0 });

export function today(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Задание дня: по дате, у всех одно и то же. */
export function dailyOf(day: string): (typeof DAILIES)[number] {
  let h = 0;
  for (const c of day) h = (h * 31 + c.charCodeAt(0)) | 0;
  return DAILIES[Math.abs(h) % DAILIES.length];
}

export function levelOf(glory: number): { n: number; from: number; to: number } {
  let n = 1;
  while (n < LEVELS.length && glory >= LEVELS[n]) n++;
  return { n, from: LEVELS[n - 1], to: LEVELS[n] ?? LEVELS[n - 1] };
}

export function loadProgress(): Progress {
  let p = fresh();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Progress> | null;
    if (raw && typeof raw === 'object') p = { ...p, ...raw };
  } catch {
    /* приватный режим или мусор — с нуля */
  }
  for (const k of ['glory', 'matches', 'wins', 'dp', 'goals'] as const) if (!Number.isFinite(p[k]) || p[k] < 0) p[k] = 0;
  if (p.bots !== 0 && p.bots !== 1 && p.bots !== 2) delete p.bots;
  // новый день — новое задание
  const d = today();
  if (p.day !== d) {
    p.day = d;
    p.dp = 0;
    p.dd = false;
  }
  return p;
}

export function saveProgress(p: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* приватный режим — прогресс живёт до закрытия */
  }
}

/** Сложность ботов: выбранная или лёгкие для первых двух матчей. */
export function botsChoice(p = loadProgress()): BotsLevel {
  return p.bots ?? (p.matches < 2 ? 0 : 1);
}

export function setBots(b: BotsLevel): void {
  const p = loadProgress();
  p.bots = b;
  saveProgress(p);
}

/** Задание дня с прогрессом — для меню. */
export function dailyState(p = loadProgress()): MatchReward['daily'] {
  const t = dailyOf(p.day);
  return { id: t.id, n: t.n, p: Math.min(t.n, Math.floor(p.dp)), done: p.dd };
}

/** Матч кончился: слава, задание дня. Вызывать один раз на матч. */
export function recordMatch(s: MatchStats): MatchReward {
  const p = loadProgress();
  const lv0 = levelOf(p.glory).n;
  let gain = (s.win ? 30 : 10) + Math.min(20, Math.floor(s.killed / 3));
  const t = dailyOf(p.day);
  let dailyNow = false;
  if (!p.dd) {
    p.dp += t.of(s);
    if (p.dp >= t.n) {
      p.dd = true;
      dailyNow = true;
      gain += DAILY_BONUS;
    }
  }
  p.glory += gain;
  p.matches++;
  if (s.win) p.wins++;
  saveProgress(p);
  return { gain, levelUp: levelOf(p.glory).n > lv0, dailyNow, daily: dailyState(p) };
}

/** Пройдена ещё одна цель первых матчей. */
export function goalReached(n: number): void {
  const p = loadProgress();
  if (n > p.goals) {
    p.goals = Math.min(GOALS_N, n);
    saveProgress(p);
  }
}
