import type { BadgeId, BadgeStats } from './badges';

/**
 * «Карьера» (решение владельца 29.11.2026): вместо далёких целей «Сыграй 50» и «Выиграй 100» — лесенки с близкими
 * ступенями (1, 3, 5, 10…). Видна только ближайшая ступень; каждая что-то даёт сразу, и почти всё — без Telegram Premium:
 * звание у имени в лобби, рамка карточки, поза на триумфе, бонусный стикер. Эмодзи-значки — приятный бонус к Premium.
 *
 * Счётчики — `tg_stats` игрового сервера (матчи, победы, вырезанные), ступень открывает сервер (`shop.ts › careerSync`):
 * отметка `lad:<ступень>` в учёте гардероба, сначала — ждущая «Забрать» (`wt:<мс>:lad:<ступень>`).
 * Звание, рамка и поза не хранятся отдельно: они следуют из взятых ступеней (`careerOf`), так что новая награда
 * у старой ступени достаётся всем, кто её уже прошёл.
 */

export type LadderId = 'played' | 'wins' | 'cuts';
/** Звания — по возрастанию. */
export const RANKS = ['extra', 'episode', 'second', 'lead', 'star'] as const;
export type RankId = (typeof RANKS)[number];
/** Рамки карточки в лобби — по возрастанию (видна лучшая). */
export const FRAMES = ['silver', 'film', 'gold'] as const;
export type FrameId = (typeof FRAMES)[number];
/** Позы на триумфе — по возрастанию (на сцене — лучшая). */
export const POSES = ['bravo', 'kiss', 'oscar'] as const;
export type PoseId = (typeof POSES)[number];

export type CareerReward =
  | { kind: 'sticker' }
  | { kind: 'rank'; id: RankId }
  | { kind: 'frame'; id: FrameId }
  | { kind: 'pose'; id: PoseId }
  | { kind: 'badge'; id: BadgeId };

export interface CareerStep {
  ladder: LadderId;
  at: number;
  rewards: readonly CareerReward[];
}

const st = { kind: 'sticker' } as const;
const rank = (id: RankId) => ({ kind: 'rank', id }) as const;
const frame = (id: FrameId) => ({ kind: 'frame', id }) as const;
const pose = (id: PoseId) => ({ kind: 'pose', id }) as const;
const badge = (id: BadgeId) => ({ kind: 'badge', id }) as const;

/** Лесенки: ступень — сколько нужно и что она даёт. Порядок лесенок — порядок в «Съёмочном плане». */
export const LADDERS: Record<LadderId, readonly { at: number; rewards: readonly CareerReward[] }[]> = {
  played: [
    { at: 1, rewards: [st, rank('extra')] },
    { at: 3, rewards: [st, rank('episode')] },
    { at: 5, rewards: [st] },
    { at: 10, rewards: [st, frame('film')] },
    { at: 25, rewards: [st] },
    { at: 50, rewards: [st, badge('reel')] },
  ],
  wins: [
    { at: 1, rewards: [pose('bravo')] },
    { at: 3, rewards: [frame('silver')] },
    { at: 5, rewards: [st] },
    { at: 10, rewards: [st, frame('gold')] },
    { at: 25, rewards: [rank('lead'), pose('oscar')] },
    { at: 100, rewards: [rank('star'), badge('oscar')] },
  ],
  // стикеров за удары нет (стикер «Вырезан» — за то, что вырезали тебя), поэтому здесь — поза и звание
  cuts: [
    { at: 1, rewards: [pose('kiss')] },
    { at: 5, rewards: [rank('second')] },
  ],
};
export const LADDER_IDS = Object.keys(LADDERS) as LadderId[];

export const stepKey = (ladder: LadderId, at: number): string => `${ladder}${at}`;
/**
 * Бонусный стикер ступени — только «за то же самое»: за матчи — стикер «за игру», за победы — «за победу».
 * Иначе стикер чужого задания («Выбей 777») откроется без него, и задание в плане покажется выполненным.
 */
export const STEP_STICKER_EVENT: Record<LadderId, string | null> = { played: 'played', wins: 'win', cuts: null };

export const careerMark = (key: string): string => `lad:${key}`;
export const CAREER_STEPS: readonly (CareerStep & { key: string })[] = LADDER_IDS.flatMap((l) => LADDERS[l].map((s) => ({ ladder: l, ...s, key: stepKey(l, s.at) })));
export const careerStep = (key: string) => CAREER_STEPS.find((s) => s.key === key) ?? null;
export const isStepKey = (x: unknown): x is string => typeof x === 'string' && CAREER_STEPS.some((s) => s.key === x);

/** Счётчик лесенки по `tg_stats`. */
export const ladderCount = (l: LadderId, s: BadgeStats): number => (l === 'played' ? s.matches : l === 'wins' ? s.wins : s.cuts);

/** Ступени, до которых игрок дошёл по счётчикам (взятые и нет). */
export const reachedSteps = (s: BadgeStats): string[] => CAREER_STEPS.filter((x) => ladderCount(x.ladder, s) >= x.at).map((x) => x.key);

/** Взятые ступени по отметкам `lad:` (ждущие «Забрать» — не в счёт). */
export const takenSteps = (items: readonly string[]): string[] => CAREER_STEPS.filter((x) => items.includes(careerMark(x.key))).map((x) => x.key);

export interface Career {
  rank: RankId | null;
  frame: FrameId | null;
  pose: PoseId | null;
}

const best = <T extends string>(order: readonly T[], have: readonly T[]): T | null => [...order].reverse().find((x) => have.includes(x)) ?? null;

/** Звание, рамка и поза игрока — лучшие из взятых ступеней. */
export function careerOf(steps: readonly string[]): Career {
  const got = CAREER_STEPS.filter((x) => steps.includes(x.key)).flatMap((x) => x.rewards);
  const of = <K extends 'rank' | 'frame' | 'pose'>(k: K) => got.flatMap((r) => (r.kind === k ? [(r as { id: string }).id] : []));
  return { rank: best(RANKS, of('rank') as RankId[]), frame: best(FRAMES, of('frame') as FrameId[]), pose: best(POSES, of('pose') as PoseId[]) };
}

export const isRankId = (x: unknown): x is RankId => RANKS.includes(x as RankId);
export const isFrameId = (x: unknown): x is FrameId => FRAMES.includes(x as FrameId);
export const isPoseId = (x: unknown): x is PoseId => POSES.includes(x as PoseId);

export interface LadderView {
  ladder: LadderId;
  /** Ступень, которую показываем: первая не взятая (дошёл, но не забрал — она же, полная). */
  key: string;
  /** Номер ступени (с 1) и сколько их всего. */
  step: number;
  steps: number;
  /** Прогресс к ней: n из of (n не больше of). */
  n: number;
  of: number;
  rewards: readonly CareerReward[];
  /** Ступень пройдена и ждёт «Забрать». */
  reached: boolean;
}

/**
 * Ближайшая ступень каждой лесенки (вся лесенка пройдена — её нет). Только ближайшая: «Сыграй 50» новичок
 * не видит, пока не дошёл до 25.
 */
export function ladderViews(stats: BadgeStats, taken: readonly string[]): LadderView[] {
  return LADDER_IDS.flatMap((l) => {
    const list = LADDERS[l];
    const first = list.findIndex((s) => !taken.includes(stepKey(l, s.at)));
    if (first < 0) return [];
    // пройдено несколько ступеней разом (уже сыгранное) — показываем самую дальнюю из них: «Сыграй 10», а не «Сыграй 1»
    let i = first;
    while (i + 1 < list.length && !taken.includes(stepKey(l, list[i + 1].at)) && ladderCount(l, stats) >= list[i + 1].at) i++;
    const s = list[i];
    const n = Math.min(s.at, Math.max(0, ladderCount(l, stats)));
    return [{ ladder: l, key: stepKey(l, s.at), step: i + 1, steps: list.length, n, of: s.at, rewards: s.rewards, reached: n >= s.at }];
  });
}
