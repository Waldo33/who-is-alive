import { viewOf } from '@kto/blitz-core';
import type { Puzzle, PuzzleView } from '@kto/blitz-core';
import { BOARD_PX, BoardView } from './board';
import { Gfx } from './gfx';
import type { Dict } from './locale';
import { FPS, moveText } from './short';

/**
 * Ролик для TikTok по тренду «Братик, остановись, прогрей свой аккаунт»: почти пустой тёмный кадр и одна фраза
 * по центру обычным шрифтом — зритель лайкает, сохраняет и пишет в комментарии, «прогревая» свою ленту. Крючок
 * Блиц-клуба — тусклая доска с матом в 1 под фразой и строка «ход пиши в комменты»: комментарии работают на шахматы.
 * Звука нет — трендовый звук ставят в самом TikTok.
 *
 * Кадр сразу 1080×1920 (фраза — гладким шрифтом, как в тренде), доска — пиксельная, целым увеличением ×2.
 * Всё — внутри безопасной зоны TikTok (SAFE): сверху шапка, справа кнопки, снизу ник и подпись.
 */
export const WARM_W = 1080;
export const WARM_H = 1920;
export const SAFE = { x: 60, y: 260, w: 860, h: 1160 };
const CX = WARM_W / 2 - 30;
const DUR = 8000;
const BOARD_ZOOM = 2;
const FONT = "'Helvetica Neue', Arial, 'DejaVu Sans', sans-serif";

export class Warm {
  readonly gx: Gfx;
  readonly frames = Math.ceil((DUR / 1000) * FPS);
  private view: PuzzleView;
  private boardImg: HTMLCanvasElement;

  constructor(
    root: HTMLElement,
    readonly puzzles: Puzzle[],
    readonly d: Dict,
    readonly bot: string,
  ) {
    this.gx = new Gfx(root, WARM_H, WARM_W);
    this.view = viewOf(puzzles[0]);
    // доска рисуется один раз в маленький холст (код игры) и ставится ×2 без сглаживания
    const small = new Gfx(document.createElement('div'), BOARD_PX + 12, BOARD_PX + 12);
    const b = new BoardView();
    b.x = 6;
    b.y = 6;
    b.setPosition(this.view.fen, this.view.color);
    b.last = { from: this.view.last.slice(0, 2), to: this.view.last.slice(2, 4) };
    b.draw(small, 0);
    this.boardImg = small.c;
  }

  frame(): void {
    const g = this.gx.g;
    g.imageSmoothingEnabled = false;
    g.globalAlpha = 1;
    g.fillStyle = '#000';
    g.fillRect(0, 0, WARM_W, WARM_H);
    const w = this.d.warm;
    // фраза — как в тренде: белая, по центру, две строки
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `600 76px ${FONT}`;
    g.fillText(w.line1, CX, 420);
    g.fillText(w.line2, CX, 516);
    // крючок: тусклая доска с матом в 1 и подсказка
    g.font = `400 36px ${FONT}`;
    g.fillStyle = '#8a8a8a';
    g.fillText(this.view.color === 'w' ? w.hintW : w.hintB, CX, 630);
    const bw = this.boardImg.width * BOARD_ZOOM;
    g.globalAlpha = 0.42;
    g.drawImage(this.boardImg, Math.round(CX - bw / 2), 680, bw, this.boardImg.height * BOARD_ZOOM);
    g.globalAlpha = 1;
  }

  /** Тишина: звук для тренда ставят в TikTok. */
  async sound(rate = 48000): Promise<AudioBuffer> {
    return new OfflineAudioContext(2, Math.ceil((DUR / 1000) * rate), rate).startRendering();
  }

  meta(link: { shorts: string; tiktok: string }): Record<string, string> {
    const w = this.d.warm;
    const v = this.view;
    return {
      id: this.puzzles[0].id,
      answer: moveText(v.fen, this.puzzles[0].moves[1], this.d.short.pieces),
      title: w.caption(v.color, link.tiktok),
      description: w.caption(v.color, link.tiktok),
      comment: w.comment(link.tiktok),
      tiktok: w.caption(v.color, link.tiktok),
    };
  }
}
