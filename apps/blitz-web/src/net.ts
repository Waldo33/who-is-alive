import type { ClientMsgT, ServerMsg } from '@kto/blitz-core';

/**
 * Связь с сервером «Блиц-клуба»: один WebSocket (/ws на том же адресе — Caddy ведёт к серверу).
 * Каждое подключение начинается с hello (initData Telegram). Обрыв — переподключение с паузой 0.5…5 с;
 * `{t:'move'}` (выкладка новой версии) — переподключиться сразу: сервер уже другой.
 */
export function wsUrl(): string {
  // локальная разработка: сайт на :3140, сервер на :8290
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') return `ws://${location.hostname}:8290/ws`;
  return `wss://${location.host}/ws`;
}

/** Адрес HTTP сервера (картинка результата): локально — :8290, на сайте — тот же адрес. */
export function apiUrl(path: string): string {
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') return `http://${location.hostname}:8290${path}`;
  return path;
}

export class Net {
  private ws: WebSocket | null = null;
  private wait = 500;
  private queue: ClientMsgT[] = [];
  private closed = false;
  online = false;
  /** Подключились (после hello). */
  onOpen: () => void = () => undefined;
  onMsg: (m: ServerMsg) => void = () => undefined;
  onState: (online: boolean) => void = () => undefined;

  constructor(
    private url: string,
    private hello: () => ClientMsgT,
  ) {}

  /** initData для HTTP-запросов (тот же вход, что hello). */
  init(): string {
    const h = this.hello();
    return h.t === 'hello' ? h.init : '';
  }

  connect(): void {
    if (this.closed) return;
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.wait = 500;
      ws.send(JSON.stringify(this.hello()));
      this.online = true;
      this.onState(true);
      this.onOpen();
      for (const m of this.queue.splice(0)) ws.send(JSON.stringify(m));
    };
    ws.onmessage = (e) => {
      let m: ServerMsg;
      try {
        m = JSON.parse(String(e.data)) as ServerMsg;
      } catch {
        return;
      }
      if (m.t === 'move') {
        ws.close();
        return;
      }
      this.onMsg(m);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this.online = false;
      this.onState(false);
      // вход отклонён — не долбить сервер
      if (e.code === 4001) return;
      setTimeout(() => this.connect(), this.wait);
      this.wait = Math.min(5000, this.wait * 2);
    };
    ws.onerror = () => undefined;
  }

  send(m: ClientMsgT): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
    else if (m.t !== 'ping' && m.t !== 'move') this.queue.push(m);
  }

  close(): void {
    this.closed = true;
    this.ws?.close();
  }
}
