import { dayOf, earnStickers, markDay, planEvent, planFor, planMatch, rankOf, taskGoal } from '@kto/blitz-core';
import type { BoardRow, MatchSummary, MyResult, PlanResult, Profile } from '@kto/blitz-core';
import { badgesOf, pmApply, pmView, rankProgress, streakNow } from '@kto/blitz-core';
import type { PlayerRec, Store } from './store';

/**
 * Итог для игрока — считает только сервер: рейтинг, серия, задания дня, стикеры, счёт с друзьями.
 * Телефон присылает лишь ходы; всё, что тут, выводится из матча на сервере.
 */

function planView(rec: PlayerRec, day: number) {
  const prog = rec.plan?.day === day ? rec.plan.prog : {};
  return planFor(day).map((id) => ({ id, n: prog[id] ?? 0, goal: taskGoal(id) }));
}

/** Матч доигран: обновить запись игрока, вернуть его итог. `rivals` — другие люди за столом. */
export function applyMatch(rec: PlayerRec, m: MatchSummary, now: number, rivals: { id: string; nick: string; won: boolean }[], start?: { puzzleRating: number; games: number }): MyResult {
  const day = dayOf(now);
  const rating0 = rec.rating;
  const rank0 = rankOf(rating0);
  const firstMatch = rec.matches === 0;
  // Две партии могли стартовать с одним рейтингом на разных цветах. Каждая
  // добавляет свой результат к текущему профилю, сохраняя пределы шкалы.
  const clamp = (n: number) => Math.min(3200, Math.max(100, n));
  rec.rating = clamp(rating0 + (m.rating - m.rating0));
  const puzzle = rec.puzzleRating ?? rating0;
  rec.puzzleRating = m.puzzleRating === undefined ? puzzle
    : start ? clamp(puzzle + (m.puzzleRating - start.puzzleRating)) : m.puzzleRating;
  rec.games = start ? rec.games + Math.max(0, m.roundsPlayed - start.games) : Math.max(rec.games, m.roundsPlayed);
  if (m.newbie || m.guided) {
    // Без самостоятельных решений повторяем ступень. Три победы подряд без подсказок — выпуск.
    const solved = m.independent ?? 0;
    rec.training = !solved ? (m.newbie ? 0 : 1) : m.guided || (m.bestStreak >= 3 && solved === m.wins) ? 2 : 1;
  }
  if (rec.fun && m.independent && !rec.fun.solo) rec.fun.solo = now;
  rec.matches++;
  if (rec.fun && !rec.fun.done) rec.fun.done = now;
  if (m.won) rec.wins++;
  if (m.fastest > 0 && m.fastest <= 3000) rec.bolts++;
  if (m.fastest > 0 && (!rec.fastest || m.fastest < rec.fastest)) rec.fastest = m.fastest;
  const sr = markDay(rec.streak, day);
  rec.streak = sr.s;
  const pr = planMatch(rec.plan, day, m);
  rec.plan = pr.plan;
  const firstPlan = pr.complete && !rec.planEver;
  if (pr.complete) rec.planEver = true;
  // «Новогодний розыгрыш»: партия — дело дня (серия), план выполнен — билеты
  const pm = pmApply(rec.pm, { act: true, plan: pr.complete }, now);
  rec.pm = pm.s;
  const pmGain = pm.gains.reduce((a, g) => a + g.n, 0);
  for (const r of rivals) {
    const x = (rec.rivals[r.id] ??= { nick: r.nick, me: 0, them: 0, at: now });
    x.nick = r.nick;
    x.at = now;
    if (m.won) x.me++;
    else if (r.won) x.them++;
  }
  // держим 10 последних соперников
  const ids = Object.keys(rec.rivals).sort((a, b) => rec.rivals[b].at - rec.rivals[a].at);
  for (const id of ids.slice(10)) delete rec.rivals[id];
  const stickers = earnStickers(new Set(rec.stickers), m, { firstMatch, rankUp: rankOf(rec.rating) > rank0, streakMark: sr.mark, firstPlan });
  rec.stickers.push(...stickers);
  return {
    won: m.won,
    rating0,
    rating: rec.rating,
    rank0,
    rank: rankOf(rec.rating),
    streak: rec.streak.days,
    streakSaved: sr.saved,
    streakMark: sr.mark,
    plan: planView(rec, day),
    planComplete: pr.complete,
    stickers,
    ...(pmGain ? { pmGain } : {}),
  };
}

/**
 * Событие вне матча (Задачник, принятый вызов): серия и задания дня; новые стикеры; билеты розыгрыша
 * (`pmGain`: Задачник, план, серия — дело дня: Задачник или вызов).
 */
export function applyEvent(rec: PlayerRec, id: string, now: number): { pr: PlanResult; stickers: string[]; pmGain: number } {
  const day = dayOf(now);
  const sr = id === 'daily' ? markDay(rec.streak, day) : null;
  if (sr) rec.streak = sr.s;
  const pr = planEvent(rec.plan, day, id);
  rec.plan = pr.plan;
  const firstPlan = pr.complete && !rec.planEver;
  if (pr.complete) rec.planEver = true;
  const stickers = earnStickers(new Set(rec.stickers), null, { firstMatch: false, rankUp: false, streakMark: sr?.mark ?? 0, firstPlan });
  rec.stickers.push(...stickers);
  const pm = pmApply(rec.pm, { act: id === 'daily' || id === 'challenge', daily: id === 'daily', plan: pr.complete }, now);
  rec.pm = pm.s;
  return { pr, stickers, pmGain: pm.gains.reduce((a, g) => a + g.n, 0) };
}

export function profileOf(rec: PlayerRec, store: Store, now: number): Profile {
  const day = dayOf(now);
  const daily = rec.daily?.day === day ? { ms: rec.daily.ms, wrongs: rec.daily.wrongs, ...store.dailyPlace(day, rec.id) } : null;
  const dayBest = daily?.place === 1;
  return {
    nick: rec.nick,
    rating: Math.round(rec.rating),
    rank: rankOf(rec.rating),
    rankP: rankProgress(rec.rating),
    matches: rec.matches,
    warmed: rec.warmed,
    wins: rec.wins,
    streak: streakNow(rec.streak, day),
    spare: rec.streak.spare,
    plan: planView(rec, day),
    planDone: rec.plan?.day === day && rec.plan.done,
    daily,
    newbie: rec.matches === 0,
    stickers: [...new Set(rec.stickers)].filter(id => id !== 'lure'),
    badges: badgesOf({ rating: rec.rating, bolts: rec.bolts, dayBest, bestStreak: rec.streak.best }),
    rivals: Object.values(rec.rivals)
      .sort((a, b) => b.at - a.at)
      .slice(0, 5)
      .map((r) => ({ nick: r.nick, me: r.me, them: r.them })),
    bolts: rec.bolts,
    fastest: rec.fastest,
    pm: pmView(rec.pm, now),
  };
}

/** Строк в таблице Задачника дня (своя строка — сверх, если ниже). */
export const BOARD_TOP = 10;

/**
 * Таблица Задачника дня для игрока: весь клуб — лучшие BOARD_TOP и своя строка, друзья — соперники по
 * партиям и вызовам (rivals, до 10), прошедшие задачник сегодня, вместе с тобой; место — в своей таблице.
 * Наружу — только ник и время, без id.
 */
export function dailyBoard(rec: PlayerRec, store: Store, now: number): { of: number; top: BoardRow[]; friends: BoardRow[]; todo: string[] } {
  const rows = store.dailyRows(dayOf(now));
  const row = (r: (typeof rows)[number], place: number): BoardRow => (r.id === rec.id ? { place, nick: rec.nick, ms: r.ms, me: true } : { place, nick: r.nick, ms: r.ms });
  const top = rows.slice(0, BOARD_TOP).map((r, i) => row(r, i + 1));
  const mine = rows.findIndex((r) => r.id === rec.id);
  if (mine >= BOARD_TOP) top.push(row(rows[mine], mine + 1));
  const friends = rows.filter((r) => r.id === rec.id || rec.rivals[r.id]).map((r, i) => row(r, i + 1));
  // друзья, которые сегодня ещё не решали, — тоже в списке (без времени), свежие сверху
  const solved = new Set(rows.map((r) => r.id));
  const todo = Object.entries(rec.rivals)
    .filter(([id]) => !solved.has(id))
    .sort((a, b) => b[1].at - a[1].at)
    .map(([, x]) => x.nick);
  return { of: rows.length, top, friends, todo };
}
