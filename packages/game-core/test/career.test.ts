import { describe, expect, it } from 'vitest';
import { CAREER_STEPS, LADDERS, NO_STATS, STEP_STICKER_EVENT, badgesOf, careerOf, earnedEvents, ladderViews, planTasks, reachedSteps, takenSteps } from '../src';

const stats = (matches: number, wins = 0, cuts = 0) => ({ ...NO_STATS, matches, wins, cuts });

describe('«Карьера»: лесенки', () => {
  it('ступени близкие и по возрастанию, у каждой есть награда, ключи разные', () => {
    for (const l of Object.values(LADDERS)) {
      expect(l[0].at).toBe(1);
      for (let i = 1; i < l.length; i++) expect(l[i].at).toBeGreaterThan(l[i - 1].at);
      for (const s of l) expect(s.rewards.length).toBeGreaterThan(0);
    }
    expect(new Set(CAREER_STEPS.map((s) => s.key)).size).toBe(CAREER_STEPS.length);
  });

  it('уже сыгранное засчитывается: 12 матчей и 3 победы — все пройденные ступени', () => {
    expect(reachedSteps(stats(12, 3))).toEqual(['played1', 'played3', 'played5', 'played10', 'wins1', 'wins3']);
  });

  it('видна только ближайшая ступень: «Сыграй 50» новичок не видит', () => {
    const v = ladderViews(stats(2), []);
    expect(v.find((x) => x.ladder === 'played')).toMatchObject({ key: 'played1', n: 1, of: 1, reached: true, step: 1 });
    const after = ladderViews(stats(2), ['played1']);
    expect(after.find((x) => x.ladder === 'played')).toMatchObject({ key: 'played3', n: 2, of: 3, reached: false, step: 2 });
    expect(after.some((x) => x.of === 50 || x.of === 100)).toBe(false);
    // вся лесенка пройдена — задания нет
    const all = LADDERS.cuts.map((s) => `cuts${s.at}`);
    expect(ladderViews(stats(0, 0, 99), all).some((x) => x.ladder === 'cuts')).toBe(false);
  });

  it('звание, рамка и поза — лучшие из взятых ступеней (ждущие не в счёт)', () => {
    expect(careerOf([])).toEqual({ rank: null, frame: null, pose: null });
    expect(careerOf(['played1', 'played3', 'wins1', 'wins3'])).toEqual({ rank: 'episode', frame: 'silver', pose: 'bravo' });
    expect(careerOf(['played1', 'played10', 'wins10', 'wins25', 'cuts5'])).toEqual({ rank: 'lead', frame: 'gold', pose: 'oscar' });
    expect(takenSteps(['lad:played1', 'wt:1:lad:played3', 'lad:nope'])).toEqual(['played1']);
  });

  it('в «Съёмочном плане»: лесенки вместо «50 матчей» и «100 побед», первыми после бесплатного пака', () => {
    const badges = badgesOf(NO_STATS, [], 0);
    const base = { items: ['starter'], open: [], emoji: [], badges, slotIn: null };
    const old = planTasks(base).map((t) => t.id);
    expect(old).toContain('reel');
    const tasks = planTasks({ ...base, career: { matches: 2, wins: 0, cuts: 0, taken: ['played1'] } });
    expect(tasks.map((t) => t.id).slice(0, 3)).toEqual(['ladPlayed', 'ladWins', 'ladCuts']);
    expect(tasks.some((t) => t.id === 'reel' || t.id === 'oscar')).toBe(false);
    expect(tasks.some((t) => t.id === 'director')).toBe(true);
    const p = tasks.find((t) => t.id === 'ladPlayed')!;
    expect(p).toMatchObject({ n: 2, of: 3, step: { key: 'played3', n: 2, of: 6 }, done: false });
    expect(p.rewards.map((r) => (r.kind === 'career' ? r.r.kind : r.kind))).toEqual(['sticker', 'rank']);
  });

  it('пройдено несколько ступеней разом — видна самая дальняя («Сыграй 10», а не «Сыграй 1»)', () => {
    expect(ladderViews(stats(12), []).find((x) => x.ladder === 'played')).toMatchObject({ key: 'played10', of: 10, reached: true, step: 4 });
  });

  it('бонусный стикер — только «за то же самое», у ударов его нет', () => {
    expect(STEP_STICKER_EVENT).toEqual({ played: 'played', wins: 'win', cuts: null });
    for (const s of LADDERS.cuts) expect(s.rewards.some((r) => r.kind === 'sticker')).toBe(false);
  });
});

describe('условия заданий — точно по тексту', () => {
  const round = (over: object) => ({ reveal: [{ pid: 'a', eid: 1, alive: true, x: 0, y: 0 }, { pid: 'b', eid: 2, alive: false, x: 0, y: 0 }], awards: [], accusations: [], ...over });
  const win = { winners: ['b'] };
  it('«Доиграй дубль вне подозрений»: дожил и никто не поставил на тебя «?» — без карточки награды', () => {
    expect(earnedEvents('a', [round({})], win).has('unsuspected')).toBe(true);
    expect(earnedEvents('a', [round({ accusations: [{ pid: 'b', eid: 1, correct: true }] })], win).has('unsuspected')).toBe(false);
    expect(earnedEvents('b', [round({})], win).has('unsuspected')).toBe(false);
  });
  it('«Ударь двух ботов за дубль»: по счёту ударов, даже если карточку «Параноик» получил другой', () => {
    expect(earnedEvents('a', [round({ botHits: { a: 2, b: 3 } })], win).has('paranoid')).toBe(true);
    expect(earnedEvents('a', [round({ botHits: { a: 1 } })], win).has('paranoid')).toBe(false);
  });
  it('«Выбей 777» — только за очки «Крутки»', () => {
    expect(earnedEvents('a', [round({})], win).has('jackpot')).toBe(false);
  });
});
