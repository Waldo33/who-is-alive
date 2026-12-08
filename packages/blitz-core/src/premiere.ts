/**
 * «Новогодний розыгрыш» Блиц-клуба (решение владельца 08.12.2026: Telegram Premium разыгрываем только за Блиц,
 * контрамарки Массовки в розыгрыш не идут). С 10 по 23 декабря игроки копят билеты за «План на день»,
 * 24 декабря — честная жеребьёвка (её ведёт сервер Массовки: apps/server/src/premiere-draw.ts, список участников
 * он берёт у сервера Блица — `/internal/premiere`). Шанс — по числу билетов. Купить билеты нельзя ничем.
 *
 * Билеты:
 * - Задачник дня пройден — +1;
 * - весь «План на день» выполнен — ещё +2 (с 17.12 оба вдвое больше);
 * - серия дней подряд в сезоне (партия, Задачник или вызов) — +3 за 3 дня, +7 за 7 дней;
 * - друг впервые открыл клуб по твоему столу или вызову и сыграл 3 раза (партия, Задачник, вызов) — +5, до 10 друзей.
 *
 * Здесь — только правила: чистые функции, время — параметром. Учёт ведёт сервер Блица (results.ts).
 */

const DAY = 86_400_000;
const MSK = 3 * 3_600_000;

/** Сезон (дни по Москве), как у «Новогодней премьеры» Массовки. */
export const PM_SEASON = {
  start: '2026-12-10',
  end: '2026-12-23',
  /** С этого дня Задачник и план дают вдвое больше. */
  double: '2026-12-17',
  draw: '2026-12-24',
} as const;

/** Сутки по Москве строкой: «2026-12-10». */
export function pmDay(ms: number): string {
  return new Date(ms + MSK).toISOString().slice(0, 10);
}

export type PmPhase = 'before' | 'on' | 'after';

export function pmPhase(ms: number): PmPhase {
  const d = pmDay(ms);
  return d < PM_SEASON.start ? 'before' : d > PM_SEASON.end ? 'after' : 'on';
}

/** Сколько билетов нужно, чтобы попасть в розыгрыш. */
export const PM_ENTRY = 5;
export const PM_DAILY = 1;
export const PM_PLAN = 2;
export const PM_STREAK: readonly { days: number; n: number }[] = [
  { days: 3, n: 3 },
  { days: 7, n: 7 },
];
export const PM_FRIEND = 5;
export const PM_FRIEND_MAX = 10;
/** Друг засчитывается после стольких дел (партия, Задачник, вызов). */
export const PM_FRIEND_ACTS = 3;

/** Учёт игрока за сезон (лежит в записи игрока на сервере). */
export interface PmState {
  tickets: number;
  /** Последний день сезона с делом и длина серии дней подряд в сезоне; за какие длины уже выдано. */
  last: string;
  run: number;
  paid: number[];
  /** День, за который уже выданы билеты за Задачник и за план. */
  dailyDay: string;
  planDay: string;
  /** Кто привёл (id игрока): стол друга или вызов при первом входе. */
  refBy?: string;
  /** Дел в сезоне у приведённого; засчитан ли пригласившему. */
  refActs: number;
  refPaid?: boolean;
  /** Друзей засчитано. */
  friends: number;
}

export const newPm = (): PmState => ({ tickets: 0, last: '', run: 0, paid: [], dailyDay: '', planDay: '', refActs: 0, friends: 0 });

export type PmReason = 'daily' | 'plan' | 'streak' | 'friend';
export interface PmGain {
  reason: PmReason;
  n: number;
}

const prevDay = (day: string) => new Date(Date.parse(day + 'T00:00:00Z') - DAY).toISOString().slice(0, 10);

/** Что произошло: дело дня (засчитывает серию), пройден Задачник, выполнен весь план. */
export interface PmEvent {
  act: boolean;
  daily?: boolean;
  plan?: boolean;
}

/** Засчитать событие. Вне сезона — ничего. Чистая функция: новое состояние и что начислено. */
export function pmApply(prev: PmState | undefined, e: PmEvent, now: number): { s: PmState; gains: PmGain[] } {
  const s0 = prev ?? newPm();
  if (pmPhase(now) !== 'on') return { s: s0, gains: [] };
  const s: PmState = { ...s0, paid: [...s0.paid] };
  const day = pmDay(now);
  const mul = day >= PM_SEASON.double ? 2 : 1;
  const gains: PmGain[] = [];
  if (e.act && s.last !== day) {
    s.run = s.last === prevDay(day) ? s.run + 1 : 1;
    s.last = day;
    for (const r of PM_STREAK)
      if (s.run >= r.days && !s.paid.includes(r.days)) {
        s.paid.push(r.days);
        gains.push({ reason: 'streak', n: r.n });
      }
  }
  if (e.daily && s.dailyDay !== day) {
    s.dailyDay = day;
    gains.push({ reason: 'daily', n: PM_DAILY * mul });
  }
  if (e.plan && s.planDay !== day) {
    s.planDay = day;
    gains.push({ reason: 'plan', n: PM_PLAN * mul });
  }
  if (e.act && s.refBy !== undefined && !s.refPaid) s.refActs++;
  s.tickets += gains.reduce((a, g) => a + g.n, 0);
  return { s, gains };
}

/** Приведённый сыграл свои `PM_FRIEND_ACTS` раз — пора засчитать пригласившему (и отметить, что засчитан). */
export const pmFriendReady = (s: PmState | undefined): boolean => !!s && s.refBy !== undefined && !s.refPaid && s.refActs >= PM_FRIEND_ACTS;

/** Засчитать друга пригласившему (не больше `PM_FRIEND_MAX`, только в сезон). */
export function pmFriend(prev: PmState | undefined, now: number): { s: PmState; gains: PmGain[] } {
  const s = prev ?? newPm();
  if (pmPhase(now) !== 'on' || s.friends >= PM_FRIEND_MAX) return { s, gains: [] };
  return { s: { ...s, friends: s.friends + 1, tickets: s.tickets + PM_FRIEND }, gains: [{ reason: 'friend', n: PM_FRIEND }] };
}

/** Что видит игрок: сколько билетов, в розыгрыше ли, фаза сезона, серия, друзья. */
export interface PmView {
  phase: PmPhase;
  tickets: number;
  entry: number;
  run: number;
  friends: number;
  /** Сегодня уже получены билеты за Задачник / за план. */
  dailyToday: boolean;
  planToday: boolean;
  /** Идёт вторая неделя: Задачник и план ×2. */
  double: boolean;
}

export function pmView(s: PmState | undefined, now: number): PmView {
  const x = s ?? newPm();
  const day = pmDay(now);
  return {
    phase: pmPhase(now),
    tickets: x.tickets,
    entry: PM_ENTRY,
    run: x.last === day || x.last === prevDay(day) ? x.run : 0,
    friends: x.friends,
    dailyToday: x.dailyDay === day,
    planToday: x.planDay === day,
    double: day >= PM_SEASON.double,
  };
}
