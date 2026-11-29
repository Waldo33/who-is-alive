import { PAL } from '@kto/assets';
import { canvas, grid } from '../pixels';

/**
 * Позы на триумфе («Карьера», game-core/career.ts › POSES): победитель матча не просто пляшет, а
 * «Браво!» — на сцену летят розы, «Воздушный поцелуй» — от него поднимаются сердечки, «Статуэтка» — поднимает
 * золотую статуэтку над головой. Рисует код: реквизит — сетки из палитры, крупно ×3 на поле, как сам персонаж.
 * Буквы: o ink, y yellow, a amber, n dusk, r red, R wine, w white, g green, f forest.
 */
const PROPS = {
  statuette: [
    '..ooo..',
    '.oyyyo.',
    '.oywao.',
    '..oyo..',
    '.oyyyo.',
    'oyyayyo',
    'oyaaayo',
    '.oyayo.',
    '.oyayo.',
    '.oyayo.',
    '..oyo..',
    '.ooooo.',
    'onnnnno',
    'ooooooo',
  ],
  heart: ['.oo.oo.', 'owrorro', 'orrrrro', '.orrRo.', '..oRo..', '...o...'],
  rose: ['.ooo.', 'orRro', 'oRrRo', '.ooo.', '..g..', '.fg..', '..g..', '..gf.', '..g..'],
} as const;
export type PoseProp = keyof typeof PROPS;

const MAP: Record<string, string> = { o: PAL.ink, y: PAL.yellow, a: PAL.amber, n: PAL.dusk, r: PAL.red, R: PAL.wine, w: PAL.white, g: PAL.green, f: PAL.forest };

/** Рамки реквизита на листе: x, ширина, высота (все с y = 0). */
export const POSE_FRAMES: Record<PoseProp, { x: number; w: number; h: number }> = (() => {
  let x = 0;
  const out = {} as Record<PoseProp, { x: number; w: number; h: number }>;
  for (const k of Object.keys(PROPS) as PoseProp[]) {
    out[k] = { x, w: PROPS[k][0].length, h: PROPS[k].length };
    x += PROPS[k][0].length + 1;
  }
  return out;
})();

/** Лист реквизита поз (для Phaser — текстура с кадрами POSE_FRAMES). */
export function poseSheet(): HTMLCanvasElement {
  const ks = Object.keys(PROPS) as PoseProp[];
  const w = ks.reduce((n, k) => n + POSE_FRAMES[k].w + 1, 0);
  const h = Math.max(...ks.map((k) => POSE_FRAMES[k].h));
  const { c, g } = canvas(w, h);
  for (const k of ks) grid(g, POSE_FRAMES[k].x, 0, PROPS[k], MAP);
  return c;
}

/** Один предмет отдельным холстом ×scale (для экранов вне игры: «Снято!» после матча). */
export function poseProp(k: PoseProp, scale = 1): HTMLCanvasElement {
  const f = POSE_FRAMES[k];
  const { c, g } = canvas(f.w * scale, f.h * scale);
  g.drawImage(poseSheet(), f.x, 0, f.w, f.h, 0, 0, f.w * scale, f.h * scale);
  return c;
}

/** Предмет позы: что показать в карточке позы. */
export const POSE_PROP: Record<'bravo' | 'kiss' | 'oscar', PoseProp> = { bravo: 'rose', kiss: 'heart', oscar: 'statuette' };
