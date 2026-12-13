import { Chess } from 'chess.js';

/**
 * Шахматная задача в формате базы Lichess (CC0, database.lichess.org): `fen` — позиция ДО хода соперника,
 * `moves[0]` — ход соперника (его показываем анимацией), дальше по очереди: ход игрока, ответ соперника…
 * Ходы — UCI (`e2e4`, `e7e8q`).
 */
export interface Puzzle {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  themes: string[];
}

/** Что видит игрок: позиция после хода соперника и сам этот ход (для стрелки). Решения тут нет. */
export interface PuzzleView {
  id: string;
  /** Позиция, в которой ходит игрок. */
  fen: string;
  /** Позиция до хода соперника — для анимации. */
  before: string;
  /** Ход соперника, UCI. */
  last: string;
  /** Чем играет игрок: w | b. */
  color: 'w' | 'b';
  /** Сколько своих ходов в решении (мат в N). */
  n: number;
  /** Мат в решении (подпись «мат в N») или выигрыш материала. */
  mate: boolean;
  rating: number;
  /** Главная тема для подписи (fork, pin…) — если есть. */
  theme?: string;
}

/** Только условие. До открытия доски не передаём даже идентификатор позиции. */
export type Brief = Pick<PuzzleView, 'color' | 'mate' | 'n' | 'theme'>;

export function briefOf(p: Puzzle, explain = false): Brief {
  const { color, mate, n, theme } = viewOf(p);
  return { color, mate, n, theme: explain ? theme : undefined };
}

export const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

function apply(c: Chess, uci: string): boolean {
  try {
    c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return true;
  } catch {
    return false;
  }
}

/** Темы, которые показываем словами (остальные — служебные). */
export const SHOWN_THEMES = ['fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck', 'hangingPiece', 'trappedPiece', 'sacrifice', 'promotion', 'enPassant', 'backRankMate', 'smotheredMate', 'deflection', 'attraction'] as const;

export function viewOf(p: Puzzle): PuzzleView {
  const c = new Chess(p.fen);
  const before = c.fen();
  apply(c, p.moves[0]);
  const mate = p.themes.some((t) => t.startsWith('mate'));
  return {
    id: p.id,
    fen: c.fen(),
    before,
    last: p.moves[0],
    color: c.turn(),
    n: Math.ceil((p.moves.length - 1) / 2),
    mate,
    rating: p.rating,
    theme: p.themes.find((t) => (SHOWN_THEMES as readonly string[]).includes(t)),
  };
}

export type StepResult =
  /** Ход неверный (или невозможный). */
  | { r: 'wrong' }
  /** Верно, задача продолжается: ответ соперника (UCI). */
  | { r: 'ok'; reply: string; fen: string }
  /** Решено. */
  | { r: 'solved'; fen: string };

/**
 * Решение задачи игроком на сервере. Правило Lichess: любой мат засчитывается, даже если он не совпадает с
 * ответом базы; в остальном ход должен совпасть с решением (превращение без буквы — в ферзя).
 */
export class Solve {
  readonly chess: Chess;
  /** Номер следующего хода игрока в `moves`. */
  ply = 1;
  constructor(readonly p: Puzzle) {
    this.chess = new Chess(p.fen);
    apply(this.chess, p.moves[0]);
  }
  get done(): boolean {
    return this.ply >= this.p.moves.length;
  }
  /** Первая клетка решения — для подсказки новичку и раунда «Найди фигуру». */
  get from(): string {
    return this.p.moves[this.ply].slice(0, 2);
  }
  step(uciRaw: string): StepResult {
    if (this.done || !UCI.test(uciRaw)) return { r: 'wrong' };
    const want = this.p.moves[this.ply];
    const uci = uciRaw.length === 4 && want.length === 5 && want.startsWith(uciRaw) ? want : uciRaw;
    const probe = new Chess(this.chess.fen());
    if (!apply(probe, uci)) return { r: 'wrong' };
    if (probe.isCheckmate()) {
      apply(this.chess, uci);
      this.ply = this.p.moves.length;
      return { r: 'solved', fen: this.chess.fen() };
    }
    if (uci !== want) return { r: 'wrong' };
    apply(this.chess, uci);
    this.ply++;
    if (this.done) return { r: 'solved', fen: this.chess.fen() };
    const reply = this.p.moves[this.ply];
    apply(this.chess, reply);
    this.ply++;
    return this.done ? { r: 'solved', fen: this.chess.fen() } : { r: 'ok', reply, fen: this.chess.fen() };
  }
}

/** Проверка задачи при сборке банка: все ходы возможны. */
export function validPuzzle(p: Puzzle): boolean {
  if (p.moves.length < 2 || p.moves.length % 2 !== 0) return false;
  try {
    const c = new Chess(p.fen);
    return p.moves.every((m) => UCI.test(m) && apply(c, m));
  } catch {
    return false;
  }
}
