import { newShift, premiereDay, shiftMatch, shiftNext, shiftPlan, shiftView } from '@kto/game-core';
import type { PremiereFacts, ShiftGain, ShiftState } from '@kto/game-core';
import type { Store } from './store';

/**
 * «Смена» и «План на день» на сервере (правила — game-core/shift.ts): после матча — учёт каждому человеку
 * по его анонимному id игры, без Telegram. Телефон только спрашивает свой учёт (`GET /v1/shift` с токеном) —
 * ничего из того, что он мог бы прислать, в счёт не идёт.
 */

export type ShiftStore = Pick<Store, 'shiftUpdate' | 'shifts' | 'gameUsersOf'>;

/** Последний итог матча игрока: экран конца матча покажет «смена засчитана», «дублёр спас» и выполненное. */
const lastGain = new Map<string, { at: number; gain: ShiftGain }>();
const GAIN_TTL = 10 * 60_000;

/**
 * Матч доигран: засчитать смену и задания плана всем людям матча. Ответ — сколько засчитано, кто дошёл до отметки
 * серии и кто впервые выполнил план дня (им — стикеры, если связаны с Telegram).
 */
export async function shiftAfterMatch(
  store: ShiftStore,
  facts: Record<string, PremiereFacts>,
  now: number,
): Promise<{ n: number; milestones: { pid: string; days: number }[]; firstPlans: string[] }> {
  let n = 0;
  const milestones: { pid: string; days: number }[] = [];
  const firstPlans: string[] = [];
  for (const [pid, f] of Object.entries(facts)) {
    let gain: ShiftGain | null = null;
    await store.shiftUpdate(pid, (s) => {
      const r = shiftMatch(s ?? newShift(), f, now);
      gain = r.gain;
      return r.state;
    });
    if (gain) {
      if (lastGain.size > 50_000) lastGain.clear();
      lastGain.set(pid, { at: now, gain });
      n++;
      const m = (gain as ShiftGain).milestone;
      if (m) milestones.push({ pid, days: m });
      if ((gain as ShiftGain).firstPlan) firstPlans.push(pid);
    }
  }
  return { n, milestones, firstPlans };
}

/** Ответ телефону: серия, дублёры, план дня с прогрессом, ближайшая цель и итог последнего матча (если свежий). */
export function shiftBody(s: ShiftState | null, user: string, now: number) {
  const st = s ?? newShift();
  const v = shiftView(st, now);
  const today = premiereDay(now);
  const mine = st.day === today;
  const g = lastGain.get(user);
  return {
    day: today,
    streak: v.streak,
    best: st.best,
    alive: v.alive,
    playedToday: v.playedToday,
    risk: v.risk,
    dublers: st.dublers,
    plan: shiftPlan(today).map((t) => ({ id: t.id, goal: t.goal, have: mine ? (st.prog[t.id] ?? 0) : 0, done: mine && st.done.includes(t.id) })),
    next: shiftNext(st, now),
    ...(g && now - g.at < GAIN_TTL ? { gain: g.gain } : {}),
  };
}

export type ShiftBody = ReturnType<typeof shiftBody>;

/** Для напоминаний: смена игрока Telegram под угрозой (по всем его телефонам — берём самую длинную живую серию). */
export async function shiftRiskOf(store: Pick<Store, 'shifts' | 'gameUsersOf'>, tgUser: number, now: number): Promise<{ streak: number; risk: boolean; playedToday: boolean } | null> {
  const users = await store.gameUsersOf(tgUser);
  if (!users.length) return null;
  const rows = await store.shifts(users);
  let best: { streak: number; risk: boolean; playedToday: boolean } | null = null;
  for (const s of rows.values()) {
    const v = shiftView(s, now);
    if (v.playedToday) return { streak: v.streak, risk: false, playedToday: true };
    if (!best || v.streak > best.streak) best = { streak: v.streak, risk: v.risk, playedToday: false };
  }
  return best;
}
