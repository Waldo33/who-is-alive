import { describe, expect, it } from 'vitest';
import { pickMoments } from '../src/replay';
import type { ReplayWin } from '../src/replay';

const win = (n: number, ms: number, kind: ReplayWin['kind'] = 'normal', bonus: string[] = []): ReplayWin => ({
  n,
  kind,
  puzzles: [],
  ms,
  bonus,
  before: [0, 0],
});

describe('видео партии: ходы для ролика', () => {
  it('нет взятых раундов — ролика нет', () => {
    expect(pickMoments([])).toBeNull();
  });

  it('один ход — он же крючок', () => {
    const r = pickMoments([win(3, 5000)])!;
    expect(r.moments.map((w) => w.n)).toEqual([3]);
    expect(r.hook).toBe(0);
  });

  it('самый быстрый, самый громкий и последний — по порядку партии, крючок — самый быстрый', () => {
    const r = pickMoments([win(1, 9000), win(2, 2500, 'normal', ['bolt']), win(4, 7000, 'lightning'), win(6, 8000), win(9, 6000)])!;
    expect(r.moments.map((w) => w.n)).toEqual([2, 4, 9]);
    expect(r.moments[r.hook].n).toBe(2);
  });

  it('не больше трёх ходов и без повторов', () => {
    const wins = Array.from({ length: 7 }, (_, i) => win(i + 1, 3000 + i * 100));
    const r = pickMoments(wins)!;
    expect(r.moments).toHaveLength(3);
    expect(new Set(r.moments).size).toBe(3);
  });
});
