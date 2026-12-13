import type { RoundKind } from './match';
import type { Brief, Puzzle, PuzzleView } from './puzzle';
import type { Theme } from './bank';
import type { PmView } from './premiere';

/**
 * Сообщения «Блиц-клуба» поверх WebSocket (/ws): общие для сервера (apps/blitz-server, там же проверка
 * формы zod) и телефона (apps/blitz-web › net.ts). Менять только расширением: открытые вкладки живут на
 * прошлой версии (как у Массовки и Хрюны).
 */

export interface Profile {
  nick: string;
  rating: number;
  rank: number;
  /** 0..1 до следующего разряда. */
  rankP: number;
  matches: number;
  warmed?: boolean;
  wins: number;
  streak: number;
  spare: number;
  /** План дня: задания и прогресс. */
  plan: { id: string; n: number; goal: number }[];
  planDone: boolean;
  /** Задачник дня пройден: время (мс) и ошибки; null — ещё нет. */
  daily: { ms: number; wrongs: number; place: number; of: number } | null;
  /** Новичок: ещё нет доигранного матча. */
  newbie: boolean;
  stickers: string[];
  badges: string[];
  /** Счёт встреч с друзьями (последние соперники). */
  rivals: { nick: string; me: number; them: number }[];
  bolts: number;
  fastest: number;
  /** «Новогодний розыгрыш» (premiere.ts): билеты и сезон; нет — старый сервер. */
  pm?: PmView;
}

export interface SeatView {
  nick: string;
  ai: boolean;
  online: boolean;
  rank: number;
}

export interface RoomSettings {
  target: 5 | 7 | 10;
  handicap: boolean;
  /** Тема задач (bank.ts › THEMES); старый клиент не знает — значит «вперемешку». */
  theme?: Theme;
}

export interface MatchPlayerView {
  nick: string;
  ai: boolean;
  rank: number;
  /** Фора, мс (часы над аватаром видят все). */
  delay: number;
}

export interface ResultRow {
  nick: string;
  ai: boolean;
  score: number;
  wins: number;
  fastest: number;
}

/** Итог матча — каждому свой (рейтинг, задания, стикеры). */
export interface MyResult {
  won: boolean;
  rating0: number;
  rating: number;
  rank0: number;
  rank: number;
  streak: number;
  streakSaved: boolean;
  streakMark: number;
  plan: { id: string; n: number; goal: number }[];
  planComplete: boolean;
  stickers: string[];
  /** Задача матча: самая быстрая победа (для карточки вызова). */
  best?: { id: string; ms: number };
  /** Билетов розыгрыша за эту партию (серия, план дня). */
  pmGain?: number;
}

/** Строка таблицы Задачника дня: место (в своей таблице), ник, время; me — это ты. */
export interface BoardRow {
  place: number;
  nick: string;
  ms: number;
  me?: boolean;
}

/** Сервер → телефон. */
export type ServerMsg =
  /** Профиль; bot — имя Telegram-бота (ссылки t.me/<бот>), emoji — статус → custom_emoji_id (setEmojiStatus), pack — имя стикерпака игрока. */
  | { t: 'me'; p: Profile; bot?: string; emoji?: Record<string, string>; pack?: string; packRefresh?: boolean }
  | { t: 'lobby'; code: string; you: number; host: number; seats: SeatView[]; settings: RoomSettings }
  /** in — мс до первого раунда, pauseMs — пауза между раундами (для отсчёта; у старого сервера нет). */
  | { t: 'start'; slot: number; players: MatchPlayerView[]; target: number; roundMs: number; newbie: boolean; in?: number; pauseMs?: number }
  | { t: 'practice'; puzzle: Puzzle }
  | { t: 'prepare'; brief: Brief; ms: number }
  | { t: 'round'; brief?: Brief; theme?: Theme; n: number; kind: RoundKind; in: number; who: number[] }
  | { t: 'show'; n: number; idx: number; view: PuzzleView; left: number }
  | { t: 'reply'; reply: string; fen: string }
  | { t: 'wrong'; slot: number; ms: number; out: boolean }
  /** Удар по льду засчитан: заморозка ещё ms (0 — лёд разбит). */
  | { t: 'thaw'; ms: number }
  | { t: 'hint'; sq: string }
  | { t: 'won'; review?: Puzzle; n: number; slot: number; ms: number; points: number; bonus: string[]; solution: string[]; scores: number[] }
  | { t: 'timeout'; review?: Puzzle; n: number; solution: string[] }
  | { t: 'end'; winner: number; rows: ResultRow[]; mine: MyResult | null }
  | { t: 'react'; slot: number; r: number }
  /** Задачник дня / вызов: задача i из 5. */
  | { t: 'run'; kind: 'daily' | 'challenge'; i: number; of: number; view: PuzzleView; ms: number; ghost?: number[] }
  /** code — свой новый вызов; vs и vsCode — ответ на чужой (код — чтобы поделиться ответом). */
  | { t: 'runDone'; kind: 'daily' | 'challenge'; ms: number; wrongs: number; place: number; of: number; code?: string; vs?: { nick: string; ms: number }; vsCode?: string; pmGain?: number }
  /** Таблица Задачника дня: весь клуб (лучшие и ты) и друзья (соперники по партиям и вызовам). */
  /** todo — друзья, ещё не прошедшие задачник сегодня (имена, у старого сервера нет). */
  | { t: 'board'; of: number; top: BoardRow[]; friends: BoardRow[]; todo?: string[] }
  | { t: 'move'; url?: string }
  | { t: 'pong'; n: number }
  | { t: 'error'; error: string }
  /**
   * «Видео партии» (просьба — ClientMsg `replay`): none — ролика не будет (нет взятых раундов, монтажная выключена),
   * making — монтируется, ready — готов (`/replay/<id>.mp4`, обложка — `.jpg`), failed — не вышел.
   */
  | { t: 'replay'; state: 'none' | 'making' | 'ready' | 'failed'; id?: string }
  /** Готовое сообщение для shareMessage; null — делиться старым путём. */
  | { t: 'prepared'; q: string; id: string | null };

/** Телефон → сервер. */
export type ClientMsgT =
  /** src — метка источника для воронки (кнопка бота `?start=s_<метка>`, сайт `?src=`), funnel.ts сервера. */
  | { t: 'hello'; coach?: boolean; init: string; lang?: string; src?: string }
  | { t: 'practice'; lesson?: boolean }
  | { t: 'learned'; stage: 'warm' | 'solo' }
  | { t: 'resume'; n: number }
  | { t: 'play'; theme?: Theme }
  | { t: 'create'; table?: string }
  | { t: 'join'; code: string }
  | { t: 'set'; settings: Partial<RoomSettings> }
  | { t: 'start'; ai?: boolean }
  | { t: 'move'; uci: string }
  /** Тап по замороженной доске — удар по льду. */
  | { t: 'chip' }
  | { t: 'react'; r: number }
  | { t: 'again' }
  | { t: 'leave' }
  | { t: 'stickers' }
  | { t: 'daily' }
  /** Таблица Задачника дня (после своего забега). */
  | { t: 'board' }
  | { t: 'challenge'; code?: string }
  | { t: 'ping'; n: number }
  /** Сменить ник; пустой — вернуть имя из Telegram. */
  | { t: 'nick'; nick: string }
  /** Подготовить карточку для WebApp.shareMessage: «r_КОД» — свой стол, «c_КОД» — свой вызов, «v_id» — своё видео партии. */
  | { t: 'share'; q: string }
  /** «Видео партии» своей последней партии; board — тема доски телефона (boards.ts). */
  | { t: 'replay'; board: string };

/** Реакции между раундами (без свободного чата — модерация не нужна). */
export const REACTIONS = 6;
