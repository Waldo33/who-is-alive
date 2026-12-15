import { describe, expect, it } from 'vitest';
import type { MatchSummary } from '@kto/blitz-core';
import { BOARD_TOP, applyEvent, applyMatch, dailyBoard, profileOf } from '../src/results';
import { dayOf } from '@kto/blitz-core';
import { Store, newPlayer } from '../src/store';

const DAY_MS = 86_400_000;
const T0 = Date.UTC(2026, 11, 7, 12);
const sum = (o: Partial<MatchSummary> = {}): MatchSummary => ({
  won: true, score: 7, wins: 5, wrongs: 1, fastest: 2500, bestStreak: 3, themes: { fork: 2 }, kinds: {}, comeback: false, humans: 2,
  zero: false, rounds: 8, timeouts: 0, rating: 760, rating0: 700, roundsPlayed: 8, newbie: false, playoff: false, ...o,
});

describe('итоги матча на сервере', () => {
  it('рейтинг, серия, стикеры первого матча, счёт с другом', () => {
    const p = newPlayer('1', 'Аня', 'ru', T0);
    const r = applyMatch(p, sum(), T0, [{ id: '2', nick: 'Боря', won: false }]);
    expect(r).toMatchObject({ won: true, rating0: 700, rating: 760, streak: 1 });
    expect(p.matches).toBe(1);
    expect(p.bolts).toBe(1);
    expect(r.stickers).toEqual(expect.arrayContaining(['blunder', 'mate', 'planned', 'knight', 'bolt']));
    expect(p.rivals['2']).toMatchObject({ nick: 'Боря', me: 1, them: 0 });
    // второй матч в тот же день: серия та же, стикеры не повторяются
    const r2 = applyMatch(p, sum({ rating: 770, rating0: 760 }), T0 + 1000, []);
    expect(r2.streak).toBe(1);
    expect(r2.stickers).not.toContain('blunder');
  });

  it('воронка: первая доигранная партия отмечается один раз', () => {
    const p = newPlayer('1', 'Аня', 'ru', T0);
    p.fun = { src: 'shorts', start: T0 };
    applyMatch(p, sum(), T0 + 5000, []);
    applyMatch(p, sum(), T0 + 9000, []);
    expect(p.fun.done).toBe(T0 + 5000);
  });

  it('серия растёт по дням, на третий день — стикер серии', () => {
    const p = newPlayer('1', 'Аня', 'ru', T0);
    applyMatch(p, sum(), T0, []);
    applyEvent(p, 'daily', T0 + DAY_MS);
    const ev = applyEvent(p, 'daily', T0 + 2 * DAY_MS);
    expect(p.streak.days).toBe(3);
    expect(ev.stickers).toContain('streak3');
  });

  it('профиль: место в Задачнике дня и статусы', () => {
    const st = new Store(null);
    const a = st.touch('1', 'Аня', 'ru', T0);
    st.touch('2', 'Боря', 'ru', T0);
    a.rating = 1300;
    const day = Math.floor((T0 + 3 * 3600_000) / DAY_MS);
    a.daily = { day, ms: 40_000, wrongs: 0 };
    st.addDaily(day, '1', { ms: 40_000, wrongs: 0, nick: 'Аня' });
    st.addDaily(day, '2', { ms: 50_000, wrongs: 1, nick: 'Боря' });
    const pr = profileOf(a, st, T0);
    expect(pr.daily).toEqual({ ms: 40_000, wrongs: 0, place: 1, of: 2 });
    expect(pr.badges).toEqual(expect.arrayContaining(['rank_p', 'rank_n', 'rank_b', 'daybest']));
    expect(pr.plan[0].id).toBe('daily');
  });
});

describe('таблица Задачника дня', () => {
  it('весь клуб: лучшие и своя строка ниже; друзья — только соперники, места свои; без id', () => {
    const store = new Store(null);
    const day = dayOf(T0);
    for (let i = 0; i < 15; i++) store.addDaily(day, `p${i}`, { ms: 10_000 + i * 1000, wrongs: 0, nick: `Игрок${i}` });
    const me = newPlayer('p13', 'Аня', 'ru', T0);
    me.rivals = { p2: { nick: 'Боря', me: 1, them: 0, at: T0 }, p20: { nick: 'Нет', me: 0, them: 1, at: T0 } };
    const b = dailyBoard(me, store, T0);
    expect(b.of).toBe(15);
    expect(b.top).toHaveLength(BOARD_TOP + 1);
    expect(b.top[0]).toEqual({ place: 1, nick: 'Игрок0', ms: 10_000 });
    expect(b.top.at(-1)).toEqual({ place: 14, nick: 'Аня', ms: 23_000, me: true });
    expect(b.friends).toEqual([
      { place: 1, nick: 'Игрок2', ms: 12_000 },
      { place: 2, nick: 'Аня', ms: 23_000, me: true },
    ]);
    // друг, который сегодня ещё не решал, — в списке «ждём» по имени, без id
    expect(b.todo).toEqual(['Нет']);
    expect(JSON.stringify(b)).not.toContain('p20');
    expect(JSON.stringify(b)).not.toContain('p13');
    // в десятке — своя строка не дублируется
    expect(dailyBoard(newPlayer('p1', 'Вера', 'ru', T0), store, T0).top).toHaveLength(BOARD_TOP);
  });
});

it('обучение повторяется без самостоятельных решений и ускоряется после серии', () => {
  const p = newPlayer('1', 'Аня', 'ru', T0);
  applyMatch(p, sum({ newbie: true, independent: 0 }), T0, []);
  expect(p.training).toBe(0);
  applyMatch(p, sum({ newbie: true, independent: 1 }), T0, []);
  expect(p.training).toBe(1);
  applyMatch(p, sum({ guided: true, independent: 0 }), T0, []);
  expect(p.training).toBe(1);
  applyMatch(p, sum({ guided: true, independent: 1 }), T0, []);
  expect(p.training).toBe(2);
  const fast = newPlayer('2', 'Боря', 'ru', T0);
  applyMatch(fast, sum({ newbie: true, independent: 5 }), T0, []);
  expect(fast.training).toBe(2);
});

it('у старого профиля сохраняется рейтинг, а скрытая оценка не уходит на телефон', () => {
  const p = newPlayer('5', 'Вера', 'ru', T0);
  p.rating = 1036;
  const result = applyMatch(p, sum({ rating0: 1036, rating: 1060, puzzleRating: 910 }), T0, []);
  expect(result).toMatchObject({ rating0: 1036, rating: 1060 });
  expect(p.puzzleRating).toBe(910);
  expect(result).not.toHaveProperty('puzzleRating');
  expect(profileOf(p, new Store(null), T0)).not.toHaveProperty('puzzleRating');
});

it('в профиле каждая награда одна, приманку добавляет сам клиент', () => {
  const store = new Store(null);
  const rec = store.touch('1', 'Аня', 'ru', T0);
  rec.stickers = ['blunder', 'blunder', 'lure', 'streak3', 'streak7'];
  expect(profileOf(rec, store, T0).stickers).toEqual(['blunder', 'streak3', 'streak7']);
});

it('две разные партии с одинаковым начальным профилем сохраняют оба изменения', () => {
  const p = newPlayer('1', 'Аня', 'ru', T0);
  const start = { puzzleRating: 700, games: 0 };
  applyMatch(p, sum({ rating: 720, puzzleRating: 710, roundsPlayed: 2 }), T0, [], start);
  const second = applyMatch(p, sum({ rating: 690, puzzleRating: 690, roundsPlayed: 3 }), T0, [], start);
  expect(second).toMatchObject({ rating0: 720, rating: 710 });
  expect(p).toMatchObject({ matches: 2, rating: 710, puzzleRating: 700, games: 5 });
});
