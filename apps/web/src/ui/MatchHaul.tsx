'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CAREER_STEPS, fmt, planShown } from '@kto/game-core';
import type { Dict, Lang, PlanReward, PlanTask } from '@kto/game-core';
import { track } from '@/lib/analytics';
import { careerChip, planOf, planTaskText, rewardIcon, rewardKey, waitCount, waitKey, waitingKeys } from '@/lib/plan-view';
import { CareerPic, Ladder, careerShot } from '@/ui/Career';
import { haptic, openTelegram, shopClaim, shopState, shopTake } from '@/lib/telegram';
import { getAudio } from '@/game/audio';
import type { Sfx } from '@/game/audio';
import type { ShopState } from '@/lib/telegram';

/** Строка «Снято за матч»: задание, откуда и докуда сдвинулось, и его главная награда. */
interface Row {
  task: PlanTask;
  from: number;
  to: number;
  of: number;
  reward: PlanReward | null;
}

const ROWS = 4;
/** Шаг заполнения полоски и сколько шагов (каждый — лёгкая вибрация) не больше. */
const STEP_MS = 200;
const MAX_STEPS = 6;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Звук игры (выключен в шестерёнке — молчит сам). */
const sfx = (name: Sfx, step = 0) => {
  try {
    getAudio().play(name, step);
  } catch {
    /* нет звука */
  }
};
/** Удар вибрацией и следом — сигнал успеха: заметнее одного «тика». */
const thump = () => {
  haptic('heavy');
  setTimeout(() => haptic('success'), 120);
};

/** Что сдвинулось: задания, где прогресс вырос или они выполнены (награда может ждать «Забрать»). */
function haulRows(before: ShopState | null, after: ShopState): Row[] {
  const was = new Map(planOf(before, true).map((x) => [x.id, x]));
  const waiting = waitingKeys(after);
  const rows: Row[] = [];
  for (const a of planOf(after, true)) {
    if (a.id === 'free' || a.id === 'slot') continue;
    const b = before ? was.get(a.id) : undefined;
    const counter = a.n !== null && a.of !== null;
    // награда задания ждёт «Забрать» — оно сдвинулось в этом матче (у разовых заданий наград бывает несколько)
    const holds = a.rewards.some((r) => waiting.has(waitKey(r)));
    let of = counter ? a.of! : 1;
    let to = counter ? a.n! : a.done ? 1 : 0;
    let from = b ? (counter && b.n !== null ? b.n : b.done ? of : 0) : to;
    if (holds && !counter) [from, to, of] = [0, 1, 1];
    else if (holds && from >= to) from = Math.max(0, to - 1);
    if (to <= from) continue;
    const shown = planShown(a).filter((r) => r.kind !== 'slot');
    rows.push({ task: a, from, to, of, reward: shown.find((r) => waiting.has(waitKey(r))) ?? shown[0] ?? null });
  }
  // сначала выполненные, потом остальное — сколько влезает
  return rows.sort((x, y) => Number(y.to >= y.of) - Number(x.to >= x.of)).slice(0, ROWS);
}

/**
 * «Снято за матч» (после «Ещё раз», в лобби): полоски заданий заполняются с лёгкой вибрацией на каждом шаге,
 * выполненное вспыхивает; «Забрать» выдаёт ждущие награды и показывает каждую («Снято!»). onDone(true) — забрал.
 */
export function MatchHaul({ t, lang, before, color, onDone }: { t: Dict; lang: Lang; before: ShopState | null; color?: number; onDone: (took: boolean) => void }) {
  const h = t.plan.haul;
  const [after, setAfter] = useState<ShopState | null>(null);
  const [fill, setFill] = useState<Record<string, number>>({});
  const [lit, setLit] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [shots, setShots] = useState<PlanReward[] | null>(null);
  const [shot, setShot] = useState(0);
  const [icons, setIcons] = useState<Record<string, string>>({});
  /** Бесплатный стикерпак: null — не предлагали, 'busy' — бот рисует, ссылка — готов. */
  const [pack, setPack] = useState<'busy' | string | null>(null);
  const done = useRef(false);
  const finish = (took: boolean) => {
    if (done.current) return;
    done.current = true;
    onDone(took);
  };

  // состояние «после»: награды за матч сервер записывает к разоблачению последнего дубля — обычно уже есть;
  // нет ни сдвигов, ни ждущих — ещё раз через пару секунд, потом закрываемся
  useEffect(() => {
    let off = false;
    void (async () => {
      for (let i = 0; i < 2 && !off; i++) {
        const s = await shopState();
        if (off) return;
        // первый матч: ещё и бесплатный стикерпак (free.played — матч засчитан, пака нет)
        if (s && (haulRows(before, s).length || waitCount(s) || s.free?.played)) return setAfter(s);
        if (i === 0) await sleep(2500);
      }
      if (!off) finish(false);
    })();
    return () => {
      off = true;
    };
  }, []);

  const rows = useMemo(() => (after ? haulRows(before, after) : []), [before, after]);
  const waitN = waitCount(after);

  useEffect(() => {
    if (!after) return;
    const add: Record<string, string> = {};
    for (const r of [...rows.flatMap((x) => (x.reward ? [x.reward] : []))]) {
      const src = rewardIcon(r, lang);
      if (src) add[rewardKey(r)] = src;
    }
    setIcons((m) => ({ ...m, ...add }));
    track('haul_view', { rows: rows.length, waiting: waitN });
    // полоски по очереди: шаги с лёгкой вибрацией, выполненное — вспышка и вибрация успеха
    let off = false;
    void (async () => {
      setFill(Object.fromEntries(rows.map((x) => [x.task.id, x.from / x.of])));
      await sleep(500);
      for (const x of rows) {
        const steps = Math.max(1, Math.min(MAX_STEPS, x.of === 1 ? 4 : x.to - x.from));
        for (let s = 1; s <= steps && !off; s++) {
          setFill((f) => ({ ...f, [x.task.id]: (x.from + ((x.to - x.from) * s) / steps) / x.of }));
          // шаг прогресса: заметный толчок и звон звезды, с каждым шагом выше
          haptic('medium');
          sfx('starTake', s);
          await sleep(STEP_MS);
        }
        if (off) return;
        if (x.to >= x.of) {
          setLit((l) => ({ ...l, [x.task.id]: true }));
          thump();
          sfx('slotCoins');
        }
        await sleep(350);
      }
      if (!off) setReady(true);
    })();
    return () => {
      off = true;
    };
  }, [after]);

  const take = async () => {
    if (busy) return;
    setBusy(true);
    setErr('');
    haptic('heavy');
    sfx('click');
    const r = await shopTake();
    setBusy(false);
    // ступени «Карьеры» — первыми (звание, рамка, поза), стикер ступени придёт среди стикеров
    const career: PlanReward[] = (r?.took?.career ?? []).flatMap((k) =>
      (CAREER_STEPS.find((x) => x.key === k)?.rewards ?? []).flatMap((c): PlanReward[] => (c.kind === 'rank' || c.kind === 'frame' || c.kind === 'pose' ? [{ kind: 'career', step: k, r: c, have: true }] : [])),
    );
    const got: PlanReward[] = [...career, ...(r?.took?.stickers ?? []).map((id) => ({ kind: 'sticker' as const, id, have: true })), ...(r?.took?.rewards ?? []).map((id) => ({ kind: 'emoji' as const, id, have: true }))];
    track('haul_take', { ok: !!r, n: got.length });
    if (!r) return setErr(h.failed);
    if (!got.length) return finish(true);
    const add: Record<string, string> = {};
    for (const g of got) {
      const src = rewardIcon(g, lang);
      if (src) add[rewardKey(g)] = src;
    }
    setIcons((m) => ({ ...m, ...add }));
    setShots(got);
    setShot(0);
    reveal();
  };

  // бесплатный стикерпак после первого матча (решение владельца 01.12.2026: любой матч, без подписки)
  const claimPack = async () => {
    if (pack === 'busy') return;
    if (pack) return openTelegram(pack);
    setPack('busy');
    haptic('heavy');
    sfx('click');
    const r = await shopClaim();
    track('haul_pack', { ok: !!r?.pack });
    if (!r?.pack) {
      setPack(null);
      return setErr(h.failed);
    }
    setPack(r.pack);
    reveal();
  };

  // приз на экране: хлопушка «Снято!», фанфары и толчок
  const reveal = () => {
    thump();
    sfx('clap');
    setTimeout(() => sfx('fanfare'), 180);
  };

  const nextShot = () => {
    if (!shots) return;
    if (shot + 1 >= shots.length) return finish(true);
    setShot(shot + 1);
    reveal();
  };

  if (!after) return <div className="haul" aria-busy="true" />;
  const freePack = !!after.free?.played;
  const cur = shots?.[shot];
  const caption = (r: PlanReward) => (r.kind === 'sticker' ? (t.shop.stickers as Record<string, string[]>)[r.id]?.join(' ') ?? '' : '');
  const taskText = (x: PlanTask) => (x.id === 'slot' ? '' : planTaskText(t, lang, x));

  return (
    <div className="haul" role="dialog" aria-label={h.title}>
      <h1 className="haul-title">{h.title}</h1>
      <p className="plan-note">{h.sub}</p>
      <div className="haul-list">
        {rows.map((x) => {
          const k = x.reward ? rewardKey(x.reward) : '';
          const full = !!lit[x.task.id];
          return (
            <div key={x.task.id} className={`plan-row haul-row${full ? ' lit' : ''}`}>
              <span className="plan-text">
                {taskText(x.task)}
                <small>{x.of > 1 ? fmt(t.plan.page, { n: x.to, of: x.of }) : full ? `✓ ${t.plan.have}` : ''}</small>
                {/* у лесенки полоска — её текущая ступень */}
                {x.task.step ? (
                  <Ladder n={x.task.step.n} of={x.task.step.of} part={fill[x.task.id] ?? x.from / x.of} />
                ) : (
                  <span className="haul-bar">
                    <i style={{ width: `${Math.round((fill[x.task.id] ?? x.from / x.of) * 100)}%` }} />
                  </span>
                )}
              </span>
              <span className="plan-rew">
                {x.task.step
                  ? planShown(x.task)
                      .slice(0, 2)
                      .map((r) =>
                        r.kind === 'career' ? (
                          <i key={rewardKey(r)} className={`plan-chip ${r.r.kind}${full ? ' pop' : ''}`}>
                            {careerChip(t, r)}
                          </i>
                        ) : null,
                      )
                  : x.reward && icons[k] && <img src={icons[k]} alt="" className={`${x.reward.kind}${full ? ' pop' : ' locked'}`} />}
              </span>
            </div>
          );
        })}
      </div>
      <div className="haul-fill" />
      <div className="haul-dock">
        {err && <p className="plan-note hot">{err}</p>}
        {freePack && (
          <button className={`btn tg${ready && !pack ? ' pulse' : ''}`} disabled={!ready || pack === 'busy'} onClick={() => void claimPack()}>
            {pack === 'busy' ? t.shop.sending : pack ? t.shop.openPack : h.pack}
          </button>
        )}
        {waitN > 0 ? (
          <>
            <button className={`btn${ready ? ' pulse' : ''}`} disabled={!ready || busy} onClick={() => void take()}>
              {fmt(h.take, { n: waitN })}
            </button>
            <button className="btn alt" onClick={() => finish(false)}>
              {h.skip}
            </button>
          </>
        ) : (
          <button className="btn" disabled={!ready} onClick={() => finish(false)}>
            {h.skip}
          </button>
        )}
      </div>
      {cur && (
        <div className="haul-shot" role="dialog" aria-label={h.shot} key={shot}>
          <div className="haul-clap">
            <i />
            {h.shot}
          </div>
          {cur.kind === 'career' && cur.r.kind !== 'sticker' ? (
            <>
              <div className="haul-pic career">
                <CareerPic t={t} r={cur.r} color={color} />
              </div>
              <b>{careerShot(t, cur.r).title}</b>
              {cur.r.kind === 'rank' && <span className="haul-cap">{t.plan.career.ranks[cur.r.id]}</span>}
              <span className="plan-note">{careerShot(t, cur.r).hint}</span>
            </>
          ) : (
            <>
              <div className="haul-pic">{icons[rewardKey(cur)] && <img src={icons[rewardKey(cur)]} alt="" />}</div>
              <b>{cur.kind === 'sticker' ? h.sticker : h.emoji}</b>
              {caption(cur) && <span className="haul-cap">«{caption(cur)}»</span>}
              <span className="plan-note">{cur.kind === 'sticker' ? h.inPack : h.inSet}</span>
            </>
          )}
          <button className="btn" onClick={nextShot}>
            {shot + 1 < shots!.length ? fmt(h.next, { n: shots!.length - shot - 1 }) : h.done}
          </button>
        </div>
      )}
    </div>
  );
}
