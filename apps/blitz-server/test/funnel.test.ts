import { describe, expect, it } from 'vitest';
import { funnelMetrics, knownSource, markBack, sourceOf } from '../src/funnel';
import { newPlayer } from '../src/store';

const DAY = 24 * 3600_000;
// полдень по Москве — чтобы «назавтра» было ровно через сутки
const T0 = Date.UTC(2026, 11, 7, 9);

describe('воронка Блиц-клуба', () => {
  it('источник: подписанная метка, стол друга, вызов, подсказка из hello, иначе direct', () => {
    expect(sourceOf('s_shorts', undefined)).toBe('shorts');
    expect(sourceOf('s_yt', undefined)).toBe('shorts');
    expect(sourceOf('s_tt', 'site')).toBe('tiktok');
    expect(sourceOf('s_whatever', undefined)).toBe('other');
    expect(sourceOf('r_ABCD', 'shorts')).toBe('invite');
    expect(sourceOf('c_AbC123', undefined)).toBe('challenge');
    expect(sourceOf('play', 'bot')).toBe('bot');
    expect(sourceOf(undefined, 'massovka')).toBe('massovka');
    expect(sourceOf(undefined, undefined)).toBe('direct');
    // чужое — не размножает строки метрик
    expect(knownSource('<script>')).toBeUndefined();
    expect(knownSource('abc123')).toBe('other');
  });

  it('этапы: открыл → начал → доиграл → вернулся назавтра; D1 считается только у тех, у кого завтра уже было', () => {
    const a = newPlayer('1', 'Аня', 'ru', T0);
    a.fun = { src: 'shorts', start: T0 + 1000, warm: T0 + 500, solo: T0 + 600, done: T0 + 300_000, second: T0 + 301_000 };
    const b = newPlayer('2', 'Боря', 'ru', T0);
    b.fun = { src: 'shorts' };
    const old = newPlayer('3', 'Вера', 'ru', T0); // до замера — без fun, не считается
    expect(markBack(a, T0 + 3600_000)).toBe(false); // тот же день
    expect(markBack(a, T0 + DAY)).toBe(true);
    expect(markBack(a, T0 + DAY + 60_000)).toBe(false); // второй вход за день — не дубль
    expect(a.fun.back).toEqual([1]);
    expect(markBack(old, T0 + DAY)).toBe(false);

    const m = funnelMetrics([a, b, old], T0 + DAY + 3600_000).join('\n');
    const v = (stage: string, w = '7d') => Number(new RegExp(`^blitz_funnel_players\\{src="shorts",stage="${stage}",window="${w}"\\} (\\d+)$`, 'm').exec(m)?.[1]);
    expect(v('opened')).toBe(2);
    expect(v('started')).toBe(1);
    expect(v('finished')).toBe(1);
    for (const stage of ['warm', 'solo', 'second', 'solo_second']) expect(v(stage)).toBe(1);
    expect(v('d1_ready')).toBe(2);
    expect(v('d1')).toBe(1);
    expect(v('d7_ready')).toBe(0);
    // за последние сутки они уже не новые
    expect(m).not.toMatch(/window="1d"/);
    // без id и имён
    expect(m).not.toMatch(/Аня|Боря|Вера/);
  });
});
