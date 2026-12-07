import { GAME_API } from './env';
import { storedToken } from './game-server';
import type { ShiftGain } from '@kto/game-core';

/**
 * «Смена» и «План на день» (game-core/shift.ts): учёт считает игровой сервер по итогам матча, телефон
 * только спрашивает свой (`GET /v1/shift` с токеном игрока). Токена ещё нет (ни одного входа) — учёта тоже нет.
 */
export interface ShiftInfo {
  day: string;
  streak: number;
  best: number;
  alive: boolean;
  playedToday: boolean;
  risk: boolean;
  dublers: number;
  plan: { id: string; goal: number; have: number; done: boolean }[];
  next: { kind: 'task'; id: string; have: number; goal: number } | { kind: 'streak'; days: number; left: number } | null;
  gain?: ShiftGain;
  /** Уже доигрывал матч — в этом браузере или под тем же Telegram в другом (старый сервер поля не шлёт). */
  played?: boolean;
}

export async function fetchShift(): Promise<ShiftInfo | null> {
  const t = storedToken();
  if (!t) return null;
  try {
    const r = await fetch(`${GAME_API}/v1/shift`, { headers: { authorization: `Bearer ${t}` }, cache: 'no-store' });
    return r.ok ? ((await r.json()) as ShiftInfo) : null;
  } catch {
    return null;
  }
}
