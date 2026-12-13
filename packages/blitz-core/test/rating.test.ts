import { expect, it } from 'vitest';
import { matchRatings } from '../src/rating';

it('Эло по местам, одинаковые очки считаются ничьей', () => {
  const ratings = (scores: number[]) => matchRatings(scores.map(score => ({ score, rating0: 1000 })));
  expect(ratings([8, 5, 1, 0])).toEqual([1024, 1008, 992, 976]);
  expect(ratings([8, 5, 1, 1])).toEqual([1024, 1008, 984, 984]);
  expect(ratings([2, 2])).toEqual([1000, 1000]);
});

it('победа над сильным ценнее, победитель всегда в плюсе до потолка', () => {
  const win = (rating0: number, other: number) => matchRatings([{ score: 7, rating0 }, { score: 6, rating0: other }])[0];
  expect(win(1000, 1400)).toBeGreaterThan(win(1000, 600));
  expect(win(2000, 100)).toBe(2001);
  expect(win(3200, 3200)).toBe(3200);
});
