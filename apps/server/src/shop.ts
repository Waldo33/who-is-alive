import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DICTS, tp, EMOJI_PACK, emojiIssued, emojiWanted, isRewardId, openRewards, rewardMark, STARTER_DRIP, MY_SLOT_EVERY, mySlots, mySlotIn, packGames, starterOpen, EFFECTS, EARN_PER_DAY, EARN_NOW, NO_STATS, badgesOf, EARN_PER_MATCH, MY_FIGS, MY_ISSUED, MY_MARKS, MY_MAX, MY_POSE_EMOJI, RETIRED_STICKERS, SHOP_ITEMS, STICKER_LIST, TEST_ITEM, buyItem, shopItem, priceOf, priceOk, canDrop, colMark, fmt, fxMark, isEffect, lookIssued, stdLook, MY_COLORS, issuedBase, stickerFx, isSkin, isStickerId, myFigOpen, myIssued, offSticker, parseMySticker, pickEarned, skinOf, wearItems, auraOf, auraItems, CAREER_STEPS, STEP_STICKER_EVENT, careerMark, careerOf, reachedSteps, takenSteps } from '@kto/game-core';
import { SKIN_BADGE_EMOJI } from '@kto/game-core';
import { PREMIERE, PREMIERE_BADGE, PREMIERE_ENTRY, premierePhase } from '@kto/game-core';
import type { MilestoneId, ShopItemId } from '@kto/game-core';
import { BlitzPrizes } from './blitz-prizes';
import { DRAND, PRIZES, drawSender, drawVersion, blitzEntrants, drandRound, drandTime, drawWinners, entrantsText, sha256 } from './premiere-draw';
import type { DrawRecord, Entrant } from './premiere-draw';
import type { BadgeId, BadgeStats, EffectId, MySticker, StickerId, StickerMeta } from '@kto/game-core';
import type { StickerJob } from './sticker-render';
import { RateWindow } from './limits';
import { bindPremiereRef, premiereView } from './premiere';
import { isTz } from './nudges';
import { errFields } from './log';
import type { Logger } from './log';
import type { ShopPayment, ShopUser, Store, TgLink } from './store';

/** Вещи гардероба — награды «Новогодней премьеры» (не продаются, `earn` в каталоге). Скин на 60 — когда нарисован. */
const PREMIERE_ITEMS: Partial<Record<MilestoneId, ShopItemId>> = { snow: 'snow', garland: 'garland', skin: 'snowman' };

/**
 * Гардероб (за флагом shop в клиенте): наборы за звёзды Telegram и личный стикерпак игрока.
 *
 * Маршруты бота (https://api.<домен>/tg/...), тело — { initData } от Mini App (подпись проверяет бот):
 *   POST /shop        — что есть у игрока, ссылка на его пак; недовыданные стикеры досылаются;
 *   POST /shop/claim  — бесплатный пак с обычным актёром (после первого матча, любого — и с ИИ-актёрами;
 *                       подписка на канал с 01.12.2026 не условие, а бонус: +1 стикер, callback «free:bonus»);
 *   POST /shop/pack   — устарело (старые вкладки): просто состояние;
 *   POST /shop/buy    — { item } → ссылка на счёт в звёздах (WebApp.openInvoice);
 *   POST /shop/link   — { token } связать игрока игрового сервера (его токен) с этим пользователем Telegram:
 *                       по связи сервер после матча открывает стикеры за события матча (earn в game-core/shop.ts).
 * Стикеры за матч: игровой сервер считает, кому что открылось, и шлёт боту /internal/tg/stickers → `earn`
 * (только наборы, которые у игрока есть; новый стикер — сообщение «Новый стикер в паке»).
 * Вебхук: pre_checkout_query (проверка перед оплатой), message.successful_payment (набор — и его стикеры сразу
 * в пак), callback_query «free:claim» («Забрать стикерпак» / «Я подписался»), /start stickers (бесплатный пак по
 * внешней ссылке t.me/<бот>?start=stickers), /paysupport (обязателен для оплаты звёздами).
 * Возврат — только изнутри: POST /internal/tg/refund { charge }; подарок от админа — POST /internal/tg/gift { userId, item }.
 *
 * Пак — один на игрока (`pack`, «Массовка · Имя · @бот»): бесплатные, «за игру» и купленные наборы; последней —
 * приманка «Собери свой пак!». Бот правит лишь паки, которые создал сам.
 * Стикеры набора попадают в пак только после записанной оплаты. Стикеры — видео WEBM из apps/server/stickers
 * (`pnpm --filter web stickers`). Выдача — очередью по игроку: что выдано, записано в учёте; упало — дошлётся
 * при следующем заходе в гардероб.
 *
 * Учёт — Postgres игрового сервера (бот живёт в его процессе; server.ts отдаёт боту свой учёт — useLedger).
 */

export type ShopLedger = Pick<Store, 'shopUser' | 'saveShopUser' | 'saveShopPayment' | 'refundShopPayment' | 'finishRefund'> &
  Partial<Pick<Store, 'pendingRefunds' | 'shopUsersWith' | 'tgStats' | 'shopPacks' | 'packOwn' | 'savePackOwn' | 'premiere' | 'premiereUpdate' | 'premiereEntrants' | 'premiereDraw' | 'premiereDrawSave'>> & {
  onSave?(userId: number): void;
  /**
   * Связать игрока игрового сервера (по его токену — проверяет игровой сервер) с пользователем Telegram. false — токен
   * чужой; `{ played }` — игрок сыграл матчи до входа (сайт): что открылось там (бот засчитает как матч).
   */
  linkGame(token: string, link: Omit<TgLink, 'gameUser'>): Promise<false | LinkResult>;
};

/**
 * Связь прошла. `played` — матчи на сайте до входа (что там открылось). `primary` — у аккаунта Telegram уже есть свой
 * игрок, не этот: телефон переходит на него (один человек — один игрок на всех телефонах и в браузере).
 */
export interface LinkResult {
  played?: string[];
  primary?: { userId: string; token: string };
}

/** Токен для существующего игрока (auth.ts › tokenFor). */
export type IssueToken = (userId: string) => Promise<string>;

/**
 * Главный игрок аккаунта Telegram. Выбирается один раз: из уже связанных — у кого лучшая «Смена» (старый игрок
 * не теряет серию), нет таких — тот, кто входит сейчас.
 */
async function primaryOf(store: Store, tgUser: number, current: string): Promise<string> {
  const known = await store.tgPrimary(tgUser);
  if (known) return known;
  let pick = current;
  let score = -1;
  for (const [u, s] of await store.shifts(await store.gameUsersOf(tgUser))) {
    const sc = s.best * 10_000 + s.streak * 100 + Math.min(s.dublers, 99);
    if (sc > score) [pick, score] = [u, sc];
  }
  return store.setTgPrimary(tgUser, pick);
}

/** Проверка токена игрока (auth.ts › verify): id игрока или null. */
export type VerifyToken = (token: string) => Promise<string | null>;

/** Учёт в базе игрового сервера (бот и игра в одном процессе). */
/** onLink — игрок сервера связан с Telegram (его скин теперь известен: server.ts обновит комнату). */
export function localLedger(store: Store, verify?: VerifyToken, onLink?: (gameUser: string) => void, onSave?: (tgUser: number) => void, issue?: IssueToken): ShopLedger {
  return {
    shopUser: (id) => store.shopUser(id),
    // учёт изменился (надел скин, взял ступень «Карьеры») — лобби, где сидит игрок, обновит его облик
    saveShopUser: (u) => store.saveShopUser(u).then(() => onSave?.(u.userId)),
    shopUsersWith: (item) => store.shopUsersWith(item),
    shopPacks: (after, limit) => store.shopPacks(after, limit),
    packOwn: (id) => store.packOwn(id),
    savePackOwn: (id, ids) => store.savePackOwn(id, ids),
    tgStats: (id) => store.tgStats(id),
    premiere: (id) => store.premiere(id),
    premiereUpdate: (id, fn) => store.premiereUpdate(id, fn),
    premiereEntrants: (min) => store.premiereEntrants(min),
    premiereDraw: (season) => store.premiereDraw(season),
    premiereDrawSave: (season, rec, expected) => store.premiereDrawSave(season, rec, expected),
    saveShopPayment: async (p, grant) => {
      const fresh = await store.saveShopPayment(p, grant);
      if (grant && fresh) onSave?.(p.userId);
      return fresh;
    },
    onSave,
    pendingRefunds: () => store.pendingRefunds(),
    finishRefund: (charge, result) => store.finishRefund(charge, result),
    refundShopPayment: (c) => store.refundShopPayment(c),
    async linkGame(token, link) {
      const gameUser = verify ? await verify(token) : null;
      if (!gameUser) return false;
      await store.linkTelegram({ gameUser, ...link });
      onLink?.(gameUser);
      const played = await store.takePendingEarn(gameUser);
      const out: LinkResult = played ? { played: played.filter(isStickerId) } : {};
      // один человек — один игрок: выдать телефону главного игрока аккаунта (выдавать токены умеет только игровой сервер)
      if (issue) {
        const main = await primaryOf(store, link.tgUser, gameUser);
        if (main !== gameUser) out.primary = { userId: main, token: await issue(main) };
      }
      return out;
    },
  };
}

/** Токен игрока: JWT (три части base64url), не длиннее 1 КБ. */
const TOKEN = /^[A-Za-z0-9_-]{1,512}\.[A-Za-z0-9_-]{1,512}\.[A-Za-z0-9_-]{1,512}$/;

/** Сутки по Москве (UTC+3) для лимита стикеров за матчи: «20261128». */
const MSK = 3 * 3600_000;
const DAY = 24 * 3600_000;
const dayKey = (ms: number): string => new Date(ms + MSK).toISOString().slice(0, 10).replace(/-/g, '');
/** Когда начнутся следующие сутки по Москве. */
const nextDay = (ms: number): number => (Math.floor((ms + MSK) / DAY) + 1) * DAY - MSK;
/** Сколько стикеров за матчи игрок уже получил сегодня (отметка `day:<сутки>:<n>`). */
const earnedToday = (items: readonly string[], now: number): number => Number(items.find((i) => i.startsWith(`day:${dayKey(now)}:`))?.split(':')[2]) || 0;
/**
 * Награды за матч ждут «Забрать» (отметка `wt:<мс>:st:<id>` или `wt:<мс>:em:<id>`): телефон показал «Снято за матч»
 * и игрок забирает сам. Не забрал — через WAIT_MS выдаются сами (старая вкладка, закрыл игру).
 */
export const WAIT_MS = DAY;
const waitMark = (at: number, mark: string) => `wt:${at}:${mark}`;
/** У игрока есть ждущие награды — по этой отметке их находит обход (напоминание, выдача через сутки). */
const WAIT_FLAG = 'wtq';
/** Отметка «бонус за подписку на канал взят» (+1 стартовый стикер, один раз). */
const SUB_BONUS = 'subbonus';
/** Напоминание о ждущих — не раньше, чем через час, и раз в сутки (`wtn:<сутки>`). */
const WAIT_NUDGE_MS = 3600_000;
/** Ждущие награды: когда открылись, настоящая отметка (`st:…`/`em:…`) и сама запись. */
export const waitingOf = (items: readonly string[]): { at: number; mark: string; raw: string }[] =>
  items.flatMap((raw) => {
    if (!raw.startsWith('wt:')) return [];
    const j = raw.indexOf(':', 3);
    const at = Number(raw.slice(3, j));
    const mark = raw.slice(j + 1);
    return j > 3 && Number.isFinite(at) && (mark.startsWith('st:') || mark.startsWith('em:') || mark.startsWith('lad:')) ? [{ at, mark, raw }] : [];
  });
/**
 * Стикер заработан, но не влез в лимит (EARN_PER_MATCH за матч, EARN_PER_DAY за сутки): отметка `nx:<сутки>:st:<id>`.
 * Раньше такой стикер терялся — игроку приходилось снова, например, выигрывать матч (жалоба 01.12.2026).
 * Теперь он ждёт следующих суток и сам переходит в «Забрать» (`releaseLater`), в пределах дневного лимита.
 */
const LATER = 'nx:';
/** У игрока есть отложенные лимитом стикеры — по этой отметке их находит обход в новые сутки. */
const LATER_FLAG = 'nxq';
const laterMark = (day: string, id: string) => `${LATER}${day}:st:${id}`;
/** Отложенные лимитом стикеры игрока: id и сутки, когда отложены. */
const laterAll = (items: readonly string[]): { id: string; day: string; raw: string }[] =>
  items.flatMap((raw) => {
    const m = /^nx:(\d{8}):st:(.+)$/.exec(raw);
    return m ? [{ day: m[1], id: m[2], raw }] : [];
  });
/** Отложенные лимитом стикеры игрока (id). */
export const laterOf = (items: readonly string[]): string[] => laterAll(items).map((x) => x.id);
/** Отметка есть — выдана, ждёт «Забрать» или отложена лимитом до следующих суток. */
const hasMark = (items: readonly string[], mark: string) =>
  items.includes(mark) || items.some((i) => (i.startsWith('wt:') || i.startsWith(LATER)) && i.endsWith(`:${mark}`));
/** Стикеры, которые игрок ещё может открыть за матчи (набор есть, стикера нет и он не ждёт «Забрать»). */
const earnable = (items: readonly string[]) =>
  STICKER_LIST.filter((s) => !s.now && !!s.earn && (s.set === 'starter' ? items.includes('starter') && items.includes(STARTER_DRIP) : s.set === 'play' || items.includes(s.set)) && !hasMark(items, `st:${s.id}`));
/**
 * Отложенные лимитом в прошлые сутки — в «Забрать» (или `mark`), сколько позволяет лимит этих суток (сначала редкие);
 * в дневной счёт идут сразу, как и стикеры за матч. Отложенное сегодня ждёт завтра. Меняет `u.items`; ответ — что перевела.
 */
/** Стикер за достижение (EARN_NOW): выдаётся сразу, без лимитов. */
const achieved = (id: string): boolean => {
  const e = STICKER_LIST.find((s) => s.id === id)?.earn;
  return !!e && EARN_NOW.includes(e);
};
function releaseLater(u: { items: string[] }, now: number, mark = (m: string) => waitMark(now, m)): StickerMeta[] {
  const all = laterAll(u.items);
  if (!all.length) {
    if (u.items.includes(LATER_FLAG)) u.items = u.items.filter((i) => i !== LATER_FLAG);
    return [];
  }
  const today = dayKey(now);
  const ready = all.filter((x) => x.day < today || achieved(x.id));
  const used = earnedToday(u.items, now);
  const metas = STICKER_LIST.filter((s) => ready.some((x) => x.id === s.id));
  // за достижения (отложенные до 01.12.2026) — все и вне лимита, за обычную игру — в пределах лимита суток
  const now_ = metas.filter((s) => achieved(s.id));
  const capped = pickEarned(metas.filter((s) => !achieved(s.id)), Math.max(0, EARN_PER_DAY - used));
  const go = [...now_, ...capped];
  if (!go.length) return [];
  const gone = new Set(ready.filter((x) => go.some((s) => s.id === x.id)).map((x) => x.raw));
  u.items = u.items.filter((i) => !gone.has(i));
  u.items.push(...go.map((s) => mark(`st:${s.id}`)));
  if (u.items.some((i) => i.startsWith('wt:')) && !u.items.includes(WAIT_FLAG)) u.items.push(WAIT_FLAG);
  if (capped.length) u.items = [...u.items.filter((i) => !i.startsWith('day:')), `day:${dayKey(now)}:${used + capped.length}`];
  if (!laterOf(u.items).length) u.items = u.items.filter((i) => i !== LATER_FLAG);
  return go;
}
/** Напоминание о стикерах — с 10 до 22 по Москве (не ночью). */
const REMIND_FROM = 10;
const REMIND_TO = 22;
/**
 * Номер платежа Telegram (telegram_payment_charge_id): у звёзд — длинный «stx…» с символами base64 и прочими.
 * Пускаем любые видимые ASCII, кроме кавычек, обратной косой, «$» и «`» (номер уходит в команду возврата).
 * Раньше было [A-Za-z0-9_:.-]{1,128} — настоящая оплата не проходила проверку и терялась (27.11.2026).
 */
const CHARGE = /^[!#%&()*+,\-./0-9:;<=>?@A-Z[\]^_a-z{|}~]{1,256}$/;

const userId = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;

/** Сообщение после покупки набора: его значок, имя и стикеры «сразу» / «за матчи» — по каталогу, не одним текстом на всех. */
export function boughtText(lang: Lang, item: ShopItemId): string {
  const set = STICKER_LIST.filter((s) => s.set === item);
  const emoji = isSkin(item) ? SKIN_BADGE_EMOJI[item] : '🎬';
  return fmt(DICTS[lang].shop.botBought, { emoji, name: DICTS[lang].shop.items[item].title, now: set.filter((s) => s.now).length, later: set.filter((s) => !s.now).length });
}

/**
 * Стикеры, которые открыты игроку: стартовый пак, «сразу» у наборов и открытые наградами (`st:<id>`) —
 * если игрок захотел пак (`pack`). Что из них в паке — решает сам игрок (`wantedStickers`).
 */
export function openStickers(items: string[]): StickerMeta[] {
  const has = new Set(items);
  if (!has.has('pack')) return [];
  return STICKER_LIST.filter((s) =>
    // приманка — в любом паке; стартовый — когда забран бесплатный пак; «за игру» — с ним же, когда открыт в матче
    s.lure
      ? true
      : s.set === 'starter'
        ? has.has('starter') && starterOpen(s, items)
        : s.set === 'play'
          ? has.has('starter') && has.has(`st:${s.id}`)
          : has.has(s.set) && (s.now || has.has(`st:${s.id}`)),
  );
}

/** Стикеры, которые должны быть в паке: открытые, кроме убранных игроком на странице «Собери свой стикерпак». */
export function wantedStickers(items: string[]): StickerMeta[] {
  return openStickers(items).filter((s) => !items.includes(offSticker(s.id)));
}

/** Первое эмодзи без «варианта отображения» (U+FE0F): Telegram может вернуть его и так, и так. */
const em = (s: string | undefined) => (s ?? '').replace(/\uFE0F/g, '');

/** Стикер пака из getStickerSet. */
interface SetSticker {
  file_id: string;
  file_unique_id?: string;
  emoji?: string;
}

/** Первое эмодзи, с которым бот кладёт в пак стикер этой записи `issued`. */
function issuedEmoji(x: string): string | undefined {
  if (MY_ISSUED.test(x)) return MY_MARKS[Number(MY_ISSUED.exec(x)?.[1] ?? -1)];
  if (Object.hasOwn(RETIRED_STICKERS, x)) return RETIRED_STICKERS[x];
  return STICKER_LIST.find((s) => s.id === issuedBase(x))?.emoji[0];
}

/**
 * Какие стикеры пака положил бот (по составу «Моего стикерпака» в игре), остальные игрок добавил сам в Telegram.
 * `own` — записанные file_unique_id; null — не записаны (пак собран до уборки), тогда свои узнаём по первому эмодзи
 * выданного. Сомнение — в пользу игрока: стикер без file_unique_id и любое совпадение по эмодзи считаем своим.
 */
export function ownStickers(issued: readonly string[], list: readonly SetSticker[], own: readonly string[] | null): SetSticker[] {
  if (own) {
    const ids = new Set(own);
    return list.filter((s) => !s.file_unique_id || ids.has(s.file_unique_id));
  }
  const want = new Set(issued.map(issuedEmoji).filter((e): e is string => !!e).map(em));
  return list.filter((s) => !s.file_unique_id || want.has(em(s.emoji)));
}

/** Имя игрока в названии пака: без @, ссылок и невидимых символов. */
export function packName(raw: unknown): string {
  return typeof raw === 'string'
    ? raw
        .replace(/[\p{Cc}\p{Cf}]/gu, '')
        .replace(/https?:|[@/\\]/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 20)
    : '';
}

/** Что положить в пак: стандартный стикер (файл) или свой (рисует сервер). `key` — запись в `issued`. */
interface Entry {
  key: string;
  emoji: string[];
  lure?: boolean;
  my?: MySticker;
  /** Стандартный стикер с эффектом или своим цветом надписи: рисует сервер (файлы лежат только родные). */
  std?: { id: StickerId; fx: EffectId | null; color: number | null };
}

/** Что боту сделать с паком игрока, чтобы он совпал с выбором. */
export function syncPlan(u: ShopUser): { add: Entry[]; drop: { key: string; emoji: string }[]; replace: { e: Entry; old: string }[]; total: number } {
  const want = wantedStickers(u.items);
  const my = u.items.includes('pack') ? (u.my ?? []) : [];
  const mine = (m: MySticker): Entry => ({ key: myIssued(m), emoji: [MY_MARKS[m.slot], MY_POSE_EMOJI[m.pose]], my: m });
  const slotOf = (x: string) => Number(MY_ISSUED.exec(x)?.[1] ?? -1);
  // стандартный: запись в issued — id или id~облик (эффект, цвет надписи; сменили — заменить на месте)
  const std = (s: StickerMeta): Entry => {
    const look = stdLook(s.id, u.items);
    const key = lookIssued(s.id, look);
    return { key, emoji: s.emoji, lure: s.lure, ...(key !== s.id ? { std: { id: s.id, ...look } } : {}) };
  };
  const stdOf = (id: string) => u.issued.find((x) => !MY_ISSUED.test(x) && issuedBase(x) === id);
  const add: Entry[] = [
    ...want.filter((s) => !stdOf(s.id)).map(std),
    ...my.filter((m) => !u.issued.some((x) => slotOf(x) === m.slot)).map(mine),
  ];
  // убранные игроком стандартные (возврат звёзд стикеры не забирает) и удалённые свои
  const drop = [
    ...u.issued.filter((x) => isStickerId(issuedBase(x)) && u.items.includes(offSticker(issuedBase(x) as StickerId))).map((x) => ({ key: x, emoji: STICKER_LIST.find((s) => s.id === issuedBase(x))!.emoji[0] })),
    ...u.issued.filter((x) => MY_ISSUED.test(x) && !my.some((m) => m.slot === slotOf(x))).map((x) => ({ key: x, emoji: MY_MARKS[slotOf(x)] })),
    // убранные из наборов совсем (RETIRED_STICKERS)
    ...u.issued.filter((x) => Object.hasOwn(RETIRED_STICKERS, x)).map((x) => ({ key: x, emoji: RETIRED_STICKERS[x] })),
  ];
  const replace = [
    ...want.flatMap((s) => {
      const old = stdOf(s.id);
      const e = std(s);
      return old && old !== e.key ? [{ e, old }] : [];
    }),
    ...my.flatMap((m) => {
      const old = u.issued.find((x) => slotOf(x) === m.slot);
      return old && old !== myIssued(m) ? [{ e: mine(m), old }] : [];
    }),
  ];
  // «положено в пак» для полосы прогресса: стандартные по выбору и свои
  return { add, drop, replace, total: want.length + my.length };
}
const total = (p: ReturnType<typeof syncPlan>) => p.add.length + p.drop.length + p.replace.length;

/** Ответ Telegram «такого набора нет» — игрок удалил пак (через @Stickers). */
const isGone = (e: unknown) => /STICKERSET_INVALID/i.test(String(e));

/** Имя личного набора: `m` — стикеры, `e` — эмодзи; n > 1 — пересобранный после удаления. */
const setName = (p: 'm' | 'e', id: number, bot: string, n: number) => `${p}${id}${n > 1 ? `_${n}` : ''}_by_${bot}`.slice(0, 64);

/** Простой вызов Telegram формой (call() ждёт FormData). */
function jsonForm(o: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
}

/** Однозначный отказ Bot API. Сетевой таймаут и сбой декодирования сюда не относятся. */
export class TelegramRefusal extends Error {}

export interface ShopDeps {
  /** Единственный организатор — владелец панели /draw. */
  drawOwner(): Promise<number>;
  /** Значки для статуса: id эмодзи в наборе бота (badges.ts › BadgeSet.ids; набор ещё не готов — пусто, и бот его доделает). */
  badgeEmoji?: () => Partial<Record<BadgeId, string>>;
  /** Пояс с телефона при входе (минуты `getTimezoneOffset`) — напоминания бота не пишут ночью (nudges.ts). */
  tz?: (tgUser: number, tz: number) => Promise<void>;
  api<R = unknown>(method: string, body: Record<string, unknown> | FormData): Promise<R>;
  username(): Promise<string>;
  ledger: ShopLedger;
  log: Logger;
  /** Папка с видеостикерами: <язык>/<id>.webm. */
  stickersDir: string;
  /** Канал игры (кнопка «Подписаться» за бесплатный пак). */
  channel: string;
  /** Участники розыгрыша Premium (билетов не меньше `min`): по умолчанию — с сервера Блиц-клуба (premiere-draw.ts › blitzEntrants). */
  entrants?: (min: number) => Promise<Entrant[]>;
  /** Запрос JSON наружу (маяк drand при жеребьёвке); в тестах — подмена. */
  fetchJson?: (url: string) => Promise<unknown>;
  /** Адрес игры (кнопка «Играть» в сообщении о новом стикере). */
  site?: string;
  /** Канал игры для проверки подписки (getChatMember; бот должен быть админом канала): «@имя». */
  channelId?: string;
  /** Нарисовать свой стикер (WEBM): игровой сервер (sticker-render.ts). */
  drawMy?: (look: StickerJob) => Promise<Buffer>;
  /**
   * Аренда сверки по расписанию (store.ts › lease): синий и зелёный живут вместе при выкладке — сверяет один.
   * Нет — сверяет этот процесс (он один: сервер бота, разработка).
   */
  lease?: (name: string, ms: number) => Promise<boolean>;
  /** Пауза между паками при уборке чужих стикеров (лимиты Telegram), мс. По умолчанию 1,5 с. */
  cleanPace?: number;
  /** Подмена ожидания (тесты). */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface ShopInit {
  user: { id: number; first_name?: string; username?: string; language_code?: string };
}

export interface ShopReply {
  status: number;
  body: unknown;
}

type Lang = 'ru' | 'en';
/** Оплата в звёздах из getStarTransactions: source — от кого (покупка), receiver — кому (возврат, тот же id). */
interface StarTx {
  id: string;
  amount: number;
  date: number;
  source?: { type: string; user?: ShopInit['user']; invoice_payload?: string };
  receiver?: { type: string; user?: { id: number } };
}
const langOf = (code?: string): Lang => (code && /^(ru|uk|be|kk)/.test(code) ? 'ru' : 'en');

export class Shop {
  private readonly queue = new Map<number, Promise<void>>();
  /** Досыпка бесплатного пака покупателям (`freeFixAll`) — уже прошла в этом процессе. */
  private freeFixed = false;
  /** Почему не вышло выдать (покажет гардероб): need_bot — игрок не открыл бота. */
  private readonly failed = new Map<number, string>();
  /** Когда последний раз спрашивали Telegram, жив ли пак игрока (`s<id>` — стикеры, `e<id>` — эмодзи). */
  private readonly alive = new Map<string, number>();
  private readonly rate = new RateWindow(20, 60_000);
  /** Свои стикеры рисует сервер — не чаще 12 правок в час на игрока. */
  private readonly myRate = new RateWindow(12, 3_600_000);
  private readonly sleep: (ms: number) => Promise<void>;
  /** Сверка оплат с Telegram: когда игрока сверяли последний раз; список оплат бота — общий на 15 с. */
  private readonly synced = new Map<number, number>();
  private txCache: { at: number; list: Promise<StarTx[]> } | null = null;

  constructor(private readonly d: ShopDeps) {
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Учёт игрового сервера (server.ts): с ним смена облика и связь с Telegram сразу видны в лобби. */
  useLedger(ledger: ShopLedger): void {
    this.d.ledger = ledger;
  }

  /** Маршрут /tg/shop… с проверенным initData. */
  async route(path: string, init: ShopInit, body: { item?: unknown; mode?: unknown; token?: unknown; ref?: unknown; id?: unknown; on?: unknown; slot?: unknown; sticker?: unknown; fx?: unknown; color?: unknown; tz?: unknown }): Promise<ShopReply> {
    const id = init.user.id;
    const now = (this.d.now ?? Date.now)();
    if (!this.rate.take(String(id), now)) return { status: 429, body: { error: 'rate_limited' } };
    this.rate.sweep(now);
    if (path === '/shop') {
      await this.reconcile(init.user, now);
      return { status: 200, body: await this.state(id, true) };
    }
    if (path === '/shop/claim') return { status: 200, body: await this.claim(init.user) };
    // старые вкладки гардероба («В мой пак» / «Новый пак»): пак теперь один и наполняется сам — просто состояние
    if (path === '/shop/pack') return { status: 200, body: await this.state(id, true) };
    if (path === '/shop/buy') return this.buy(init, body.item);
    if (path === '/shop/refund') return this.refundOwn(init.user, body.item, now);
    if (path === '/shop/link') return this.link(init.user, body.token, body.tz);
    if (path === '/shop/wear') return this.wear(id, body.item);
    if (path === '/shop/aura') return this.aura(id, body.item);
    if (path === '/shop/pick') return this.pick(id, body.id, body.on);
    if (path === '/shop/my') return this.saveMy(id, body.slot, body.sticker, now);
    if (path === '/shop/my/del') return this.delMy(id, body.slot);
    if (path === '/shop/remind') return this.remindMe(id, now);
    if (path === '/shop/fx') return this.setFx(id, body.id, body.fx, body.color, now);
    if (path === '/shop/emoji') return this.claimEmoji(init.user);
    if (path === '/shop/take') return this.takeRoute(id);
    if (path === '/shop/premiere') return this.premiere(id, body.ref, now);
    return { status: 404, body: { error: 'not_found' } };
  }

  private async state(id: number, kick: boolean) {
    // «Карьера»: пройденные ступени — в «Забрать» (счётчики считает сервер после матча)
    if (kick) await this.careerSync(id);
    const u0 = kick ? await this.d.ledger.shopUser(id) : null;
    // новые сутки — отложенные лимитом стикеры в «Забрать»
    if (kick && u0?.items.includes(LATER_FLAG)) await this.edit(id, (x) => (releaseLater(x, (this.d.now ?? Date.now)()).length ? null : 'none')).catch(() => undefined);
    let u = await this.d.ledger.shopUser(id);
    // не забранное за сутки — выдать само (игрок закрыл игру, старая вкладка)
    if (kick && u && waitingOf(u.items).some((w) => (this.d.now ?? Date.now)() - w.at >= WAIT_MS)) {
      await this.take(id, (this.d.now ?? Date.now)() - WAIT_MS);
      u = await this.d.ledger.shopUser(id);
    }
    // игрок удалил пак в Telegram (@Stickers) — ссылка ведёт в «набора не существует»: забыть пак и собрать заново
    if (kick && u?.pack && !this.queue.has(id) && this.due(`s${id}`) && (await this.setGone(u.pack))) u = await this.packGone(u);
    const plan = u ? syncPlan(u) : null;
    const pending = plan ? plan.add.length + plan.drop.length + plan.replace.length : 0;
    // недовыданное и неубранное (сбой Telegram, перезапуск) — дослать в фоне
    if (kick && pending && !this.queue.has(id)) void this.issue(id);
    const open = u ? openStickers(u.items) : [];
    const now = (this.d.now ?? Date.now)();
    // бесплатный пак ещё не забран — шаги для экрана-замка: сыгран ли матч, есть ли подписка на канал
    // подписка с 01.12.2026 не условие (решение владельца: пак — после первого матча); `sub: true` — чтобы старые
    // вкладки не держали кнопку «Забрать» серой
    const free = u?.items.includes('starter') ? undefined : { played: !!u?.items.includes('played'), sub: true, channel: this.d.channel };
    return {
      items: (u?.items ?? []).filter((i) => i === 'starter' || i === 'pack' || buyItem(i)),
      pack: u?.pack ? `https://t.me/addstickers/${u.pack}` : null,
      /** Отдельных паков больше нет (один пак на игрока); поле — для старых вкладок гардероба. */
      packs: {} as Record<string, string>,
      issued: plan ? plan.total - plan.add.length : 0,
      wanted: plan?.total ?? 0,
      error: this.failed.get(id) ?? null,
      catalog: SHOP_ITEMS,
      /** Надетый скин (null — снят или не куплен). */
      worn: (u && skinOf(u.items)) ?? null,
      /** Эффект на персонаже (null — снят или не куплен). */
      aura: (u && auraOf(u.items)) ?? null,
      // «Собери свой стикерпак»: что открыто, что убрано, свои стикеры, открытые фигурки, сколько ещё делать боту
      open: open.map((s) => s.id),
      off: open.filter((s) => u?.items.includes(offSticker(s.id))).map((s) => s.id),
      my: u?.my ?? [],
      /** Открыто мест под свои стикеры и через сколько матчей следующее (null — все). */
      slots: mySlots(u?.items ?? []),
      slotIn: mySlotIn(u?.items ?? []),
      figs: MY_FIGS.filter((f) => myFigOpen(f.id, u?.items ?? [])).map((f) => f.id),
      earned: (u?.items ?? []).filter((i) => i.startsWith('st:')).map((i) => i.slice(3)),
      /** Награды за матчи ждут «Забрать»: стикеры и эмодзи (выдаются сами через сутки). */
      waiting: {
        stickers: waitingOf(u?.items ?? []).filter((w) => w.mark.startsWith('st:')).map((w) => w.mark.slice(3)),
        rewards: waitingOf(u?.items ?? []).filter((w) => w.mark.startsWith('em:')).map((w) => w.mark.slice(3)),
        career: waitingOf(u?.items ?? []).filter((w) => w.mark.startsWith('lad:')).map((w) => w.mark.slice(4)),
      },
      /** «Карьера»: счётчики, взятые ступени и что они дают (звание, рамка, поза). */
      career: await this.careerState(id, u?.items ?? []),
      /** Дневной лимит стикеров за матчи исчерпан — когда снова (мс); null — можно открывать. */
      earnNext: u && earnedToday(u.items, now) >= EARN_PER_DAY && (earnable(u.items).some((x) => !achieved(x.id)) || laterOf(u.items).length) ? nextDay(now) : null,
      /** Заработанные, но отложенные лимитом стикеры: придут в «Забрать» в следующие сутки. */
      later: laterOf(u?.items ?? []),
      /** Эффекты на стандартных стикерах пака: id → эффект (только купленные). */
      fx: Object.fromEntries(open.flatMap((s) => { const f = u ? stickerFx(s.id, u.items) : null; return f ? [[s.id, f]] : []; })) as Record<string, EffectId>,
      // цвет надписи стандартных стикеров (индекс MY_COLORS), у кого не родной
      col: Object.fromEntries(open.flatMap((s) => { const c = u ? stdLook(s.id, u.items).color : null; return c !== null ? [[s.id, c]] : []; })) as Record<string, number>,
      /** Купленные эффекты — выбор у стикера и в редакторе своего. */
      effects: EFFECTS.filter((f) => u?.items.includes(f)),
      /** Игрок нажал «Напомнить» — бот напишет, когда стикеры снова откроются. */
      remind: !!u?.items.some((i) => i.startsWith('remind:') && i.slice(7) > dayKey(now)),
      pending,
      free,
      /** Значки для эмодзи-статуса: заработан ли, прогресс, срок «Звезды дубля», id эмодзи в Telegram (null — набор не готов). */
      badges: await this.badges(id, u?.items ?? [], now),
      /** Личный эмодзи-пак: забран ли, ссылка (когда набор создан), открытые награды, сколько ещё положить. */
      emoji: await this.emojiState(id, u, kick),
    };
  }

  // ───────────── личный эмодзи-пак (game-core/emoji-pack.ts) ─────────────

  private async jackpots(id: number): Promise<number> {
    try {
      return this.d.ledger.tgStats ? (await this.d.ledger.tgStats(id)).jackpots : 0;
    } catch {
      return 0;
    }
  }

  private async emojiState(id: number, u: ShopUser | null, kick: boolean) {
    let items = u?.items ?? [];
    // набор удалён в Telegram — забыть положенное и собрать заново (тем же или следующим именем)
    if (kick && u && items.some((i) => i.startsWith('ei:')) && !this.queue.has(id) && this.due(`e${id}`) && (await this.setGone(this.emojiName(id, await this.d.username(), items)))) {
      items = (await this.emojiGone(id)) ?? items;
    }
    const jp = await this.jackpots(id);
    const want = emojiWanted(items, jp);
    const left = want.filter((e) => !items.includes(emojiIssued(e.id))).length;
    // недоложенное (сбой Telegram, новая награда) — дослать в фоне
    if (kick && left && !this.queue.has(id)) void this.emojiQueued(id);
    const made = items.some((i) => i.startsWith('ei:'));
    return {
      claimed: items.includes(EMOJI_PACK),
      pack: made ? `https://t.me/addemoji/${this.emojiName(id, await this.d.username(), items)}` : null,
      open: openRewards(items, jp),
      pending: left,
    };
  }

  /** Имя эмодзи-пака: `e<id>_by_<бот>`, после пересборки удалённого — `e<id>_<n>_by_<бот>` (n — отметка `ev:<n>`). */
  private emojiName(id: number, bot: string, items: string[]): string {
    const v = items.find((i) => i.startsWith('ev:'));
    return setName('e', id, bot, v ? Number(v.slice(3)) : 1);
  }

  /** Эмодзи-пак удалён: убрать отметки «положено» и имя — бот соберёт набор заново. Ответ — свежие items. */
  private async emojiGone(id: number): Promise<string[] | null> {
    const fresh = await this.d.ledger.shopUser(id);
    if (!fresh) return null;
    fresh.items = fresh.items.filter((i) => !i.startsWith('ei:') && !i.startsWith('ev:'));
    await this.d.ledger.saveShopUser(fresh);
    this.d.log('info', 'shop_emoji_gone', {});
    return fresh.items;
  }

  /** Пора ли снова спросить Telegram, жив ли пак (не чаще раза в минуту: страница опрашивает состояние каждые 2 с). */
  private due(key: string): boolean {
    const now = (this.d.now ?? Date.now)();
    if (now - (this.alive.get(key) ?? -Infinity) < 60_000) return false;
    if (this.alive.size > 10_000) this.alive.clear();
    this.alive.set(key, now);
    return true;
  }

  /** Пака с таким именем в Telegram нет (удалён игроком). Сбой связи — «есть»: не пересоздаём зря. */
  private async setGone(name: string): Promise<boolean> {
    try {
      await this.d.api('getStickerSet', { name });
      return false;
    } catch (e) {
      return isGone(e);
    }
  }

  /** Стикерпак удалён: забыть имя и выданное (свежая запись) — выдача соберёт новый пак из «Моего стикерпака». */
  private async packGone(u: ShopUser): Promise<ShopUser> {
    const fresh = (await this.d.ledger.shopUser(u.userId)) ?? u;
    const next = { ...fresh, pack: null, issued: [] };
    await this.d.ledger.saveShopUser(next);
    await this.d.ledger.savePackOwn?.(u.userId, []);
    this.d.log('info', 'shop_pack_gone', {});
    return next;
  }

  /**
   * Создать набор. Имя занято — либо набор уже есть (упали между созданием и записью: дальше докладываем по одному),
   * либо игрок его удалил, а имя Telegram не отдаёт, — тогда следующее имя (`<p><id>_2_by_<бот>`…).
   */
  private async createSet(p: 'm' | 'e', id: number, bot: string, form: (name: string) => Promise<FormData>, dead: ReadonlySet<string> = new Set()): Promise<{ name: string; n: number; made: boolean }> {
    for (let n = 1; n <= 9; n++) {
      const name = setName(p, id, bot, n);
      // имя пака, который уже оказался удалённым (Telegram отдаёт его в getStickerSet, но не даёт дополнять)
      if (dead.has(name)) continue;
      try {
        await this.call('createNewStickerSet', await form(name));
        return { name, n, made: true };
      } catch (e) {
        if (!/already occupied/i.test(String(e))) throw e;
      }
      if (!(await this.setGone(name))) return { name, n, made: false };
    }
    throw new Error('no_set_name');
  }

  /** «Забрать эмодзи-пак»: отметка в учёте, набор соберёт бот в очереди игрока. */
  private async claimEmoji(user: ShopInit['user']): Promise<ShopReply> {
    const id = user.id;
    const prev = this.queue.get(id) ?? Promise.resolve();
    const run = prev.then(async () => {
      const u = (await this.d.ledger.shopUser(id)) ?? { userId: id, lang: langOf(user.language_code), name: packName(user.first_name) || 'Актёр', items: [], pack: null, issued: [] };
      if (u.items.includes(EMOJI_PACK)) return;
      u.items.push(EMOJI_PACK);
      await this.d.ledger.saveShopUser(u);
      this.d.log('info', 'shop_emoji_claim', {});
    });
    const tail = run.catch(() => undefined);
    this.queue.set(id, tail);
    void tail.finally(() => {
      if (this.queue.get(id) === tail) this.queue.delete(id);
    });
    await run;
    void this.emojiQueued(id);
    return { status: 200, body: await this.state(id, false) };
  }

  /** Собрать или дополнить личный эмодзи-пак — в очереди игрока. */
  private emojiQueued(id: number): Promise<void> {
    const prev = this.queue.get(id) ?? Promise.resolve();
    const run = prev.then(() => this.emojiRun(id, false)).catch((e: unknown) => {
      const msg = String(e);
      this.failed.set(id, /PEER_ID_INVALID|user not found|USER_ID_INVALID|bot was blocked|chat not found/i.test(msg) ? 'need_bot' : 'telegram');
      this.d.log('warn', 'shop_emoji', errFields(e));
    });
    this.queue.set(id, run);
    void run.finally(() => {
      if (this.queue.get(id) === run) this.queue.delete(id);
    });
    return run;
  }

  /**
   * Положить в набор недостающее: общие и открытые награды (файлы apps/server/stickers/emoji/<id>.webm|png).
   * Вызывается уже внутри очереди игрока. `tell` — написать игроку о новых наградах.
   */
  private async emojiRun(id: number, tell: boolean, again = false): Promise<void> {
    const u = await this.d.ledger.shopUser(id);
    if (!u?.items.includes(EMOJI_PACK)) return;
    const want = emojiWanted(u.items, await this.jackpots(id));
    const missing = want.filter((e) => !u.items.includes(emojiIssued(e.id)));
    if (!missing.length) return;
    const bot = await this.d.username();
    let name = this.emojiName(id, bot, u.items);
    const dir = join(this.d.stickersDir, 'emoji');
    const video = (eid: string) => existsSync(join(dir, `${eid}.webm`));
    const blob = async (eid: string) =>
      new Blob([new Uint8Array(await readFile(join(dir, `${eid}.${video(eid) ? 'webm' : 'png'}`)))], { type: video(eid) ? 'video/webm' : 'image/png' });
    const input = (e: { id: string; emoji: string }, i: number) => ({ sticker: `attach://f${i}`, format: video(e.id) ? 'video' : 'static', emoji_list: [e.emoji] });
    // записать «положено» поверх свежей записи (игрок тем временем мог что-то купить)
    const mark = async (ids: string[]) => {
      const fresh = (await this.d.ledger.shopUser(id)) ?? u;
      fresh.items = [...fresh.items, ...ids.map(emojiIssued).filter((x) => !fresh.items.includes(x))];
      u.items = fresh.items;
      await this.d.ledger.saveShopUser(fresh);
    };
    let rest = missing;
    if (!u.items.some((i) => i.startsWith('ei:'))) {
      const list = rest.slice(0, 50);
      const made = await this.createSet('e', id, bot, async (n) => {
        const form = new FormData();
        form.set('user_id', String(id));
        form.set('name', n);
        form.set('title', `${fmt(DICTS[u.lang].shop.emojiPack.title, { name: u.name })} · @${bot}`.slice(0, 64));
        form.set('sticker_type', 'custom_emoji');
        form.set('stickers', JSON.stringify(list.map(input)));
        for (const [i, e] of list.entries()) form.set(`f${i}`, await blob(e.id), `${e.id}.${video(e.id) ? 'webm' : 'png'}`);
        return form;
      });
      name = made.name;
      // имя не первое (прежний набор удалён) — запомнить номер, им строится ссылка
      const fresh = (await this.d.ledger.shopUser(id)) ?? u;
      fresh.items = [...fresh.items.filter((i) => !i.startsWith('ev:')), ...(made.n > 1 ? [`ev:${made.n}`] : [])];
      u.items = fresh.items;
      await this.d.ledger.saveShopUser(fresh);
      if (made.made) {
        await mark(list.map((e) => e.id));
        rest = rest.slice(list.length);
        this.d.log('info', 'shop_emoji_made', { n: list.length });
      }
    }
    const added: string[] = [];
    for (const e of rest) {
      const form = new FormData();
      form.set('user_id', String(id));
      form.set('name', name);
      form.set('sticker', JSON.stringify(input(e, 0)));
      form.set('f0', await blob(e.id), `${e.id}.${video(e.id) ? 'webm' : 'png'}`);
      try {
        await this.call('addStickerToSet', form);
      } catch (err) {
        // набор удалили в Telegram — собрать заново (один раз за проход)
        if (again || !isGone(err)) throw err;
        await this.emojiGone(id);
        return this.emojiRun(id, tell, true);
      }
      await mark([e.id]);
      added.push(e.id);
    }
    this.failed.delete(id);
    if (tell && added.length) {
      const t = DICTS[u.lang].shop.emojiPack;
      try {
        await this.d.api('sendMessage', {
          chat_id: id,
          text: fmt(t.botNew, { n: added.length }),
          reply_markup: { inline_keyboard: [[{ text: t.botOpen, url: `https://t.me/addemoji/${name}` }]] },
        });
      } catch (e) {
        this.d.log('warn', 'shop_notify', { err: String(e).slice(0, 200) });
      }
    }
  }

  private async badges(id: number, items: string[], now: number) {
    let stats = NO_STATS;
    try {
      if (this.d.ledger.tgStats) stats = await this.d.ledger.tgStats(id);
    } catch (e) {
      // старый игровой сервер (без op stats) или сбой туннеля — значки по покупкам, счётчики нулевые
      this.d.log('warn', 'shop_badge_stats', { err: String(e).slice(0, 200) });
    }
    const emoji = this.d.badgeEmoji?.() ?? {};
    return badgesOf(stats, items, now).map((b) => ({ ...b, emoji: emoji[b.id] ?? null }));
  }

  /** Убрать стикер из пака или вернуть (только открытые; приманку — нельзя). */
  private async pick(id: number, sticker: unknown, on: unknown): Promise<ShopReply> {
    if (!isStickerId(sticker) || typeof on !== 'boolean' || !canDrop(sticker)) return { status: 400, body: { error: 'bad' } };
    const err = await this.edit(id, (u) => {
      if (!openStickers(u.items).some((s) => s.id === sticker)) return 'locked';
      const off = offSticker(sticker);
      u.items = u.items.filter((i) => i !== off);
      if (!on) u.items.push(off);
      return null;
    });
    if (err) return { status: 409, body: { error: err } };
    return { status: 200, body: await this.state(id, true) };
  }

  /** Свой стикер: новый (slot нет) или правка (slot есть) — проверяет и сохраняет, рисует и кладёт бот в очереди. */
  private async saveMy(id: number, slotRaw: unknown, raw: unknown, now: number): Promise<ShopReply> {
    const u0 = await this.d.ledger.shopUser(id);
    if (!u0?.items.includes('pack')) return { status: 409, body: { error: 'need_pack' } };
    const v = parseMySticker(raw, u0.items);
    if ('error' in v) return { status: 400, body: { error: v.error } };
    if (slotRaw !== undefined && slotRaw !== null && !(Number.isInteger(slotRaw) && (slotRaw as number) >= 0 && (slotRaw as number) < MY_MAX)) return { status: 400, body: { error: 'bad' } };
    if (!this.myRate.take(String(id), now)) return { status: 429, body: { error: 'rate' } };
    this.myRate.sweep(now);
    const err = await this.edit(id, (u) => {
      const my = (u.my ??= []);
      const slot = typeof slotRaw === 'number' ? slotRaw : [...Array(MY_MAX).keys()].find((i) => !my.some((m) => m.slot === i));
      if (slot === undefined) return 'full';
      // новое место сверх открытых — нельзя (правка уже сделанного — можно всегда)
      if (!my.some((m) => m.slot === slot) && my.length >= mySlots(u.items)) return 'full';
      const old = my.find((m) => m.slot === slot);
      if (old && old.fig === v.fig && old.pose === v.pose && old.color === v.color && old.text.join('\n') === v.text.join('\n') && (old.top ?? '') === (v.top ?? '')) return null;
      // номер правки растёт и через удаление: убрал стикер и сразу сделал новый в той же ячейке, пока бот не
      // успел убрать старый из пака, — иначе новый получил бы тот же ключ (my0.1) и бот счёл бы его уже выданным
      const was = Math.max(old?.rev ?? 0, ...u.issued.filter((x) => MY_ISSUED.exec(x)?.[1] === String(slot)).map((x) => Number(x.split('.')[1]) || 0));
      const next: MySticker = { slot, ...v, rev: was + 1 };
      u.my = [...my.filter((m) => m.slot !== slot), next].sort((a, b) => a.slot - b.slot);
      return null;
    });
    if (err) return { status: 409, body: { error: err } };
    this.d.log('info', 'shop_my_saved', { fig: v.fig, pose: v.pose });
    return { status: 200, body: await this.state(id, true) };
  }

  /**
   * Облик стандартного стикера пака: эффект (купленный) или снять (fx: null) и цвет надписи (`color`: индекс
   * MY_COLORS, null — родной; нет поля — не трогать). Бот заменит стикер на месте. Приманку не меняют.
   */
  private async setFx(id: number, sticker: unknown, fx: unknown, color: unknown, now: number): Promise<ShopReply> {
    const colorOk = color === undefined || color === null || (typeof color === 'number' && Number.isInteger(color) && color >= 0 && color < MY_COLORS.length);
    if (!isStickerId(sticker) || !canDrop(sticker) || !(fx === null || isEffect(fx)) || !colorOk) return { status: 400, body: { error: 'bad' } };
    // каждая смена — новый рисунок на игровом сервере: тот же лимит, что у своих стикеров
    if (!this.myRate.take(String(id), now)) return { status: 429, body: { error: 'rate' } };
    this.myRate.sweep(now);
    const err = await this.edit(id, (u) => {
      if (!openStickers(u.items).some((s) => s.id === sticker)) return 'locked';
      if (fx && !u.items.includes(fx)) return 'need_fx';
      u.items = u.items.filter((i) => !i.startsWith(`fx:${sticker}:`));
      if (fx) u.items.push(fxMark(sticker, fx));
      if (color !== undefined) {
        u.items = u.items.filter((i) => !i.startsWith(`col:${sticker}:`));
        if (color !== null) u.items.push(colMark(sticker, color as number));
      }
      return null;
    });
    if (err) return { status: 409, body: { error: err } };
    return { status: 200, body: await this.state(id, true) };
  }

  /** «Напомнить»: дневной лимит стикеров за матчи исчерпан — бот напишет, когда начнутся следующие сутки (днём). */
  private async remindMe(id: number, now: number): Promise<ShopReply> {
    const err = await this.edit(id, (u) => {
      if (earnedToday(u.items, now) < EARN_PER_DAY || !(earnable(u.items).some((x) => !achieved(x.id)) || laterOf(u.items).length)) return 'no_limit';
      u.items = [...u.items.filter((i) => !i.startsWith('remind:')), `remind:${dayKey(nextDay(now))}`];
      return null;
    });
    return err ? { status: 409, body: { error: err } } : { status: 200, body: await this.state(id, false) };
  }

  private async delMy(id: number, slot: unknown): Promise<ShopReply> {
    if (!Number.isInteger(slot)) return { status: 400, body: { error: 'bad' } };
    await this.edit(id, (u) => {
      u.my = (u.my ?? []).filter((m) => m.slot !== slot);
      return null;
    });
    return { status: 200, body: await this.state(id, true) };
  }

  /** Правка учёта игрока в его очереди (не перетрётся выдачей, которая идёт прямо сейчас). */
  private edit(id: number, f: (u: ShopUser) => string | null): Promise<string | null> {
    const prev = this.queue.get(id) ?? Promise.resolve();
    const run = prev.then(async () => {
      const u = await this.d.ledger.shopUser(id);
      if (!u) return 'need_pack';
      const err = f(u);
      if (!err) await this.d.ledger.saveShopUser(u);
      return err;
    });
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.queue.set(id, tail);
    void tail.finally(() => {
      if (this.queue.get(id) === tail) this.queue.delete(id);
    });
    return run.catch((e: unknown) => {
      this.d.log('warn', 'shop_edit', errFields(e));
      return 'bad';
    });
  }

  private async user(from: ShopInit['user']): Promise<ShopUser> {
    const id = from.id;
    return (
      (await this.d.ledger.shopUser(id)) ?? {
        userId: id,
        lang: langOf(from.language_code),
        name: packName(from.first_name) || packName(from.username) || 'Актёр',
        items: [],
        pack: null,
        issued: [],
      }
    );
  }

  /** Добавить игроку предметы и выдать стикеры; что-то выдалось впервые — сообщение в личку с кнопкой пака. */
  private async grant(from: ShopInit['user'], add: string[], text: (l: Lang) => string) {
    const u = await this.user(from);
    const fresh = add.filter((i) => !u.items.includes(i));
    if (fresh.length) {
      u.items.push(...fresh);
      await this.d.ledger.saveShopUser(u);
    }
    const before = u.issued.length;
    await this.issue(u.userId);
    const st = await this.state(u.userId, false);
    if (st.issued > before && st.pack) await this.notify(u.userId, u.lang, text(u.lang), st.pack);
    return st;
  }

  /** Связать игрока игрового сервера (его токен из Mini App) с этим пользователем Telegram. */
  private async link(from: ShopInit['user'], token: unknown, tz?: unknown): Promise<ShopReply> {
    if (typeof token !== 'string' || !TOKEN.test(token)) return { status: 400, body: { error: 'bad_token' } };
    const name = packName(from.first_name) || packName(from.username) || 'Актёр';
    const ok = await this.d.ledger.linkGame(token, { tgUser: from.id, name, lang: langOf(from.language_code) });
    if (ok && isTz(tz)) await this.d.tz?.(from.id, tz).catch((e: unknown) => this.d.log('warn', 'nudge_tz', errFields(e)));
    // матчи на сайте до входа: засчитать (бесплатный пак) и открыть стикеры — с теми же лимитами, что после матча
    if (ok && ok.played) await this.earnOne({ tgUser: from.id, name, lang: langOf(from.language_code), stickers: ok.played });
    if (!ok) return { status: 403, body: { error: 'bad_token' } };
    return { status: 200, body: ok.primary ? { ok: true, user: ok.primary } : { ok: true } };
  }

  /**
   * Стикеры, открытые в матче (от игрового сервера, /internal/tg/stickers). Кладём только стикеры наборов,
   * которые у игрока есть (стартовый — всем); каждый — один раз. Выдача — в той же очереди, что и остальное.
   */
  earn(raw: unknown): Promise<{ users: number }> {
    const list = (raw as { users?: unknown } | null)?.users;
    if (!Array.isArray(list)) return Promise.resolve({ users: 0 });
    const ok = list.slice(0, 8).filter(
      (x): x is { tgUser: number; name: string; lang: Lang; stickers: string[]; rewards?: string[]; hold?: boolean } =>
        !!x && userId(x.tgUser) && typeof x.name === 'string' && x.name.length <= 32 && (x.lang === 'ru' || x.lang === 'en') && Array.isArray(x.stickers) && x.stickers.length <= 32 && x.stickers.every(isStickerId) &&
        (x.rewards === undefined || (Array.isArray(x.rewards) && x.rewards.length <= 32 && x.rewards.every(isRewardId))),
    );
    return Promise.all(ok.map((x) => this.earnOne(x))).then(() => ({ users: ok.length }));
  }

  private earnOne(x: { tgUser: number; name: string; lang: Lang; stickers: string[]; rewards?: string[]; hold?: boolean }): Promise<void> {
    const id = x.tgUser;
    // в очередь игрока: запись предметов не перетрётся выдачей, которая идёт прямо сейчас
    const prev = this.queue.get(id) ?? Promise.resolve();
    const run = prev
      .then(async () => {
        const u = (await this.d.ledger.shopUser(id)) ?? { userId: id, lang: x.lang, name: packName(x.name) || 'Актёр', items: [], pack: null, issued: [] };
        // не больше EARN_PER_MATCH новых за матч и EARN_PER_DAY за сутки, сначала редкие — остальное ждёт следующих суток
        const now = (this.d.now ?? Date.now)();
        const today = dayKey(now);
        // телефон покажет «Снято за матч»: стикеры и эмодзи ждут «Забрать» (в дневной счёт идут сразу)
        const hold = x.hold === true;
        const mark = (m: string) => (hold ? waitMark(now, m) : m);
        // отложенное лимитом раньше — первым (в пределах лимита этих суток)
        const released = releaseLater(u, now, mark);
        const usedToday = earnedToday(u.items, now);
        // стартовые бесплатного пака — первыми и по одному за матч, остальное — по редкости
        const cap = Math.max(0, Math.min(EARN_PER_MATCH, EARN_PER_DAY - usedToday));
        // отложенный сегодня стикер, заработанный снова, — тоже в деле: может открыться, если влезет в лимит
        const deferred = laterAll(u.items);
        const pool = STICKER_LIST.filter((s) => x.stickers.includes(s.id) && (earnable(u.items).includes(s) || deferred.some((d) => d.id === s.id)));
        // за достижения — все сразу и вне лимитов; лимит — на стикеры за обычную игру
        const ach = pool.filter((s) => s.set !== 'starter' && achieved(s.id));
        const common = pool.filter((s) => !ach.includes(s));
        const starter = common.filter((s) => s.set === 'starter').slice(0, 1);
        const limited = [...starter, ...pickEarned(common.filter((s) => s.set !== 'starter'), cap)].slice(0, cap);
        const fresh = [...ach, ...limited];
        // первый сыгранный матч открывает бесплатный пак: бот предлагает его забрать
        const first = !u.items.includes('played');
        if (first) u.items.push('played');
        // матч с бесплатным паком — к счёту, по которому открываются места под свои стикеры
        const slotsBefore = mySlots(u.items);
        const counted = u.items.includes(STARTER_DRIP) && slotsBefore < MY_MAX;
        if (counted) u.items = [...u.items.filter((i) => !i.startsWith('games:')), `games:${packGames(u.items) + 1}`];
        const slotUp = mySlots(u.items) > slotsBefore;
        // награды личного эмодзи-пака: без лимитов, каждая — один раз (отметка em:<id>)
        const rewards = (x.rewards ?? []).filter((r) => isRewardId(r) && !hasMark(u.items, rewardMark(r)));
        u.items.push(...rewards.filter(isRewardId).map((r) => mark(rewardMark(r))));
        // заработанное сверх лимита — не пропадает: ждёт следующих суток (стартовые и так капают по одному за матч)
        const over = pool.filter((s) => s.set !== 'starter' && !fresh.includes(s) && !deferred.some((d) => d.id === s.id));
        u.items.push(...over.map((s) => laterMark(today, s.id)));
        // открылся отложенный раньше — отметку «отложен» убрать
        const won = new Set(deferred.filter((d) => fresh.some((s) => s.id === d.id)).map((d) => d.raw));
        if (won.size) u.items = u.items.filter((i) => !won.has(i));
        if (!laterAll(u.items).length) u.items = u.items.filter((i) => i !== LATER_FLAG);
        if (over.length && !u.items.includes(LATER_FLAG)) u.items.push(LATER_FLAG);
        if (!fresh.length && !first && !counted && !rewards.length && !over.length && !released.length) return;
        if (over.length) this.d.log('info', 'shop_later', { n: over.length });
        u.items.push(...fresh.map((s) => mark(`st:${s.id}`)));
        if (hold && (fresh.length || rewards.length) && !u.items.includes(WAIT_FLAG)) u.items.push(WAIT_FLAG);
        if (limited.length) u.items = [...u.items.filter((i) => !i.startsWith('day:')), `day:${today}:${usedToday + limited.length}`];
        await this.d.ledger.saveShopUser(u);
        if (first && !u.items.includes('starter')) await this.offerFree(u);
        if (slotUp && u.pack) await this.notify(id, u.lang, fmt(DICTS[u.lang].shop.botSlot, { n: mySlots(u.items), of: MY_MAX }), null, false, true);
        if (rewards.length && !hold && u.items.includes(EMOJI_PACK)) await this.emojiRun(id, true).catch((e: unknown) => this.d.log('warn', 'shop_emoji', errFields(e)));
        // в пак сейчас — и новое, и отложенное раньше
        const given = [...released, ...fresh];
        if (!given.length || hold) return;
        this.d.log('info', 'shop_earned', { n: given.length });
        const before = new Set(u.issued);
        await this.issueRun(id);
        const after = await this.d.ledger.shopUser(id);
        const has = (u2: { issued: string[] } | null, id: string) => !!u2?.issued.some((x) => issuedBase(x) === id);
        const got = given.filter((s) => has(after, s.id) && !has({ issued: [...before] }, s.id));
        if (!got.length || !after) return;
        const st = await this.state(id, false);
        const t = DICTS[after.lang].shop;
        const set = got[0].set;
        const inSet = STICKER_LIST.filter((s) => s.set === set);
        const text = fmt(t.botEarned, { sticker: got.map((s) => `«${t.stickers[s.id].join(' ')}»`).join(', '), n: inSet.filter((s) => has(after, s.id)).length, of: inSet.length });
        await this.notify(id, after.lang, text, st.pack, true);
      })
      .catch((e: unknown) => this.d.log('warn', 'shop_earn', errFields(e)));
    this.queue.set(id, run);
    void run.finally(() => {
      if (this.queue.get(id) === run) this.queue.delete(id);
    });
    return run;
  }

  private async stats(id: number): Promise<BadgeStats | null> {
    if (!this.d.ledger.tgStats) return null;
    try {
      return { ...NO_STATS, ...(await this.d.ledger.tgStats(id)) };
    } catch {
      return null;
    }
  }

  private async careerState(id: number, items: readonly string[]) {
    const s = await this.stats(id);
    if (!s) return null;
    const taken = takenSteps(items);
    return { matches: s.matches, wins: s.wins, cuts: s.cuts, taken, ...careerOf(taken) };
  }

  /**
   * «Карьера» (game-core/career.ts): ступени, до которых игрок дошёл по счётчикам `tg_stats`, — в «Забрать»
   * (`wt:<мс>:lad:<ступень>`); бонусный стикер ступени — тоже ждущий, вне дневного лимита (это награда, а не матч).
   * Уже сыгранное засчитывается: старый игрок с 30 матчами получит все пройденные ступени разом.
   * В очереди игрока: запись предметов не перетрёт выдачу, которая идёт прямо сейчас.
   */
  private careerSync(id: number): Promise<void> {
    const prev = this.queue.get(id) ?? Promise.resolve();
    const run = prev
      .then(async () => {
        const s = await this.stats(id);
        if (!s) return;
        const u = await this.d.ledger.shopUser(id);
        if (!u) return;
        // починка 29.11: бонусный стикер ступени брался из любого задания («Выбей 777» открывался без 777) —
        // ждущие стикеры, выданные вместе со ступенью, но не «за то же самое», убираем
        const lads = waitingOf(u.items).filter((w) => w.mark.startsWith('lad:'));
        const wrong = waitingOf(u.items).filter((w) => {
          const same = lads.filter((l) => l.at === w.at).map((l) => l.mark.slice(4));
          if (!w.mark.startsWith('st:') || !same.length) return false;
          const ev = STICKER_LIST.find((x) => x.id === w.mark.slice(3))?.earn;
          const ok = CAREER_STEPS.filter((x) => same.includes(x.key)).map((x) => STEP_STICKER_EVENT[x.ladder]);
          return !ev || !ok.includes(ev);
        });
        if (wrong.length) u.items = u.items.filter((i) => !wrong.some((w) => w.raw === i));
        const fresh = reachedSteps(s).filter((k) => !hasMark(u.items, careerMark(k)));
        if (!fresh.length && !wrong.length) return;
        const now = (this.d.now ?? Date.now)();
        for (const k of fresh) {
          u.items.push(waitMark(now, careerMark(k)));
          const step = CAREER_STEPS.find((x) => x.key === k);
          const ev = step ? STEP_STICKER_EVENT[step.ladder] : null;
          if (!ev || !step?.rewards.some((r) => r.kind === 'sticker')) continue;
          const st = pickEarned(earnable(u.items).filter((x) => x.earn === ev), 1)[0];
          if (st) u.items.push(waitMark(now, `st:${st.id}`));
        }
        if (!waitingOf(u.items).length) u.items = u.items.filter((i) => i !== WAIT_FLAG);
        else if (!u.items.includes(WAIT_FLAG)) u.items.push(WAIT_FLAG);
        await this.d.ledger.saveShopUser(u);
        this.d.log('info', 'shop_career', { n: fresh.length, ...(wrong.length ? { fixed: wrong.length } : {}) });
      })
      .catch((e: unknown) => this.d.log('warn', 'shop_career', errFields(e)));
    this.queue.set(id, run);
    void run.finally(() => {
      if (this.queue.get(id) === run) this.queue.delete(id);
    });
    return run;
  }

  /** «Забрать» после матча или в «Съёмочном плане»: что выдали — для «Снято!» на телефоне, и состояние. */
  private async takeRoute(id: number): Promise<ShopReply> {
    const took = await this.take(id, Infinity);
    return { status: 200, body: { ...(await this.state(id, false)), took } };
  }

  /**
   * Выдать ждущие награды, открытые не позже `upTo` (Infinity — все): отметки `wt:` → `st:`/`em:`, в очереди игрока;
   * стикеры кладёт в пак бот следом (той же очередью), эмодзи — в личный набор.
   */
  private async take(id: number, upTo: number): Promise<{ stickers: string[]; rewards: string[]; career: string[] }> {
    const took = { stickers: [] as string[], rewards: [] as string[], career: [] as string[] };
    const prev = this.queue.get(id) ?? Promise.resolve();
    const run = prev.then(async () => {
      const u = await this.d.ledger.shopUser(id);
      if (!u) return;
      const due = waitingOf(u.items).filter((w) => w.at <= upTo);
      if (!due.length) return;
      const raw = new Set(due.map((w) => w.raw));
      const marks = [...new Set(due.map((w) => w.mark))].filter((m) => !u.items.includes(m));
      u.items = [...u.items.filter((i) => !raw.has(i)), ...marks];
      if (!waitingOf(u.items).length) u.items = u.items.filter((i) => i !== WAIT_FLAG);
      await this.d.ledger.saveShopUser(u);
      for (const m of marks) {
        if (m.startsWith('lad:')) took.career.push(m.slice(4));
        else (m.startsWith('st:') ? took.stickers : took.rewards).push(m.slice(3));
      }
      this.d.log('info', 'shop_take', { st: took.stickers.length, em: took.rewards.length, lad: took.career.length });
    });
    const tail = run.catch((e: unknown) => this.d.log('warn', 'shop_take', errFields(e)));
    this.queue.set(id, tail);
    void tail.finally(() => {
      if (this.queue.get(id) === tail) this.queue.delete(id);
    });
    await tail;
    if (took.stickers.length) void this.issue(id);
    if (took.rewards.length) void this.emojiQueued(id);
    return took;
  }

  /**
   * После первого матча (писать можно, если игрок открывал бота): «Забрать стикерпак» — без условий
   * (подписка на канал с 01.12.2026 — бонус после пака, offerSubBonus).
   */
  private async offerFree(u: ShopUser): Promise<void> {
    const t = DICTS[u.lang].shop;
    try {
      await this.d.api('sendMessage', { chat_id: u.userId, text: t.botFreeOffer, reply_markup: { inline_keyboard: [[{ text: t.botFreeClaim, callback_data: 'free:claim' }]] } });
    } catch (e) {
      this.d.log('warn', 'shop_notify', { err: String(e).slice(0, 200) });
    }
  }

  /** Бесплатный пак с обычным актёром: из гардероба на главной или по внешней ссылке (/start stickers). */
  async claim(from: ShopInit['user']) {
    const u = await this.d.ledger.shopUser(from.id);
    // бесплатный пак — за сыгранный матч, любой (сервер видел игрока в матче, `played`); подписка — бонус
    if (!u?.items.includes('starter') && !u?.items.includes('played')) return { ...(await this.state(from.id, false)), error: 'need_match', channel: this.d.channel };
    const fresh = !!u && !u.items.includes('starter');
    const st = await this.grant(from, fresh ? await this.freePack(u) : ['starter', 'pack', STARTER_DRIP], (l) => DICTS[l].shop.botFree);
    // пак только что выдан — предложить бонус за подписку (если её нет и бонус ещё не брали)
    if (fresh && st.pack) await this.offerSubBonus(from.id, langOf(from.language_code)).catch((e: unknown) => this.d.log('warn', 'shop_notify', errFields(e)));
    return st;
  }

  /** Стартовый стикер, который отдаёт бонус за подписку: следующий по порядку выдачи «по одному за матч». */
  private bonusSticker(items: readonly string[]): string | null {
    return STICKER_LIST.find((s) => s.set === 'starter' && !s.now && s.earn === 'played' && !items.includes(`st:${s.id}`))?.id ?? null;
  }

  /** «Подпишись на канал — ещё +1 стикер»: кнопки канала и «Я подписался» (free:bonus). Подписан или брал — молчим. */
  private async offerSubBonus(id: number, lang: Lang): Promise<void> {
    if (!this.d.channelId) return;
    const u = await this.d.ledger.shopUser(id);
    if (!u || u.items.includes(SUB_BONUS) || !this.bonusSticker(u.items) || (await this.subscribedStrict(id))) return;
    const t = DICTS[lang].shop;
    await this.d.api('sendMessage', {
      chat_id: id,
      text: t.botSubBonus,
      reply_markup: { inline_keyboard: [[{ text: t.botSubscribe, url: this.d.channel }], [{ text: t.botSubscribed, callback_data: 'free:bonus' }]] },
    });
  }

  /** «Я подписался» под бонусом: подписка видна — стартовый стикер вне очереди, один раз (отметка SUB_BONUS). */
  private async subBonus(from: ShopInit['user']): Promise<'ok' | 'no_sub' | 'had'> {
    const id = from.id;
    if (!(await this.subscribedStrict(id))) return 'no_sub';
    let got: string | null = null;
    const err = await this.edit(id, (u) => {
      if (u.items.includes(SUB_BONUS) || !u.items.includes('starter')) return 'had';
      u.items.push(SUB_BONUS);
      got = this.bonusSticker(u.items);
      if (got) u.items.push(`st:${got}`);
      return null;
    });
    if (err) return 'had';
    if (got) {
      const lang = langOf(from.language_code);
      await this.issue(id);
      const st = await this.state(id, false);
      await this.notify(id, lang, DICTS[lang].shop.botSubBonusDone, st.pack);
    }
    return 'ok';
  }

  /**
   * Что даёт бесплатный пак (забрал сам или купил набор раньше — покупка даёт и его): стартовый набор с выдачей
   * по одному за матч и то, что игрок уже заслужил матчами до пака. Первый матч открыл сам пак, каждый следующий —
   * стартовый стикер и шаг к месту под свой стикер, как после матча с паком. Порядок не важен (28.11.2026: покупатель
   * без бесплатного пака получал пак без стартовых стикеров, и матчи их не открывали).
   */
  private async freePack(u: ShopUser): Promise<string[]> {
    if (u.items.includes('starter')) return [];
    const stats = this.d.ledger.tgStats ? await this.d.ledger.tgStats(u.userId).catch(() => NO_STATS) : NO_STATS;
    const before = Math.max(0, Math.max(u.items.includes('played') ? 1 : 0, stats.matches) - 1);
    const back = STICKER_LIST.filter((s) => s.set === 'starter' && !s.now && s.earn === 'played' && !u.items.includes(`st:${s.id}`)).slice(0, before);
    const games = Math.min(before, (MY_MAX - 1) * MY_SLOT_EVERY);
    return ['starter', 'pack', STARTER_DRIP, ...back.map((s) => `st:${s.id}`), ...(games > packGames(u.items) ? [`games:${games}`] : [])];
  }

  /**
   * Досыпать бесплатный пак тем, кто купил набор раньше него (до 28.11.2026 покупка давала пак без стартовых
   * стикеров). Им — все стартовые сразу и все места под свои стикеры (без выдачи по одному): у них уже были все
   * места, отнимать нельзя. Один раз после старта (`sweepEvery`); повтор ничего не меняет. Ответ — скольким досыпали.
   */
  async freeFixAll(): Promise<number> {
    let n = 0;
    for (const id of (await this.d.ledger.shopUsersWith?.('pack')) ?? []) {
      let lang: Lang | null = null;
      const err = await this.edit(id, (u) => {
        if (u.items.includes('starter')) return 'had';
        u.items.push('starter');
        lang = u.lang;
        return null;
      });
      if (err || !lang) continue;
      await this.issue(id);
      const st = await this.state(id, false);
      await this.notify(id, lang, DICTS[lang as Lang].shop.botFreeBack, st.pack);
      n++;
    }
    return n;
  }

  /** Бесплатный пак по ссылке /start stickers: нет матча — «Играть». */
  async claimInChat(from: ShopInit['user']): Promise<void> {
    const st = await this.claim(from);
    const lang = langOf(from.language_code);
    if (st.error === 'need_match') {
      const t = DICTS[lang].shop;
      await this.d.api('sendMessage', { chat_id: from.id, text: t.botNeedMatch, ...(this.d.site ? { reply_markup: { inline_keyboard: [[{ text: t.botPlay, web_app: { url: `${this.d.site}/?src=tg_sticker` } }]] } } : {}) });
    }
  }

  /**
   * «Новогодняя премьера»: экран «Съёмочный план». `ref` — id Telegram друга из ссылки `startapp=ref_<id>`:
   * привязываем, только если игрок новичок (premiere.ts › bindPremiereRef).
   */
  private async premiere(id: number, ref: unknown, now: number): Promise<ShopReply> {
    const l = this.d.ledger;
    if (!l.premiere || !l.premiereUpdate || !l.tgStats) return { status: 503, body: { error: 'no_store' } };
    const store = { premiere: l.premiere, premiereUpdate: l.premiereUpdate, tgStats: l.tgStats };
    if (typeof ref === 'number' || (typeof ref === 'string' && /^\d{1,15}$/.test(ref))) await bindPremiereRef(store, id, Number(ref), now);
    // me — для ссылки «Позвать друга» (startapp=ref_<me>), channel — кнопка «Подписаться»
    return { status: 200, body: { ...(await premiereView(store, id, now, await this.subscribed(id))), me: id, channel: this.d.channel } };
  }

  /**
   * Подписан ли игрок на канал игры. Проверить нельзя (бот не админ канала, сбой Telegram) — считаем, что да:
   * пак бесплатный, из-за настройки канала игроку отказывать не стоит.
   */
  private async subscribed(id: number): Promise<boolean> {
    if (!this.d.channelId) return true;
    try {
      const m = await this.d.api<{ status?: string; is_member?: boolean }>('getChatMember', { chat_id: this.d.channelId, user_id: id });
      if (m?.status === 'left' || m?.status === 'kicked') return false;
      if (m?.status === 'restricted') return m.is_member !== false;
      return true;
    } catch (e) {
      this.d.log('warn', 'shop_sub_check', { err: String(e).slice(0, 200) });
      return true;
    }
  }

  /** Кнопки бота: «Забрать стикерпак» / «Я подписался» (free:claim); старые «pk:…» — просто ответить. */
  async onCallback(q: { id: string; from: ShopInit['user']; data?: string }): Promise<void> {
    // «Забрать стикерпак» (после первого матча) и «Я подписался» (по ссылке)
    if (q.data === 'free:claim') {
      const r = this.claim(q.from);
      const first = await Promise.race([r, new Promise<null>((ok) => setTimeout(() => ok(null), 1500))]);
      const t = DICTS[langOf(q.from.language_code)].shop;
      const no = first?.error === 'need_match' ? t.botNeedMatch : '';
      await this.d.api('answerCallbackQuery', no ? { callback_query_id: q.id, text: no, show_alert: true } : { callback_query_id: q.id });
      await r;
      return;
    }
    // бонус за подписку на канал (после бесплатного пака)
    if (q.data === 'free:bonus') {
      const r = this.subBonus(q.from);
      const first = await Promise.race([r, new Promise<null>((ok) => setTimeout(() => ok(null), 1500))]);
      const t = DICTS[langOf(q.from.language_code)].shop;
      const no = first === 'no_sub' ? t.botNoSub : first === 'had' ? t.botSubBonusHad : '';
      await this.d.api('answerCallbackQuery', no ? { callback_query_id: q.id, text: no, show_alert: true } : { callback_query_id: q.id });
      await r;
      return;
    }
    if (q.data?.startsWith('pk:')) await this.d.api('answerCallbackQuery', { callback_query_id: q.id });
  }

  /** «Надеть» (купленный скин) или «Снять» (item: null). В комнате — со следующего входа. */
  private async wear(id: number, raw: unknown): Promise<ShopReply> {
    if (raw !== null && !isSkin(raw)) return { status: 400, body: { error: 'bad_item' } };
    const u = await this.d.ledger.shopUser(id);
    if (!u || (raw !== null && !u.items.includes(raw))) return { status: 403, body: { error: 'not_owned' } };
    u.items = wearItems(u.items, raw);
    await this.d.ledger.saveShopUser(u);
    return { status: 200, body: await this.state(id, false) };
  }

  /** Эффект на своего персонажа: «Надеть» (купленный эффект, активен один) или «Снять» (item: null). В комнате — со следующего входа. */
  private async aura(id: number, raw: unknown): Promise<ShopReply> {
    if (raw !== null && !isEffect(raw)) return { status: 400, body: { error: 'bad_item' } };
    const u = await this.d.ledger.shopUser(id);
    if (!u || (raw !== null && !u.items.includes(raw))) return { status: 403, body: { error: 'not_owned' } };
    u.items = auraItems(u.items, raw);
    await this.d.ledger.saveShopUser(u);
    return { status: 200, body: await this.state(id, false) };
  }

  private async buy(init: ShopInit, raw: unknown): Promise<ShopReply> {
    const item = buyItem(raw);
    if (!item) return { status: 400, body: { error: 'bad_item' } };
    const u = await this.user(init.user);
    if (u.items.includes(item.id)) return { status: 409, body: { error: 'owned' } };
    const t = DICTS[u.lang].shop;
    const test = item.id === TEST_ITEM.id;
    const link = await this.d.api<string>('createInvoiceLink', {
      title: test ? t.test.invoiceTitle : t.items[item.id as keyof typeof t.items].title,
      description: test ? t.test.invoiceText : t.items[item.id as keyof typeof t.items].invoice,
      payload: `${item.id}:${u.userId}`,
      currency: 'XTR',
      prices: [{ label: test ? t.test.invoiceTitle : t.items[item.id as keyof typeof t.items].title, amount: priceOf(item, (this.d.now ?? Date.now)()) }],
    });
    return { status: 200, body: { link } };
  }

  /** Все оплаты бота в звёздах (getStarTransactions, по 100 в хронологическом порядке); на 15 с — из кэша. */
  private starTransactions(now: number): Promise<StarTx[]> {
    if (this.txCache && now - this.txCache.at < 15_000) return this.txCache.list;
    const list = (async () => {
      const all: StarTx[] = [];
      for (let offset = 0; offset < 20_000; offset += 100) {
        const r = await this.d.api<{ transactions?: StarTx[] }>('getStarTransactions', { offset, limit: 100 });
        const page = r?.transactions ?? [];
        all.push(...page);
        if (page.length < 100) break;
      }
      return all;
    })();
    this.txCache = { at: now, list };
    list.catch(() => (this.txCache = null));
    return list;
  }

  /**
   * Сверка с Telegram: оплата есть, а набора у игрока нет (уведомление об оплате потерялось — бот перезапускался,
   * учёт был недоступен) — записать и выдать, как при обычной оплате. Возвращённые оплаты (у них в Telegram
   * есть встречная транзакция с тем же id) пропускаем. При заходе в гардероб — не чаще раза в 30 с на игрока;
   * сбой — тихо, в журнал.
   */
  private async reconcile(user: ShopInit['user'], now: number): Promise<void> {
    if (now - (this.synced.get(user.id) ?? -Infinity) < 30_000) return;
    if (this.synced.size > 5000) this.synced.clear();
    this.synced.set(user.id, now);
    try {
      await this.settle(await this.starTransactions(now), user);
    } catch (e) {
      this.d.log('warn', 'shop_reconcile', errFields(e));
    }
  }

  /**
   * Сверка всех оплат (по расписанию, `sweepEvery`): игрок мог заплатить и не вернуться в гардероб — набор
   * всё равно придёт. Ответ — сколько оплат выдано по сверке.
   */
  async reconcileAll(): Promise<number> {
    const now = (this.d.now ?? Date.now)();
    // список — свежий: кэш на 15 с нужен гардеробу, а не расписанию
    this.txCache = null;
    return this.settle(await this.starTransactions(now));
  }

  /**
   * Напоминания (по расписанию): кто нажал «Напомнить» в стикерпаке, тому в новые сутки по Москве (днём, не ночью)
   * бот один раз пишет, что стикеры за дубли снова открываются. Ответ — сколько написал.
   */
  async remindAll(): Promise<number> {
    const now = (this.d.now ?? Date.now)();
    const hour = new Date(now + MSK).getUTCHours();
    if (hour < REMIND_FROM || hour >= REMIND_TO) return 0;
    const mark = `remind:${dayKey(now)}`;
    let sent = 0;
    for (const id of (await this.d.ledger.shopUsersWith?.(mark)) ?? []) {
      let lang: Lang | null = null;
      let pack: string | null = null;
      const err = await this.edit(id, (u) => {
        if (!u.items.includes(mark)) return 'gone';
        u.items = u.items.filter((i) => i !== mark);
        lang = u.lang;
        pack = u.pack;
        return null;
      }).catch((e: unknown) => (this.d.log('warn', 'shop_remind', errFields(e)), 'fail'));
      if (err || !lang) continue;
      await this.notify(id, lang, fmt(DICTS[lang as Lang].shop.botRemind, { n: EARN_PER_DAY }), pack ? `https://t.me/addstickers/${pack}` : null, true);
      sent++;
    }
    return sent;
  }

  /**
   * Ждущие «Забрать» (обход по расписанию): дольше часа — бот напоминает раз в сутки (днём), дольше суток —
   * выдаются сами. Ответ — скольким выдали и скольким напомнили.
   */
  async waitingAll(): Promise<{ took: number; nudged: number }> {
    const now = (this.d.now ?? Date.now)();
    // новые сутки: отложенные лимитом стикеры — в «Забрать» (дальше, как все ждущие: напоминание, выдача через сутки)
    for (const id of (await this.d.ledger.shopUsersWith?.(LATER_FLAG)) ?? []) {
      await this.edit(id, (x) => (releaseLater(x, now).length || !x.items.includes(LATER_FLAG) ? null : 'none')).catch(() => undefined);
    }
    const hour = new Date(now + MSK).getUTCHours();
    const day = `wtn:${dayKey(now)}`;
    let took = 0;
    let nudged = 0;
    for (const id of (await this.d.ledger.shopUsersWith?.(WAIT_FLAG)) ?? []) {
      const u = await this.d.ledger.shopUser(id);
      if (!u) continue;
      const w = waitingOf(u.items);
      if (!w.length) {
        await this.edit(id, (x) => ((x.items = x.items.filter((i) => i !== WAIT_FLAG)), null)).catch(() => undefined);
        continue;
      }
      if (w.some((x) => now - x.at >= WAIT_MS)) {
        const r = await this.take(id, now - WAIT_MS);
        if (r.stickers.length || r.rewards.length) took++;
        continue;
      }
      if (u.items.includes(day) || hour < REMIND_FROM || hour >= REMIND_TO || !w.some((x) => now - x.at >= WAIT_NUDGE_MS)) continue;
      const err = await this.edit(id, (x) => {
        if (x.items.includes(day)) return 'sent';
        x.items = [...x.items.filter((i) => !i.startsWith('wtn:')), day];
        return null;
      }).catch(() => 'fail');
      if (err) continue;
      const t = DICTS[u.lang].shop;
      try {
        await this.d.api('sendMessage', {
          chat_id: id,
          text: t.botWaiting,
          ...(this.d.site ? { reply_markup: { inline_keyboard: [[{ text: t.botWaitingOpen, web_app: { url: `${this.d.site}/plan?src=tg_wait` } }]] } } : {}),
        });
        nudged++;
      } catch (e) {
        this.d.log('warn', 'shop_notify', { err: String(e).slice(0, 200) });
      }
    }
    return { took, nudged };
  }

  /** Сверять раз в `ms` (первый раз — через минуту после старта). Ответ — остановить. */
  sweepEvery(ms: number): () => void {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        // аренда — на два периода: экземпляр, который сверял, сверяет и дальше, пока жив
        if (this.d.lease && !(await this.d.lease('shop_reconcile', ms * 2))) return;
        if (!this.freeFixed) {
          this.freeFixed = true;
          const f = await this.freeFixAll();
          if (f) this.d.log('info', 'shop_free_fix', { n: f });
        }
        const n = await this.reconcileAll();
        this.d.log(n ? 'warn' : 'info', 'shop_sweep', { settled: n });
        const r = await this.remindAll();
        if (r) this.d.log('info', 'shop_remind', { sent: r });
        const w = await this.waitingAll();
        if (w.took || w.nudged) this.d.log('info', 'shop_waiting', w);
      } catch (e) {
        this.d.log('warn', 'shop_sweep', errFields(e));
      } finally {
        running = false;
      }
    };
    const first = setTimeout(() => void tick(), Math.min(ms, 60_000));
    const every = setInterval(() => void tick(), ms);
    first.unref?.();
    every.unref?.();
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }

  /** Оплаты из списка Telegram, которых нет в учёте (только этого игрока, если он указан), — выдать. */
  /** Утраченный ответ Telegram можно восстановить по встречной операции, даже после рестарта. */
  private async settleRefunds(txs: StarTx[], userId?: number): Promise<ShopPayment[]> {
    const out = new Map(txs.filter((t) => t.receiver?.type === 'user').map((t) => [t.id, t]));
    const confirmed: ShopPayment[] = [];
    if (!out.size) return confirmed;
    for (const p of await this.d.ledger.pendingRefunds?.() ?? []) {
      if (userId !== undefined && p.userId !== userId) continue;
      const tx = out.get(p.charge);
      if (tx?.receiver?.user?.id !== p.userId || Math.abs(tx.amount) !== p.stars) continue;
      await this.confirmRefund(p);
      confirmed.push(p);
    }
    return confirmed;
  }

  private async settle(txs: StarTx[], only?: ShopInit['user']): Promise<number> {
    await this.settleRefunds(txs, only?.id);
    const refunded = new Set(txs.filter((t) => t.receiver?.type === 'user').map((t) => t.id));
    let n = 0;
    for (const t of txs) {
      const src = t.source;
      const id = src?.user?.id;
      if (src?.type !== 'user' || typeof id !== 'number' || (only && id !== only.id) || refunded.has(t.id) || !CHARGE.test(t.id)) continue;
      const p = this.payload(src.invoice_payload);
      if (!p || p.userId !== id) continue;
      const u = await this.d.ledger.shopUser(id);
      if (u?.items.includes(p.item.id)) continue;
      this.d.log('warn', 'shop_reconciled', { item: p.item.id, stars: t.amount, sweep: !only });
      // имя и язык — из гардероба (только что) или из самой оплаты (Telegram кладёт туда пользователя)
      const from = only ?? { id, first_name: src.user?.first_name, username: src.user?.username, language_code: src.user?.language_code };
      await this.paid({ from, successful_payment: { currency: 'XTR', total_amount: t.amount, invoice_payload: src.invoice_payload!, telegram_payment_charge_id: t.id } });
      n++;
    }
    return n;
  }

  /** Разбор payload счёта: «набор:игрок». */
  private payload(s: unknown): { item: NonNullable<ReturnType<typeof buyItem>>; userId: number } | null {
    const m = typeof s === 'string' ? /^([A-Za-z]{1,24}):(\d{1,16})$/.exec(s) : null;
    const item = m ? buyItem(m[1]) : undefined;
    return m && item ? { item, userId: Number(m[2]) } : null;
  }

  /** Перед оплатой: тот ли игрок, та ли цена, нет ли уже набора. Ответить надо за 10 с. */
  async preCheckout(q: { id: string; from: { id: number }; currency: string; total_amount: number; invoice_payload: string }): Promise<void> {
    const p = this.payload(q.invoice_payload);
    let ok = !!p && p.userId === q.from.id && q.currency === 'XTR' && priceOk(p.item, q.total_amount, (this.d.now ?? Date.now)());
    if (ok) {
      const u = await this.d.ledger.shopUser(q.from.id);
      ok = !u?.items.includes(p!.item.id);
    }
    await this.d.api('answerPreCheckoutQuery', ok ? { pre_checkout_query_id: q.id, ok: true } : { pre_checkout_query_id: q.id, ok: false, error_message: 'Already owned / Уже куплено' });
  }

  /**
   * Оплата прошла: записать (повтор того же платежа не выдаёт дважды), дать набор, выдать стикеры «сразу».
   * Ошибка учёта — бросаем: вебхук ответит не 200, и Telegram повторит обновление.
   */
  async paid(msg: { from?: { id: number; first_name?: string; username?: string; language_code?: string }; successful_payment?: { currency: string; total_amount: number; invoice_payload: string; telegram_payment_charge_id: string } }): Promise<void> {
    const sp = msg.successful_payment;
    const from = msg.from;
    const p = sp && this.payload(sp.invoice_payload);
    if (!sp || !from || !p || sp.currency !== 'XTR' || p.userId !== from.id || !CHARGE.test(sp.telegram_payment_charge_id)) {
      this.d.log('warn', 'shop_bad_payment', { payload: String(sp?.invoice_payload).slice(0, 80) });
      return;
    }
    const u = await this.user(from);
    // проверочная покупка — только отметка (без пака, стикеров и сообщения): её сразу возвращают кнопкой
    const test = p.item.id === TEST_ITEM.id;
    const fresh = await this.give(u, p.item.id, !test, sp.telegram_payment_charge_id, sp.total_amount);
    if (!fresh) return;
    this.d.log('info', 'shop_paid', { item: p.item.id, stars: sp.total_amount });
    if (test) return;
    const t = DICTS[u.lang].shop;
    await this.deliver(u, isEffect(p.item.id) ? fmt(t.botFxBought, { name: t.items[p.item.id].title }) : boughtText(u.lang, p.item.id as ShopItemId));
  }

  /** Записать игроку вещь (и пак: один на игрока, «Массовка · Имя»; нет — создастся) — до выдачи стикеров. */
  private async give(u: ShopUser, item: string, pack: boolean, charge: string, stars = 0): Promise<boolean> {
    const add = pack ? [item, 'pack', ...(await this.freePack(u))] : [item];
    return this.d.ledger.saveShopPayment({ charge, userId: u.userId, item, stars, refunded: false },
      { user: u, add, wear: isSkin(item) });
  }

  /** Стикеры вещи — сразу в пак (сбой Telegram — дошлётся при заходе в гардероб); игроку — сообщение со ссылкой на пак. */
  private async deliver(u: ShopUser, text: string): Promise<void> {
    await this.issue(u.userId);
    const st = await this.state(u.userId, false);
    await this.notify(u.userId, u.lang, text, st.pack);
  }

  /**
   * Подарок от админа (изнутри машины: /internal/tg/gift, кнопка shop-gift.yml): та же выдача, что после оплаты,
   * только без звёзд. В учёте — платёж на 0 звёзд с номером `gift:<игрок>:<вещь>:<время>`: он виден в списке
   * покупок, и подарок можно забрать кнопкой shop-refund (звёзды при этом не возвращаются — их не было).
   * Вещь уже есть — 409, ничего не пишем. known — игрок уже заходил в гардероб (иначе запись заводится с нуля).
   */
  async gift(raw: unknown): Promise<ShopReply> {
    const b = raw as { userId?: unknown; item?: unknown } | null;
    const item = shopItem(b?.item);
    if (!item || !userId(b?.userId)) return { status: 400, body: { error: 'bad_request' } };
    const id = b.userId;
    const known = await this.d.ledger.shopUser(id);
    if (known?.items.includes(item.id)) return { status: 409, body: { error: 'already_owned', item: item.id, name: known.name } };
    const charge = `gift:${id}:${item.id}:${(this.d.now ?? Date.now)()}`;
    // незнакомый игрок (ещё не заходил в гардероб) — по-русски: почти все игроки отсюда
    const u = await this.user({ id, language_code: 'ru' });
    await this.give(u, item.id, true, charge);
    this.d.log('info', 'shop_gift', { item: item.id });
    const t = DICTS[u.lang].shop;
    await this.deliver(u, fmt(isEffect(item.id) ? t.botFxGift : t.botGift, { name: t.items[item.id].title }));
    return { status: 200, body: { ok: true, item: item.id, charge, name: u.name, known: !!known } };
  }

  readonly blitzPrizes = new BlitzPrizes();

  async drawOwner(): Promise<number> {
    const id = await this.d.drawOwner();
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('owner_unavailable');
    return id;
  }

  async drawRecord(): Promise<DrawRecord | null> {
    if (!this.d.ledger.premiereDraw) throw new Error('no_store');
    return this.d.ledger.premiereDraw(PREMIERE.draw);
  }

  async drawBalance(sender: 'blitz' | 'massovka'): Promise<number> {
    if (sender === 'blitz') return this.blitzPrizes.balance();
    const { amount } = await this.d.api<{ amount: number }>('getMyStarBalance', {});
    if (!Number.isSafeInteger(amount)) throw new Error('no_balance');
    return amount;
  }

  async drawProfile(id: number) {
    const m = await this.d.api<{ user?: { id?: number; first_name?: string; username?: string } }>('getChatMember', {
      chat_id: this.d.channelId, user_id: id,
    });
    const u = m?.user;
    if (u?.id !== id) throw new Error('wrong_user');
    const name = u?.first_name?.replace(/[\s\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/@/g, '＠').slice(0, 48) ?? '';
    const username = u?.username && /^[a-zA-Z0-9_]{1,32}$/.test(u.username) ? u.username : undefined;
    return { name: [name, username && '@' + username].filter(Boolean).join(' '), username };
  }

  /** Только личная панель. Сначала закрепляем способ выдачи, затем отмечаем по одному месту.
   * Обе операции конкурируют с автоматической выдачей за ту же версию записи. */
  async manualDraw(expected: string, mark?: { slot: number; tg: number }): Promise<ShopReply> {
    const owner = await this.drawOwner().catch(() => null);
    if (!owner) return { status: 503, body: { error: 'owner_unavailable' } };
    const r = await this.drawRecord();
    if (!r?.winners?.length) return { status: 409, body: { error: 'not_drawn' } };
    if (r.list.some(e => e.tg === owner) || r.winners.includes(owner))
      return { status: 409, body: { error: 'owner_in_draw' } };
    if (Object.keys(r.pending ?? {}).length) return { status: 409, body: { error: 'needs_reconciliation' } };
    const conflict = { status: 409, body: { error: 'draw_changed' } };
    if (drawVersion(r) !== expected) return conflict;
    const locked = drawSender(r);
    if (locked && locked !== 'manual') return { status: 409, body: { error: 'sender_locked' } };
    const next: DrawRecord = { ...r, sender: 'manual' };
    if (mark) {
      const { slot, tg } = mark;
      if (locked !== 'manual' || !Number.isInteger(slot) || !PRIZES[slot] ||
          r.winners[slot] !== tg || !r.list.some(e => e.tg === tg) || r.gifted?.[tg]) return conflict;
      next.gifted = { ...r.gifted, [tg]: Date.now() };
    }
    const l = this.d.ledger;
    if (!l.premiereDrawSave) return { status: 503, body: { error: 'no_store' } };
    if (!await l.premiereDrawSave(PREMIERE.draw, next, r)) return conflict;
    return { status: 200, body: { ok: true } };
  }

  /** Общая проверка для личного списка, предпросмотра и фиксации. ID не попадают в ответ preview. */
  async checkedEntrants(owner: number): Promise<{ list: Entrant[]; unsubscribed: Entrant[] } | ShopReply> {
    if (!this.d.channelId?.trim()) return { status: 503, body: { error: 'no_channel' } };
    // Premium — только за Блиц-клуб (решение владельца 08.12.2026): контрамарки Массовки в список не идут
    let raw: Entrant[];
    try {
      raw = await (this.d.entrants ?? ((min: number) => blitzEntrants(min)))(PREMIERE_ENTRY);
    } catch (e) {
      this.d.log('warn', 'premiere_freeze', errFields(e));
      return { status: 502, body: { error: 'no_blitz' } };
    }
    const list: Entrant[] = [];
    const unsubscribed: Entrant[] = [];
    for (const e of raw) {
      if (e.tg === owner) continue;
      let subscribed = await this.channelMembership(e.tg);
      if (subscribed === null) {
        // Один повтор при сбое Telegram. Если ответ всё ещё неизвестен, список неполный:
        // оставляем предыдущий freeze нетронутым, новый хеш не публикуем.
        await delay(1000);
        subscribed = await this.channelMembership(e.tg);
        if (subscribed === null) return { status: 502, body: { error: 'subscription_unavailable' } };
      }
      if (subscribed) list.push({ tg: e.tg, tickets: e.tickets });
      else unsubscribed.push({ tg: e.tg, tickets: e.tickets });
    }
    return { list, unsubscribed };
  }

  /**
   * Жеребьёвка «Новогодней премьеры» (изнутри машины: /internal/premiere, кнопка premiere-draw.yml; правила —
   * premiere-draw.ts). Шаги по порядку, каждый можно повторить:
   *  - `freeze` — после конца сезона: участники (≥ 5 контрамарок и подписка на канал), хеш списка и раунд drand
   *    (`at` — когда тянуть, мс; по умолчанию 24.12 18:00 МСК). Изменившийся список отклоняем.
   *  - `draw` — когда раунд вышел: случайность из drand → победители. Повтор отдаёт тот же итог.
   *  - `gift` — подарить Premium победителям (звёзды с баланса бота) и написать им. Подаренным повтор не дарит.
   */
  async premiereAdmin(raw: unknown, now: number): Promise<ShopReply> {
    const l = this.d.ledger;
    if (!l.premiereDraw || !l.premiereDrawSave) return { status: 503, body: { error: 'no_store' } };
    const b = raw as { action?: unknown; at?: unknown; digest?: string; sender?: unknown; slot?: unknown; expected?: string } | null;
    const season = PREMIERE.draw;
    const rec = await l.premiereDraw(season);
    const brief = (r: DrawRecord) => ({ sender: drawSender(r), count: r.list.length, tickets: r.list.reduce((a, e) => a + e.tickets, 0), digest: r.digest, round: r.round, roundAt: new Date(drandTime(r.round)).toISOString(), winners: r.winners ?? null, gifted: r.gifted ?? {}, pendingCount: Object.keys(r.pending ?? {}).length });
    // Панель и Actions используют одно правило. Уже зафиксированный список не переписываем.
    let owner: number | null = null;
    if (b?.action === 'preview' || b?.action === 'freeze' || b?.action === 'draw' || b?.action === 'gift') {
      owner = await this.drawOwner().catch(() => null);
      if (owner === null) return { status: 503, body: { error: 'owner_unavailable' } };
      if (rec && (rec.list.some(e => e.tg === owner) || rec.winners?.includes(owner)))
        return { status: 409, body: { error: 'owner_in_draw' } };
    }
    if (b?.action === 'freeze' || b?.action === 'preview') {
      if (b.action === 'freeze' && premierePhase(now) !== 'after') return { status: 409, body: { error: 'season_on' } };
      if (rec?.winners) return { status: 409, body: { error: 'already_drawn', ...brief(rec) } };
      const at = typeof b.at === 'number' && b.at > now ? b.at : Date.parse(`${PREMIERE.draw}T18:00:00+03:00`);
      const checked = await this.checkedEntrants(owner!);
      if ('status' in checked) return checked;
      const { list } = checked;
      const text = entrantsText(list);
      const next: DrawRecord = { frozenAt: now, list, digest: sha256(text), round: drandRound(Math.max(at, now + 60_000)) };
      if (b.action === 'preview') return { status: 200, body: brief(next) };
      if (b.digest !== undefined && (b.digest !== next.digest || !list.length))
        return { status: 409, body: { error: 'list_changed' } };
      if (rec) return rec.digest === next.digest
        ? { status: 200, body: brief(rec) }
        : { status: 409, body: { error: 'already_frozen', ...brief(rec) } };
      if (!await l.premiereDrawSave(season, next, null)) return { status: 409, body: { error: 'draw_changed' } };
      this.d.log('info', 'premiere_freeze', { count: list.length, digest: next.digest, round: next.round });
      return { status: 200, body: brief(next) };
    }
    if (!rec) return { status: 409, body: { error: 'not_frozen' } };
    if (b?.action === 'draw') {
      if (rec.winners) return { status: 200, body: brief(rec) };
      if (now < drandTime(rec.round)) return { status: 409, body: { error: 'too_early', ...brief(rec) } };
      const fetchJson = this.d.fetchJson ?? (async (url: string) => (await fetch(url, { signal: AbortSignal.timeout(15_000) })).json());
      const beacon = (await fetchJson(`${DRAND.url}${rec.round}`).catch(() => null)) as { round?: number; randomness?: string } | null;
      if (beacon?.round !== rec.round || typeof beacon.randomness !== 'string') return { status: 502, body: { error: 'no_beacon' } };
      const next = { ...rec, randomness: beacon.randomness, winners: drawWinners(rec.list, beacon.randomness) };
      if (!await l.premiereDrawSave(season, next, rec)) return { status: 409, body: { error: 'draw_changed' } };
      this.d.log('info', 'premiere_draw', { round: rec.round, winners: next.winners.length });
      return { status: 200, body: { ...brief(next), randomness: next.randomness } };
    }
    if (b?.action === 'gift') {
      if (!rec.winners) return { status: 409, body: { error: 'not_drawn' } };
      const slot = b.slot;
      if (slot !== undefined && (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= rec.winners.length))
        return { status: 400, body: { error: 'bad_slot' } };
      // Старый workflow без явного выбора платит только с Массовки.
      const sender = b.sender === undefined ? 'massovka' : b.sender;
      if (sender !== 'blitz' && sender !== 'massovka') return { status: 400, body: { error: 'bad_sender' } };
      const locked = drawSender(rec);
      if (locked && locked !== sender) return { status: 409, body: { error: 'sender_locked', ...brief(rec) } };
      if (b.expected !== undefined && b.expected !== drawVersion(rec)) return { status: 409, body: { error: 'draw_changed' } };
      if (Object.keys(rec.pending ?? {}).length) return { status: 409, body: { error: 'needs_reconciliation', ...brief(rec) } };
      if (b.sender !== undefined) {
        const cost = rec.winners.reduce((n, tg, k) => n + (!rec.gifted?.[tg] && (slot === undefined || k === slot) ? PRIZES[k].stars : 0), 0);
        if (!cost) return { status: 200, body: brief(rec) };
        const balance = await this.drawBalance(sender).catch(() => null);
        if (balance === null || balance < cost) return { status: 409, body: { error: balance === null ? 'no_balance' : 'low_balance' } };
      }
      let current = rec;
      const failed: { tg: number; error: string }[] = [];
      const conflict = { status: 409, body: { error: 'draw_changed' } };
      for (const [k, tg] of rec.winners.entries()) {
        if (slot !== undefined && k !== slot) continue;
        if (current.gifted?.[tg]) continue;
        const prize = PRIZES[k];
        const u = await this.user({ id: tg, language_code: 'ru' });
        const t = DICTS[u.lang].premiere;
        // До обращения к Telegram сохраняем намерение. При потере ответа или падении
        // между отправкой и записью подтверждения повтор разрешается только после сверки.
        const claim: DrawRecord = { ...current, sender, pending: { ...current.pending, [tg]: { at: now, slot: k, stars: prize.stars } } };
        if (!await l.premiereDrawSave(season, claim, current)) return conflict;
        current = claim;
        try {
          const sent = sender === 'blitz'
            ? await this.blitzPrizes.send({ tg, ...prize, text: t.giftText, message: fmt(t.botWin, { m: prize.months }) })
            : await this.d.api('giftPremiumSubscription', { user_id: tg, month_count: prize.months, star_count: prize.stars, text: t.giftText });
          if (sent !== true) throw new Error('unconfirmed');
        } catch {
          failed.push({ tg, error: 'needs_reconciliation' });
          break;
        }
        const pending = { ...current.pending };
        delete pending[tg];
        const done = { ...current, pending, gifted: { ...current.gifted, [tg]: now } };
        if (!await l.premiereDrawSave(season, done, current)) return conflict;
        current = done;
        if (sender === 'massovka') await this.d.api('sendMessage', { chat_id: tg, text: fmt(t.botWin, { m: prize.months }) }).catch(() => undefined);
      }
      this.d.log(failed.length ? 'warn' : 'info', 'premiere_gift', { gifted: Object.keys(current.gifted ?? {}).length, failed: failed.length });
      return { status: failed.length ? 502 : 200, body: { ...brief(current), failed } };
    }
    return { status: 200, body: brief(rec) };
  }

  /**
   * «Награды по пути» премьеры (premiere.ts › premiereMilestones, один раз на игрока; только свои, не из магазина):
   * 10 — стикер «Премьера!» в пак (без дневного лимита стикеров), 20 и 45 — эффекты «Снегопад» и «Гирлянда»
   * (как подарок: «покупка» на 0 звёзд), 30 — значок «Премьера» для статуса, 60 — скин «Снеговик» (надевается сразу, как купленный).
   * В очереди игрока, как выдача стикеров за матч.
   */
  premiereReward(tgUser: number, id: MilestoneId): Promise<void> {
    const prev = this.queue.get(tgUser) ?? Promise.resolve();
    const run = prev
      .then(async () => {
        const u = await this.user({ id: tgUser, language_code: 'ru' });
        const t = DICTS[u.lang].premiere;
        const item = PREMIERE_ITEMS[id];
        const mark = id === 'sticker' ? 'st:premiere' : id === 'badge' ? PREMIERE_BADGE : item;
        if (!mark) return void this.d.log('warn', 'premiere_reward', { id, error: 'no_item' });
        const fresh = !u.items.includes(mark);
        if (fresh && item) {
          await this.give(u, item, true, `premiere:${tgUser}:${item}`);
        } else if (fresh) {
          u.items.push(mark);
          await this.d.ledger.saveShopUser(u);
        }
        this.d.log('info', 'premiere_reward', { id });
        const text = { sticker: t.botSticker, snow: t.botSnow, badge: t.botBadge, garland: t.botGarland, skin: t.botSkin }[id];
        if (id === 'badge') return void (await this.d.api('sendMessage', { chat_id: tgUser, text }).catch(() => undefined));
        // уже в очереди игрока — выдаём напрямую (deliver встал бы в ту же очередь и ждал сам себя)
        if (fresh) await this.issueRun(tgUser).catch((e: unknown) => this.d.log('warn', 'shop_issue', errFields(e)));
        const st = await this.state(tgUser, false);
        await this.notify(tgUser, u.lang, text, st.pack, true);
      })
      .catch((e: unknown) => this.d.log('warn', 'premiere_reward', errFields(e)));
    this.queue.set(tgUser, run);
    void run.finally(() => {
      if (this.queue.get(tgUser) === run) this.queue.delete(tgUser);
    });
    return run;
  }

  /**
   * «Смена»: отметка серии дней (3, 7, 14, 30 — game-core/shift.ts) — стикер «Смена: N дней!» в пак (решение
   * владельца 02.12.2026). Отметку ставит сервер по своему учёту смены; пака ещё нет — стикер придёт вместе с ним.
   */
  shiftReward(tgUser: number, days: number): Promise<void> {
    return this.dayReward(tgUser, `shift${days}`, (lang) => fmt(DICTS[lang].shop.botShiftSticker, { days: tp(lang, DICTS[lang].shift.days, days) }));
  }

  /** «План на день» выполнен впервые — стикер «План выполнен!» (решение владельца 02.12.2026), так же, как за серию. */
  planReward(tgUser: number): Promise<void> {
    return this.dayReward(tgUser, 'planDone', (lang) => DICTS[lang].shop.botPlanSticker);
  }

  /** Стикер за привычку (серия, план): отметка `st:<id>` один раз, в пак — если он уже есть, и сообщение. */
  private dayReward(tgUser: number, id: string, text: (lang: Lang) => string): Promise<void> {
    if (!STICKER_LIST.some((s) => s.id === id)) return Promise.resolve();
    const prev = this.queue.get(tgUser) ?? Promise.resolve();
    const run = prev
      .then(async () => {
        const u = await this.user({ id: tgUser, language_code: 'ru' });
        const mark = `st:${id}`;
        if (u.items.includes(mark)) return;
        u.items.push(mark);
        await this.d.ledger.saveShopUser(u);
        this.d.log('info', 'day_reward', { id });
        if (u.items.includes('starter')) await this.issueRun(tgUser).catch((e: unknown) => this.d.log('warn', 'shop_issue', errFields(e)));
        const st = await this.state(tgUser, false);
        await this.notify(tgUser, u.lang, text(u.lang), st.pack, true);
      })
      .catch((e: unknown) => this.d.log('warn', 'day_reward', errFields(e)));
    this.queue.set(tgUser, run);
    void run.finally(() => {
      if (this.queue.get(tgUser) === run) this.queue.delete(tgUser);
    });
    return run;
  }

  /** Для бонуса в гардеробе требуется подтверждённая подписка. */
  private async subscribedStrict(id: number): Promise<boolean> {
    if (!this.d.channelId) return true;
    return (await this.channelMembership(id)) === true;
  }

  /** Для карточки Блица и жеребьёвки отличаем отписку от недоступности Telegram. */
  async channelMembership(id: number): Promise<boolean | null> {
    if (!this.d.channelId) return null;
    try {
      const m = await this.d.api<{ status?: string; is_member?: boolean }>('getChatMember', { chat_id: this.d.channelId, user_id: id });
      if (m?.status === 'left' || m?.status === 'kicked') return false;
      if (m?.status === 'restricted') return typeof m.is_member === 'boolean' ? m.is_member : null;
      if (m?.status === 'member' || m?.status === 'administrator' || m?.status === 'creator') return true;
      return null;
    } catch (e) {
      this.d.log('warn', 'premiere_sub_check', { err: String(e).slice(0, 200) });
      return null;
    }
  }

  /**
   * Возврат звёзд (изнутри машины: /internal/tg/refund, кнопка shop-refund.yml). Набор забираем: скин пропадает
   * (и с «Надеть»), стикеры набора удаляются из пака игрока. Открытые в матчах (`st:<id>`) помним — при новой
   * покупке они вернутся в пак.
   */
  /**
   * «Вернуть звёзды» в карточке покупки (сам игрок): пока только проверочная покупка. Номер платежа ищем
   * в списке Telegram — его оплата этой покупки, ещё не возвращённая.
   */
  private async refundOwn(user: ShopInit['user'], raw: unknown, now: number): Promise<ShopReply> {
    if (raw !== TEST_ITEM.id) return { status: 403, body: { error: 'not_refundable' } };
    let txs: StarTx[];
    try {
      this.txCache = null;
      txs = await this.starTransactions(now);
    } catch (e) {
      this.d.log('warn', 'shop_refund_own', errFields(e));
      return { status: 502, body: { error: 'telegram' } };
    }
    const confirmed = await this.settleRefunds(txs, user.id);
    if (confirmed.some((p) => p.item === raw)) return { status: 200, body: await this.state(user.id, false) };
    const refunded = new Set(txs.filter((t) => t.receiver?.type === 'user').map((t) => t.id));
    const tx = txs.find((t) => t.source?.type === 'user' && t.source.user?.id === user.id && !refunded.has(t.id) && this.payload(t.source.invoice_payload)?.item.id === raw && this.payload(t.source.invoice_payload)?.userId === user.id);
    if (!tx) return { status: 404, body: { error: 'not_found' } };
    // оплата есть, а в учёте её нет (уведомление ещё не дошло) — сначала записать, потом вернуть
    const u = await this.d.ledger.shopUser(user.id);
    if (!u?.items.includes(raw)) await this.settle([tx], user);
    const r = await this.refund(tx.id);
    if (r.status !== 200) return r;
    return { status: 200, body: await this.state(user.id, false) };
  }

  async refund(charge: unknown): Promise<ShopReply> {
    if (typeof charge !== 'string' || !CHARGE.test(charge)) return { status: 400, body: { error: 'bad_charge' } };
    const p = await this.d.ledger.refundShopPayment(charge);
    if (!p) return { status: 404, body: { error: 'not_found' } };
    if (p.stars > 0) {
      try {
        if (p.claimed) {
          const ok = await this.d.api('refundStarPayment', { user_id: p.userId, telegram_payment_charge_id: charge });
          if (ok !== true) throw new Error('unconfirmed');
        } else {
          // Включая рестарт между ответом и COMMIT. Отсутствие записи не доказывает отказ.
          this.txCache = null;
          const txs = await this.starTransactions((this.d.now ?? Date.now)());
          if (!txs.some((t) => t.id === charge && t.receiver?.type === 'user' && t.receiver.user?.id === p.userId && Math.abs(t.amount) === p.stars)) {
            return { status: 409, body: { error: 'refund_pending' } };
          }
        }
      } catch (e) {
        if (p.claimed && e instanceof TelegramRefusal) await this.d.ledger.finishRefund(charge, 'rejected');
        this.d.log('error', 'shop_refund', errFields(e));
        return { status: 502, body: { error: 'telegram' } };
      }
    }
    const removed = await this.confirmRefund(p);
    return { status: 200, body: { ok: true, item: p.item, stars: p.stars, removed } };
  }

  private async confirmRefund(p: ShopPayment): Promise<number> {
    const revoke = await this.d.ledger.finishRefund(p.charge, 'confirmed');
    if (revoke) this.d.ledger.onSave?.(p.userId);
    const u = revoke && await this.d.ledger.shopUser(p.userId);
    const removed = u && !u.items.includes(p.item) ? await this.dropStickers(u, p.item) : 0;
    this.d.log('info', 'shop_refunded', { item: p.item, stars: p.stars, removed });
    return removed;
  }

  /**
   * Убрать из пака стикеры набора: стикер пака узнаём по первому эмодзи (у каждого стикера своё). Пак не может
   * опустеть — приманка остаётся. Не вышло (сбой Telegram) — стикер остаётся выданным, ошибка — в журнал.
   */
  private async dropStickers(u: ShopUser, item: string): Promise<number> {
    const mine = STICKER_LIST.filter((s) => s.set === item && u.issued.some((x) => issuedBase(x) === s.id));
    if (!mine.length || !u.pack) return 0;
    const bare = (e: string | undefined) => (e ?? '').replace(/\uFE0F/g, '');
    let n = 0;
    try {
      // пак удалён игроком — убирать нечего, только забыть выданное
      const set = await this.d.api<{ stickers?: { file_id: string; emoji?: string }[] }>('getStickerSet', { name: u.pack }).catch((e: unknown) => {
        if (isGone(e)) return null;
        throw e;
      });
      for (const s of mine) {
        const st = set?.stickers?.find((x) => bare(x.emoji) === bare(s.emoji[0]));
        if (st) await this.d.api('deleteStickerFromSet', { sticker: st.file_id });
        n++;
      }
    } catch (e) {
      this.d.log('error', 'shop_refund_stickers', errFields(e));
    }
    const fresh = await this.d.ledger.shopUser(u.userId);
    if (fresh && n && fresh.pack === u.pack && !fresh.items.includes(item)) {
      const removed = new Set<string>(mine.slice(0, n).map((s) => s.id));
      fresh.issued = fresh.issued.filter((x) => !removed.has(issuedBase(x)));
      await this.d.ledger.saveShopUser(fresh);
    }
    return n;
  }

  /**
   * /paysupport (pay) и /support (help): игроку — «запрос передан» (sent) или подсказка написать, что случилось;
   * номер — в обоих.
   */
  async support(chat: number, code: string | undefined, sent: boolean, kind: 'pay' | 'help' = 'pay'): Promise<void> {
    const t = DICTS[langOf(code)].shop;
    const text = kind === 'help' ? (sent ? t.botHelpSent : t.botHelp) : sent ? t.botSupportSent : t.botSupport;
    await this.d.api('sendMessage', { chat_id: chat, text: fmt(text, { id: chat }) });
  }

  /** Что куплено (наборы, без стикеров и меток) — для запроса в поддержку. */
  async itemsOf(id: number): Promise<string[]> {
    const u = await this.d.ledger.shopUser(id);
    return (u?.items ?? []).filter((i) => !!buyItem(i));
  }

  private async notify(chat: number, lang: Lang, text: string, pack: string | null, play = false, build = false): Promise<void> {
    const t = DICTS[lang].shop;
    const rows: { text: string; url?: string; web_app?: { url: string } }[][] = [];
    if (pack) rows.push([{ text: t.botPack, url: pack }]);
    // «Собери свой стикерпак» — страница в Mini App (пока за флагом shop: ссылка включает его у игрока)
    if ((pack || build) && this.d.site) rows.push([{ text: t.botBuild, web_app: { url: `${this.d.site}/stickers?src=tg_sticker` } }]);
    // «Играть» — Mini App игры: новый стикер зовёт обратно
    if (play && this.d.site) rows.push([{ text: t.botPlay, web_app: { url: `${this.d.site}/?src=tg_sticker` } }]);
    try {
      await this.d.api('sendMessage', { chat_id: chat, text, ...(rows.length ? { reply_markup: { inline_keyboard: rows } } : {}) });
    } catch (e) {
      // игрок не нажимал «Старт» — писать ему нельзя; пак всё равно в гардеробе
      this.d.log('warn', 'shop_notify', { err: String(e).slice(0, 200) });
    }
  }

  /** Выдать недостающие стикеры — по одному игроку за раз (повторный вызов ждёт идущий). */
  issue(id: number): Promise<void> {
    const prev = this.queue.get(id) ?? Promise.resolve();
    const run = prev.then(() => this.issueRun(id)).catch((e: unknown) => {
      const msg = String(e);
      this.failed.set(id, /PEER_ID_INVALID|user not found|USER_ID_INVALID|bot was blocked|chat not found/i.test(msg) ? 'need_bot' : 'telegram');
      this.d.log('warn', 'shop_issue', errFields(e));
    });
    this.queue.set(id, run);
    void run.finally(() => {
      if (this.queue.get(id) === run) this.queue.delete(id);
    });
    return run;
  }

  /**
   * Привести пак к выбору игрока: убрать убранное, заменить изменённые свои стикеры на месте, добавить
   * недостающее (стандартные — файлы WEBM, свои — рисует `drawMy`). Стикер в паке находим по первому эмодзи
   * (у каждого своё: game-core/test/my-stickers.test.ts).
   */
  /**
   * Записать ход выдачи: только `issued` и `pack` поверх свежей записи. Выдача идёт долго (файлы в Telegram), а
   * игрок тем временем покупает, открывает стикеры, правит свои — целиком записанная старая копия стирала бы это
   * (так пропал купленный Кот-банан, 27.11.2026).
   */
  private async saveIssued(u: ShopUser): Promise<void> {
    const fresh = await this.d.ledger.shopUser(u.userId);
    await this.d.ledger.saveShopUser(fresh ? { ...fresh, issued: [...u.issued], pack: u.pack } : u);
  }

  /**
   * Выдача с починкой удалённого пака. Игрок удалил пак в @Stickers, а getStickerSet ещё какое-то время его отдаёт
   * (кэш Telegram) — и только addStickerToSet и соседи отвечают STICKERSET_INVALID (так застрял пак игрока
   * 29.11.2026: выдача падала на каждом заходе). Тогда забываем пак и собираем новый под следующим именем.
   */
  private async issueRun(id: number): Promise<void> {
    const dead = new Set<string>();
    for (let k = 0; ; k++) {
      try {
        await this.issueOnce(id, dead);
        return;
      } catch (e) {
        const u = isGone(e) && k < 2 ? await this.d.ledger.shopUser(id) : null;
        if (!u?.pack) throw e;
        dead.add(u.pack);
        await this.packGone(u);
      }
    }
  }

  private async issueOnce(id: number, dead: ReadonlySet<string>): Promise<void> {
    const u = await this.d.ledger.shopUser(id);
    if (!u) return;
    if (!total(syncPlan(u))) return;
    const bot = await this.d.username();
    const t = DICTS[u.lang].shop;
    // один пак на игрока: «Массовка · Имя · @бот» — бесплатные, «за игру», купленные наборы и свои
    const title = fmt(t.packTitle, { name: u.name });
    const file = (e: Entry) =>
      e.my ? this.draw({ fig: e.my.fig, pose: e.my.pose, color: e.my.color, text: e.my.text, ...(e.my.top ? { top: e.my.top } : {}), ...(e.my.fx ? { fx: e.my.fx } : {}) }) : e.std ? readFile(join(this.d.stickersDir, u.lang, `${e.key}.webm`)).catch(() => this.draw({ std: e.std!.id, fx: e.std!.fx, color: e.std!.color, lang: u.lang })) : readFile(join(this.d.stickersDir, u.lang, `${e.key}.webm`));
    const blob = async (e: Entry) => new Blob([new Uint8Array(await file(e))], { type: 'video/webm' });
    const input = (e: Entry, i: number) => ({ sticker: `attach://f${i}`, format: 'video', emoji_list: e.emoji });
    let changed = false;
    // свой стикер, который сейчас положили или заменили: пришлём его в чат — так игрок сразу видит результат,
    // а Telegram, получив стикер, обычно тут же обновляет у себя копию пака (иначе — только после перезапуска)
    let fresh: Entry | null = null;

    // пак уже есть: список его стикеров (file_id по первому эмодзи) — убрать, заменить и проверить приманку
    let set: { stickers?: SetSticker[] } | null = null;
    if (u.pack) {
      try {
        set = await this.d.api<{ stickers?: SetSticker[] }>('getStickerSet', { name: u.pack });
      } catch (e) {
        // игрок удалил пак в Telegram — собрать новый из «Моего стикерпака»
        if (!isGone(e)) throw e;
        Object.assign(u, await this.packGone(u));
      }
    }
    // только стикеры бота: чужой стикер игрока с тем же эмодзи не удалим и не заменим по ошибке
    const known = (await this.d.ledger.packOwn?.(id)) ?? null;
    const before = new Set((set?.stickers ?? []).map((x) => x.file_unique_id));
    const mineBefore = ownStickers(u.issued, set?.stickers ?? [], known);
    const byEmoji = new Map(mineBefore.map((x) => [em(x.emoji), x.file_id]));
    let created = false;
    // игрок удалил «Собери свой пак!» руками в Telegram — вернём её (добавится ниже и встанет последней)
    const lure = STICKER_LIST.find((x) => x.lure);
    if (Array.isArray(set?.stickers) && lure && !byEmoji.has(em(lure.emoji[0])) && u.issued.some((x) => issuedBase(x) === lure.id)) {
      u.issued = u.issued.filter((x) => issuedBase(x) !== lure.id);
      await this.saveIssued(u);
      this.d.log('info', 'shop_lure_back', {});
    }
    const first = syncPlan(u);
    if (u.pack && (first.drop.length || first.replace.length)) {
      for (const d of first.drop) {
        const fid = byEmoji.get(em(d.emoji));
        if (fid) await this.call('deleteStickerFromSet', jsonForm({ sticker: fid }));
        u.issued = u.issued.filter((x) => x !== d.key);
        await this.saveIssued(u);
        changed = true;
      }
      for (const r of first.replace) {
        const fid = byEmoji.get(em(r.e.emoji[0]));
        u.issued = u.issued.filter((x) => x !== r.old);
        if (fid) {
          const form = new FormData();
          form.set('user_id', String(id));
          form.set('name', u.pack);
          form.set('old_sticker', fid);
          form.set('sticker', JSON.stringify(input(r.e, 0)));
          form.set('f0', await blob(r.e), `${r.e.key}.webm`);
          await this.call('replaceStickerInSet', form);
          u.issued.push(r.e.key);
          fresh = r.e;
        }
        // не нашли в паке (убрали руками в Telegram) — добавится ниже как новый
        await this.saveIssued(u);
        changed = true;
      }
    }

    for (;;) {
      const left = syncPlan(u).add;
      if (!left.length) break;
      if (!u.pack) {
        // приманка — последней и при создании
        const list = [...left.filter((e) => !e.lure), ...left.filter((e) => e.lure)].slice(-50);
        const made = await this.createSet('m', id, bot, async (name) => {
          const form = new FormData();
          form.set('user_id', String(id));
          form.set('name', name);
          form.set('title', `${title} · @${bot}`.slice(0, 64));
          form.set('stickers', JSON.stringify(list.map(input)));
          for (const [i, e] of list.entries()) form.set(`f${i}`, await blob(e), `${e.key}.webm`);
          return form;
        }, dead);
        if (made.made) {
          created = true;
          u.issued.push(...list.map((e) => e.key));
          fresh = list.filter((e) => !!e.my).pop() ?? fresh;
        }
        u.pack = made.name;
        // только что создан — проверять, жив ли, незачем
        this.alive.set(`s${id}`, (this.d.now ?? Date.now)());
        await this.saveIssued(u);
        continue;
      }
      const e = left[0];
      const form = new FormData();
      form.set('user_id', String(id));
      form.set('name', u.pack);
      form.set('sticker', JSON.stringify(input(e, 0)));
      form.set('f0', await blob(e), `${e.key}.webm`);
      await this.call('addStickerToSet', form);
      u.issued.push(e.key);
      if (e.my) fresh = e;
      await this.saveIssued(u);
      changed = true;
    }
    // приманка «Собери свой пак» — снова в конец пака
    if (changed && u.pack) await this.lureLast(u.pack);
    if ((changed || created) && u.pack) await this.rememberOwn(id, u.pack, before, mineBefore);
    if (fresh && u.pack) await this.sendMine(id, u.pack, fresh);
    this.failed.delete(id);
  }

  /**
   * Записать, какие стикеры пака — бота: прежние свои, что остались, и все, что появились за выдачу (их положил бот).
   * Не вышло — не страшно: уборка тогда узнает свои по эмодзи.
   */
  private async rememberOwn(id: number, pack: string, before: Set<string | undefined>, mine: SetSticker[]): Promise<void> {
    if (!this.d.ledger.savePackOwn) return;
    try {
      const set = await this.d.api<{ stickers?: SetSticker[] }>('getStickerSet', { name: pack });
      const kept = new Set(mine.map((s) => s.file_unique_id));
      const ids = (set?.stickers ?? []).map((s) => s.file_unique_id).filter((x): x is string => !!x && (kept.has(x) || !before.has(x)));
      await this.d.ledger.savePackOwn(id, ids);
    } catch (e) {
      this.d.log('warn', 'pack_own', { err: String(e).slice(0, 200) });
    }
  }

  /**
   * Убрать из пака игрока стикеры, которые он добавил сам в Telegram (их нет в «Моём стикерпаке» игры). Игроку не
   * пишем. Идёт в очереди игрока — не мешает выдаче. Ответ — сколько удалено.
   */
  cleanPack(id: number): Promise<number> {
    const prev = this.queue.get(id) ?? Promise.resolve();
    const run = prev.then(() => this.cleanRun(id));
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.queue.set(id, tail);
    void tail.finally(() => {
      if (this.queue.get(id) === tail) this.queue.delete(id);
    });
    return run;
  }

  private async cleanRun(id: number): Promise<number> {
    const u = await this.d.ledger.shopUser(id);
    if (!u?.pack || !this.d.ledger.packOwn) return 0;
    let set: { stickers?: SetSticker[] } | null;
    try {
      set = await this.d.api<{ stickers?: SetSticker[] }>('getStickerSet', { name: u.pack });
    } catch (e) {
      // игрок удалил пак целиком — убирать нечего
      if (/STICKERSET_INVALID|not found/i.test(String(e))) return 0;
      throw e;
    }
    const list = set?.stickers ?? [];
    const known = await this.d.ledger.packOwn(id);
    const mine = ownStickers(u.issued, list, known);
    // старый пак: свои узнали по эмодзи — запомним их, дальше сверка по file_unique_id
    if (!known && this.d.ledger.savePackOwn) await this.d.ledger.savePackOwn(id, mine.map((s) => s.file_unique_id).filter((x): x is string => !!x));
    const foreign = list.filter((s) => !mine.includes(s));
    // своих не узнали ни одного — что-то не так (пак пуст по учёту): не трогаем
    if (!foreign.length || !mine.length) return 0;
    for (const s of foreign) await this.call('deleteStickerFromSet', jsonForm({ sticker: s.file_id }));
    this.d.log('info', 'pack_clean', { removed: foreign.length });
    return foreign.length;
  }

  /** Обойти все личные паки (по одному, с паузой — лимиты Telegram). Ответ — сколько чужих стикеров удалено. */
  async cleanPacks(): Promise<number> {
    if (!this.d.ledger.shopPacks) return 0;
    const pace = this.d.cleanPace ?? 1500;
    let removed = 0;
    let checked = 0;
    for (let after = 0; ; ) {
      const ids = await this.d.ledger.shopPacks(after, 500);
      if (!ids.length) break;
      for (const id of ids) {
        if (checked++) await this.sleep(pace);
        try {
          removed += await this.cleanPack(id);
        } catch (e) {
          this.d.log('warn', 'pack_clean', errFields(e));
        }
      }
      after = ids[ids.length - 1];
    }
    this.d.log(removed ? 'warn' : 'info', 'pack_clean_all', { checked, removed });
    return removed;
  }

  /**
   * Уборка паков раз в сутки, после 4:00 по Москве (ночью тихо). Проверяем раз в час; кто убирает сегодня — решает
   * аренда на сутки: синий и зелёный при выкладке и перезапуски не убирают дважды. Ответ — остановить.
   */
  cleanDaily(): () => void {
    let done = '';
    let running = false;
    const tick = async () => {
      const now = (this.d.now ?? Date.now)();
      const day = dayKey(now);
      if (running || done === day || new Date(now + MSK).getUTCHours() < 4) return;
      running = true;
      try {
        if (this.d.lease && !(await this.d.lease(`pack_clean:${day}`, 2 * DAY))) {
          done = day;
          return;
        }
        done = day;
        await this.cleanPacks();
      } catch (e) {
        this.d.log('warn', 'pack_clean_all', errFields(e));
      } finally {
        running = false;
      }
    };
    const first = setTimeout(() => void tick(), 5 * 60_000);
    const every = setInterval(() => void tick(), 3600_000);
    first.unref?.();
    every.unref?.();
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }

  private async draw(job: StickerJob): Promise<Buffer> {
    if (!this.d.drawMy) throw new Error('no_sticker_renderer');
    return this.d.drawMy(job);
  }

  /** Свой стикер — сообщением в чат с ботом (по метке места — первому эмодзи). Не вышло (бот не начат) — не страшно. */
  private async sendMine(chat: number, pack: string, e: Entry): Promise<void> {
    try {
      const set = await this.d.api<{ stickers?: { file_id: string; emoji?: string }[] }>('getStickerSet', { name: pack });
      const fid = (set?.stickers ?? []).find((x) => em(x.emoji) === em(e.emoji[0]))?.file_id;
      if (fid) await this.d.api('sendSticker', { chat_id: chat, sticker: fid });
    } catch (err) {
      this.d.log('warn', 'shop_send_mine', { err: String(err).slice(0, 200) });
    }
  }

  /** Приманка (первое эмодзи 🎬 есть только у неё) — последним стикером пака. Не вышло — не страшно. */
  private async lureLast(name: string): Promise<void> {
    const lure = STICKER_LIST.find((s) => s.lure);
    if (!lure) return;
    try {
      const set = await this.d.api<{ stickers?: { file_id: string; emoji?: string }[] }>('getStickerSet', { name });
      const list = set?.stickers ?? [];
      const at = list.findIndex((s) => s.emoji === lure.emoji[0]);
      if (at >= 0 && at !== list.length - 1) await this.d.api('setStickerPositionInSet', { sticker: list[at].file_id, position: list.length - 1 });
    } catch (e) {
      this.d.log('warn', 'shop_lure', { err: String(e).slice(0, 200) });
    }
  }

  /** Вызов Telegram с ожиданием при «Too Many Requests: retry after N» (до трёх раз, не дольше 30 с). */
  private async call(method: string, form: FormData): Promise<void> {
    for (let k = 0; ; k++) {
      try {
        await this.d.api(method, form);
        return;
      } catch (e) {
        const m = /retry after (\d+)/i.exec(String(e));
        if (!m || k >= 2) throw e;
        await this.sleep(Math.min(30, Number(m[1])) * 1000);
      }
    }
  }
}
