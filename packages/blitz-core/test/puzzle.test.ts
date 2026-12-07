import { describe, expect, it } from 'vitest';
import { Solve, validPuzzle, viewOf } from '../src/puzzle';
import { FORK, M1, M2 } from './fixtures';

describe('задача', () => {
  it('позиции тестов корректны', () => {
    for (const p of [M1, M2, FORK]) expect(validPuzzle(p)).toBe(true);
    expect(validPuzzle({ ...M1, moves: ['c3e4', 'a1a9'] })).toBe(false);
    expect(validPuzzle({ ...M1, moves: ['c3e4'] })).toBe(false);
  });
  it('вид для игрока: позиция после хода соперника, без решения', () => {
    const v = viewOf(M2);
    expect(v.color).toBe('w');
    expect(v.last).toBe('e8e6');
    expect(v.n).toBe(2);
    expect(v.mate).toBe(true);
    expect(JSON.stringify(v)).not.toContain('d1d8');
  });
  it('мат в 1', () => {
    const s = new Solve(M1);
    expect(s.step('a1a7').r).toBe('wrong');
    expect(s.step('a1a8').r).toBe('solved');
  });
  it('мат в 2: ответ соперника и любой мат в конце', () => {
    const s = new Solve(M2);
    const a = s.step('d1d8');
    expect(a).toMatchObject({ r: 'ok', reply: 'e6e8' });
    // база ждёт d8e8, но e1e8 — тоже мат: засчитываем
    expect(s.step('e1e8').r).toBe('solved');
  });
  it('выигрыш фигуры: ход должен совпасть с решением', () => {
    const s = new Solve(FORK);
    expect(s.from).toBe('d5');
    expect(s.step('d5b6').r).toBe('wrong');
    expect(s.step('d5c7').r).toBe('ok');
    expect(s.step('c7a6').r).toBe('solved');
  });
  it('мусор вместо хода — ошибка, а не падение', () => {
    const s = new Solve(M1);
    for (const bad of ['', 'zz', 'a1a8qq', 'e2e4; drop', 'h8h9']) expect(s.step(bad).r).toBe('wrong');
  });
});
