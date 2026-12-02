import { dailyPick } from '@kto/hryuna-core';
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
  /** Испытание: сколько ступеней лестницы ботов пройдено (из LADDER_N). */
  ladder: number;
}

/** Режим матча с ботами: обычный, быстрый бой, испытание (лестница ботов). */
export type SoloMode = 'std' | 'quick' | 'ladder';

export interface MatchStats {
  win: boolean;
  killed: number;
  harv: number;
  built: number;
  /** Каким кланом играл (клан недели — бонус славы). */
  clan?: number;
}

export interface MatchReward {
  gain: number;
  /** Испытание пройдено этим матчем: номер пройденной ступени. */
  ladderUp: number;
  /** Что открылось этим матчем (юниты и постройки). */
  unlocked: string[];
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

/** Чем меряется задание дня (какое оно сегодня — ядро, dailyPick: его же знает бот). */
const DAILY_OF: Record<DailyId, (s: MatchStats) => number> = {
  win: (s) => (s.win ? 1 : 0),
  kill: (s) => s.killed,
  harv: (s) => s.harv,
  build: (s) => s.built,
  play: () => 1,
};

const fresh = (): Progress => ({ glory: 0, matches: 0, wins: 0, day: '', dp: 0, dd: false, goals: 0, ladder: 0 });

/** Клан недели: за бой этим кланом — бонус славы. Неделя — с понедельника, у всех один и тот же клан. */
export const CLAN_WEEK_BONUS = 10;
export function weekClan(day: string): number {
  const t = Date.parse(day + 'T00:00:00Z');
  if (!Number.isFinite(t)) return 0;
  // 1970-01-01 — четверг: +3 дня, чтобы неделя начиналась с понедельника
  return Math.floor((t / 86_400_000 + 3) / 7) % 4;
}

export const LADDER_N = 10;
export const LADDER_BONUS = 20;

/** Ступень испытания: сложность, передышка и насколько боты копают быстрее. */
export function ladderSettings(step: number): { bots: BotsLevel; peace: number; boost: number } {
  const s = Math.max(0, Math.min(LADDER_N - 1, step));
  return { bots: s < 3 ? 0 : s < 7 ? 1 : 2, peace: s < 3 ? 300 : s < 7 ? 180 : 60, boost: (s % 4) * 0.08 };
}

/**
 * Постепенное открытие (матчи с ботами): первый матч — дом, склад, свинарник, корыто, вилочники;
 * после 1-го матча — пращники, сторожка, стройдвор; после 2-го — мастерская, кабаны, хрюкоциклы; после 3-го — желудомёт.
 * В комнатах с друзьями открыто всё.
 */
export const UNLOCK: Record<string, number> = { sling: 1, tower: 1, yard: 1, shop: 2, cycle: 2, boar: 2, cat: 3 };
export const isLocked = (k: string, matches: number): boolean => (UNLOCK[k] ?? 0) > matches;

export function today(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/** Задание дня: по дате, у всех одно и то же. */
export function dailyOf(day: string): { id: DailyId; n: number; of: (s: MatchStats) => number } {
  const t = dailyPick(day);
  return { ...t, of: DAILY_OF[t.id] };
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
  for (const k of ['glory', 'matches', 'wins', 'dp', 'goals', 'ladder'] as const) if (!Number.isFinite(p[k]) || p[k] < 0) p[k] = 0;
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

/** Матч кончился: слава, задание дня, испытание, открытия. Вызывать один раз на матч. */
export function recordMatch(s: MatchStats, mode: SoloMode | 'net' = 'std'): MatchReward {
  const p = loadProgress();
  const m0 = p.matches;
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
  if (s.clan === weekClan(p.day)) gain += CLAN_WEEK_BONUS;
  let ladderUp = 0;
  if (mode === 'ladder' && s.win && p.ladder < LADDER_N) {
    p.ladder++;
    ladderUp = p.ladder;
    gain += LADDER_BONUS;
  }
  p.glory += gain;
  p.matches++;
  if (s.win) p.wins++;
  saveProgress(p);
  const unlocked = Object.keys(UNLOCK).filter((k) => isLocked(k, m0) && !isLocked(k, p.matches));
  return { gain, levelUp: levelOf(p.glory).n > lv0, dailyNow, daily: dailyState(p), ladderUp, unlocked };
}

/** Пройдена ещё одна цель первых матчей. */
export function goalReached(n: number): void {
  const p = loadProgress();
  if (n > p.goals) {
    p.goals = Math.min(GOALS_N, n);
    saveProgress(p);
  }
}
