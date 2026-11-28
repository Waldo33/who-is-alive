import { NO_STATS, badgesOf, planTasks } from '@kto/game-core';
import type { Lang, PlanReward, PlanTask } from '@kto/game-core';
import type { ShopState } from '@/lib/telegram';
import { STICKERS, stickerFrame } from '@/game/skins/stickers';
import { badgeIcon } from '@/game/skins/badges';
import { postEmojiIcon } from '@/game/skins/post-emoji';
import { REWARD_EMOJI } from '@/game/skins/reward-emoji';

/** Ключ награды для кэша картинок. */
export const rewardKey = (r: PlanReward) => (r.kind === 'slot' ? 'slot' : `${r.kind}:${r.id}`);

/** Картинка награды: стикер, эмодзи пака или значок (рисует код, как в паке Telegram). */
export function rewardIcon(r: PlanReward, lang: Lang): string | null {
  if (r.kind === 'sticker') {
    const def = STICKERS.find((x) => x.id === r.id);
    return def ? stickerFrame(def, 5, lang).toDataURL() : null;
  }
  if (r.kind === 'emoji') {
    const e = REWARD_EMOJI.find((x) => x.id === r.id);
    return e ? postEmojiIcon(e).toDataURL() : null;
  }
  if (r.kind === 'badge') return badgeIcon(r.id).toDataURL();
  return null;
}

/**
 * Задания «Съёмочного плана» по ответу гардероба. waiting — награды, ждущие «Забрать», считать открытыми
 * (экран «Снято за матч»: задание выполнено, приз лежит и ждёт).
 */
export function planOf(st: ShopState | null, waiting = false): PlanTask[] {
  const items = st?.items ?? [];
  const w = waiting ? st?.waiting : undefined;
  return planTasks({
    items,
    open: [...(st?.open ?? []), ...(st?.earned ?? []), ...(w?.stickers ?? [])],
    emoji: [...(st?.emoji?.open ?? []), ...(w?.rewards ?? [])],
    badges: st?.badges ?? badgesOf(NO_STATS, items, Date.now()),
    slotIn: st?.slotIn ?? null,
  });
}
