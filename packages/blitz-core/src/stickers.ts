import type { MatchSummary } from './match';

/**
 * Стикеры «Блиц-клуба» — шахматные мемы (рисует код, `art/stickers.ts`; файл для Telegram — сервер).
 * Как в Массовке: бесплатный пак после первого матча, дальше по стикеру за события; последний — приманка.
 * Подпись — до 2 строк по 10 знаков (словарь `locale.ts › stickers`).
 */
export interface StickerDef {
  id: string;
  /** Эмодзи, к которому Telegram привязывает стикер. */
  emoji: string;
}

export const STICKERS: readonly StickerDef[] = [
  { id: 'blunder', emoji: '😱' },
  { id: 'mate', emoji: '👑' },
  { id: 'planned', emoji: '😎' },
  { id: 'knight', emoji: '🐴' },
  { id: 'promo', emoji: '🎉' },
  { id: 'passant', emoji: '🤯' },
  { id: 'pigeon', emoji: '🐦' },
  { id: 'flag', emoji: '⏰' },
  { id: 'bolt', emoji: '⚡' },
  { id: 'tilt', emoji: '🙃' },
  { id: 'draw', emoji: '🤝' },
  { id: 'streak3', emoji: '🔥' },
  { id: 'streak7', emoji: '🔥' },
  { id: 'streak14', emoji: '🔥' },
  { id: 'streak30', emoji: '🔥' },
  { id: 'plan', emoji: '✅' },
  { id: 'lure', emoji: '♟' },
];

export const stickerDef = (id: string) => STICKERS.find((s) => s.id === id);

export interface EarnCtx {
  /** Матч засчитан игроку впервые (первый доигранный матч). */
  firstMatch: boolean;
  /** Разряд вырос в этом матче. */
  rankUp: boolean;
  /** Отметка серии (3/7/14/30) или 0. */
  streakMark: number;
  /** Весь план дня выполнен впервые в жизни. */
  firstPlan: boolean;
}

/** Какие стикеры игрок получает после матча (без уже выданных). */
export function earnStickers(had: ReadonlySet<string>, m: MatchSummary | null, ctx: EarnCtx): string[] {
  const out: string[] = [];
  const add = (id: string, ok: boolean) => {
    if (ok && !had.has(id) && !out.includes(id)) out.push(id);
  };
  if (m) {
    add('blunder', true);
    add('mate', m.won);
    add('planned', m.won && m.wrongs > 0);
    add('knight', (m.themes.fork ?? 0) > 0);
    add('passant', (m.themes.enPassant ?? 0) > 0);
    add('pigeon', m.zero);
    add('flag', m.timeouts > 0);
    add('bolt', m.fastest > 0 && m.fastest <= 3000);
    add('tilt', m.wrongs >= 3);
    add('draw', m.playoff);
  }
  add('promo', ctx.rankUp);
  if (ctx.streakMark) add(`streak${ctx.streakMark}`, true);
  add('plan', ctx.firstPlan);
  return out;
}

/** Порядок стикеров в паке: выданные по списку, приманка «Собери свой пак!» — всегда последней. */
export function packOrder(issued: ReadonlySet<string>): string[] {
  return STICKERS.map((s) => s.id).filter((id) => id !== 'lure' && issued.has(id)).concat('lure');
}
