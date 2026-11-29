'use client';

import { useMemo } from 'react';
import { fmt } from '@kto/game-core';
import type { CareerReward, Dict, FrameId, PoseId, RankId } from '@kto/game-core';
import { Actor } from '@/ui/Actor';
import { POSE_PROP, poseProp } from '@/game/skins/poses';

/**
 * «Карьера» (game-core/career.ts) на экранах вне игры: лесенка ступеней, плашка звания, карточка новой награды
 * на «Снято!» (звание, рамка, поза).
 */

/** Лесенка: пройденные ступени — зелёные, текущая — заполнена на part, дальше — пустые. */
export function Ladder({ n, of, part }: { n: number; of: number; part: number }) {
  return (
    <span className="lad" aria-hidden="true">
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={i < n - 1 ? 'ok' : i === n - 1 ? 'now' : ''} style={i === n - 1 ? ({ '--p': `${Math.round(Math.min(1, part) * 100)}%` } as React.CSSProperties) : undefined} />
      ))}
    </span>
  );
}

export function RankPill({ t, rank }: { t: Dict; rank: RankId }) {
  return <span className={`rank-pill r-${rank}`}>{t.plan.career.ranks[rank]}</span>;
}

/** Карточка игрока в рамке (как в лобби). */
export function FramedActor({ frame, color }: { frame: FrameId | null; color?: number }) {
  return (
    <span className={`career-card${frame ? ` frame-${frame}` : ''}`}>
      <Actor color={color} waving />
    </span>
  );
}

/** Награда ступени «Карьеры» на «Снято!»: картинка, заголовок и пояснение. */
export function careerShot(t: Dict, r: Exclude<CareerReward, { kind: 'sticker' | 'badge' }>): { title: string; hint: string } {
  const c = t.plan.career;
  if (r.kind === 'rank') return { title: c.rankNew, hint: c.rankHint };
  if (r.kind === 'frame') return { title: fmt(c.frameNew, { name: c.frames[r.id] }), hint: c.frameHint };
  return { title: fmt(c.poseNew, { name: c.poses[r.id] }), hint: c.poseHint };
}

export function CareerPic({ t, r, color }: { t: Dict; r: Exclude<CareerReward, { kind: 'sticker' | 'badge' }>; color?: number }) {
  const prop = useMemo(() => (r.kind === 'pose' ? poseProp(POSE_PROP[r.id as PoseId], 1).toDataURL() : ''), [r]);
  if (r.kind === 'rank') return <RankPill t={t} rank={r.id} />;
  if (r.kind === 'frame') return <FramedActor frame={r.id} color={color} />;
  return (
    <span className={`career-pose pose-${r.id}`}>
      <Actor color={color} waving />
      {prop && <img src={prop} alt="" />}
    </span>
  );
}
