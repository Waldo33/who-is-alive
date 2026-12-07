import { describe, expect, it } from 'vitest';
import { BoardView } from '../src/board';
import { BH, BIG_ART, BW, PH, PIECE_ART, PW } from '../src/pieces';
import { SQ } from '../src/art';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('доска', () => {
  it('клетка ↔ пиксели, своей стороной вниз', () => {
    const b = new BoardView();
    b.setPosition(START, 'w');
    expect(b.sqXY('a1')).toEqual({ x: b.x, y: b.y + 7 * SQ });
    expect(b.sqAt(b.x + 5, b.y + 7 * SQ + 5)).toBe('a1');
    b.setPosition(START, 'b');
    expect(b.sqXY('a1')).toEqual({ x: b.x + 7 * SQ, y: b.y });
    for (const sq of ['a1', 'h8', 'e4', 'c6']) {
      const p = b.sqXY(sq);
      expect(b.sqAt(p.x + 20, p.y + 20)).toBe(sq);
    }
    expect(b.sqAt(0, 0)).toBeNull();
  });

  it('ход касаниями: фигура → клетка; чужую фигуру не взять; заморозка не пускает', () => {
    const b = new BoardView();
    b.setPosition(START, 'w');
    b.mode = 'move';
    const sent: string[] = [];
    b.onMove = (u) => sent.push(u);
    const at = (sq: string) => {
      const p = b.sqXY(sq);
      return [p.x + 20, p.y + 20] as const;
    };
    b.down(...at('e7'), 0);
    expect(b.sel).toBeNull();
    b.down(...at('e2'), 0);
    expect(b.targets.sort()).toEqual(['e3', 'e4']);
    b.down(...at('e4'), 0);
    expect(sent).toEqual(['e2e4']);
    b.frozenUntil = 1000;
    b.down(...at('d2'), 500);
    expect(b.sel).toBeNull();
  });

  it('перетаскивание и превращение пешки — в ферзя', () => {
    const b = new BoardView();
    b.setPosition('8/4P3/8/8/8/8/8/k6K w - - 0 1', 'w');
    b.mode = 'move';
    const sent: string[] = [];
    b.onMove = (u) => sent.push(u);
    const e7 = b.sqXY('e7');
    const e8 = b.sqXY('e8');
    b.down(e7.x + 20, e7.y + 20, 0);
    b.moveTo(e8.x + 20, e8.y + 20);
    b.up(e8.x + 20, e8.y + 20, 0);
    expect(sent).toEqual(['e7e8q']);
  });

  it('«Найди фигуру»: касание своей фигуры отдаёт клетку', () => {
    const b = new BoardView();
    b.setPosition(START, 'w');
    b.mode = 'find';
    const got: string[] = [];
    b.onFind = (s) => got.push(s);
    const g1 = b.sqXY('g1');
    b.down(g1.x + 20, g1.y + 20, 0);
    const e8 = b.sqXY('e8');
    b.down(e8.x + 20, e8.y + 20, 0);
    expect(got).toEqual(['g1']);
  });

  it('арт фигур: 24×30, только известные знаки', () => {
    for (const rows of Object.values(PIECE_ART)) {
      expect(rows).toHaveLength(PH);
      for (const r of rows) {
        expect(r).toHaveLength(PW);
        expect(r).toMatch(/^[.o+#-]+$/);
      }
    }
  });

  it('крупные фигуры: влезают в клетку с контуром, симметричные — зеркальны, только известные знаки', () => {
    expect(BW).toBeLessThanOrEqual(SQ);
    expect(BH).toBeLessThanOrEqual(SQ);
    for (const [t, rows] of Object.entries(BIG_ART)) {
      // строка контура сверху и снизу
      expect(rows.length).toBeLessThanOrEqual(BH - 2);
      for (const r of rows) {
        expect(r).toHaveLength(BW);
        expect(r).toMatch(/^[.#=xe]+$/);
        // по краям — место для контура
        expect(r[0]).toBe('.');
        expect(r[BW - 1]).toBe('.');
        if (t !== 'n' && t !== 'b') expect(r).toBe([...r].reverse().join(''));
      }
    }
  });
});
