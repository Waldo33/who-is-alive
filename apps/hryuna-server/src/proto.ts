import { z } from 'zod';
import { BK, MH, MW, T, UK } from '@kto/hryuna-core';
import type { Cmd } from '@kto/hryuna-core';

/**
 * Протокол «Хрюны» поверх WebSocket (/ws). Всё, что прислал телефон, — чужое: форма проверяется здесь,
 * смысл (свои ли юниты, хватит ли денег, можно ли строить) — в applyCmd ядра.
 * Менять только расширением: открытые вкладки живут на прошлой версии (как у Массовки).
 */

const id = z.number().int().positive().max(1e7);
const ids = z.array(id).min(1).max(200);
const px = z.number().finite().min(0).max(MW * T);
const py = z.number().finite().min(0).max(MH * T);
const tx = z.number().int().min(0).max(MW - 1);
const ty = z.number().int().min(0).max(MH - 1);
const bk = z.enum(BK as [string, ...string[]]);
const uk = z.enum(UK.slice(0, 6) as [string, ...string[]]);

export const CmdSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('move'), ids, x: px, y: py, am: z.boolean().optional() }),
  z.object({ t: z.literal('attack'), ids, target: id }),
  z.object({ t: z.literal('harvest'), ids, tx, ty }),
  z.object({ t: z.literal('return'), ids }),
  z.object({ t: z.literal('stop'), ids }),
  z.object({ t: z.literal('build'), k: bk }),
  z.object({ t: z.literal('cancelBuild'), k: bk.optional() }),
  z.object({ t: z.literal('place'), k: bk, tx, ty }),
  z.object({ t: z.literal('train'), bid: id, k: uk }),
  z.object({ t: z.literal('loop'), bid: id, k: uk.optional() }),
  z.object({ t: z.literal('untrain'), bid: id }),
  z.object({ t: z.literal('upgrade') }),
  z.object({ t: z.literal('rally'), bid: id, x: px, y: py }),
  z.object({ t: z.literal('sell'), bid: id }),
  z.object({ t: z.literal('turf'), tx, ty }),
  z.object({ t: z.literal('repair'), bid: id }),
  z.object({ t: z.literal('surrender') }),
  z.object({ t: z.literal('ability') }),
]);

const code = z.string().regex(/^[A-Z]{4}$/);

/** Телефон → сервер. */
export const ClientMsg = z.discriminatedUnion('t', [
  /** Войти: в комнату по коду (нет кода — новая), или вернуться на своё место по ключу места. */
  z.object({ t: z.literal('join'), code: code.optional(), nick: z.string().max(64), clan: z.number().int().min(0).max(3), seat: z.string().regex(/^[a-z0-9]{16,32}$/).optional(), tag: z.string().regex(/^[A-Za-z0-9]{8,16}$/).optional() }),
  /** В лобби: сменить имя и клан. */
  z.object({ t: z.literal('me'), nick: z.string().max(64), clan: z.number().int().min(0).max(3) }),
  /** Первый в комнате начинает матч; пустые места — боты. */
  z.object({ t: z.literal('start'), coop: z.boolean().optional() }),
  z.object({ t: z.literal('cmd'), c: CmdSchema }),
  z.object({ t: z.literal('ping'), n: z.number().int().min(0).max(1e9) }),
]);
export type ClientMsg = z.infer<typeof ClientMsg>;

export type { LobbySeat, ResultRow, ServerMsg } from '@kto/hryuna-core';

export function toCmd(c: z.infer<typeof CmdSchema>): Cmd {
  return c as Cmd;
}

/** Имя с телефона: без управляющих и невидимых символов (как cleanName Массовки), до 14 знаков. */
export function cleanNick(raw: string, fallback: string): string {
  const s = raw
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/gu, (c) => (c === '‍' ? c : ''))
    .trim();
  return [...s].slice(0, 14).join('').trim() || fallback;
}
