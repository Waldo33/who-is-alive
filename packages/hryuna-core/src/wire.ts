import type { Cmd, GameSettings, PlayerSpec } from './types';
import type { HFrame } from './view';

/**
 * Сообщения сетевой игры «Хрюны» (WebSocket /ws): общие для сервера (apps/hryuna-server, там же проверка
 * формы zod) и телефона (apps/hryuna-web › net.ts). Менять только расширением: открытые вкладки живут на
 * прошлой версии.
 */
export interface LobbySeat {
  nick: string;
  clan: number;
  bot: boolean;
  online: boolean;
}

/** Строка итогов: игрок матча (по номеру в матче). */
export interface ResultRow {
  nick: string;
  clan: number;
  bot: boolean;
  alive: boolean;
  killed: number;
  lost: number;
  built: number;
  harv: number;
}

/** Сервер → телефон. */
export type ServerMsg =
  | { t: 'lobby'; code: string; you: number; host: number; seats: LobbySeat[] }
  /** Ключ своего места: вернуться после обрыва. */
  | { t: 'seat'; code: string; seat: string; inst?: string }
  /** Матч начался (или вернулись в идущий): из зерна телефон сам строит карту. */
  | { t: 'start'; seed: number; players: PlayerSpec[]; settings: GameSettings; slot: number }
  | ({ t: 'f' } & HFrame)
  /** Итоги матча — всем в комнате (публичное: кто как сыграл). */
  | { t: 'result'; winner: number; rows: ResultRow[] }
  /** Сервер выкладывается заново: переподключиться к /ws с тем же ключом места (комната уже там). */
  | { t: 'move' }
  | { t: 'pong'; n: number }
  | { t: 'error'; error: string };

/** Телефон → сервер. */
export type ClientMsgT =
  /** tag — метка карточки «Собрать комнату» из Telegram: все, кто нажал её, попадают в одну комнату. */
  | { t: 'join'; code?: string; nick: string; clan: number; seat?: string; tag?: string }
  | { t: 'me'; nick: string; clan: number }
  | { t: 'start'; coop?: boolean }
  | { t: 'cmd'; c: Cmd }
  | { t: 'ping'; n: number };
