import { CAREER_STEPS, NO_STATS, badgesOf, fmt, planTasks, tp } from '@kto/game-core';
import type { Dict, Lang, PlanReward, PlanTask } from '@kto/game-core';
import type { ShopState } from '@/lib/telegram';
import { STICKERS, stickerFrame } from '@/game/skins/stickers';
import { badgeIcon } from '@/game/skins/badges';
import { postEmojiIcon } from '@/game/skins/post-emoji';
import { REWARD_EMOJI } from '@/game/skins/reward-emoji';

/** Ключ награды для кэша картинок. */
export const rewardKey = (r: PlanReward) => (r.kind === 'slot' ? 'slot' : r.kind === 'career' ? `career:${r.step}:${r.r.kind}` : `${r.kind}:${r.id}`);

/** Ключ ждущей «Забрать» награды: у ступени «Карьеры» — ступень целиком. */
export const waitKey = (r: PlanReward) => (r.kind === 'career' ? `lad:${r.step}` : rewardKey(r));

/** Всё, что ждёт «Забрать», ключами waitKey. */
export const waitingKeys = (st: ShopState | null): Set<string> =>
  new Set([...(st?.waiting?.stickers ?? []).map((id) => `sticker:${id}`), ...(st?.waiting?.rewards ?? []).map((id) => `emoji:${id}`), ...(st?.waiting?.career ?? []).map((k) => `lad:${k}`)]);

/** Сколько наград ждёт «Забрать» (стикеры, эмодзи, ступени «Карьеры»). */
export const waitCount = (st: ShopState | null | undefined) => (st?.waiting?.stickers.length ?? 0) + (st?.waiting?.rewards.length ?? 0) + (st?.waiting?.career?.length ?? 0);

/** Картинка награды: стикер, эмодзи пака или значок (рисует код, как в паке Telegram). Награды «Карьеры» — плашки, без картинки. */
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

/** Текст задания: у лесенок и «места под свой» — с числом. */
export function planTaskText(t: Dict, lang: Lang, x: PlanTask): string {
  const e = t.plan.tasks[x.id];
  if (x.id === 'slot') return tp(lang, e, x.of ?? 1);
  if (x.step) return tp(lang, e, x.of ?? 1);
  return typeof e === 'string' ? e : tp(lang, e, x.of ?? 1);
}

/** Подпись под заданием-лесенкой: «ступень 2 из 6 · 1 / 3». */
export const stepText = (t: Dict, x: PlanTask) => (x.step ? `${fmt(t.plan.career.step, { n: x.step.n, of: x.step.of })} · ${fmt(t.plan.page, { n: x.n ?? 0, of: x.of ?? 1 })}` : '');

/** Плашка награды «Карьеры»: «звание», «рамка», «поза», «стикер». */
export const careerChip = (t: Dict, r: Extract<PlanReward, { kind: 'career' }>) => t.plan.career.chips[r.r.kind];

/** Следующее звание, к которому ведёт ближайшая ступень какой-нибудь лесенки (null — нет). */
export function nextRank(st: ShopState | null): string | null {
  const c = st?.career;
  if (!c) return null;
  const step = CAREER_STEPS.filter((s) => !c.taken.includes(s.key) && s.rewards.some((r) => r.kind === 'rank'))
    // ближе всего — меньше всего осталось
    .map((s) => ({ s, left: s.at - (s.ladder === 'played' ? c.matches : s.ladder === 'wins' ? c.wins : c.cuts) }))
    .sort((a, b) => a.left - b.left)[0];
  const r = step?.s.rewards.find((x) => x.kind === 'rank');
  return r && r.kind === 'rank' ? r.id : null;
}

/**
 * Задания «Съёмочного плана» по ответу гардероба. waiting — награды, ждущие «Забрать», считать открытыми
 * (экран «Снято за матч»: задание выполнено, приз лежит и ждёт). Ступени «Карьеры» и тогда остаются на месте:
 * полная полоска «3 / 3», а не следующая ступень.
 */
export function planOf(st: ShopState | null, waiting = false): PlanTask[] {
  const items = st?.items ?? [];
  const w = waiting ? st?.waiting : undefined;
  const c = st?.career;
  return planTasks({
    items,
    open: [...(st?.open ?? []), ...(st?.earned ?? []), ...(w?.stickers ?? [])],
    emoji: [...(st?.emoji?.open ?? []), ...(w?.rewards ?? [])],
    badges: st?.badges ?? badgesOf(NO_STATS, items, Date.now()),
    slotIn: st?.slotIn ?? null,
    career: c ? { matches: c.matches, wins: c.wins, cuts: c.cuts, taken: c.taken } : null,
    later: st?.later ?? [],
  });
}
