import { randomBytes } from 'node:crypto';
import { blitzPorts } from './premiere-draw';

type Prize = { tg: number; months: number; stars: number; text: string; message: string };

/**
 * Ключ Блица остаётся у Блица. На выдачу уходит только одноразовый номер.
 * Адресата и сумму Блиц забирает по нему с сервера жеребьёвки после записи pending.
 * При потере ответа не пробуем другой процесс и не переключаемся на Массовку.
 */
export class BlitzPrizes {
  private readonly claims = new Map<string, Prize>();

  constructor(private readonly request = fetch) {}

  take(id: unknown): Prize | null {
    if (typeof id !== 'string') return null;
    const prize = this.claims.get(id);
    this.claims.delete(id);
    return prize ?? null;
  }

  private async call(path: string, data: object): Promise<{ amount?: number; sent?: boolean }> {
    const [port] = blitzPorts();
    const res = await this.request(`http://127.0.0.1:${port}/internal/premiere/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
      signal: AbortSignal.timeout(path === 'balance' ? 23_000 : 48_000), redirect: 'error',
    });
    if (!res.ok) throw new Error('blitz_prize_unavailable');
    return await res.json();
  }

  async balance(): Promise<number> {
    const { amount } = await this.call('balance', {});
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount)) throw new Error('no_balance');
    return amount;
  }

  async send(prize: Prize): Promise<boolean> {
    const id = randomBytes(24).toString('hex');
    this.claims.set(id, prize);
    try {
      const result = await this.call('send', { id });
      return result.sent === true && !this.claims.has(id);
    } finally {
      this.claims.delete(id);
    }
  }
}
