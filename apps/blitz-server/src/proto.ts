import { z } from 'zod';
import { REACTIONS, THEMES } from '@kto/blitz-core';

/**
 * Что телефон может прислать (wire.ts › ClientMsgT) — форма проверяется здесь, смысл (твой ли ход,
 * верный ли, хост ли ты) — в Room/Run на сервере. Всё, что пришло с телефона, — чужое.
 */
const code = z.string().regex(/^[A-Z]{4}$/);

export const ClientMsg = z.discriminatedUnion('t', [
  z.object({ t: z.literal('hello'), coach: z.boolean().optional(), init: z.string().min(1).max(4096), lang: z.enum(['ru', 'en']).optional(), src: z.string().regex(/^[a-z0-9]{1,16}$/).optional() }),
  z.object({ t: z.literal('practice'), lesson: z.boolean().optional() }),
  z.object({ t: z.literal('learned'), stage: z.enum(['warm', 'solo']) }),
  z.object({ t: z.literal('resume'), n: z.number().int().positive() }),
  z.object({ t: z.literal('play'), theme: z.enum(THEMES).optional() }),
  z.object({ t: z.literal('create'), table: z.string().regex(/^[a-f0-9]{24}$/).optional() }),
  z.object({ t: z.literal('join'), code }),
  z.object({ t: z.literal('set'), settings: z.object({ target: z.union([z.literal(5), z.literal(7), z.literal(10)]).optional(), handicap: z.boolean().optional(), theme: z.enum(THEMES).optional() }) }),
  z.object({ t: z.literal('start'), ai: z.boolean().optional() }),
  // ход UCI, у «Найди фигуру» — одна клетка
  z.object({ t: z.literal('move'), uci: z.string().regex(/^[a-h][1-8]([a-h][1-8][qrbn]?)?$/) }),
  z.object({ t: z.literal('chip') }),
  z.object({ t: z.literal('react'), r: z.number().int().min(0).max(REACTIONS - 1) }),
  z.object({ t: z.literal('again') }),
  z.object({ t: z.literal('leave') }),
  z.object({ t: z.literal('stickers') }),
  z.object({ t: z.literal('daily') }),
  z.object({ t: z.literal('board') }),
  z.object({ t: z.literal('challenge'), code: z.string().regex(/^[A-Za-z0-9]{6}$/).optional() }),
  z.object({ t: z.literal('ping'), n: z.number().int().min(0).max(1e9) }),
  z.object({ t: z.literal('nick'), nick: z.string().max(64) }),
  // v_<id> — «Видео партии» (только своё — проверяет сервер)
  z.object({ t: z.literal('share'), q: z.string().regex(/^(r_[A-Z]{4}|c_[A-Za-z0-9]{6}|v_[A-Za-z0-9_-]{16})$/) }),
  // «Видео партии» своей последней партии: тема доски телефона (незнакомая — клубная), остальное знает сервер
  z.object({ t: z.literal('replay'), board: z.string().regex(/^[a-z]{2,12}$/) }),
]);
export type ClientMsg = z.infer<typeof ClientMsg>;
