import { describe, expect, it } from 'vitest';
import { NO_STATS, STICKER_LIST, badgesOf, planShown, planTaskOf, planTasks } from '../src';
import type { PlanInput } from '../src';

const base = (over: Partial<PlanInput> = {}): PlanInput => ({ items: [], open: [], emoji: [], badges: badgesOf(NO_STATS, [], 0), slotIn: null, ...over });

describe('Съёмочный план', () => {
  it('новичок: сначала бесплатный пак, потом матч — и ни одного задания без наград', () => {
    const t = planTasks(base());
    expect(t[0].id).toBe('free');
    expect(t[1].id).toBe('played');
    expect(t.every((x) => x.rewards.length > 0)).toBe(true);
  });

  it('стикеры набора — в задании только у купивших', () => {
    const meow = (items: string[]) => planTasks(base({ items })).find((x) => x.id === 'clairvoyant')!.rewards.some((r) => r.kind === 'sticker' && r.id === 'meow');
    expect(meow(['starter'])).toBe(false);
    expect(meow(['starter', 'kotBanan'])).toBe(true);
  });

  it('одно действие — все награды разом: стикер и эмодзи «за метку»', () => {
    const t = planTasks(base({ items: ['starter'] })).find((x) => x.id === 'clairvoyant')!;
    expect(t.rewards.map((r) => `${r.kind}:${'id' in r ? r.id : ''}`)).toEqual(expect.arrayContaining(['sticker:busted', 'emoji:ev_clairvoyant']));
  });

  it('стикер отложен дневным лимитом — задание помечено «завтра», но не выполнено', () => {
    const win = (later: string[]) => planTasks(base({ items: ['starter', 'kotBanan'], later })).find((x) => x.id === 'win')!;
    expect(win([]).later).toBeUndefined();
    const t = win(['happyTears']);
    expect(t.later).toBe(true);
    expect(t.done).toBe(false);
  });

  it('всё открыто — задание выполнено и уходит в конец', () => {
    const t = planTasks(base({ items: ['starter'], open: ['offscreen'], emoji: ['ev_accuse'] }));
    const accuse = t.find((x) => x.id === 'accuse')!;
    expect(accuse.done).toBe(true);
    expect(t.indexOf(accuse)).toBeGreaterThan(t.findIndex((x) => !x.done));
  });

  it('площадки — одно задание с прогрессом; место под свой стикер — со счётом матчей', () => {
    // площадка засчитана, только когда открыто всё: и стикер, и эмодзи
    const half = planTasks(base({ items: ['starter'], open: ['chef'] })).find((x) => x.id === 'theme')!;
    expect(half.n).toBe(0);
    const t = planTasks(base({ items: ['starter'], open: ['chef'], emoji: ['th_chefs'], slotIn: 2 }));
    const th = t.find((x) => x.id === 'theme')!;
    expect(th.n).toBe(1);
    expect(th.of).toBeGreaterThan(1);
    expect(t.find((x) => x.id === 'slot')!.of).toBe(2);
  });

  it('на показ — сначала закрытые награды', () => {
    const t = planTasks(base({ items: ['starter'], emoji: ['ev_clairvoyant'] })).find((x) => x.id === 'clairvoyant')!;
    expect(planShown(t)[0].have).toBe(false);
  });

  it('закрытый стикер ведёт к своему заданию: стартовый без бесплатного пака — «Забери пак», остальные — событие матча', () => {
    const m = (id: string) => STICKER_LIST.find((x) => x.id === id)!;
    expect(planTaskOf(m('dance'), [])).toBe('free');
    expect(planTaskOf(m('dance'), ['starter', 'pack', 'drip'])).toBe('played');
    expect(planTaskOf(m('lure'), [])).toBeNull();
    // набор не куплен — задания нет (кнопка «Купить»), куплен — событие
    expect(planTaskOf(m('splat'), ['pack'])).toBeNull();
    expect(planTaskOf(m('splat'), ['pack', 'kotBanan'])).toBe('cut');
  });
});
