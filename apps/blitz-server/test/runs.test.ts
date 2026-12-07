import { describe, expect, it } from 'vitest';
import { RUN_PUZZLE_MS, Run, WRONG_PENALTY_MS, challengeSet } from '../src/runs';
import { M1, M2, bank } from './helpers';

describe('забеги: Задачник дня и вызов', () => {
  it('решение по ходам, ответ соперника, время от показа', () => {
    const r = new Run('daily', [M2, M1], 0);
    const first = r.msg(0);
    expect(first).toMatchObject({ t: 'run', i: 0, of: 2 });
    // решения в показе нет
    expect(JSON.stringify(first)).not.toContain('d1d8');
    expect(r.move('d1d8', 2000)).toMatchObject([{ t: 'reply', reply: 'e6e8' }]);
    expect(r.move('d8e8', 4000)).toMatchObject([{ t: 'run', i: 1 }]);
    expect(r.move('a1a8', 5000)).toEqual([]);
    expect(r.done).toBe(true);
    expect(r.times).toEqual([4000, 1000]);
    expect(r.total).toBe(5000);
  });

  it('ошибка — +5 с, минута без решения — штраф и следующая задача', () => {
    const r = new Run('daily', [M1, M1], 0);
    expect(r.move('a1a7', 1000)).toMatchObject([{ t: 'wrong' }]);
    r.move('a1a8', 2000);
    expect(r.times[0]).toBe(2000 + WRONG_PENALTY_MS);
    expect(r.tick(2000 + RUN_PUZZLE_MS - 1)).toEqual([]);
    expect(r.tick(2000 + RUN_PUZZLE_MS)[0]).toMatchObject({ t: 'timeout' });
    expect(r.done).toBe(true);
    expect(r.wrongs).toBe(2);
  });

  it('вызов: пять разных задач около рейтинга, одно зерно — один набор', () => {
    const a = challengeSet(bank(), 900, 7);
    expect(a).toHaveLength(5);
    expect(new Set(a.map((p) => p.id)).size).toBe(5);
    expect(challengeSet(bank(), 900, 7).map((p) => p.id)).toEqual(a.map((p) => p.id));
  });
});
