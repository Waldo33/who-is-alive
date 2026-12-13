import { describe, expect, it } from 'vitest';
import { Bank, THEMES, themeFilter } from '../src/bank';
import { BlitzMatch, GUIDED_CFG, HINT_MS } from '../src/match';
import type { MatchEvent, PlayerSpec } from '../src/match';
import { fakeBank } from './fixtures';

const bank = new Bank(fakeBank());
const human = (nick: string, rating = 700): PlayerSpec => ({ nick, ai: false, rating, games: 0 });
const ai = (nick: string, rating = 700): PlayerSpec => ({ nick, ai: true, rating, games: 0 });

/** Довести матч до показа доски всем. */
function toShow(m: BlitzMatch, t0 = 0): { t: number; ev: MatchEvent[] } {
  let t = t0;
  const ev: MatchEvent[] = [];
  for (let i = 0; i < 100 && !ev.some((e) => e.e === 'show'); i++) {
    t += 100;
    ev.push(...m.tick(t));
  }
  return { t, ev };
}

/** Решение текущей задачи игрока (знает только тест — у телефона его нет). */
function solution(m: BlitzMatch): string[] {
  const r = m.round!;
  return r.puzzles[0].moves.filter((_, i) => i % 2 === 1);
}

describe('матч', () => {
  it('тема стола: «вилки» — только вилки, «мат» — только маты; особый раунд с матом в 1 при «вилках» берёт вилку', () => {
    for (const [theme, tag] of [
      ['fork', 'fork'],
      ['mate', 'backRankMate'],
    ] as const) {
      const m = new BlitzMatch(bank, [human('А'), human('Б')], 5, 0, {
        specialEvery: 2,
        handicap: false,
        theme,
      });
      let t = 0;
      const kinds: string[] = [];
      for (let k = 0; k < 4; k++) {
        t = toShow(m, t).t;
        kinds.push(m.round!.kind);
        for (const p of m.round!.puzzles) expect(p.themes).toContain(tag);
        t += 4000;
        for (const p of m.round!.puzzles) for (const mv of p.moves.filter((_, i) => i % 2 === 1)) m.move(0, mv, t);
        for (let i = 0; i < 60 && m.phase !== 'round'; i++) m.tick((t += 200));
      }
      expect(kinds.length).toBe(4);
      expect(kinds.some((x) => x !== 'normal')).toBe(true);
    }
    expect(themeFilter('mix')).toBeUndefined();
    expect(THEMES[0]).toBe('mix');
  });

  it('первый решивший забирает раунд, раунд обрывается у всех', () => {
    const m = new BlitzMatch(bank, [human('А'), human('Б')], 1, 0, { specialEvery: 0, handicap: false });
    const { t } = toShow(m);
    const sol = solution(m);
    let ev: MatchEvent[] = [];
    for (const mv of sol) ev = m.move(0, mv, t + 4000);
    const won = ev.find((e) => e.e === 'won');
    expect(won).toMatchObject({ slot: 0, points: 1 });
    // второй опоздал — его ходы уже ничего не значат
    expect(m.move(1, sol[0], t + 2100)).toEqual([]);
    expect(m.players[0].score).toBe(1);
    expect(m.phase).toBe('pause');
  });

  it('решение не уходит на телефон, пока раунд идёт', () => {
    const m = new BlitzMatch(bank, [human('А'), human('Б')], 2, 0, { specialEvery: 0, handicap: false });
    const { ev } = toShow(m);
    const sol = solution(m);
    const shown = JSON.stringify(ev.filter((e) => e.e === 'show'));
    expect(shown).not.toContain(`"${sol[0]}"`);
  });

  it('ошибка: заморозка, вторая — выбыл из раунда', () => {
    const m = new BlitzMatch(bank, [human('А'), human('Б')], 3, 0, { specialEvery: 0, handicap: false });
    const { t } = toShow(m);
    const e1 = m.move(0, 'a1a1', t + 500);
    expect(e1[0]).toMatchObject({ e: 'wrong', slot: 0, out: false, until: t + 500 + 3000 });
    // во время заморозки ходы не принимаются
    expect(m.move(0, solution(m)[0], t + 1000)).toEqual([]);
    const e2 = m.move(0, 'a1a1', t + 4000);
    expect(e2[0]).toMatchObject({ e: 'wrong', out: true });
    expect(m.move(0, solution(m)[0], t + 9000)).toEqual([]);
  });

  it('тапы по льду сокращают заморозку, но не короче 1,5 с; частые тапы не считаются', () => {
    const m = new BlitzMatch(bank, [human('А'), human('Б')], 3, 0, { specialEvery: 0, handicap: false });
    const { t } = toShow(m);
    // не заморожен — удар ничего не делает
    expect(m.chip(0, t + 100)).toEqual([]);
    m.move(0, 'a1a1', t + 500);
    expect(m.chip(0, t + 600)).toEqual([{ e: 'thaw', slot: 0, until: t + 500 + 2800 }]);
    // чаще CHIP_GAP — мимо
    expect(m.chip(0, t + 650)).toEqual([]);
    let last = 0;
    for (let i = 1; i <= 20; i++) {
      const ev = m.chip(0, t + 600 + i * 100);
      if (ev.length) last = (ev[0] as { until: number }).until;
    }
    expect(last).toBe(t + 500 + 1500);
    // лёд разбит — ход принимается, чужая доска не задета
    expect(m.move(0, solution(m)[0], t + 2001).length).toBeGreaterThan(0);
    expect(m.chip(1, t + 2100)).toEqual([]);
  });

  it('никто не решил за 30 с — раунд без победителя, следующая задача легче', () => {
    const m = new BlitzMatch(bank, [human('А'), human('Б')], 4, 0, { specialEvery: 0, handicap: false });
    let { t } = toShow(m);
    let ev: MatchEvent[] = [];
    while (!ev.some((e) => e.e === 'timeout')) ev = m.tick((t += 500));
    expect(m.ease).toBe(100);
    expect(m.players.every((p) => p.score === 0)).toBe(true);
  });

  it('ИИ решает сам и забирает раунды; матч кончается на нужном счёте', () => {
    const m = new BlitzMatch(bank, [human('А'), ai('Бот', 2500)], 5, 0, { specialEvery: 0, target: 3 });
    let t = 0;
    for (let i = 0; i < 5000 && m.phase !== 'end'; i++) m.tick((t += 200));
    expect(m.phase).toBe('end');
    expect(m.winner).toBe(1);
    expect(m.players[1].score).toBeGreaterThanOrEqual(3);
  });

  it('одно зерно — один и тот же матч', () => {
    const run = (seed: number) => {
      const m = new BlitzMatch(bank, [human('А'), ai('Б'), ai('В')], seed, 0, { target: 3 });
      const ids: string[] = [];
      let t = 0;
      for (let i = 0; i < 5000 && m.phase !== 'end'; i++) {
        for (const e of m.tick((t += 200))) if (e.e === 'show') ids.push(e.view.id);
      }
      return ids.join(',');
    };
    expect(run(42)).toBe(run(42));
    expect(run(42)).not.toBe(run(43));
  });

  it('фора: сильный видит доску позже', () => {
    const m = new BlitzMatch(bank, [human('Новичок', 700), human('Шахматист', 1600)], 6, 0, { specialEvery: 0 });
    expect(m.players[0].delay).toBe(0);
    expect(m.players[1].delay).toBe(2250);
    let t = 0;
    const shows: { slot: number; t: number }[] = [];
    for (let i = 0; i < 100 && shows.length < 2; i++) for (const e of m.tick((t += 100))) if (e.e === 'show') shows.push({ slot: e.slot, t });
    expect(shows[0].slot).toBe(0);
    expect(shows[1].t - shows[0].t).toBeGreaterThanOrEqual(2250);
    // до своей доски ходить нельзя
    const m2 = new BlitzMatch(bank, [human('Н', 700), human('Ш', 1600)], 6, 0, { specialEvery: 0 });
    const { t: t2 } = toShow(m2);
    expect(m2.move(1, 'a1a8', t2)).toEqual([]);
  });

  it('фору можно выключить; с одним человеком её нет', () => {
    expect(new BlitzMatch(bank, [human('А', 700), human('Б', 2000)], 1, 0, { handicap: false }).players[1].delay).toBe(0);
    expect(new BlitzMatch(bank, [human('А', 2000), ai('Б', 500)], 1, 0).players[0].delay).toBe(0);
  });

  it('новичок: только мат в 1, без штрафа за ошибку, подсказка через 10 с', () => {
    const m = new BlitzMatch(bank, [human('Новичок'), ai('Бот', 3000)], 7, 0, { target: 5, specialEvery: 0, newbie: true, handicap: false });
    const { t, ev } = toShow(m);
    const show = ev.find((e) => e.e === 'show');
    expect(show && show.e === 'show' && show.view.n).toBe(1);
    const w = m.move(0, 'a1a1', t + 100);
    expect(w[0]).toMatchObject({ e: 'wrong', out: false, until: t + 100 });
    const later = m.tick(t + HINT_MS + 100);
    expect(later.find((e) => e.e === 'hint')).toMatchObject({ slot: 0, sq: solution(m)[0].slice(0, 2) });
    // сильный ИИ всё равно не решает раньше 15 с в первых раундах
    expect([...m.round!.ai.values()][0]).toBeGreaterThanOrEqual(15_000);
  });

  it('«Молния»: три задачи подряд, раунд — за последнюю', () => {
    // каждый раунд особый; ищем зерно, где первый — «Молния»
    let m: BlitzMatch | null = null;
    for (let seed = 1; seed < 200; seed++) {
      const c = new BlitzMatch(bank, [human('А'), human('Б')], seed, 0, { specialEvery: 1, handicap: false });
      c.tick(10_000);
      if (c.round?.kind === 'lightning') {
        m = c;
        break;
      }
    }
    expect(m).not.toBeNull();
    const mm = m!;
    expect(mm.round!.puzzles.length).toBe(3);
    let t = 12_000;
    mm.tick(t);
    let won: MatchEvent | undefined;
    for (let i = 0; i < 3; i++) {
      const p = mm.round!.puzzles[i];
      const ev = mm.move(0, p.moves[1], (t += 1000));
      if (i < 2) expect(ev.find((e) => e.e === 'show')).toMatchObject({ slot: 0, idx: i + 1 });
      else won = ev.find((e) => e.e === 'won');
    }
    expect(won).toMatchObject({ slot: 0 });
  });

  it('«Найди фигуру»: тап по фигуре, которая начинает решение', () => {
    let m: BlitzMatch | null = null;
    for (let seed = 1; seed < 200; seed++) {
      const c = new BlitzMatch(bank, [human('А'), human('Б')], seed, 0, { specialEvery: 1, handicap: false });
      c.tick(10_000);
      if (c.round?.kind === 'find') {
        m = c;
        break;
      }
    }
    const mm = m!;
    mm.tick(12_000);
    const from = mm.round!.puzzles[0].moves[1].slice(0, 2);
    expect(mm.move(1, from === 'a1' ? 'h8' : 'a1', 12_500)[0]).toMatchObject({ e: 'wrong' });
    expect(mm.move(0, from, 13_000).find((e) => e.e === 'won')).toMatchObject({ slot: 0 });
  });

  it('очки: «Молния» за быстрое решение и «Сбил серию»', () => {
    const m = new BlitzMatch(bank, [human('А'), human('Б')], 9, 0, { specialEvery: 0, handicap: false, target: 20 });
    let t = 0;
    const solveBy = (slot: number, dt: number) => {
      ({ t } = toShow(m, t));
      let ev: MatchEvent[] = [];
      for (const mv of solution(m)) ev = m.move(slot, mv, t + dt);
      return ev.find((e) => e.e === 'won') as Extract<MatchEvent, { e: 'won' }>;
    };
    expect(solveBy(1, 1000).points).toBe(2);
    expect(solveBy(1, 5000).points).toBe(1);
    expect(solveBy(1, 5000).points).toBe(1);
    expect(m.players[1].streak).toBe(3);
    const br = solveBy(0, 5000);
    expect(br.bonus).toContain('breaker');
    expect(br.points).toBe(2);
  });

  it('раунд меняет только скрытый рейтинг и только при решении или ошибке', () => {
    const m = new BlitzMatch(bank, [human('А', 700), human('Б', 700)], 10, 0, { specialEvery: 0, handicap: false });
    const { t } = toShow(m);
    m.move(1, 'a1a1', t + 100);
    for (const mv of solution(m)) m.move(0, mv, t + 4000);
    expect(m.players[0].puzzleRating).toBeGreaterThan(700);
    expect(m.players[1].puzzleRating).toBeLessThan(700);
    expect(m.players.map(p => p.rating)).toEqual([700, 700]);
  });

  it('сводка матча для заданий и стикеров', () => {
    const m = new BlitzMatch(bank, [human('А'), ai('Б', 100)], 11, 0, { specialEvery: 0, target: 2, handicap: false });
    let t = 0;
    while (m.phase !== 'end') {
      ({ t } = toShow(m, t));
      for (const mv of solution(m)) m.move(0, mv, t + 2000);
      m.tick((t += 4000));
    }
    const s = m.summary(0);
    expect(s.won).toBe(true);
    expect(s.wins).toBeGreaterThanOrEqual(1);
    expect(s.fastest).toBe(2000);
    expect(s.humans).toBe(1);
  });
});

it('вторая ступень: короткая тактика, секундный лёд и подсказка через 10 секунд', () => {
  const m = new BlitzMatch(bank, [human('Н'), ai('Б', 3000)], 7, 0, GUIDED_CFG);
  const { t } = toShow(m);
  expect(m.round!.puzzles[0].moves.length).toBeLessThanOrEqual(4);
  expect(m.round!.ai.get(1)).toBeGreaterThanOrEqual(15000);
  expect(m.move(0, 'a2a3', t + 10)).toMatchObject([{ e: 'wrong', until: t + 1010 }]);
  expect(m.tick(t + 9999)).toEqual([]);
  expect(m.tick(t + 10000)).toMatchObject([{ e: 'hint' }]);
  for (const move of solution(m)) m.move(0, move, t + 11000);
  expect(m.summary(0).independent).toBe(0);
});

it('матч записывается сразу, даже если последний раунд забрал бот', () => {
  const m = new BlitzMatch(bank, [human('Н'), ai('Б')], 1, 0, { ...GUIDED_CFG, review: true, target: 1 });
  const { t } = toShow(m);
  m.round!.ai.set(1, 15000);
  expect(m.tick(t + 15000).at(-1)).toMatchObject({ e: 'end', winner: 1 });
  expect(m.resume(1, t + 20000)).toEqual([]);
  expect(m.phase).toBe('end');
});

it('за победу дают рейтинг даже после ошибок, опоздание не меняет подбор задач', () => {
  const m = new BlitzMatch(bank, [
    { ...human('А', 1400), puzzleRating: 550 },
    { ...human('Б', 1400), puzzleRating: 900 },
  ], 42, 0, { target: 1 });
  expect(m.base).toBe(550);
  expect(m.players[1].delay).toBe(0);
  const { t } = toShow(m);
  m.move(0, 'a1a1', t + 10);
  for (const move of solution(m)) m.move(0, move, t + 4100);
  expect(m.phase).toBe('end');
  expect(m.summary(0).rating).toBe(1424);
  expect(m.summary(1)).toMatchObject({ rating: 1376, puzzleRating: 900, roundsPlayed: 0 });
});

it('тайм-аут без попытки и подсказка не меняют скрытый рейтинг', () => {
  const m = new BlitzMatch(bank, [human('А'), human('Б')], 1, 0, { newbie: true });
  const { t } = toShow(m);
  m.tick(t + HINT_MS);
  for (const move of solution(m)) m.move(0, move, t + HINT_MS + 100);
  expect(m.players.map(p => p.puzzleRating)).toEqual([700, 700]);
  const next = toShow(m, t + HINT_MS + 100).t;
  m.tick(next + 30000);
  expect(m.players.map(p => p.games)).toEqual([0, 0]);
});
