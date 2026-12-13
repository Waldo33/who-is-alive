import { dayOf } from '@kto/blitz-core';
import type { PlayerRec } from './store';

/**
 * Воронка новичка «Блиц-клуба» (с 07.12.2026): откуда пришёл и докуда дошёл.
 * Открыл игру (первый вход) → начал первую партию → доиграл её → вернулся назавтра (D1) / через неделю (D7).
 *
 * Источник — метка в ссылке: `t.me/<бот>?startapp=s_shorts` (подписан Telegram в initData), кнопка бота после
 * `/start s_shorts` (`?start=s_shorts` в адресе игры → hello.src), сайт `blitz.benobody.app/?src=shorts`
 * (кнопка «Открыть в Telegram» несёт метку дальше). Стол друга (r_КОД) — invite, вызов (c_КОД) — challenge.
 * Метка — только из списка ниже: в метриках у неё своя строка, и перебором меток их не размножить.
 * Наружу (/metrics) — только числа по источникам, без id и имён.
 */
export const SOURCES = ['shorts', 'youtube', 'tiktok', 'threads', 'reels', 'insta', 'vk', 'tg', 'massovka', 'replay', 'site', 'bot', 'invite', 'challenge', 'direct', 'other'] as const;
export type Source = (typeof SOURCES)[number];

const KNOWN = new Set<string>(SOURCES);
/** Короткие метки — то же самое (ролики уже выходят с ними). */
const ALIAS: Record<string, Source> = { yt: 'shorts', tt: 'tiktok', ig: 'insta', th: 'threads', mv: 'massovka' };

export interface Funnel {
  src: string;
  /** Начал первую партию (мс). */
  start?: number;
  warm?: number;
  solo?: number;
  second?: number;
  /** Доиграл первую партию (мс). */
  done?: number;
  /** В какие дни после первого входа заходил: 1…7 (D1 — назавтра, D7 — через неделю). */
  back?: number[];
}

/** Метка → источник из списка; чужое — other. */
export function knownSource(tag: string | undefined | null): Source | undefined {
  if (!tag) return undefined;
  const t = tag.toLowerCase();
  if (ALIAS[t]) return ALIAS[t];
  return KNOWN.has(t) ? (t as Source) : /^[a-z0-9]{1,16}$/.test(t) ? 'other' : undefined;
}

/**
 * Источник нового игрока. `start` — параметр запуска из initData (подписан Telegram), `hint` — метка из hello
 * (кнопка бота или сайт; не подписана, но это только подпись строки в статистике).
 */
export function sourceOf(start: string | undefined, hint: string | undefined): Source {
  if (start) {
    const s = /^s_([a-z0-9]{1,16})$/i.exec(start)?.[1];
    if (s) return knownSource(s) ?? 'other';
    if (start.startsWith('r_') || start.startsWith('i_')) return 'invite';
    if (start.startsWith('c_')) return 'challenge';
  }
  return knownSource(hint) ?? 'direct';
}

/** Вход старого игрока: отметить день возврата (1…7 после первого входа). */
export function markBack(rec: PlayerRec, now: number): boolean {
  const f = rec.fun;
  if (!f) return false;
  const d = dayOf(now) - dayOf(rec.created);
  if (d < 1 || d > 7) return false;
  const back = (f.back ??= []);
  if (back.includes(d)) return false;
  back.push(d);
  return true;
}

export const FUNNEL_STAGES = ['opened', 'warm', 'solo', 'started', 'finished', 'second', 'solo_second', 'd1_ready', 'd1', 'd7_ready', 'd7'] as const;
const WINDOWS: [string, number][] = [
  ['1d', 1],
  ['7d', 7],
  ['30d', 30],
];

/**
 * Строки /metrics: blitz_funnel_players{src, stage, window} — игроки, впервые открывшие игру за последние
 * 1/7/30 суток, по этапам. `d1_ready` — кто пришёл не сегодня (у них назавтра уже наступило), `d1` — из них
 * вернулись назавтра; так же `d7_ready`/`d7`. Только источники, у которых есть хоть один игрок.
 */
export function funnelMetrics(players: Iterable<PlayerRec>, now: number): string[] {
  const today = dayOf(now);
  const rows = new Map<string, number>();
  for (const p of players) {
    const f = p.fun;
    if (!f) continue;
    const src = knownSource(f.src) ?? 'other';
    const age = now - p.created;
    const d0 = dayOf(p.created);
    const stages: string[] = ['opened'];
    if (f.warm) stages.push('warm');
    if (f.solo) stages.push('solo');
    if (f.second) stages.push('second');
    if (f.second && f.solo) stages.push('solo_second');
    if (f.start) stages.push('started');
    if (f.done) stages.push('finished');
    if (today > d0) stages.push('d1_ready');
    if (f.back?.includes(1)) stages.push('d1');
    if (today >= d0 + 7) stages.push('d7_ready');
    if (f.back?.includes(7)) stages.push('d7');
    for (const [w, days] of WINDOWS) {
      if (age > days * 24 * 3600_000) continue;
      for (const s of stages) {
        const k = `${src}|${s}|${w}`;
        rows.set(k, (rows.get(k) ?? 0) + 1);
      }
    }
  }
  const srcs = new Set([...rows.keys()].map((k) => k.split('|')[0]));
  const out: string[] = [];
  for (const src of srcs)
    for (const [w] of WINDOWS) {
      if (!rows.has(`${src}|opened|${w}`)) continue;
      for (const s of FUNNEL_STAGES) out.push(`blitz_funnel_players{src="${src}",stage="${s}",window="${w}"} ${rows.get(`${src}|${s}|${w}`) ?? 0}`);
    }
  return out;
}
