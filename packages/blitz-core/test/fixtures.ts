import type { Puzzle } from '../src/puzzle';

/** Задачи для тестов (позиции составлены руками и проверены chess.js). */
export const M1: Puzzle = { id: 'm1', fen: '6k1/5ppp/8/8/8/2n5/5PPP/R5K1 b - - 0 1', moves: ['c3e4', 'a1a8'], rating: 600, themes: ['mateIn1', 'backRankMate'] };
export const M2: Puzzle = { id: 'm2', fen: '4r1k1/5ppp/8/8/8/8/5PPP/3RR1K1 b - - 0 1', moves: ['e8e6', 'd1d8', 'e6e8', 'd8e8'], rating: 1000, themes: ['mateIn2', 'backRankMate'] };
export const FORK: Puzzle = { id: 'fk', fen: 'r3k3/8/8/3N4/8/8/8/4K3 b - - 0 1', moves: ['a8a6', 'd5c7', 'e8d7', 'c7a6'], rating: 900, themes: ['fork', 'short'] };

/** Банк для матча: много копий с разными id и рейтингами. */
export function fakeBank(n = 60): Puzzle[] {
  const out: Puzzle[] = [];
  for (let i = 0; i < n; i++) {
    const src = [M1, M2, FORK][i % 3];
    out.push({ ...src, id: `${src.id}-${i}`, rating: 400 + i * 25 });
  }
  return out;
}
