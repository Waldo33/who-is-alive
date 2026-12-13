import { expect, it } from 'vitest';
import { objective } from '../src/coach';
import { DICTS } from '../src/locale';

it('приём объясняется на разминке, за обычным столом остаётся целью поиска', () => {
  const v = { color: 'b' as const, n: 2, mate: false, theme: 'fork' };
  expect(objective(DICTS.ru, 'ru', v)).toMatchObject({ turn: 'Ход чёрных', goal: 'Найди лучший ход', help: '' });
  expect(objective(DICTS.ru, 'ru', v, 'normal', true).help).toContain('сразу на две');
  expect(objective(DICTS.en, 'en', v, 'lightning', true, 'fork').goal).toBe('3 puzzles in a row');
  expect(objective(DICTS.ru, 'ru', { ...v, mate: true }).goal).toBe('мат в 2 хода');
});
