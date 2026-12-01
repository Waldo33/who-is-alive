import { REWARDS } from './emoji-pack';
import type { RewardId } from './emoji-pack';
import { STICKER_LIST } from './shop';
import type { EarnId, StickerId, StickerMeta } from './shop';
import type { BadgeId } from './badges';
import { THEME_RULES } from './themes';
import { NO_STATS } from './badges';
import { STEP_STICKER_EVENT, ladderViews } from './career';
import type { CareerReward, LadderId } from './career';

/**
 * «Съёмочный план» (решение владельца 28.11.2026): одно место, где игрок видит, что сделать, чтобы открыть стикеры,
 * эмодзи и значки. Задание — одно действие в матче, награды — всё, что оно открывает сразу (стикер «за игру»,
 * стикер купленного набора, эмодзи пака, значок). Только показ: выдают награды сервер и бот, как раньше.
 *
 * Здесь — чистая функция от того, что уже знает экран (ответ `/tg/shop/state`).
 */

export type PlanReward =
  | { kind: 'sticker'; id: StickerId; have: boolean }
  | { kind: 'emoji'; id: RewardId; have: boolean }
  | { kind: 'badge'; id: BadgeId; have: boolean }
  | { kind: 'slot'; have: false }
  /** Награда ступени «Карьеры» (career.ts): звание, рамка, поза, бонусный стикер. step — ключ ступени. */
  | { kind: 'career'; step: string; r: Exclude<CareerReward, { kind: 'badge' }>; have: boolean };

/** Задание-лесенка «Карьеры» по её id. */
export const LADDER_TASK: Record<LadderId, PlanTaskId> = { played: 'ladPlayed', wins: 'ladWins', cuts: 'ladCuts' };

/** Какое задание: событие матча, площадки, значок за счётчик, место под свой стикер, бесплатный пак. */
export type PlanTaskId = (typeof ORDER)[number] | 'free' | 'skulls' | 'director' | 'reel' | 'oscar' | 'slot' | 'ladPlayed' | 'ladWins' | 'ladCuts';

export interface PlanTask {
  id: PlanTaskId;
  rewards: PlanReward[];
  /** Прогресс (у счётчиков и площадок), иначе null. */
  n: number | null;
  of: number | null;
  /** Все награды открыты. */
  done: boolean;
  /** Задание выполнено, но стикер отложен дневным лимитом — придёт в «Забрать» в следующие сутки. */
  later?: boolean;
  /** Лесенка «Карьеры»: номер ближайшей ступени и сколько их; of — сколько нужно на этой ступени. */
  step?: { key: string; n: number; of: number };
}

/** Что известно о игроке (из ответа гардероба; без входа в Telegram — всё пустое). */
export interface PlanInput {
  /** Покупки и отметки: `starter`, наборы, эффекты. */
  items: readonly string[];
  /** Открытые стикеры пака и открытые наградами (`st:`). */
  open: readonly string[];
  /** Открытые эмодзи-награды. */
  emoji: readonly RewardId[];
  /** Значки: есть ли и прогресс. */
  badges: readonly { id: BadgeId; have: boolean; n: number; of: number }[];
  /** Через сколько матчей следующее место под свой стикер (null — все открыты или пака нет). */
  slotIn: number | null;
  /** «Карьера»: счётчики и взятые ступени (старый сервер не шлёт — тогда значки «50 матчей» и «100 побед» по-старому). */
  career?: { matches: number; wins: number; cuts: number; taken: readonly string[] } | null;
  /** Стикеры, заработанные сверх дневного лимита (придут завтра); старый сервер не шлёт. */
  later?: readonly string[];
}

/**
 * Порядок заданий — от простых к редким: новичок сначала видит то, что получится в первом же матче.
 * `theme` — все площадки одним заданием (площадку дубля выбирает игра, не игрок).
 */
const ORDER = ['played', 'accuse', 'survive', 'cut', 'lose', 'unsuspected', 'stars', 'clairvoyant', 'win', 'paranoid', 'theme', 'jackpot'] as const satisfies readonly EarnId[];
/** Значки за события: даются вместе со стикерами того же действия. */
const EVENT_BADGES: Partial<Record<EarnId, BadgeId[]>> = { played: ['onSet'], win: ['star'], jackpot: ['jackpot'] };
/** Значки за счётчик — отдельными заданиями с прогрессом. */
const COUNT_BADGES = ['director', 'reel', 'oscar'] as const;

/** Стикер может открыться у этого игрока: «за игру» и стартовые — с бесплатным паком, наборы — после покупки. */
function reachable(s: StickerMeta, items: readonly string[]): boolean {
  if (s.now || !s.earn) return false;
  if (s.set === 'starter' || s.set === 'play') return true;
  return items.includes(s.set);
}

export function planTasks(p: PlanInput): PlanTask[] {
  const open = new Set(p.open);
  const emoji = new Set(p.emoji);
  const badge = (id: BadgeId) => p.badges.find((b) => b.id === id);
  const sticker = (s: StickerMeta): PlanReward => ({ kind: 'sticker', id: s.id, have: open.has(s.id) });
  const tasks: PlanTask[] = [];
  const push = (id: PlanTaskId, rewards: PlanReward[], n: number | null = null, of: number | null = null) => {
    if (!rewards.length) return;
    tasks.push({ id, rewards, n, of, done: rewards.every((r) => r.have) });
  };
  // бесплатный пак — первым: без него стикеры за игру некуда класть
  if (!p.items.includes('starter')) push('free', [{ kind: 'sticker', id: 'hi', have: false }]);
  // «Карьера»: ближайшая ступень каждой лесенки — следом, это самые близкие цели
  if (p.career) {
    const c = p.career;
    for (const v of ladderViews({ ...NO_STATS, matches: c.matches, wins: c.wins, cuts: c.cuts }, c.taken)) {
      const have = c.taken.includes(v.key);
      // бонусный стикер — только пока есть неоткрытый «за то же самое» (shop.ts › careerSync), иначе плашку не обещаем
      const ev = STEP_STICKER_EVENT[v.ladder];
      const stickerLeft = !!ev && STICKER_LIST.some((x) => x.earn === ev && reachable(x, p.items) && !open.has(x.id));
      const rewards = v.rewards.flatMap((r): PlanReward[] =>
        r.kind === 'sticker' && !stickerLeft && !v.reached ? [] : r.kind === 'badge' ? (badge(r.id) ? [{ kind: 'badge', id: r.id, have: !!badge(r.id)?.have }] : []) : [{ kind: 'career', step: v.key, r, have }],
      );
      push(LADDER_TASK[v.ladder], rewards, v.n, v.of);
      const t = tasks[tasks.length - 1];
      if (t?.id === LADDER_TASK[v.ladder]) {
        t.step = { key: v.key, n: v.step, of: v.steps };
        // значок у ступени есть и раньше (Premium) — ступень всё равно не взята
        t.done = false;
      }
    }
  }
  for (const ev of ORDER) {
    const st = STICKER_LIST.filter((s) => s.earn === ev && reachable(s, p.items));
    const em = REWARDS.filter((r) => (ev === 'theme' ? !!r.theme : r.event === ev));
    const rewards: PlanReward[] = [
      ...st.map(sticker),
      ...em.map((r): PlanReward => ({ kind: 'emoji', id: r.id, have: emoji.has(r.id) })),
      ...(EVENT_BADGES[ev] ?? []).flatMap((id): PlanReward[] => (badge(id) ? [{ kind: 'badge', id, have: !!badge(id)?.have }] : [])),
    ];
    if (ev !== 'theme') {
      push(ev, rewards);
      const t = tasks[tasks.length - 1];
      if (t?.id === ev && !t.done && st.some((s) => p.later?.includes(s.id))) t.later = true;
      continue;
    }
    // площадки: сколько из них открыто целиком (все стикеры и эмодзи площадки) — иначе «9 / 9» при закрытых стикерах
    const all = (th: string) => [...st.filter((s) => s.theme === th).map((s) => open.has(s.id)), ...em.filter((r) => r.theme === th).map((r) => emoji.has(r.id))];
    const played = THEME_RULES.filter((th) => all(th.id).length > 0 && all(th.id).every(Boolean)).length;
    push('theme', rewards, played, THEME_RULES.length);
  }
  const skulls = badge('skulls');
  if (skulls) push('skulls', [{ kind: 'badge', id: 'skulls', have: skulls.have }]);
  for (const id of COUNT_BADGES) {
    // «50 матчей» и «100 побед» — теперь последние ступени лесенок
    if (p.career && id !== 'director') continue;
    const b = badge(id);
    if (b) push(id, [{ kind: 'badge', id, have: b.have }], b.n, b.of);
  }
  if (p.slotIn !== null && p.items.includes('starter')) push('slot', [{ kind: 'slot', have: false }], null, p.slotIn);
  // невыполненные — вперёд, порядок внутри сохраняется
  return [...tasks.filter((t) => !t.done), ...tasks.filter((t) => t.done)];
}

/**
 * Задание «Съёмочного плана», которое откроет закрытый стикер (кнопка у «?» в стикерпаке): стартовый без бесплатного
 * пака — «Забери бесплатный стикерпак», остальные — их событие матча. null — задания нет (набор надо купить, «сразу»,
 * награда премьеры).
 */
export function planTaskOf(s: StickerMeta, items: readonly string[]): PlanTaskId | null {
  if (s.set === 'starter' && !items.includes('starter')) return s.lure ? null : 'free';
  if (!s.earn || (s.set !== 'starter' && s.set !== 'play' && !items.includes(s.set))) return null;
  return (ORDER as readonly string[]).includes(s.earn) ? (s.earn as PlanTaskId) : null;
}

/** Награды задания для показа: сначала ещё закрытые (их и надо получить), не больше `max`. */
export function planShown(t: PlanTask, max = 3): PlanReward[] {
  if (t.step) return t.rewards.slice(0, max);
  return [...t.rewards.filter((r) => !r.have), ...t.rewards.filter((r) => r.have)].slice(0, max);
}
