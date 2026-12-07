import type { Puzzle } from './puzzle';

/** Строка банка в файле: [id, fen, "ходы через пробел", рейтинг, "темы через пробел"] (scripts/bank.ts). */
export type BankRow = [string, string, string, number, string];

export function fromRows(rows: BankRow[]): Puzzle[] {
  return rows.map(([id, fen, moves, rating, themes]) => ({ id, fen, moves: moves.split(' '), rating, themes: themes ? themes.split(' ') : [] }));
}
