import { PAL } from '@kto/assets';
import { viewOf } from '@kto/blitz-core';
import type { Puzzle, PuzzleView } from '@kto/blitz-core';
import { BOARD_PX, BoardView } from './board';
import { fx } from './fx';
import { Gfx } from './gfx';
import type { Dict } from './locale';
import { FPS, moveText } from './short';

/**
 * Ролик для TikTok по тренду «Братик, остановись, прогрей свой аккаунт»: почти пустой тёмный кадр и одна фраза
 * по центру обычным шрифтом — зритель лайкает, сохраняет и пишет в комментарии, «прогревая» свою ленту. Крючок
 * Блиц-клуба — под фразой доска, на которой маты разыгрываются вживую (три задачи по кругу, ролик зациклен), и
 * строка «успеешь раньше доски? пиши в комменты»: комментарии работают на шахматы.
 * Звука нет — трендовый звук ставят в самом TikTok.
 *
 * Кадр сразу 1080×1920 (фраза — гладким шрифтом, как в тренде), доска — пиксельная, целым увеличением ×2.
 * Всё — внутри безопасной зоны TikTok (SAFE): сверху шапка, справа кнопки, снизу ник и подпись.
 */
export const WARM_W = 1080;
export const WARM_H = 1920;
export const SAFE = { x: 60, y: 260, w: 860, h: 1160 };
const CX = WARM_W / 2 - 30;
/** Задача на доске: падает волной, через SOLVE мс — мат. */
const PUZ = 2800;
const SOLVE = 1500;
const DUR = PUZ * 3;
const BOARD_ZOOM = 2;
const FONT = "'Helvetica Neue', Arial, 'DejaVu Sans', sans-serif";

export class Warm {
  readonly gx: Gfx;
  readonly frames = Math.ceil((DUR / 1000) * FPS);
  private views: PuzzleView[];
  private small: Gfx;
  private board = new BoardView();
  private cur = -1;
  private fired = new Set<string>();

  constructor(
    root: HTMLElement,
    readonly puzzles: Puzzle[],
    readonly d: Dict,
    readonly bot: string,
  ) {
    this.gx = new Gfx(root, WARM_H, WARM_W);
    this.views = puzzles.map(viewOf);
    // доска — код игры в маленьком холсте, на кадр — ×2 без сглаживания
    this.small = new Gfx(document.createElement('div'), BOARD_PX + 12, BOARD_PX + 12);
    this.board.x = 6;
    this.board.y = 6;
    this.board.mode = 'off';
  }

  /** Один раз за кадр — события доски: задача падает волной, через паузу — мат, король падает, салют. */
  private step(now: number): void {
    const k = Math.floor(now / PUZ) % this.views.length;
    const s = Math.floor(now / PUZ) * PUZ;
    const b = this.board;
    const once = (key: string, fn: () => void) => {
      if (this.fired.has(key)) return;
      this.fired.add(key);
      fn();
    };
    if (k !== this.cur || !this.fired.has(`r${s}`)) {
      once(`r${s}`, () => {
        this.cur = k;
        const v = this.views[k];
        b.setPosition(v.fen, v.color);
        b.last = { from: v.last.slice(0, 2), to: v.last.slice(2, 4) };
        b.reveal(s);
      });
    }
    if (now >= s + SOLVE) once(`m${s}`, () => b.play(this.puzzles[k].moves[1], s + SOLVE, 300));
    if (now >= s + SOLVE + 300)
      once(`l${s}`, () => {
        const c = b.chess;
        let king: string | null = null;
        for (const row of c.board()) for (const cell of row) if (cell && cell.type === 'k' && cell.color === c.turn()) king = cell.square;
        const t = s + SOLVE + 300;
        if (king) b.mated = { sq: king, at: t };
        fx.shake(t, 3, 300);
        fx.flash = { until: t + 600, c: PAL.green };
        const at = king ? b.sqXY(king) : { x: BOARD_PX / 2, y: BOARD_PX / 2 };
        fx.burst(at.x + 21, at.y + 21, t, 50, undefined, 1.2);
      });
  }

  frame(i: number): void {
    const now = (i * 1000) / FPS;
    this.step(now);
    // доска с эффектами
    const sm = this.small;
    sm.g.save();
    sm.box(0, 0, sm.c.width, sm.c.height, '#000');
    const sh = fx.offset(now);
    sm.g.translate(sh.x, sh.y);
    this.board.draw(sm, now);
    fx.draw(sm, now);
    sm.g.restore();

    const g = this.gx.g;
    g.imageSmoothingEnabled = false;
    g.fillStyle = '#000';
    g.fillRect(0, 0, WARM_W, WARM_H);
    const w = this.d.warm;
    // фраза — как в тренде: белая, крупно, по центру; кегль — чтобы влезла в безопасную зону
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = 104;
    for (; size > 48; size -= 2) {
      g.font = `700 ${size}px ${FONT}`;
      if (Math.max(g.measureText(w.line1).width, g.measureText(w.line2).width) <= SAFE.w - 20) break;
    }
    g.fillText(w.line1, CX, 380);
    g.fillText(w.line2, CX, 380 + size * 1.15);
    g.font = `400 36px ${FONT}`;
    g.fillStyle = '#9a9a9a';
    g.fillText(w.hint, CX, 590);
    const bw = sm.c.width * BOARD_ZOOM;
    g.drawImage(sm.c, Math.round(CX - bw / 2), 640, bw, sm.c.height * BOARD_ZOOM);
  }

  /** Тишина: звук для тренда ставят в TikTok. */
  async sound(rate = 48000): Promise<AudioBuffer> {
    return new OfflineAudioContext(2, Math.ceil((DUR / 1000) * rate), rate).startRendering();
  }

  meta(link: { shorts: string; tiktok: string }): Record<string, string> {
    const w = this.d.warm;
    return {
      id: this.puzzles.map((p) => p.id).join(','),
      answer: this.puzzles.map((p, i) => moveText(this.views[i].fen, p.moves[1], this.d.short.pieces)).join(', '),
      title: w.caption(link.tiktok),
      description: w.caption(link.tiktok),
      comment: w.comment(link.tiktok),
      tiktok: w.caption(link.tiktok),
    };
  }
}
