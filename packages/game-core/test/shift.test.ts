import { describe, expect, it } from 'vitest';
import { DUBLER_MAX, newShift, shiftMatch, shiftNext, shiftPlan, shiftView } from '../src';
import type { PremiereFacts } from '../src';

const D = 24 * 3600_000;
/** Полдень по Москве дня `n` от 2026-12-02. */
const at = (n: number) => Date.parse('2026-12-02T09:00:00Z') + n * D;
const facts = (o: Partial<PremiereFacts> = {}): PremiereFacts => ({ won: false, clean: 0, accused: 0, cuts: 0, survived: 0, stars: false, awards: [], themes: [], ...o });

describe('«Смена»: серия дней с дублёром', () => {
  it('день подряд — +1, два матча в день — один день', () => {
    let s = newShift();
    s = shiftMatch(s, facts(), at(0)).state;
    s = shiftMatch(s, facts(), at(0) + 3600_000).state;
    expect(s.streak).toBe(1);
    expect(s.today).toBe(2);
    const r = shiftMatch(s, facts(), at(1));
    expect(r.state.streak).toBe(2);
    expect(r.gain.newDay).toBe(true);
  });

  it('пропуск дня спасает дублёр, второй пропуск без дублёра — серия заново', () => {
    let s = newShift();
    s = shiftMatch(s, facts(), at(0)).state;
    s = shiftMatch(s, facts(), at(1)).state;
    expect(shiftView(s, at(3)).risk).toBe(true); // пропущен день 2: дублёр на него ровно один
    const r = shiftMatch(s, facts(), at(3));
    expect(r.gain.saved).toBe(1);
    expect(r.state.streak).toBe(3);
    expect(r.gain.milestone).toBe(3);
    expect(r.state.dublers).toBe(0);
    const r2 = shiftMatch(r.state, facts(), at(5));
    expect(r2.gain.lost).toBe(3);
    expect(r2.state.streak).toBe(1);
    expect(r2.state.best).toBe(3);
  });

  it('за каждые 7 дней — дублёр, не больше двух', () => {
    let s = newShift();
    for (let d = 0; d < 21; d++) s = shiftMatch(s, facts(), at(d)).state;
    expect(s.streak).toBe(21);
    expect(s.dublers).toBe(DUBLER_MAX);
  });
});

describe('«План на день»', () => {
  it('у всех один план; первое задание — доиграть матч; матч закрывает выполненное', () => {
    const plan = shiftPlan('2026-12-02');
    expect(plan.map((t) => t.id)).toEqual(shiftPlan('2026-12-02').map((t) => t.id));
    expect(plan[0].id).toBe('play');
    expect(new Set(plan.map((t) => t.id)).size).toBe(3);
    const all = facts({ won: true, clean: 1, accused: 1, cuts: 1, survived: 2, stars: true, awards: ['ninja'], themes: ['caps', 'chefs', 'penguins'] });
    const r = shiftMatch(newShift(), all, at(0));
    expect(r.gain.planDone).toBe(true);
    expect(shiftNext(r.state, at(0))).toEqual({ kind: 'streak', days: 3, left: 2 });
  });

  it('выполненный план — дублёр в запас (не больше двух), первый план — стикер один раз', () => {
    const all = facts({ won: true, clean: 1, accused: 1, cuts: 1, survived: 2, stars: true, awards: ['ninja'], themes: ['caps', 'chefs', 'penguins'] });
    const r1 = shiftMatch(newShift(), all, at(0));
    expect(r1.gain.firstPlan).toBe(true);
    expect(r1.gain.planDubler).toBe(true);
    expect(r1.state.dublers).toBe(2);
    // тот же день: план уже закрыт — второй раз награды нет
    const r2 = shiftMatch(r1.state, all, at(0) + 3600_000);
    expect(r2.gain.planDone).toBeUndefined();
    expect(r2.state.dublers).toBe(2);
    // назавтра план снова выполнен: стикер не повторяется, запас полон — дублёра нет
    const r3 = shiftMatch(r2.state, all, at(1));
    expect(r3.gain.planDone).toBe(true);
    expect(r3.gain.firstPlan).toBeUndefined();
    expect(r3.gain.planDubler).toBeUndefined();
    expect(r3.state.plans).toBe(2);
  });

  it('ближайшая цель — незакрытое задание', () => {
    const r = shiftMatch(newShift(), facts(), at(0));
    const n = shiftNext(r.state, at(0));
    expect(n?.kind).toBe('task');
  });
});
