import { B, MH, MW, POP_MAX, T, U, UPG, botLevel } from './rules';
import type { BldKind, UnitKind } from './rules';
import { applyCmd, canPlaceRaw, ownBlds, truce } from './sim';
import type { Bld, Game, Player, Unit } from './types';

/** ИИ ботов: строит базу по списку, копает, собирает волны и идёт на ближайший дом. Перенос прототипа. */

/** Где поставить постройку: ближе к дому, сторожки — на 7 клеток к центру карты. */
export function findSpot(G: Game, slot: number, k: BldKind): [number, number] | null {
  const own = ownBlds(G, slot);
  const home = own.find((b) => b.kind === 'home');
  if (!home) return null;
  const d = B[k];
  const hx = home.tx + 1.5;
  const hy = home.ty + 1.5;
  const tdx = MW / 2 - hx;
  const tdy = MH / 2 - hy;
  const tl = Math.hypot(tdx, tdy) || 1;
  const ax = k === 'tower' ? hx + (tdx / tl) * 7 : hx;
  const ay = k === 'tower' ? hy + (tdy / tl) * 7 : hy;
  for (const margin of [true, false]) {
    let best: [number, number] | null = null;
    let bs = Infinity;
    for (let ty = home.ty - 16; ty <= home.ty + 16; ty++)
      for (let tx = home.tx - 16; tx <= home.tx + 16; tx++) {
        if (!canPlaceRaw(G.map.terr, G.occ, own, k, tx, ty, margin)) continue;
        const sc = Math.hypot(tx + d.w / 2 - ax, ty + d.h / 2 - ay) + G.R() * 1.5;
        if (sc < bs) {
          bs = sc;
          best = [tx, ty];
        }
      }
    if (best) return best;
  }
  return null;
}

export function botThink(G: Game, p: Player): void {
  if (!p.alive || G.over) return;
  const s = p.slot;
  const ai = p.ai;
  let home: Bld | null = null;
  const bl: Record<Exclude<BldKind, 'home'>, Bld[]> = { silo: [], trough: [], pen: [], shop: [], tower: [], yard: [] };
  const army: Unit[] = [];
  const harvs: Unit[] = [];
  for (const e of G.ents.values()) {
    if (e.owner !== s) continue;
    if (e.cat === 'b') {
      if (e.kind === 'home') home = e;
      else bl[e.kind].push(e);
    } else if (e.kind === 'harv') harvs.push(e);
    else army.push(e);
  }
  if (!home) return;
  const h = home;
  for (const q of p.bqs.filter((q) => q.ready)) {
    const sp = findSpot(G, s, q.k);
    if (sp) applyCmd(G, s, { t: 'place', k: q.k, tx: sp[0], ty: sp[1] });
    else applyCmd(G, s, { t: 'cancelBuild', k: q.k });
  }
  const room = p.popCap - p.popUsed;
  const mine = [h, ...bl.silo, ...bl.pen, ...bl.shop, ...bl.tower, ...bl.trough];
  const threat0 = mine.some((b) => G.time - b.lastHit < 3);
  const building = (k: BldKind) => p.bqs.some((q) => q.k === k);
  if (p.bqs.length < p.slots) {
    let want: BldKind | 'UP' | null = null;
    if (!bl.silo.length && !building('silo')) want = 'silo';
    else if (!bl.pen.length && !building('pen')) want = 'pen';
    else if (room < 6 && p.popCap < POP_MAX && !building('trough')) want = 'trough';
    else if (!bl.yard.length && !building('yard') && G.time > 200 && p.credits > 700) want = 'yard';
    else if (p.tier === 1 && !p.upg && p.credits >= UPG[2].cost + 150) want = 'UP';
    else if (p.tier >= 2 && !bl.shop.length && !building('shop')) want = 'shop';
    else if (((bl.silo.length < 2 && G.time > 180) || (p.credits > p.cap * 0.85 && bl.silo.length < 4)) && !building('silo')) want = 'silo';
    else if (bl.tower.length < Math.min(3, Math.floor(G.time / 150)) && !building('tower')) want = 'tower';
    else if (p.tier === 2 && !p.upg && G.time > 420 && p.credits >= UPG[3].cost + 200) want = 'UP';
    if (want === 'UP') applyCmd(G, s, { t: 'upgrade' });
    else if (want && p.credits >= B[want].cost) applyCmd(G, s, { t: 'build', k: want });
  }
  const wantH = Math.min(6, bl.silo.length * 2 + (G.time > 240 ? 1 : 0));
  if (harvs.length < wantH) {
    const sb = bl.silo.find((b) => b.q.length === 0);
    if (sb && p.credits >= U.harv.cost) applyCmd(G, s, { t: 'train', bid: sb.id, k: 'harv' });
  }
  const saving = !threat0 && ((p.tier === 1 && G.time > 150 && bl.pen.length > 0 && !p.upg) || (p.tier === 2 && G.time > 480 && bl.shop.length > 0 && !p.upg));
  const reserve = saving ? UPG[(p.tier + 1) as 2 | 3].cost : p.bqs.length ? 0 : 150;
  for (const b of [...bl.pen, ...bl.shop]) {
    if (b.q.length >= 2) continue;
    let k: UnitKind;
    if (b.kind === 'pen') k = G.R() < 0.5 ? 'fork' : 'sling';
    else {
      const r = G.R();
      k = p.tier >= 3 && r < 0.3 ? 'cat' : r < 0.65 ? 'boar' : 'cycle';
    }
    if (p.credits >= U[k].cost + reserve) applyCmd(G, s, { t: 'train', bid: b.id, k });
    if (!b.rally) {
      const dx = (MW * T) / 2 - h.x;
      const dy = (MH * T) / 2 - h.y;
      const l = Math.hypot(dx, dy) || 1;
      applyCmd(G, s, { t: 'rally', bid: b.id, x: h.x + (dx / l) * 5 * T, y: h.y + (dy / l) * 5 * T });
    }
  }
  for (const b of [h, ...bl.silo, ...bl.shop]) if (!b.rep && b.hp < b.maxHp * 0.8 && p.credits > 300) b.rep = true;
  const threat = mine.find((b) => G.time - b.lastHit < 3);
  // способность клана — когда базу бьют или уходит волна
  if (threat && G.time - p.ab >= 90) applyCmd(G, s, { t: 'ability' });
  if (threat) {
    const ids = army.filter((u) => u.ord.t === 'idle' && !u.tgt && Math.hypot(u.x - threat.x, u.y - threat.y) < 20 * T).map((u) => u.id);
    if (ids.length) applyCmd(G, s, { t: 'move', ids, x: threat.x, y: threat.y, am: true });
  }
  const boss = G.boss ? G.ents.get(G.boss) : null;
  if (boss && army.length >= 14 && Math.hypot(boss.x - h.x, boss.y - h.y) < 34 * T && G.time - ai.bossT > 20) {
    ai.bossT = G.time;
    applyCmd(G, s, { t: 'attack', ids: army.filter((u) => u.kind !== 'cat').map((u) => u.id), target: boss.id });
  }
  const lv = botLevel(G.cfg.settings.bots);
  if (army.length >= ai.wave && G.time - ai.lastAtk > lv.gap) {
    let tgt: Bld | null = null;
    let bd = Infinity;
    for (const e of G.ents.values())
      if (e.cat === 'b' && e.kind === 'home' && e.owner !== s && !truce(G, s, e.owner)) {
        // живой игрок — дальняя цель первые 15 минут, пока сам не полез (тогда он — «враг», ai.foe):
        // боты сперва дерутся между собой, новичок успевает отстроиться
        const human = !G.players[e.owner].bot && e.owner !== ai.foe && G.time < lv.spare ? 2.5 : 1;
        const d = Math.hypot(e.x - h.x, e.y - h.y) * (0.6 + G.R() * 0.8) * (e.owner === ai.foe ? 0.7 : 1) * human;
        if (d < bd) {
          bd = d;
          tgt = e;
        }
      }
    if (tgt) {
      applyCmd(G, s, { t: 'move', ids: army.map((u) => u.id), x: tgt.x, y: tgt.y, am: true });
      ai.lastAtk = G.time;
      if (p.clan !== 2) applyCmd(G, s, { t: 'ability' });
      ai.wave = Math.min(40, ai.wave + lv.grow);
    }
  }
}
