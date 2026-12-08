import type { ReplayIn } from '../../blitz-web/src/replay';

/** Пробный ролик для самопроверки монтажной (`blitz-replay.mjs --selftest`, тесты): три хода из банка Lichess (CC0). */
export function selftestInput(): ReplayIn {
  return {
    lang: 'ru',
    bot: 'blitzclubchess_bot',
    theme: 'club',
    hero: 0,
    players: [
      { nick: 'Макс', rating: 1180 },
      { nick: 'Конев', rating: 1080 },
      { nick: 'Ферзева', rating: 1260 },
    ],
    target: 7,
    scores: [7, 3, 5],
    winner: 0,
    rating0: 1180,
    rating: 1185,
    hook: 0,
    moments: [
      {
        n: 3,
        kind: 'normal',
        ms: 5071,
        bonus: [],
        before: [1, 0, 1],
        puzzles: [{ id: 'yePFC', fen: 'r1bk4/pp3Q2/4p3/2qpNn2/2P2P2/P2BnK2/1P1N2rP/R1B4R w - - 6 24', moves: ['d2b3', 'f5h4'], rating: 1089, themes: ['mateIn1', 'oneMove'] }],
      },
      {
        n: 8,
        kind: 'lightning',
        ms: 7271,
        bonus: [],
        before: [4, 1, 2],
        puzzles: [{ id: 'XC4Ip', fen: 'r3r1kb/3Qp2p/3p1qpB/3P4/4N3/P6P/1P3PP1/3R1K2 b - - 0 29', moves: ['f6b2', 'd7e6'], rating: 967, themes: ['mateIn1', 'oneMove'] }],
      },
      {
        n: 13,
        kind: 'matchball',
        ms: 7591,
        bonus: [],
        before: [6, 3, 5],
        puzzles: [{ id: '8DSzA', fen: '8/6p1/p3R1k1/6p1/1p6/1Pn2Nq1/PK6/5R2 b - - 0 50', moves: ['g6f7', 'f3g5', 'f7g8', 'e6e8'], rating: 1246, themes: ['doubleCheck', 'mateIn2', 'short'] }],
      },
    ],
  };
}
