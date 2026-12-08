import { describe, expect, it } from 'vitest';
import { Bank, isMate1 } from '../src/bank';
import { DAILY_TASK, dailySet, shortPuzzle, SHORT_MAX, SHORT_MIN, dayOf, markDay, msToDayEnd, newStreak, planEvent, planFor, planMatch, streakAtRisk, streakNow, TASKS } from '../src/daily';
import type { MatchSummary } from '../src/match';
import { badgesOf } from '../src/badges';
import { earnStickers, packOrder } from '../src/stickers';
import { rankOf, rateRound } from '../src/rating';
import { fakeBank } from './fixtures';

const sum = (o: Partial<MatchSummary> = {}): MatchSummary => ({
  won: false, score: 0, wins: 0, wrongs: 0, fastest: 0, bestStreak: 0, themes: {}, kinds: {}, comeback: false, humans: 1,
  zero: false, rounds: 7, timeouts: 0, rating: 700, rating0: 700, roundsPlayed: 7, newbie: false, playoff: false, ...o,
});

describe('сутки по Москве', () => {
  it('день сменяется в полночь по Москве (21:00 UTC)', () => {
    const before = Date.UTC(2026, 11, 7, 20, 59);
    const after = Date.UTC(2026, 11, 7, 21, 1);
    expect(dayOf(after) - dayOf(before)).toBe(1);
    expect(msToDayEnd(before)).toBe(60_000);
  });
});

describe('Задачник дня', () => {
  it('одинаковый у всех в один день, разный в разные', () => {
    const bank = new Bank(fakeBank());
    const a = dailySet(bank, 20_000).map((p) => p.id);
    expect(a).toEqual(dailySet(bank, 20_000).map((p) => p.id));
    expect(a).not.toEqual(dailySet(bank, 20_001).map((p) => p.id));
    expect(new Set(a).size).toBe(5);
  });
});

describe('серия дней', () => {
  it('дни подряд, отложенная партия спасает один пропуск', () => {
    let s = newStreak();
    s = markDay(s, 100).s;
    s = markDay(s, 101).s;
    expect(markDay(s, 101).counted).toBe(false);
    const r = markDay(s, 103);
    expect(r.saved).toBe(true);
    expect(r.s.days).toBe(3);
    expect(r.mark).toBe(3);
    expect(r.s.spare).toBe(0);
    // запаса нет — серия с начала
    expect(markDay(r.s, 105).s.days).toBe(1);
  });
  it('7 дней подряд — +1 запас, не больше двух', () => {
    let s = newStreak();
    for (let d = 1; d <= 21; d++) s = markDay(s, d).s;
    expect(s.spare).toBe(2);
    expect(s.best).toBe(21);
  });
  it('под угрозой: вчера играл, сегодня нет; на экране — 0 после пропуска без запаса', () => {
    let s = newStreak();
    s = markDay(s, 10).s;
    s = markDay(s, 11).s;
    expect(streakAtRisk(s, 12)).toBe(true);
    expect(streakAtRisk(s, 11)).toBe(false);
    expect(streakNow(s, 13)).toBe(2);
    expect(streakNow({ ...s, spare: 0 }, 13)).toBe(0);
  });
});

describe('задания дня', () => {
  it('план: Задачник + два задания, одинаковые у всех, не больше одного «с друзьями»', () => {
    for (let d = 0; d < 300; d++) {
      const p = planFor(d);
      expect(p[0]).toBe(DAILY_TASK);
      expect(new Set(p).size).toBe(3);
      expect(p.filter((id) => TASKS.find((t) => t.id === id)?.social).length).toBeLessThanOrEqual(1);
      expect(planFor(d)).toEqual(p);
    }
  });
  it('матч и Задачник закрывают план; награда — один раз', () => {
    // день, где оба задания решаются одним матчем
    const d = [...Array(400).keys()].find((x) => planFor(x).slice(1).every((id) => ['fast5', 'friend', 'friendWin'].includes(id)))!;
    const m = sum({ won: true, wins: 10, fastest: 2000, bestStreak: 4, humans: 2 });
    const a = planMatch(undefined, d, m);
    expect(a.finished.length).toBe(2);
    expect(a.complete).toBe(false);
    const b = planEvent(a.plan, d, DAILY_TASK);
    expect(b.complete).toBe(true);
    expect(planEvent(b.plan, d, DAILY_TASK).complete).toBe(false);
    // новый день — новый план
    expect(planMatch(b.plan, d + 1, sum()).plan.done).toBe(false);
  });
});

describe('стикеры и статусы', () => {
  it('за первый матч — пак; события матча — свои стикеры; повторно не выдаём', () => {
    const got = earnStickers(new Set(), sum({ won: true, wrongs: 1, themes: { fork: 1 }, fastest: 2500, zero: false }), { firstMatch: true, rankUp: false, streakMark: 0, firstPlan: false });
    expect(got).toEqual(expect.arrayContaining(['blunder', 'think', 'walk', 'mate', 'planned', 'knight', 'bolt']));
    expect(got).not.toContain('resign');
    expect(earnStickers(new Set(got), sum({ won: true }), { firstMatch: false, rankUp: false, streakMark: 0, firstPlan: false })).toEqual([]);
    expect(earnStickers(new Set(got), null, { firstMatch: false, rankUp: true, streakMark: 7, firstPlan: true })).toEqual(['promo', 'streak7', 'plan']);
  });
  it('новые стикеры 2.0: проигрыш — «Сдаюсь», жертва — «Жертвую!», завлечение и отвлечение — «Ой, мой ферзь»', () => {
    const ctx = { firstMatch: false, rankUp: false, streakMark: 0, firstPlan: false };
    const had = new Set(['blunder', 'think', 'walk']);
    expect(earnStickers(had, sum({ won: false }), ctx)).toContain('resign');
    expect(earnStickers(had, sum({ won: true, themes: { sacrifice: 1 } }), ctx)).toContain('sacrifice');
    expect(earnStickers(had, sum({ won: true, themes: { deflection: 2 } }), ctx)).toContain('myqueen');
    expect(earnStickers(had, sum({ won: true, themes: { fork: 1 } }), ctx)).not.toContain('myqueen');
  });
  it('приманка «Собери свой пак!» — всегда последняя', () => {
    expect(packOrder(new Set(['mate', 'blunder']))).toEqual(['blunder', 'mate', 'lure']);
  });
  it('статусы: фигуры разрядов по рейтингу, молния, серия', () => {
    expect(badgesOf({ rating: 700, bolts: 0, dayBest: false, bestStreak: 0 })).toEqual(['rank_p']);
    const b = badgesOf({ rating: 1550, bolts: 12, dayBest: true, bestStreak: 30 });
    expect(b).toEqual(['rank_p', 'rank_n', 'rank_b', 'rank_r', 'bolt', 'daybest', 'streak30']);
  });
  it('разряды и рейтинг', () => {
    expect(rankOf(700)).toBe(0);
    expect(rankOf(800)).toBe(1);
    expect(rankOf(2500)).toBe(6);
    expect(rateRound(700, 0, 700, 1)).toBe(720);
    expect(rateRound(700, 0, 700, 0)).toBe(680);
  });
});

describe('Задача дня для ролика', () => {
  it('мат в 1, одна и та же в один день, не из Задачника, без повторов подряд', () => {
    const bank = new Bank(fakeBank(200).map((p, i) => ({ ...p, rating: 900 + (i % 30) * 20 })));
    const ids = new Set<string>();
    for (let d = 20_000; d < 20_010; d++) {
      const p = shortPuzzle(bank, d);
      expect(isMate1(p)).toBe(true);
      expect(p.rating).toBeGreaterThanOrEqual(SHORT_MIN);
      expect(p.rating).toBeLessThanOrEqual(SHORT_MAX);
      expect(shortPuzzle(bank, d).id).toBe(p.id);
      expect(dailySet(bank, d).map((x) => x.id)).not.toContain(p.id);
      ids.add(p.id);
    }
    expect(ids.size).toBe(10);
  });
});
