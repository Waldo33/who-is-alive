import type { ClientMsgT, Cmd, HFrame, LobbySeat, ResultRow, ServerMsg } from '@kto/hryuna-core';
import type { NetMatch } from './scene';

/**
 * Связь с сервером «Хрюны» (WebSocket /ws на том же адресе, что страница; apps/hryuna-server).
 * Лобби, старт, кадры матча и приказы. Обрыв — переподключение с ключом места (хранится во вкладке):
 * сервер вернёт start и полный кадр, а поросятами, пока нас не было дольше 15 секунд, командовал бот.
 */
export interface LobbyState {
  code: string;
  you: number;
  host: number;
  seats: LobbySeat[];
}

export interface ResultView {
  winner: number;
  rows: ResultRow[];
}

export interface NetEvents {
  lobby(l: LobbyState): void;
  /** Матч начался или вернулись в него после обрыва (тогда — заново с полным кадром). */
  start(m: NetMatch): void;
  error(code: string): void;
  /** Итоги матча (и прошлого — при входе в комнату). */
  result(r: ResultView): void;
  /** Связь: false — пропала, пытаемся вернуться. */
  link(up: boolean): void;
}

/** Адрес сервера: та же площадка (Caddy ведёт /ws и /health к серверу) или ?server= для проверки. */
export function serverBase(): string {
  const q = new URLSearchParams(location.search).get('server');
  if (q && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(q)) return q;
  return location.protocol.startsWith('http') ? location.origin : '';
}

let bot: string | undefined;
/** Имя Telegram-бота с сервера (/health): им зовут друзей изнутри Telegram. */
export const botName = (): string | undefined => bot;

/** Сервер на месте? Нет — «С друзьями» серое (сайт уже выложен, а сервер — ещё нет). */
export async function serverUp(): Promise<boolean> {
  const base = serverBase();
  if (!base) return false;
  try {
    const r = await fetch(base + '/health', { cache: 'no-store' });
    const j = (await r.json()) as { ok?: boolean; rooms?: number; bot?: unknown };
    if (typeof j.bot === 'string') bot = j.bot;
    return r.ok && j.ok === true && typeof j.rooms === 'number';
  } catch {
    return false;
  }
}

const SEAT_KEY = 'hry:seat';

export class HryNet {
  private ws: WebSocket | null = null;
  private closed = false;
  private retry = 0;
  private code = '';
  private seat = '';
  private tag = '';
  /** Свой экземпляр сервера (синий/зелёный): после обрыва идущий матч — у него. */
  private inst = '';
  /** Сервер выкладывается: переподключиться сразу, к /ws. */
  private moving = false;
  private frames: HFrame[] = [];
  private nick: string;
  /** Матч на экране: кадры нужны. Нет (вылетел и смотрит лобби) — выбрасываем, иначе копятся. */
  watching = false;
  private clan: number;

  constructor(
    private readonly on: NetEvents,
    nick: string,
    clan: number,
  ) {
    this.nick = nick;
    this.clan = clan;
    try {
      const s = JSON.parse(sessionStorage.getItem(SEAT_KEY) ?? 'null') as { code: string; seat: string; inst?: string } | null;
      if (s) {
        this.code = s.code;
        this.seat = s.seat;
        this.inst = /^(blue|green)$/.test(s.inst ?? '') ? s.inst! : '';
      }
    } catch {
      /* приватный режим */
    }
  }

  /** Войти в комнату (нет кода — создать; tag — карточка «Собрать комнату» из Telegram: её общая комната). */
  join(code?: string, tag?: string): void {
    if (code !== this.code || !code) {
      this.seat = '';
      this.inst = '';
    }
    this.code = code ?? '';
    this.tag = !code && tag && /^[A-Za-z0-9]{8,16}$/.test(tag) ? tag : '';
    this.connect();
  }

  setMe(nick: string, clan: number): void {
    this.nick = nick;
    this.clan = clan;
    this.send({ t: 'me', nick, clan });
  }

  start(coop = false): void {
    // coop — расширение протокола: старый сервер поле не знает и начнёт обычный матч
    this.send(coop ? { t: 'start', coop: true } : { t: 'start' });
  }

  leave(): void {
    this.closed = true;
    try {
      sessionStorage.removeItem(SEAT_KEY);
    } catch {
      /* приватный режим */
    }
    this.ws?.close();
    this.ws = null;
  }

  private send(m: ClientMsgT): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private connect(): void {
    this.ws?.close();
    const base = serverBase().replace(/^http/, 'ws');
    const ws = new WebSocket(base + (this.inst ? `/i/${this.inst}/ws` : '/ws'));
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.on.link(true);
      this.send({ t: 'join', code: this.code || undefined, nick: this.nick, clan: this.clan, seat: this.seat || undefined, tag: (!this.code && this.tag) || undefined });
    };
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(String(e.data)) as ServerMsg;
      } catch {
        return;
      }
      this.onMsg(m);
    };
    ws.onclose = () => {
      if (this.ws !== ws || this.closed) return;
      this.on.link(false);
      // назад с ключом места: 0,5 → 1 → 2 → … 8 секунд; переезд при выкладке — сразу
      const ms = this.moving ? 0 : Math.min(8000, 500 * 2 ** this.retry++);
      this.moving = false;
      setTimeout(() => {
        if (!this.closed && this.ws === ws) this.connect();
      }, ms);
    };
  }

  private onMsg(m: ServerMsg): void {
    switch (m.t) {
      case 'seat':
        this.code = m.code;
        this.seat = m.seat;
        this.inst = /^(blue|green)$/.test(m.inst ?? '') ? m.inst! : '';
        try {
          sessionStorage.setItem(SEAT_KEY, JSON.stringify({ code: m.code, seat: m.seat, inst: this.inst }));
        } catch {
          /* приватный режим */
        }
        return;
      case 'lobby':
        return this.on.lobby({ code: m.code, you: m.you, host: m.host, seats: m.seats });
      case 'start': {
        this.frames = [];
        this.watching = true;
        const net: NetMatch = {
          start: { seed: m.seed, players: m.players, settings: m.settings, slot: m.slot },
          take: () => this.frames.splice(0),
          send: (c: Cmd) => this.send({ t: 'cmd', c }),
        };
        return this.on.start(net);
      }
      case 'f': {
        if (!this.watching) return;
        const { t: _t, ...f } = m;
        this.frames.push(f);
        // вкладка спала, кадры не разбирались: выбрасывать нельзя (в них — кто пропал), проще начать с полного
        if (this.frames.length > 300) {
          this.frames = [];
          this.ws?.close();
        }
        return;
      }
      case 'error':
        // место по ключу не нашлось (комнату убрали) — забыть ключ
        if (m.error === 'no_room' || m.error === 'started') {
          this.seat = '';
          try {
            sessionStorage.removeItem(SEAT_KEY);
          } catch {
            /* приватный режим */
          }
        }
        return this.on.error(m.error);
      case 'move':
        this.inst = '';
        this.moving = true;
        this.ws?.close();
        return;
      case 'result':
        return this.on.result({ winner: m.winner, rows: m.rows });
      case 'pong':
        return;
    }
  }
}
