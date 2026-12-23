import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * Жеребьёвка «Новогодней премьеры» (24.12): честно и проверяемо.
 *
 * С 08.12.2026 (решение владельца) Premium разыгрывается только за Блиц-клуб: участники и их билеты — с сервера
 * Блица на этой же машине (`blitzEntrants`, blitz-core › premiere.ts), контрамарки Массовки в розыгрыш не идут.
 *
 * 1. Заморозка (23.12 после конца сезона, кнопка premiere-draw › freeze): список участников — у кого ≥ 5
 *    билетов Блиц-клуба и подписка на канал — строками `<id> <контрамарки>` по возрастанию id. В канал публикуем
 *    SHA-256 этого текста и номер будущего раунда drand (публичный маяк случайности, https://drand.love).
 * 2. Розыгрыш (24.12 после того раунда, кнопка › draw): случайность раунда → победители. Подменить список
 *    после публикации хеша нельзя, угадать случайность заранее — тоже.
 * 3. Проверка: любой с тем же списком и раундом получает тех же победителей (`drawWinners`, без сети).
 *
 * Шанс пропорционален контрамаркам; один человек выигрывает не больше одного приза.
 */

export interface Entrant {
  tg: number;
  tickets: number;
}

/**
 * Участники с сервера Блиц-клуба (та же машина, вход `/internal/premiere` — только изнутри): сначала активный
 * цвет (`/etc/blitz/active`), потом сосед — у синего и зелёного учёт общий. Билетов не меньше `min`.
 */
export async function blitzEntrants(
  min: number,
  o: { fetch?: typeof fetch; active?: string; ports?: [number, number] } = {},
): Promise<Entrant[]> {
  const f = o.fetch ?? fetch;
  for (const port of blitzPorts(o)) {
    try {
      const r = await f(`http://127.0.0.1:${port}/internal/premiere`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15_000) });
      if (!r.ok) continue;
      const j = (await r.json()) as { list?: unknown };
      if (!Array.isArray(j.list)) continue;
      return j.list
        .filter((e): e is Entrant => {
          const x = e as Partial<Entrant>;
          return Number.isSafeInteger(x.tg) && (x.tg as number) > 0 && Number.isSafeInteger(x.tickets) && (x.tickets as number) >= min;
        })
        .map((e) => ({ tg: e.tg, tickets: e.tickets }));
    } catch {
      /* этот цвет не ответил — следующий */
    }
  }
  throw new Error('blitz_unreachable');
}

export function blitzPorts(o: { active?: string; ports?: [number, number] } = {}): [number, number] {
  const [blue, green] = o.ports ?? [8291, 8292];
  let color = '';
  try {
    color = readFileSync(o.active ?? '/etc/blitz/active', 'utf8').trim();
  } catch {
    /* нет файла — пробуем оба */
  }
  return color === 'green' ? [green, blue] : [blue, green];
}

/** Призы по порядку вытягивания (решение владельца 09.12.2026): первый — 12 месяцев, затем два по 6 (5500 ⭐: 2500 + 2×1500). */
export const PRIZES: readonly { months: 3 | 6 | 12; stars: number }[] = [
  { months: 12, stars: 2500 },
  { months: 6, stars: 1500 },
  { months: 6, stars: 1500 },
];

/** Канонический текст списка: его хеш публикуется заранее. */
export function entrantsText(list: readonly Entrant[]): string {
  return [...list]
    .sort((a, b) => a.tg - b.tg)
    .map((e) => `${e.tg} ${e.tickets}`)
    .join('\n');
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Главная цепочка drand (League of Entropy): раунд каждые 30 с от генезиса. */
export const DRAND = {
  url: 'https://api.drand.sh/public/',
  genesis: 1595431050,
  period: 30,
} as const;

/** Первый раунд drand, выпущенный не раньше `ms`. */
export function drandRound(ms: number): number {
  return Math.max(1, Math.ceil((ms / 1000 - DRAND.genesis) / DRAND.period) + 1);
}

/** Время выхода раунда (мс). */
export const drandTime = (round: number) => (DRAND.genesis + (round - 1) * DRAND.period) * 1000;

/**
 * Победители: k-й приз — число u = первые 13 hex-цифр SHA-256(`<randomness>:<k>`) / 16^13 из [0, 1);
 * шагаем по оставшимся участникам (по возрастанию id), пока сумма контрамарок не превысит u × всего.
 * Вытянутый выбывает. Участников меньше призов — призов меньше.
 */
export function drawWinners(list: readonly Entrant[], randomness: string, n = PRIZES.length): number[] {
  if (!/^[0-9a-f]{64}$/.test(randomness)) throw new Error('bad_randomness');
  const left = [...list].filter((e) => e.tickets > 0).sort((a, b) => a.tg - b.tg);
  const out: number[] = [];
  for (let k = 0; k < n && left.length; k++) {
    const u = parseInt(sha256(`${randomness}:${k}`).slice(0, 13), 16) / 16 ** 13;
    const total = left.reduce((a, e) => a + e.tickets, 0);
    let x = u * total;
    let i = 0;
    while (i < left.length - 1 && x >= left[i].tickets) x -= left[i++].tickets;
    out.push(left[i].tg);
    left.splice(i, 1);
  }
  return out;
}

/** Состояние розыгрыша в базе (одна запись на сезон). */
export interface DrawRecord {
  /** Фиксируется до ручного вручения или с первым резервом бота. Старые выдачи — Массовка. */
  sender?: 'blitz' | 'massovka' | 'manual';
  frozenAt: number;
  list: Entrant[];
  digest: string;
  round: number;
  randomness?: string;
  winners?: number[];
  /** ID → время подтверждения Telegram или личной отметки организатора при ручном вручении. */
  gifted?: Record<string, number>;
  pending?: Record<string, { at: number; slot: number; stars: number }>;
}

export function drawSender(r: DrawRecord) {
  return r.sender ?? (Object.keys(r.gifted ?? {}).length || Object.keys(r.pending ?? {}).length ? 'massovka' : undefined);
}

/** Подтверждение действует ровно для показанных победителей и оставшихся призов. */
export function drawVersion(r: DrawRecord): string {
  return sha256(JSON.stringify([r.digest, r.round, r.winners, r.sender, r.pending, r.gifted]));
}
