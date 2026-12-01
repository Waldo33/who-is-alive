'use client';

import { useEffect, useState } from 'react';
import { fmt, tp } from '@kto/game-core';
import type { Dict, Lang } from '@kto/game-core';
import { track } from '@/lib/analytics';
import { fetchShift } from '@/lib/shift';
import type { ShiftInfo } from '@/lib/shift';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Текст задания плана дня. */
export function shiftTaskText(t: Dict, id: string, goal: number): string {
  return fmt(t.shift.tasks[id] ?? id, { n: goal });
}

/** Строка для главной: серия и план дня (или «смена под угрозой»). Нет учёта — пусто. */
export function shiftHomeLine(t: Dict, lang: Lang, s: ShiftInfo | null): string {
  if (!s) return '';
  const done = s.plan.filter((x) => x.done).length;
  const all = s.plan.length;
  const days = tp(lang, t.shift.days, s.streak);
  if (s.risk) return fmt(t.shift.homeRisk, { days });
  if (s.playedToday && s.streak > 1) return fmt(t.shift.home, { days, done, all });
  if (s.playedToday) return fmt(t.shift.homeToday, { done, all });
  if (s.alive && s.streak > 0) return fmt(t.shift.home, { days, done, all });
  return fmt(t.shift.homeStart, { done, all });
}

/** Строки итога матча: что случилось со сменой, план дня, ближайшая цель. */
export function shiftResultLines(t: Dict, lang: Lang, s: ShiftInfo): string[] {
  const g = s.gain;
  const days = tp(lang, t.shift.days, s.streak);
  const out: string[] = [];
  if (g?.newDay) {
    if (g.saved) out.push(fmt(t.shift.saved, { days }));
    else if (g.milestone) out.push(fmt(t.shift.milestone, { days }));
    else if (s.streak <= 1) out.push(g.lost ? t.shift.lost : t.shift.first);
    else out.push(fmt(t.shift.counted, { days }));
    if (g.dubler) out.push(t.shift.dubler);
  }
  const done = s.plan.filter((x) => x.done).length;
  out.push(g?.planDone ? t.shift.planDone : fmt(t.shift.plan, { done, all: s.plan.length }));
  // награда за план: дублёр в запас, за самый первый — стикер
  if (g?.planDubler) out.push(t.shift.planDubler);
  if (g?.firstPlan) out.push(t.shift.planSticker);
  const n = s.next;
  if (n?.kind === 'task') out.push(fmt(t.shift.next, { task: `${shiftTaskText(t, n.id, n.goal)}${n.goal > 1 ? ` (${n.have}/${n.goal})` : ''}` }));
  else if (n?.kind === 'streak' && g?.newDay) out.push(fmt(t.shift.nextStreak, { days: tp(lang, t.shift.days, n.days), left: tp(lang, t.shift.days, n.left) }));
  return out;
}

/**
 * Плашка «Смена» поверх экрана конца матча: что засчитано и ближайшая цель (казуальность, 02.12.2026).
 * Сервер записывает учёт на разоблачении последнего дубля — к экрану итогов он обычно готов; нет — ещё раз.
 * Касание или 7 секунд (после первого матча — 10) — плашка уходит.
 */
export function ShiftStrip({ t, lang, newbie = false }: { t: Dict; lang: Lang; newbie?: boolean }) {
  const [info, setInfo] = useState<ShiftInfo | null>(null);
  const [hide, setHide] = useState(false);
  useEffect(() => {
    let off = false;
    void (async () => {
      for (let i = 0; i < 2 && !off; i++) {
        const s = await fetchShift();
        if (off) return;
        if (s?.gain) {
          setInfo(s);
          const g = s.gain;
          if (g.newDay) track('shift_day', { streak: s.streak, ...(g.saved ? { saved: g.saved } : {}), ...(g.lost ? { lost: g.lost } : {}), ...(g.milestone ? { milestone: g.milestone } : {}) });
          for (const id of g.tasks) track('day_task', { task: id });
          if (g.planDone) track('day_plan_done', { streak: s.streak, ...(g.planDubler ? { dubler: true } : {}), ...(g.firstPlan ? { first: true } : {}) });
          return;
        }
        await sleep(2500);
      }
    })();
    return () => {
      off = true;
    };
  }, []);
  useEffect(() => {
    if (!info) return;
    const id = setTimeout(() => setHide(true), newbie ? 10_000 : 7000);
    return () => clearTimeout(id);
  }, [info]);
  if (!info || hide) return null;
  // после мягкого первого матча — анонс: следующий матч богаче (отзыв игроков: «плоско и однообразно»)
  const lines = [...shiftResultLines(t, lang, info), ...(newbie ? [t.shift.teaser] : [])];
  return (
    <button className="shift-strip" onClick={() => setHide(true)} aria-label={lines.join('. ')}>
      <b>{lines[0]}</b>
      {lines.slice(1).map((l) => (
        <span key={l}>{l}</span>
      ))}
    </button>
  );
}
