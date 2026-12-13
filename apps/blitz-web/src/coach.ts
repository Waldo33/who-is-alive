import { Solve, viewOf } from '@kto/blitz-core';
import type { Brief, Puzzle, RoundKind, Theme } from '@kto/blitz-core';
import type { Dict, Lang } from './locale';

export function objective(t: Dict, lang: Lang, v: Brief, kind: RoundKind = 'normal', explain = false, theme?: Theme) {
  const ru = lang === 'ru';
  const turn = v.color === 'w' ? t.moveW : t.moveB;
  const topic = theme && theme !== 'mix' ? t.themes[theme] : '';
  let goal = v.mate ? t.mateIn(v.n) : ru ? 'Найди лучший ход' : 'Find the best move';
  let help = '';
  if (explain && !v.mate) {
    switch (v.theme) {
      case 'fork':
        goal = ru ? 'Найди вилку' : 'Find a fork';
        help = ru ? 'Напади одной фигурой сразу на две' : 'Attack two pieces with one move';
        break;
      case 'pin':
        goal = ru ? 'Используй связку' : 'Use a pin';
        help = ru ? 'За целью — король или ценная фигура' : 'Look beyond the pinned piece';
        break;
      case 'hangingPiece':
      case 'trappedPiece':
        goal = ru ? 'Выиграй материал' : 'Win material';
        break;
      case 'discoveredAttack':
        goal = ru ? 'Вскрой нападение' : 'Uncover an attack';
        help = ru ? 'Освободи линию для другой фигуры' : 'Open a line for another piece';
        break;
    }
  }
  if (kind === 'find') goal = ru ? 'Найди фигуру' : 'Find the piece';
  if (kind === 'fog') goal = ru ? 'Запомни позицию' : 'Remember the board';
  if (kind === 'lightning') goal = topic ? (ru ? '3 задачи подряд' : '3 puzzles in a row') : (ru ? '3 мата подряд' : '3 mates in a row');
  if (kind !== 'normal') help = kind === 'lightning' && topic ? '' : t.kindHint[kind];
  return { turn, goal, help, topic };
}

/** Локальная доска только вне зачёта. В матче открываем её после фиксации очка. */
export class Practice {
  readonly view;
  readonly solve;
  status: 'brief' | 'offer' | 'playing' | 'solved' | 'demo' = 'brief';
  assisted: boolean;
  spent = 0;
  constructor(readonly puzzle: Puzzle, readonly openAt: number, readonly lesson: number, readonly review: boolean) {
    this.view = viewOf(puzzle);
    this.solve = new Solve(puzzle);
    this.assisted = lesson === 1;
    if (review) this.status = 'offer';
  }
}
