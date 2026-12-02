import { Rng } from './rng';
import type { PremiereFacts } from './premiere';
import { premiereDay } from './premiere';

/**
 * «Смена» и «План на день» (казуальность, 02.12.2026) — привычка возвращаться, без денег и без преимуществ в матче.
 *
 * «Смена» — серия дней подряд, в которые игрок доиграл хотя бы один матч. Пропустил день — выручает «дублёр»:
 * один есть с самого начала, ещё один даётся за каждые 7 дней серии, держать можно не больше двух. Дублёр
 * тратится сам, когда игрок возвращается после пропуска; пропусков больше, чем дублёров, — серия начинается заново.
 *
 * «План на день» — три задания дня, одинаковые у всех (их можно обсуждать с друзьями). Выполняются обычной игрой.
 * Выполнил весь план — дублёр в запас (до двух), за самый первый выполненный план — стикер «План выполнен!».
 *
 * Здесь только правила: чистые функции без часов и сети. Учёт ведёт игровой сервер по итогам матча
 * (`apps/server/src/shift.ts`): телефон ничего не присылает, кроме того, кто он.
 */

/** Отметки серии: на них игроку показывают поздравление (и в будущем — награду). */
export const SHIFT_MILESTONES: readonly number[] = [3, 7, 14, 30];
/** Дублёров на старте, за сколько дней серии даётся ещё один, сколько можно держать. */
export const DUBLER_START = 1;
export const DUBLER_EVERY = 7;
export const DUBLER_MAX = 2;

/** Задание плана: сколько нужно и сколько прибавляет матч. Тексты — словари (`shift.tasks`). */
export interface ShiftTask {
  id: string;
  goal: number;
  add: (f: PremiereFacts) => number;
}

/** Задания — такие, что выполняются обычной игрой новичка за 1–3 матча, и не портят матч другим. */
export const SHIFT_TASKS: readonly ShiftTask[] = [
  { id: 'survive', goal: 2, add: (f) => f.survived },
  { id: 'cut', goal: 1, add: (f) => f.cuts },
  { id: 'accuse', goal: 1, add: (f) => f.accused },
  { id: 'stars', goal: 1, add: (f) => (f.stars ? 1 : 0) },
  { id: 'clean', goal: 1, add: (f) => f.clean },
  { id: 'award', goal: 1, add: (f) => (f.awards.length ? 1 : 0) },
  { id: 'themes', goal: 3, add: (f) => f.themes.length },
  { id: 'win', goal: 1, add: (f) => (f.won ? 1 : 0) },
];

/** Первое задание дня всегда простое — «доиграй матч»: план не пустой даже у того, кому ничего не удалось. */
export const SHIFT_PLAY: ShiftTask = { id: 'play', goal: 1, add: () => 1 };

function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** План дня: «доиграй матч» и два задания по зерну дня (одинаковые у всех). */
export function shiftPlan(day: string): ShiftTask[] {
  const rng = new Rng(seedOf('shift:' + day));
  const a = [...SHIFT_TASKS];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return [SHIFT_PLAY, ...a.slice(0, 2)];
}

/** Учёт игрока (хранит сервер как JSON). */
export interface ShiftState {
  /** Последний день с доигранным матчем (сутки по Москве, «2026-12-02»); '' — ещё не было. */
  day: string;
  /** Длина серии на `day`. */
  streak: number;
  /** Лучшая серия. */
  best: number;
  /** Дублёры в запасе. */
  dublers: number;
  /** Матчей сегодня (на `day`). */
  today: number;
  /** Прогресс заданий плана на `day`: id → сколько. */
  prog: Record<string, number>;
  /** Выполненные задания плана на `day`. */
  done: string[];
  /** Сколько дублёров потратилось при последнем возвращении (показать «дублёр спас смену»). */
  saved?: number;
  /** Серия оборвалась при последнем возвращении: какой была. */
  lost?: number;
  /** Сколько раз план дня выполнен целиком (за всё время). */
  plans?: number;
}

export const newShift = (): ShiftState => ({ day: '', streak: 0, best: 0, dublers: DUBLER_START, today: 0, prog: {}, done: [] });

const DAY = 24 * 3600_000;
const dayNum = (day: string) => Math.round(Date.parse(day + 'T00:00:00Z') / DAY);

/** Что случилось за матч — для экрана итогов и аналитики. */
export interface ShiftGain {
  /** Первый матч дня: смена засчитана. */
  newDay: boolean;
  /** Отметка серии достигнута (3, 7, 14, 30). */
  milestone?: number;
  /** Получен дублёр. */
  dubler?: boolean;
  /** Дублёры спасли серию (сколько потрачено). */
  saved?: number;
  /** Серия оборвалась (какой была). */
  lost?: number;
  /** Задания плана, выполненные этим матчем. */
  tasks: string[];
  /** Весь план дня выполнен этим матчем. */
  planDone?: boolean;
  /** За выполненный план — дублёр в запас (если запас не полон). */
  planDubler?: boolean;
  /** План выполнен впервые: стикер «План выполнен!» (выдаёт сервер). */
  firstPlan?: boolean;
}

/**
 * Серия на сегодня, если матч не сыгран: жива ли и сколько дублёров на неё уйдёт.
 * `risk` — сегодня ещё не играл, а вчера играл (или дублёров не хватит на завтра): напоминание «смена под угрозой».
 */
export function shiftView(s: ShiftState, now: number): { streak: number; alive: boolean; playedToday: boolean; risk: boolean; dublers: number } {
  const today = premiereDay(now);
  if (!s.day) return { streak: 0, alive: false, playedToday: false, risk: false, dublers: s.dublers };
  if (s.day === today) return { streak: s.streak, alive: true, playedToday: true, risk: false, dublers: s.dublers };
  const missed = dayNum(today) - dayNum(s.day) - 1; // пропущено полных дней до сегодня
  const alive = missed <= s.dublers;
  // сегодня последний шанс без потери серии: дублёров ровно на пропуски (или пропусков нет)
  return { streak: alive ? s.streak : 0, alive, playedToday: false, risk: alive && s.streak > 0 && missed === s.dublers, dublers: s.dublers };
}

/** Засчитать доигранный матч. */
export function shiftMatch(prev: ShiftState, f: PremiereFacts, now: number): { state: ShiftState; gain: ShiftGain } {
  const today = premiereDay(now);
  const s: ShiftState = { ...prev, prog: { ...prev.prog }, done: [...prev.done] };
  delete s.saved;
  delete s.lost;
  const gain: ShiftGain = { newDay: false, tasks: [] };
  if (s.day !== today) {
    gain.newDay = true;
    const missed = s.day ? dayNum(today) - dayNum(s.day) - 1 : -1;
    if (missed < 0 || !s.day) s.streak = 1;
    else if (missed === 0) s.streak++;
    else if (missed <= s.dublers) {
      s.dublers -= missed;
      s.saved = missed;
      gain.saved = missed;
      s.streak++;
    } else {
      s.lost = s.streak;
      gain.lost = s.streak;
      s.streak = 1;
    }
    s.day = today;
    s.today = 0;
    s.prog = {};
    s.done = [];
    if (s.streak > 1 && s.streak % DUBLER_EVERY === 0 && s.dublers < DUBLER_MAX) {
      s.dublers++;
      gain.dubler = true;
    }
    if (SHIFT_MILESTONES.includes(s.streak)) gain.milestone = s.streak;
    s.best = Math.max(s.best, s.streak);
  }
  s.today++;
  const plan = shiftPlan(today);
  for (const t of plan) {
    if (s.done.includes(t.id)) continue;
    const p = Math.min(t.goal, (s.prog[t.id] ?? 0) + t.add(f));
    s.prog[t.id] = p;
    if (p >= t.goal) {
      s.done.push(t.id);
      gain.tasks.push(t.id);
    }
  }
  if (gain.tasks.length && plan.every((t) => s.done.includes(t.id))) {
    gain.planDone = true;
    // награда за план (решение владельца 02.12.2026): дублёр в запас, за самый первый план — ещё и стикер
    s.plans = (s.plans ?? 0) + 1;
    if (s.plans === 1) gain.firstPlan = true;
    if (s.dublers < DUBLER_MAX) {
      s.dublers++;
      gain.planDubler = true;
    }
  }
  return { state: s, gain };
}

/** Ближайшая цель для экрана итогов: незакрытое задание плана, иначе — следующая отметка серии. */
export function shiftNext(s: ShiftState, now: number): { kind: 'task'; id: string; have: number; goal: number } | { kind: 'streak'; days: number; left: number } | null {
  const today = premiereDay(now);
  if (s.day === today) {
    for (const t of shiftPlan(today)) if (!s.done.includes(t.id)) return { kind: 'task', id: t.id, have: s.prog[t.id] ?? 0, goal: t.goal };
  }
  const v = shiftView(s, now);
  const at = SHIFT_MILESTONES.find((m) => m > v.streak);
  return at ? { kind: 'streak', days: at, left: at - v.streak } : null;
}
