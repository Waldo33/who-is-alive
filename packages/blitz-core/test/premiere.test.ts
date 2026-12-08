import { describe, expect, it } from 'vitest';
import type { PmState } from '../src/premiere';
import { PM_ENTRY, PM_FRIEND, PM_FRIEND_ACTS, PM_FRIEND_MAX, newPm, pmApply, pmDay, pmFriend, pmFriendReady, pmPhase, pmView } from '../src/premiere';

/** Полдень по Москве в этот день декабря. */
const dec = (d: number) => Date.parse(`2026-12-${String(d).padStart(2, '0')}T12:00:00+03:00`);

describe('«Новогодний розыгрыш» Блиц-клуба', () => {
  it('сезон 10–23 декабря по Москве', () => {
    expect(pmPhase(dec(9))).toBe('before');
    expect(pmPhase(Date.parse('2026-12-09T21:00:00Z'))).toBe('on'); // полночь 10.12 по Москве
    expect(pmPhase(dec(23))).toBe('on');
    expect(pmPhase(dec(24))).toBe('after');
    expect(pmDay(Date.parse('2026-12-09T21:30:00Z'))).toBe('2026-12-10');
  });

  it('вне сезона билетов нет', () => {
    expect(pmApply(undefined, { act: true, daily: true, plan: true }, dec(9)).gains).toEqual([]);
    expect(pmApply(undefined, { act: true, daily: true, plan: true }, dec(24)).gains).toEqual([]);
  });

  it('Задачник +1 и план +2 — раз в день; со второй недели вдвое', () => {
    let r = pmApply(undefined, { act: true, daily: true }, dec(10));
    expect(r.s.tickets).toBe(1);
    r = pmApply(r.s, { act: true, daily: true, plan: true }, dec(10) + 1000);
    expect(r.gains).toEqual([{ reason: 'plan', n: 2 }]);
    expect(r.s.tickets).toBe(3);
    // повтор в тот же день — ничего
    expect(pmApply(r.s, { act: true, daily: true, plan: true }, dec(10) + 2000).gains).toEqual([]);
    const late = pmApply(undefined, { act: true, daily: true, plan: true }, dec(17));
    expect(late.s.tickets).toBe(6);
  });

  it('серия дней в сезоне: +3 за 3 дня, +7 за 7; пропуск обнуляет, выданное не повторяется', () => {
    let s = newPm();
    const got: number[] = [];
    for (const d of [10, 11, 12, 13, 14, 15, 16]) {
      const r = pmApply(s, { act: true }, dec(d));
      s = r.s;
      got.push(...r.gains.map((g) => g.n));
    }
    expect(got).toEqual([3, 7]);
    expect(s.tickets).toBe(10);
    // пропуск дня — серия заново, но за 3 и 7 уже выдано
    let r = pmApply(s, { act: true }, dec(18));
    expect(r.s.run).toBe(1);
    r = pmApply(pmApply(r.s, { act: true }, dec(19)).s, { act: true }, dec(20));
    expect(r.gains).toEqual([]);
    expect(pmView(r.s, dec(21)).run).toBe(3);
    expect(pmView(r.s, dec(23)).run).toBe(0);
  });

  it('друг: засчитывается после 3 дел в сезоне, один раз, не больше 10 друзей', () => {
    let f: PmState = { ...newPm(), refBy: '42' };
    for (let i = 0; i < PM_FRIEND_ACTS - 1; i++) f = pmApply(f, { act: true }, dec(10) + i).s;
    expect(pmFriendReady(f)).toBe(false);
    f = pmApply(f, { act: true }, dec(11)).s;
    expect(pmFriendReady(f)).toBe(true);
    expect(pmFriendReady({ ...f, refPaid: true })).toBe(false);
    // дела до сезона не считаются
    expect(pmApply({ ...newPm(), refBy: '1' }, { act: true }, dec(9)).s.refActs).toBe(0);
    let host = newPm();
    host = pmFriend(host, dec(11)).s;
    expect(host.tickets).toBe(PM_FRIEND);
    for (let i = 0; i < 20; i++) host = pmFriend(host, dec(12)).s;
    expect(host.friends).toBe(PM_FRIEND_MAX);
    expect(pmFriend(newPm(), dec(24)).gains).toEqual([]);
  });

  it('вид для экрана: порог и отметки «сегодня»', () => {
    const r = pmApply(undefined, { act: true, daily: true }, dec(17));
    const v = pmView(r.s, dec(17));
    expect(v).toMatchObject({ phase: 'on', tickets: 2, entry: PM_ENTRY, dailyToday: true, planToday: false, double: true });
    expect(pmView(r.s, dec(18)).dailyToday).toBe(false);
  });
});
