import { genMap, rng } from './map';
import { findPath, nearestWalk, tcx, tcy, tileOf, walk } from './path';
import {
  B,
  BOSS_KILL_BONUS,
  BOSS_LIFE,
  BOSS_REWARD,
  CORNERS,
  DT,
  GRASS,
  HOME_INCOME,
  MAX_YARDS,
  MH,
  MW,
  N,
  POP_BASE,
  POP_MAX,
  ROCK,
  SAND,
  STORE_BASE,
  STORE_SILO,
  T,
  TIER_POP,
  TRAIN,
  TROUGH_POP,
  PEN_POP,
  HARV_REFUND,
  CATCHUP_BONUS,
  ABIL,
  ABIL_CD,
  ABIL_DUR,
  DEFEND_R,
  TURF_COST,
  U,
  UPG,
  WOLF_BOUNTY,
  HARV_CALM_S,
  botLevel,
  bldMaxHp,
  clanMods,
  repairCost,
  slotsOf,
} from './rules';
import type { BldKind, UnitKind } from './rules';
import type { Bld, Cmd, Ent, Game, GameConfig, Msg, MsgKey, Tone, Unit } from './types';

/**
 * Авторитетная симуляция «Хрюны»: шаг 50 мс, без Math.random и часов — только зерно и игровое время.
 * Перенос прототипа sim.js; поведение то же, тексты — ключами (Msg).
 */

/* ---------- Сущности ---------- */

export function addBuilding(G: Game, kind: BldKind, owner: number, tx: number, ty: number): Bld {
  const d = B[kind];
  const p = G.players[owner];
  const hp = bldMaxHp(kind, p.clan, p.tier);
  const b: Bld = {
    id: G.nid++,
    cat: 'b',
    kind,
    owner,
    tx,
    ty,
    w: d.w,
    h: d.h,
    x: (tx + d.w / 2) * T,
    y: (ty + d.h / 2) * T,
    hp,
    maxHp: hp,
    r: 0,
    q: [],
    prog: 0,
    stall: false,
    rally: null,
    cd: 0,
    tgt: 0,
    lastHit: -99,
    rep: false,
    loop: false,
    pend: null,
    lastK: null,
  };
  for (let y = ty; y < ty + d.h; y++) for (let x = tx; x < tx + d.w; x++) G.occ[y * MW + x] = b.id;
  G.ents.set(b.id, b);
  return b;
}

export function addUnit(G: Game, kind: UnitKind, owner: number, x: number, y: number): Unit {
  const d = U[kind];
  const u: Unit = {
    id: G.nid++,
    cat: 'u',
    kind,
    owner,
    x,
    y,
    hp: d.hp,
    maxHp: d.hp,
    r: d.r,
    ord: { t: 'idle' },
    path: null,
    pi: 0,
    dx: null,
    dy: null,
    tgt: 0,
    cd: 0,
    face: 1,
    st: 0,
    gx: x,
    gy: y,
    stuck: 0,
    stuckN: 0,
    repT: 0,
    mode: kind === 'wolf' ? 1 : 0,
    load: 0,
    hs: kind === 'harv' ? 'seek' : null,
    ht: -1,
    hwait: 0,
    sid: 0,
    lastHit: -99,
    life: 0,
  };
  if (kind === 'boss') {
    u.mode = 2;
    u.dmgBy = {};
    u.aggro = -1;
    u.howlT = 20;
    u.rage = false;
  }
  G.ents.set(u.id, u);
  return u;
}

function msg(G: Game, k: MsgKey, to: number, tone: Tone, x = 0, y = 0, extra?: Partial<Msg>): void {
  G.events.push({ e: 'm', k, to, tone, x: x | 0, y: y | 0, ...extra });
}

export function createGame(cfg: GameConfig): Game {
  const G: Game = {
    cfg,
    map: genMap(cfg.seed),
    tick: 0,
    time: 0,
    ents: new Map(),
    nid: 1,
    occ: new Int32Array(N),
    hres: new Int32Array(N),
    zone: new Uint8Array(N),
    players: [],
    events: [],
    truDirty: new Set(),
    R: rng((cfg.seed ^ 0x9e3779b9) >>> 0),
    wolf: 0,
    wolfT: 180,
    bloomT: 200,
    blooms: 0,
    turf: [],
    boss: 0,
    bossT: 480,
    bossSpot: null,
    over: false,
    winner: -1,
    cells: null,
  };
  cfg.players.forEach((pp, slot) => {
    const [mx, my] = CORNERS[slot];
    G.players.push({
      slot,
      id: pp.id,
      nick: pp.nick,
      clan: pp.clan,
      bot: !!pp.bot,
      mx,
      my,
      credits: cfg.settings.credits,
      alive: true,
      tier: 1,
      popUsed: 0,
      popCap: POP_BASE,
      bqs: [],
      slots: 1,
      yards: 0,
      upg: null,
      alertT: -99,
      ab: -ABIL_CD,
      cap: STORE_BASE + STORE_SILO,
      fullT: -99,
      harvs: 1,
      ai: { wave: botLevel(cfg.settings.bots).wave, lastAtk: 0, foe: -1, bossT: 0 },
      st: { killed: 0, lost: 0, built: 0, harv: 0 },
    });
  });
  for (const p of G.players) {
    const mr = (tx: number, ty: number, w: number, h: number): [number, number] => [p.mx ? MW - tx - w : tx, p.my ? MH - ty - h : ty];
    const mp = (x: number, y: number): [number, number] => [p.mx ? MW * T - x : x, p.my ? MH * T - y : y];
    addBuilding(G, 'home', p.slot, ...mr(8, 8, 3, 3));
    addBuilding(G, 'silo', p.slot, ...mr(12, 8, 3, 2));
    addUnit(G, 'harv', p.slot, ...mp(13.5 * T, 11.4 * T));
    addUnit(G, 'fork', p.slot, ...mp(8.2 * T, 12.4 * T));
    addUnit(G, 'fork', p.slot, ...mp(9.8 * T, 12.4 * T));
    if (cfg.settings.army) {
      // быстрый бой: сразу свинарник и отряд — бой с первой минуты
      addBuilding(G, 'pen', p.slot, ...mr(8, 4, 2, 2));
      for (let i = 0; i < 6; i++) addUnit(G, 'fork', p.slot, ...mp((7.6 + i * 1.1) * T, 13.6 * T));
      for (let i = 0; i < 4; i++) addUnit(G, 'sling', p.slot, ...mp((8.2 + i * 1.1) * T, 14.7 * T));
    }
  }
  recalcPop(G);
  updZone(G);
  return G;
}

/* ---------- Движение ---------- */

/** Способность клана сейчас действует. */
export function abilOn(G: Game, slot: number, clan: number): boolean {
  const p = G.players[slot];
  return !!p && p.clan === clan && G.time - p.ab < ABIL_DUR;
}

function spd(G: Game, u: Unit): number {
  if (u.owner < 0) return U[u.kind].spd;
  return U[u.kind].spd * clanMods(G.players[u.owner].clan).spd * (u.kind !== 'harv' && abilOn(G, u.owner, 0) ? ABIL.dash : 1);
}

function setDest(G: Game, u: Unit, x: number, y: number, keep = false): void {
  x = Math.max(4, Math.min(MW * T - 4, x));
  y = Math.max(4, Math.min(MH * T - 4, y));
  const s = tileOf(u.x, u.y);
  const g = tileOf(x, y);
  u.path = findPath(G, s, g, u.mode);
  u.pi = 0;
  u.dx = x;
  u.dy = y;
  u.stuck = 0;
  if (!keep) u.stuckN = 0;
}

function setDestTo(G: Game, u: Unit, t: Ent): void {
  setDest(G, u, t.x, t.y, true);
}

function tryMove(G: Game, u: Unit, nx: number, ny: number): void {
  nx = Math.max(4, Math.min(MW * T - 4, nx));
  ny = Math.max(4, Math.min(MH * T - 4, ny));
  const cur = tileOf(u.x, u.y);
  const curOk = walk(G, cur, u.mode);
  const ok = (x: number, y: number) => {
    const i = tileOf(x, y);
    return i === cur ? true : walk(G, i, u.mode);
  };
  if (!curOk) {
    u.x = nx;
    u.y = ny;
    return;
  }
  if (ok(nx, ny)) {
    u.x = nx;
    u.y = ny;
  } else if (ok(nx, u.y)) u.x = nx;
  else if (ok(u.x, ny)) u.y = ny;
}

function moveAlong(G: Game, u: Unit): boolean {
  if (!u.path || u.pi >= u.path.length) return true;
  const last = u.pi === u.path.length - 1;
  const ti = u.path[u.pi];
  let tx: number;
  let ty: number;
  if (last && u.dx != null && u.dy != null && tileOf(u.dx, u.dy) === ti) {
    tx = u.dx;
    ty = u.dy;
  } else {
    tx = tcx(ti);
    ty = tcy(ti);
  }
  const dx = tx - u.x;
  const dy = ty - u.y;
  const d = Math.hypot(dx, dy);
  const step = spd(G, u) * T * DT;
  if (Math.abs(dx) > 0.5) u.face = dx > 0 ? 1 : -1;
  if (d <= step || (!last && d < 10)) {
    if (d <= step) {
      u.x = tx;
      u.y = ty;
    }
    u.pi++;
    return u.pi >= u.path.length;
  }
  tryMove(G, u, u.x + (dx / d) * step, u.y + (dy / d) * step);
  return false;
}

function moveStep(G: Game, u: Unit): boolean {
  const ox = u.x;
  const oy = u.y;
  if (moveAlong(G, u)) {
    u.stuck = 0;
    return true;
  }
  const moved = Math.hypot(u.x - ox, u.y - oy);
  const exp = spd(G, u) * T * DT;
  if (moved < exp * 0.3) {
    u.stuck += DT;
    if (u.stuck > 1) {
      u.stuck = 0;
      u.stuckN++;
      if (u.stuckN > 3 || u.dx == null || u.dy == null) {
        u.path = null;
        u.stuckN = 0;
        return true;
      }
      setDest(G, u, u.dx, u.dy, true);
    }
  } else u.stuck = Math.max(0, u.stuck - DT * 0.5);
  return false;
}

/** Расстояние от точки до края сущности (у постройки — до прямоугольника). */
export function edgeDist(a: { x: number; y: number }, e: Ent): number {
  if (e.cat === 'b') {
    const x0 = e.tx * T;
    const y0 = e.ty * T;
    const x1 = x0 + e.w * T;
    const y1 = y0 + e.h * T;
    const dx = Math.max(x0 - a.x, 0, a.x - x1);
    const dy = Math.max(y0 - a.y, 0, a.y - y1);
    return Math.hypot(dx, dy);
  }
  return Math.max(0, Math.hypot(e.x - a.x, e.y - a.y) - e.r);
}

/* ---------- Бой ---------- */

const GC = 128;
const GW = Math.ceil((MW * T) / GC);

function buildGrid(G: Game): void {
  if (!G.cells) G.cells = Array.from({ length: GW * GW }, () => []);
  for (const c of G.cells) c.length = 0;
  for (const e of G.ents.values()) {
    if (e.cat === 'u') {
      G.cells[Math.min(GW - 1, (e.y / GC) | 0) * GW + Math.min(GW - 1, (e.x / GC) | 0)].push(e);
      continue;
    }
    const x0 = ((e.tx * T) / GC) | 0;
    const x1 = (((e.tx + e.w) * T - 1) / GC) | 0;
    const y0 = ((e.ty * T) / GC) | 0;
    const y1 = (((e.ty + e.h) * T - 1) / GC) | 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) G.cells[y * GW + x].push(e);
  }
}

function nearestEnemy(G: Game, src: Ent, range: number, unitsOnly: boolean, minR = 0): Ent | null {
  let best: Ent | null = null;
  let bs = Infinity;
  const r = Math.ceil(range / GC) + 1;
  const cx = (src.x / GC) | 0;
  const cy = (src.y / GC) | 0;
  let list: Iterable<Ent> = G.ents.values();
  if (G.cells) {
    const a: Ent[] = [];
    for (let y = Math.max(0, cy - r); y <= Math.min(GW - 1, cy + r); y++)
      for (let x = Math.max(0, cx - r); x <= Math.min(GW - 1, cx + r); x++) {
        const c = G.cells[y * GW + x];
        for (let i = 0; i < c.length; i++) a.push(c[i]);
      }
    list = a;
  }
  for (const e of list) {
    if (e.owner === src.owner || e.hp <= 0) continue;
    if (truce(G, src.owner, e.owner)) continue;
    if (unitsOnly && e.cat === 'b') continue;
    const d = edgeDist(src, e);
    if (d > range || (minR && d < minR)) continue;
    const sc = d + (e.cat === 'b' ? 3 * T : 0) + (e.kind === 'wolf' || e.kind === 'boss' ? 2 * T : 0);
    if (sc < bs) {
      bs = sc;
      best = e;
    }
  }
  return best;
}

/**
 * Передышка новичка (settings.peace): пока она идёт, боты и живые игроки сами друг на друга не кидаются —
 * ни волной, ни мимоходом. Прямой приказ «атаковать» работает: кто начал, тому и ответят.
 */
/**
 * Свои: тот же игрок или, в матче «вместе против ботов», та же команда (люди — одна, боты — другая).
 * Команда — по составу на старте (cfg.players), а не по p.bot: ушедшего со связи замещает бот, но он остаётся своим.
 */
export function allied(G: Game, a: number, b: number): boolean {
  if (a < 0 || b < 0) return false;
  if (a === b) return true;
  return !!G.cfg.settings.coop && !!G.cfg.players[a]?.bot === !!G.cfg.players[b]?.bot;
}

export function truce(G: Game, a: number, b: number): boolean {
  if (a >= 0 && b >= 0 && a !== b && allied(G, a, b)) return true;
  if (a < 0 || b < 0 || G.time >= (G.cfg.settings.peace ?? 0)) return false;
  return G.players[a].bot !== G.players[b].bot;
}

function damage(G: Game, src: Ent, tgt: Ent, amt: number): void {
  const mult = (src.cat === 'b' ? B[src.kind].mult : U[src.kind].mult)?.[tgt.cat === 'b' ? 'building' : U[tgt.kind].armor];
  const a = amt * (mult == null ? 1 : mult);
  if (a <= 0 || tgt.hp <= 0) return;
  tgt.hp -= a;
  tgt.lastHit = G.time;
  if (tgt.cat === 'u' && tgt.kind === 'boss' && src.owner >= 0) {
    tgt.dmgBy![src.owner] = (tgt.dmgBy![src.owner] || 0) + Math.min(a, tgt.hp + a);
    tgt.aggro = src.owner;
  }
  if (tgt.owner >= 0 && tgt.owner !== src.owner) {
    const p = G.players[tgt.owner];
    if (src.owner >= 0) p.ai.foe = src.owner;
    if ((tgt.cat === 'b' || tgt.kind === 'harv') && G.time - p.alertT > 12) {
      p.alertT = G.time;
      msg(G, tgt.cat === 'b' ? 'baseAttacked' : 'harvAttacked', tgt.owner, 'bad', tgt.x, tgt.y);
    }
  }
  if (
    tgt.cat === 'u' &&
    tgt.kind !== 'harv' &&
    tgt.kind !== 'wolf' &&
    tgt.kind !== 'boss' &&
    !tgt.tgt &&
    src.cat === 'u' &&
    src.hp > 0 &&
    !(tgt.ord.t === 'move' && !tgt.ord.am)
  ) {
    tgt.tgt = src.id;
    tgt.repT = 0;
  }
  if (tgt.hp <= 0) kill(G, tgt, src.owner);
}

function removeEnt(G: Game, e: Ent): boolean {
  if (!G.ents.has(e.id)) return false;
  G.ents.delete(e.id);
  e.hp = 0;
  if (e.cat === 'b') {
    for (let y = e.ty; y < e.ty + e.h; y++) for (let x = e.tx; x < e.tx + e.w; x++) if (G.occ[y * MW + x] === e.id) G.occ[y * MW + x] = 0;
    G.events.push({ e: 'd', x: e.x | 0, y: e.y | 0, s: Math.max(e.w, e.h), o: e.owner });
  } else {
    if (e.kind === 'harv' && e.ht >= 0 && G.hres[e.ht] === e.id) G.hres[e.ht] = 0;
    const s = e.kind === 'boss' ? 3.5 : e.kind === 'wolf' ? 2 : U[e.kind].pop >= 2 ? 1.3 : 0.8;
    G.events.push({ e: 'd', x: e.x | 0, y: e.y | 0, s, o: e.owner });
  }
  return true;
}

function kill(G: Game, e: Ent, by: number): void {
  if (!removeEnt(G, e)) return;
  if (e.owner >= 0) G.players[e.owner].st.lost++;
  // потеря хрюкомбайна не ломает партию: треть цены назад
  if (e.cat === 'u' && e.kind === 'harv' && e.owner >= 0) {
    const p = G.players[e.owner];
    p.credits = Math.min(p.cap, p.credits + U.harv.cost * HARV_REFUND);
  }
  if (by >= 0 && by !== e.owner) G.players[by].st.killed++;
  if (e.cat === 'u' && e.kind === 'wolf') {
    if (G.wolf === e.id) G.wolf = 0;
    if (by >= 0 && !e.minion) {
      G.players[by].credits += WOLF_BOUNTY;
      msg(G, 'wolfSlain', -1, 'good', e.x, e.y, { nick: G.players[by].nick });
    }
  }
  if (e.cat === 'u' && e.kind === 'boss') bossDefeated(G, e, by);
  if (e.cat === 'b' && e.kind === 'home') eliminate(G, e.owner);
}

export function eliminate(G: Game, slot: number): void {
  const p = G.players[slot];
  if (!p.alive) return;
  p.alive = false;
  p.bqs = [];
  p.upg = null;
  for (const e of [...G.ents.values()]) if (e.owner === slot) removeEnt(G, e);
  msg(G, 'out', -1, 'bad', 0, 0, { nick: p.nick });
  const alive = G.players.filter((q) => q.alive);
  // в кооперативе матч кончается, когда остались только свои (одна команда)
  if ((alive.length <= 1 || alive.every((q) => allied(G, q.slot, alive[0].slot))) && !G.over) {
    G.over = true;
    G.winner = alive.length ? alive[0].slot : -1;
    if (alive.length) msg(G, 'win', -1, 'good', 0, 0, { nick: alive[0].nick });
    else msg(G, 'draw', -1, 'good');
  }
}

function doAttack(G: Game, u: Unit, t: Ent): void {
  const d = U[u.kind];
  const m0 = clanMods(u.owner >= 0 ? G.players[u.owner].clan : -1);
  const m = { dmg: m0.dmg * (u.owner >= 0 && abilOn(G, u.owner, 3) ? ABIL.rage : 1) };
  if (d.splash) {
    G.events.push({ e: 's', p: 1, x1: u.x | 0, y1: u.y | 0, x2: t.x | 0, y2: t.y | 0 });
    const c = { x: t.x, y: t.y };
    for (const e of [...G.ents.values()]) {
      if (e.owner === u.owner || allied(G, u.owner, e.owner)) continue;
      if (e === t || edgeDist(c, e) <= d.splash * T) damage(G, u, e, d.dmg! * m.dmg * (e === t ? 1 : 0.6));
    }
    return;
  }
  if (d.proj != null) G.events.push({ e: 's', p: d.proj, x1: u.x | 0, y1: u.y | 0, x2: t.x | 0, y2: t.y | 0 });
  else G.events.push({ e: 'h', x: t.x | 0, y: t.y | 0 });
  damage(G, u, t, d.dmg! * m.dmg);
}

/* ---------- Поведение юнитов ---------- */

function updUnit(G: Game, u: Unit): void {
  if (u.kind === 'harv') return updHarv(G, u);
  if (u.kind === 'wolf') return updWolf(G, u);
  if (u.kind === 'boss') return updBoss(G, u);
  const d = U[u.kind];
  u.cd -= DT;
  if (u.hp < u.maxHp && (G.tick + u.id) % 20 === 0 && G.time - u.lastHit > 6) {
    for (const b of G.ents.values())
      if (b.cat === 'b' && b.owner === u.owner && (b.kind === 'home' || b.kind === 'pen') && edgeDist(u, b) < 5 * T) {
        u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.03);
        break;
      }
  }
  let t = u.tgt ? (G.ents.get(u.tgt) ?? null) : null;
  if (u.tgt && !t) {
    u.tgt = 0;
    if (u.ord.t === 'attack') {
      u.ord = { t: 'idle' };
      u.gx = u.x;
      u.gy = u.y;
      u.path = null;
    }
  }
  const rangePx = d.range! * T;
  const minR = (d.minRange || 0) * T;
  if (!t && (u.ord.t === 'idle' || (u.ord.t === 'move' && u.ord.am)) && (G.tick + u.id) % 4 === 0) {
    const acq = u.ord.t === 'idle' ? rangePx + 3 * T : Math.max(d.sight, d.range! + 1) * T;
    t = nearestEnemy(G, u, acq, false, minR);
    if (t) {
      u.tgt = t.id;
      u.repT = 0;
    }
  }
  if (t) {
    const dist = edgeDist(u, t);
    if (minR && dist < minR) {
      u.tgt = 0;
      u.st = 0;
      return;
    }
    if (dist <= rangePx) {
      u.st = 2;
      if (Math.abs(t.x - u.x) > 1) u.face = t.x > u.x ? 1 : -1;
      if (u.cd <= 0) {
        u.cd = d.cd!;
        doAttack(G, u, t);
      }
      return;
    }
    if (u.ord.t === 'idle' && Math.hypot(u.x - u.gx, u.y - u.gy) > 7 * T) {
      u.tgt = 0;
      u.ord = { t: 'move', am: false };
      setDest(G, u, u.gx, u.gy);
      return;
    }
    u.repT -= DT;
    if (!u.path || u.repT <= 0 || u.pi >= u.path.length) {
      u.repT = 0.8 + (u.id % 5) * 0.1;
      setDestTo(G, u, t);
    }
    u.st = 1;
    moveStep(G, u);
    return;
  }
  if (u.ord.t === 'move') {
    u.st = 1;
    if (moveStep(G, u)) {
      u.ord = { t: 'idle' };
      u.gx = u.x;
      u.gy = u.y;
      u.st = 0;
    }
    return;
  }
  u.st = 0;
}

function unreserve(G: Game, u: Unit): void {
  if (u.ht >= 0 && G.hres[u.ht] === u.id) G.hres[u.ht] = 0;
}

function findField(G: Game, u: Unit): number {
  const silos: Bld[] = [];
  for (const e of G.ents.values()) if (e.cat === 'b' && e.kind === 'silo' && e.owner === u.owner) silos.push(e);
  const ox = u.ht >= 0 ? tcx(u.ht) : u.x;
  const oy = u.ht >= 0 ? tcy(u.ht) : u.y;
  let best = -1;
  let bs = Infinity;
  for (const i of G.map.fields) {
    if (G.map.tru[i] < 1) continue;
    const r = G.hres[i];
    if (r && r !== u.id && G.ents.has(r)) continue;
    const x = tcx(i);
    const y = tcy(i);
    let sd = 0;
    if (silos.length) {
      sd = Infinity;
      for (const s of silos) sd = Math.min(sd, Math.hypot(s.x - x, s.y - y));
    }
    const sc = Math.hypot(x - ox, y - oy) + 0.6 * sd;
    if (sc < bs) {
      bs = sc;
      best = i;
    }
  }
  return best;
}

function nearField(G: Game, ti: number, u: Unit): number {
  const x0 = ti % MW;
  const y0 = (ti / MW) | 0;
  for (let r = 1; r <= 2; r++)
    for (let y = y0 - r; y <= y0 + r; y++)
      for (let x = x0 - r; x <= x0 + r; x++) {
        if (x < 0 || y < 0 || x >= MW || y >= MH) continue;
        const i = y * MW + x;
        if (G.map.tru[i] < 1) continue;
        const rr = G.hres[i];
        if (rr && rr !== u.id && G.ents.has(rr)) continue;
        return i;
      }
  return -1;
}

function nearestOwn(G: Game, u: Unit, kind: BldKind): Bld | null {
  let best: Bld | null = null;
  let bd = Infinity;
  for (const e of G.ents.values())
    if (e.cat === 'b' && e.kind === kind && e.owner === u.owner) {
      const d = edgeDist(u, e);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
  return best;
}

/** Вместимость хрюкомбайна у клана. */
export function harvCap(clan: number): number {
  return 300 + clanMods(clan).hcap;
}

function updHarv(G: Game, u: Unit): void {
  const m = clanMods(G.players[u.owner].clan);
  const cap = harvCap(G.players[u.owner].clan);
  const pl = G.players[u.owner];
  const rate = 32 * m.hrate * (pl.bot ? botLevel(G.cfg.settings.bots).hrate * (1 + Math.min(1, Math.max(0, G.cfg.settings.boost ?? 0))) : 1) * (abilOn(G, u.owner, 1) ? ABIL.harvest : 1);
  // бьют в поле — бросить работу и к складу (довезти, что накопал); вернётся сам, когда станет тихо
  if (!u.flee && !u.stay && u.ord.t === 'idle' && G.time - u.lastHit < 0.2 && (u.hs === 'seek' || u.hs === 'go' || u.hs === 'harv')) {
    unreserve(G, u);
    u.flee = true;
    u.path = null;
    u.hs = 'ret';
  }
  if (u.ord.t === 'move') {
    u.st = 1;
    if (moveStep(G, u)) {
      u.ord = { t: 'idle' };
      // увели руками (спасти от врага, «Домой») — ждёт, где поставили; за трюфели — тапом по ним или «Стоп»
      u.hs = 'park';
      u.hwait = 0;
    }
    return;
  }
  switch (u.hs) {
    case 'park':
      u.st = 0;
      if (u.flee && G.time - u.lastHit > HARV_CALM_S) {
        u.flee = false;
        u.hs = 'seek';
      }
      return;
    case 'seek': {
      u.st = 0;
      u.hwait -= DT;
      if (u.hwait > 0) return;
      const ti = findField(G, u);
      if (ti < 0) {
        if (u.load > 0) u.hs = 'ret';
        else u.hwait = 2;
        return;
      }
      unreserve(G, u);
      u.ht = ti;
      G.hres[ti] = u.id;
      setDest(G, u, tcx(ti), tcy(ti));
      u.hs = 'go';
      return;
    }
    case 'go': {
      if (G.map.tru[u.ht] < 1) {
        unreserve(G, u);
        u.hs = 'seek';
        return;
      }
      u.st = 1;
      if (moveStep(G, u)) {
        if (Math.hypot(u.x - tcx(u.ht), u.y - tcy(u.ht)) < T * 0.9) u.hs = 'harv';
        else {
          unreserve(G, u);
          u.hs = 'seek';
          u.hwait = 1;
        }
      }
      return;
    }
    case 'harv': {
      u.st = 3;
      const ti = u.ht;
      const take = Math.min(rate * DT, G.map.tru[ti], cap - u.load);
      G.map.tru[ti] -= take;
      u.load += take;
      G.truDirty.add(ti);
      if (u.load >= cap - 0.01) {
        unreserve(G, u);
        u.hs = 'ret';
      } else if (G.map.tru[ti] < 1) {
        G.map.tru[ti] = 0;
        unreserve(G, u);
        const n = nearField(G, ti, u);
        if (n >= 0) {
          u.ht = n;
          G.hres[n] = u.id;
          setDest(G, u, tcx(n), tcy(n));
          u.hs = 'go';
        } else u.hs = 'seek';
      }
      return;
    }
    case 'ret': {
      const s = nearestOwn(G, u, 'silo') || nearestOwn(G, u, 'home');
      if (!s) {
        u.st = 0;
        return;
      }
      u.sid = s.id;
      setDestTo(G, u, s);
      u.hs = 'toS';
      return;
    }
    case 'toS': {
      const s = G.ents.get(u.sid);
      if (!s) {
        u.hs = 'ret';
        return;
      }
      u.st = 1;
      if (edgeDist(u, s) < 0.9 * T) {
        u.hs = 'unl';
        u.path = null;
        return;
      }
      if (moveStep(G, u)) u.hs = edgeDist(u, s) < 1.6 * T ? 'unl' : 'ret';
      return;
    }
    case 'unl': {
      const s = G.ents.get(u.sid);
      if (!s || s.cat !== 'b') {
        u.hs = 'ret';
        return;
      }
      const p = G.players[u.owner];
      // пустой (приехал только постоять у склада) — сдавать нечего, даже если склад полон
      if (u.load <= 0.01) {
        u.load = 0;
        u.hs = u.stay || u.flee ? 'park' : 'seek';
        return;
      }
      u.st = 4;
      if (p.credits >= p.cap) {
        if (G.time - p.fullT > 25) {
          p.fullT = G.time;
          msg(G, 'siloFull', u.owner, 'bad');
        }
        return;
      }
      const a = Math.min(u.load, (s.kind === 'home' ? 60 : 150) * DT, p.cap - p.credits);
      u.load -= a;
      // отстающему склад даёт больше: партия реже решается на 5-й минуте
      const got = Math.min(p.cap - p.credits, a * (p.behind ? 1 + CATCHUP_BONUS : 1));
      p.credits += got;
      p.st.harv += got;
      if (u.load <= 0.01) {
        u.load = 0;
        u.hs = u.stay || u.flee ? 'park' : 'seek';
      }
      return;
    }
    default:
      u.hs = 'seek';
  }
}

function updWolf(G: Game, u: Unit): void {
  u.life -= DT;
  if (u.life <= 0) {
    removeEnt(G, u);
    if (G.wolf === u.id) {
      G.wolf = 0;
      msg(G, 'wolfLeft', -1, 'info');
    }
    return;
  }
  u.cd -= DT;
  let t = u.tgt ? (G.ents.get(u.tgt) ?? null) : null;
  if (t && G.map.terr[tileOf(t.x, t.y)] !== SAND) {
    t = null;
    u.tgt = 0;
    u.path = null;
  }
  if (!t && (G.tick + u.id) % 10 === 0) {
    let bs = Infinity;
    for (const e of G.ents.values()) {
      if (e.cat !== 'u' || e.owner < 0) continue;
      if (G.map.terr[tileOf(e.x, e.y)] !== SAND) continue;
      const d = Math.hypot(e.x - u.x, e.y - u.y);
      if (d > 12 * T) continue;
      const sc = d * (e.kind === 'harv' ? 0.6 : 1);
      if (sc < bs) {
        bs = sc;
        t = e;
      }
    }
    if (t) {
      u.tgt = t.id;
      u.path = null;
      u.repT = 0;
    }
  }
  if (t) {
    const dd = edgeDist(u, t);
    if (dd <= U.wolf.range! * T) {
      u.st = 2;
      if (Math.abs(t.x - u.x) > 1) u.face = t.x > u.x ? 1 : -1;
      if (u.cd <= 0) {
        u.cd = U.wolf.cd!;
        G.events.push({ e: 'h', x: t.x | 0, y: t.y | 0 });
        damage(G, u, t, U.wolf.dmg!);
      }
      return;
    }
    u.repT -= DT;
    if (!u.path || u.repT <= 0 || u.pi >= u.path.length) {
      u.repT = 0.6;
      setDest(G, u, t.x, t.y, true);
    }
    u.st = 1;
    moveStep(G, u);
    return;
  }
  u.st = 1;
  if (!u.path || u.pi >= u.path.length) {
    const cx = (u.x / T) | 0;
    const cy = (u.y / T) | 0;
    for (let k = 0; k < 12; k++) {
      const x = cx + Math.round((G.R() - 0.5) * 16);
      const y = cy + Math.round((G.R() - 0.5) * 16);
      if (x < 0 || y < 0 || x >= MW || y >= MH) continue;
      if (walk(G, y * MW + x, 1)) {
        setDest(G, u, (x + 0.5) * T, (y + 0.5) * T);
        break;
      }
    }
  }
  moveStep(G, u);
}

function updZone(G: Game): void {
  G.zone.fill(0);
  for (const b of G.ents.values()) {
    if (b.cat !== 'b') continue;
    for (let y = Math.max(0, b.ty - 6); y < Math.min(MH, b.ty + b.h + 6); y++)
      for (let x = Math.max(0, b.tx - 6); x < Math.min(MW, b.tx + b.w + 6); x++) G.zone[y * MW + x] = 1;
  }
}

function pickBossSpot(G: Game): [number, number] {
  for (let k = 0; k < 200; k++) {
    const x = (MW / 2 - 14 + G.R() * 28) | 0;
    const y = (MH / 2 - 14 + G.R() * 28) | 0;
    const i = y * MW + x;
    if (walk(G, i, 2) && G.map.terr[i] === SAND) return [x, y];
  }
  return [MW / 2, MH / 2];
}

function summonPack(G: Game, b: Unit, n: number): void {
  for (let k = 0, made = 0; k < 30 && made < n; k++) {
    const x = ((b.x / T) | 0) + Math.round((G.R() - 0.5) * 6);
    const y = ((b.y / T) | 0) + Math.round((G.R() - 0.5) * 6);
    if (x < 0 || y < 0 || x >= MW || y >= MH || !walk(G, y * MW + x, 1)) continue;
    const w = addUnit(G, 'wolf', -1, (x + 0.5) * T, (y + 0.5) * T);
    w.life = 30;
    w.hp = w.maxHp = 900;
    w.minion = true;
    made++;
  }
}

function updBoss(G: Game, u: Unit): void {
  const d = U.boss;
  u.life -= DT;
  u.cd -= DT;
  u.howlT! -= DT;
  if (u.life <= 0) {
    removeEnt(G, u);
    G.boss = 0;
    G.bossT = 420 + G.R() * 120;
    msg(G, 'bossLeft', -1, 'info');
    return;
  }
  if (G.time - u.lastHit > 8 && u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.01 * DT);
  if (!u.rage && u.hp < u.maxHp * 0.35) {
    u.rage = true;
    msg(G, 'bossRage', -1, 'bad', u.x, u.y);
  }
  if (u.howlT! <= 0) {
    u.howlT = u.rage ? 20 : 35;
    summonPack(G, u, u.rage ? 2 : 1);
    G.events.push({ e: 'w', x: u.x | 0, y: u.y | 0 });
  }
  let t = u.tgt ? (G.ents.get(u.tgt) ?? null) : null;
  if (t && (G.zone[tileOf(t.x, t.y)] || Math.hypot(t.x - u.x, t.y - u.y) > 16 * T)) {
    t = null;
    u.tgt = 0;
    u.path = null;
  }
  if ((G.tick + u.id) % 10 === 0) {
    let best: Ent | null = null;
    let bs = Infinity;
    for (const e of G.ents.values()) {
      if (e.cat !== 'u' || e.owner < 0 || G.zone[tileOf(e.x, e.y)]) continue;
      const dd = Math.hypot(e.x - u.x, e.y - u.y);
      if (dd > 14 * T) continue;
      const sc = dd * (e.owner === u.aggro ? 0.55 : 1);
      if (sc < bs) {
        bs = sc;
        best = e;
      }
    }
    if (best && best !== t) {
      t = best;
      u.tgt = best.id;
      u.path = null;
      u.repT = 0;
    }
  }
  if (t) {
    const dd = edgeDist(u, t);
    if (dd <= d.range! * T) {
      u.st = 2;
      if (Math.abs(t.x - u.x) > 1) u.face = t.x > u.x ? 1 : -1;
      if (u.cd <= 0) {
        u.cd = d.cd! * (u.rage ? 0.75 : 1);
        G.events.push({ e: 'q', x: t.x | 0, y: t.y | 0 });
        const c = { x: t.x, y: t.y };
        for (const e of [...G.ents.values()]) if (e.cat === 'u' && e.owner >= 0 && (e === t || edgeDist(c, e) <= d.splash! * T)) damage(G, u, e, d.dmg!);
      }
      return;
    }
    u.repT -= DT;
    if (!u.path || u.repT <= 0 || u.pi >= u.path.length) {
      u.repT = 0.7;
      setDest(G, u, t.x, t.y, true);
    }
    u.st = 1;
    for (let k = 0; k < (u.rage ? 2 : 1); k++) if (k === 0 || G.tick % 3 === 0) moveStep(G, u);
    return;
  }
  u.st = 1;
  if (!u.path || u.pi >= u.path.length) {
    for (let k = 0; k < 12; k++) {
      const x = (MW / 2 + (G.R() - 0.5) * 30) | 0;
      const y = (MH / 2 + (G.R() - 0.5) * 30) | 0;
      if (walk(G, y * MW + x, 2)) {
        setDest(G, u, (x + 0.5) * T, (y + 0.5) * T);
        break;
      }
    }
  }
  moveStep(G, u);
}

function bossDefeated(G: Game, e: Unit, by: number): void {
  G.boss = 0;
  G.bossT = 420 + G.R() * 120;
  const dmg = e.dmgBy || {};
  let total = 0;
  for (const k in dmg) total += dmg[k];
  const gains: [string, number][] = [];
  for (const k in dmg) {
    const share = dmg[k] / (total || 1);
    if (share < 0.05) continue;
    const p = G.players[+k];
    if (!p || !p.alive) continue;
    const gain = Math.round(BOSS_REWARD * share) + (+k === by ? BOSS_KILL_BONUS : 0);
    p.credits += gain;
    gains.push([p.nick, gain]);
  }
  msg(G, 'bossDown', -1, 'good', e.x, e.y, { gains });
}

function spawnWolf(G: Game): void {
  for (let k = 0; k < 120; k++) {
    const x = (G.R() * MW) | 0;
    const y = (G.R() * MH) | 0;
    const i = y * MW + x;
    if (!walk(G, i, 1)) continue;
    const px = (x + 0.5) * T;
    const py = (y + 0.5) * T;
    let ok = true;
    for (const e of G.ents.values()) {
      const lim = e.cat === 'b' ? 12 * T : 5 * T;
      if (Math.hypot(e.x - px, e.y - py) < lim) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const w = addUnit(G, 'wolf', -1, px, py);
    w.life = 40;
    G.wolf = w.id;
    msg(G, 'wolfOut', -1, 'bad', px, py);
    return;
  }
}

/** Когда прорастает золотая поляна: на 7-й минуте, в коротком матче — к середине. */
export const GOLD_AT_S = 420;
export const GOLD_R = 5.5;
export function goldAt(G: Game): number {
  const lim = G.cfg.settings.limit ?? 0;
  return lim > 0 ? Math.min(GOLD_AT_S, lim / 2) : GOLD_AT_S;
}

/**
 * Золотая поляна: в самом центре карты прорастает богатое поле трюфелей — повод выйти из-за стен
 * и драться за середину. Только на песке (траву и камень не трогаем: их клиент не получает в кадре).
 */
function goldGlade(G: Game): void {
  G.gold = true;
  const cx = MW / 2;
  const cy = MH / 2;
  for (let y = Math.floor(cy - GOLD_R); y <= Math.ceil(cy + GOLD_R); y++)
    for (let x = Math.floor(cx - GOLD_R); x <= Math.ceil(cx + GOLD_R); x++) {
      if (x < 0 || y < 0 || x >= MW || y >= MH) continue;
      const i = y * MW + x;
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d > GOLD_R || G.map.terr[i] !== SAND || G.occ[i]) continue;
      if (!(G.map.tru0[i] > 0) && G.map.fields.indexOf(i) < 0) G.map.fields.push(i);
      G.map.tru[i] = Math.max(G.map.tru[i], Math.round(400 + 900 * (1 - d / (GOLD_R + 0.5))));
      G.truDirty.add(i);
    }
  // старое сообщение «проросла грибница» — новые телефоны по месту (центр) пишут «золотая поляна»
  msg(G, 'bloom', -1, 'good', cx * T, cy * T);
}

function bloom(G: Game): void {
  for (let k = 0; k < 80; k++) {
    const cx = 6 + ((G.R() * (MW - 12)) | 0);
    const cy = 6 + ((G.R() * (MH - 12)) | 0);
    if (G.map.terr[cy * MW + cx] !== SAND || G.map.tru[cy * MW + cx] > 0) continue;
    let ok = true;
    for (const e of G.ents.values())
      if (e.cat === 'b' && Math.hypot(e.x - (cx + 0.5) * T, e.y - (cy + 0.5) * T) < 11 * T) {
        ok = false;
        break;
      }
    if (!ok) continue;
    const rad = 2.2 + G.R() * 1.3;
    const amt = 300 + G.R() * 200;
    for (let y = cy - 4; y <= cy + 4; y++)
      for (let x = cx - 4; x <= cx + 4; x++) {
        if (x < 0 || y < 0 || x >= MW || y >= MH) continue;
        const i = y * MW + x;
        const d = Math.hypot(x - cx, y - cy);
        if (d > rad || G.map.terr[i] !== SAND || G.occ[i]) continue;
        if (!(G.map.tru0[i] > 0) && G.map.fields.indexOf(i) < 0) G.map.fields.push(i);
        G.map.tru[i] = Math.max(G.map.tru[i], Math.round(120 + amt * (1 - d / (rad + 0.5))));
        G.truDirty.add(i);
      }
    G.blooms++;
    msg(G, 'bloom', -1, 'good', (cx + 0.5) * T, (cy + 0.5) * T);
    return;
  }
}

function updTower(G: Game, b: Bld): void {
  const d = B.tower;
  b.cd -= DT;
  const r = d.range! * T;
  let t = b.tgt ? (G.ents.get(b.tgt) ?? null) : null;
  if (t && edgeDist(b, t) > r) t = null;
  if (!t && (G.tick + b.id) % 5 === 0) t = nearestEnemy(G, b, r, true);
  b.tgt = t ? t.id : 0;
  if (t && b.cd <= 0) {
    b.cd = d.cd!;
    G.events.push({ e: 's', p: 2, x1: b.x | 0, y1: (b.y - 24) | 0, x2: t.x | 0, y2: t.y | 0 });
    damage(G, b, t, d.dmg! * clanMods(G.players[b.owner].clan).tdmg);
  }
}

function exitTile(G: Game, b: Bld, px: number, py: number): number {
  for (let r = 1; r <= 6; r++) {
    let best = -1;
    let bd = Infinity;
    for (let y = b.ty - r; y < b.ty + b.h + r; y++)
      for (let x = b.tx - r; x < b.tx + b.w + r; x++) {
        if (x >= b.tx && x < b.tx + b.w && y >= b.ty && y < b.ty + b.h) continue;
        if (x < 0 || y < 0 || x >= MW || y >= MH) continue;
        const i = y * MW + x;
        if (!walk(G, i, 0)) continue;
        const d = Math.hypot(tcx(i) - px, tcy(i) - py);
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
    if (best >= 0) return best;
  }
  return tileOf(b.x, b.y + b.h * T);
}

function spawnFrom(G: Game, b: Bld, k: UnitKind): Unit {
  const tp = b.rally || [(MW * T) / 2, (MH * T) / 2];
  const ti = exitTile(G, b, tp[0], tp[1]);
  const u = addUnit(G, k, b.owner, tcx(ti) + (G.R() - 0.5) * 8, tcy(ti) + (G.R() - 0.5) * 8);
  if (k !== 'harv' && b.rally) {
    u.ord = { t: 'move', am: true };
    setDest(G, u, b.rally[0], b.rally[1]);
  }
  return u;
}

function updBld(G: Game, b: Bld): void {
  const p = G.players[b.owner];
  if (b.kind === 'home') {
    if (p.credits < p.cap) p.credits = Math.min(p.cap, p.credits + HOME_INCOME * DT);
  }
  if (b.rep) {
    if (b.hp >= b.maxHp) b.rep = false;
    else if (p.credits >= 1) {
      const heal = Math.min(b.maxHp * 0.025 * DT, b.maxHp - b.hp);
      const cost = (repairCost(b.kind) * heal) / b.maxHp;
      if (p.credits >= cost) {
        b.hp += heal;
        p.credits -= cost;
      }
    }
  }
  if (b.kind === 'tower') return updTower(G, b);
  if (b.kind === 'home') {
    for (const q of p.bqs) {
      if (q.ready) continue;
      q.prog += (DT * clanMods(p.clan).bspd) / B[q.k].time!;
      if (q.prog >= 1) {
        q.prog = 1;
        q.ready = true;
        msg(G, 'bldReady', b.owner, 'good', 0, 0, { kind: q.k });
      }
    }
    if (p.upg) {
      const nt = (p.tier + 1) as 2 | 3;
      p.upg.prog += DT / UPG[nt].time;
      if (p.upg.prog >= 1) {
        p.upg = null;
        const old = b.maxHp;
        p.tier = nt;
        b.maxHp = bldMaxHp('home', p.clan, nt);
        b.hp += b.maxHp - old;
        msg(G, nt === 2 ? 'upg2' : 'upg3', b.owner, 'good');
      }
    }
  }
  if (b.loop && b.pend && b.q.length < 5 && p.credits >= U[b.pend].cost) {
    p.credits -= U[b.pend].cost;
    b.q.push(b.pend);
    b.pend = null;
  }
  if (b.q.length) {
    const k = b.q[0];
    const d = U[k];
    if (p.popUsed + d.pop > p.popCap) {
      if (!b.stall) {
        b.stall = true;
        msg(G, 'cramped', b.owner, 'bad');
      }
      return;
    }
    b.stall = false;
    b.prog += DT / d.time;
    if (b.prog >= 1) {
      b.prog = 0;
      b.q.shift();
      spawnFrom(G, b, k);
      p.popUsed += d.pop;
      if (b.loop) {
        if (p.credits >= d.cost) {
          p.credits -= d.cost;
          b.q.push(k);
        } else b.pend = k;
      }
    }
  }
}

export function recalcPop(G: Game): void {
  for (const p of G.players) {
    p.popUsed = 0;
    p.popCap = POP_BASE + TIER_POP[p.tier];
    p.yards = 0;
    p.cap = STORE_BASE;
    p.harvs = 0;
  }
  const army = G.players.map(() => 0);
  for (const e of G.ents.values()) {
    if (e.owner < 0) continue;
    const p = G.players[e.owner];
    if (e.cat === 'u') {
      p.popUsed += U[e.kind].pop;
      if (e.kind === 'harv') p.harvs++;
      else army[e.owner] += U[e.kind].cost;
    } else if (e.kind === 'trough') p.popCap += TROUGH_POP;
    else if (e.kind === 'pen' || e.kind === 'shop') p.popCap += PEN_POP;
    else if (e.kind === 'yard') p.yards++;
    else if (e.kind === 'silo') p.cap += STORE_SILO;
  }
  const lead = Math.max(...G.players.map((p, i) => (p.alive ? army[i] : 0)));
  for (const p of G.players) {
    p.popCap = Math.min(POP_MAX, p.popCap);
    p.slots = slotsOf(p.yards);
    p.behind = p.alive && lead >= 600 && army[p.slot] < lead / 2;
  }
}

/** Расталкивание: свиньи не стоят друг в друге; кабан на ходу давит пехоту. */
function separate(G: Game): void {
  const CS = 48;
  const cells = new Map<number, Unit[]>();
  for (const e of G.ents.values())
    if (e.cat === 'u') {
      const k = ((e.y / CS) | 0) * 128 + ((e.x / CS) | 0);
      let a = cells.get(k);
      if (!a) {
        a = [];
        cells.set(k, a);
      }
      a.push(e);
    }
  const mob = (e: Unit) => (e.st === 1 ? 1 : e.st === 0 ? 0.6 : e.st === 2 ? 0.3 : 0.12);
  for (const a of G.ents.values()) {
    if (a.cat !== 'u') continue;
    const cx = (a.x / CS) | 0;
    const cy = (a.y / CS) | 0;
    for (let yy = cy - 1; yy <= cy + 1; yy++)
      for (let xx = cx - 1; xx <= cx + 1; xx++) {
        const arr = cells.get(yy * 128 + xx);
        if (!arr) continue;
        for (const b of arr) {
          if (b.id <= a.id) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const rr = (a.r + b.r) * 0.8;
          const d2 = dx * dx + dy * dy;
          if (d2 >= rr * rr) continue;
          if (a.owner !== b.owner && a.owner >= 0 && b.owner >= 0 && !allied(G, a.owner, b.owner)) {
            const crusher = a.kind === 'boar' && a.st === 1 ? a : b.kind === 'boar' && b.st === 1 ? b : null;
            const vic = crusher === a ? b : crusher === b ? a : null;
            if (crusher && vic && (vic.kind === 'fork' || vic.kind === 'sling') && G.time - (crusher.crushT || 0) > 0.5 && vic.hp > 0) {
              crusher.crushT = G.time;
              G.events.push({ e: 'h', x: vic.x | 0, y: vic.y | 0 });
              damage(G, crusher, vic, 45);
            }
          }
          let d = Math.sqrt(d2);
          let nx: number;
          let ny: number;
          if (d < 0.01) {
            const ang = ((a.id * 7 + b.id * 13) % 628) / 100;
            nx = Math.cos(ang);
            ny = Math.sin(ang);
            d = 0;
          } else {
            nx = dx / d;
            ny = dy / d;
          }
          const ov = (rr - d) * 0.5;
          const wa = mob(a);
          const wb = mob(b);
          const s = wa + wb;
          tryMove(G, a, a.x - (nx * ov * wa) / s, a.y - (ny * ov * wa) / s);
          tryMove(G, b, b.x + (nx * ov * wb) / s, b.y + (ny * ov * wb) / s);
        }
      }
  }
}

/** Один шаг симуляции (DT = 50 мс). */
export function step(G: Game): void {
  G.tick++;
  G.time += DT;
  if (G.over) return;
  recalcPop(G);
  buildGrid(G);
  for (const e of G.ents.values()) {
    if (e.hp <= 0) continue;
    if (e.cat === 'u') updUnit(G, e);
    else updBld(G, e);
  }
  separate(G);
  const wolves = G.cfg.settings.wolf;
  if (wolves && !G.wolf) {
    G.wolfT -= DT;
    if (G.wolfT <= 0) {
      G.wolfT = 150 + G.R() * 60;
      spawnWolf(G);
    }
  }
  if (G.tick % 40 === 0) updZone(G);
  if (wolves && !G.boss) {
    G.bossT -= DT;
    if (G.bossT <= 15 && !G.bossSpot) {
      G.bossSpot = pickBossSpot(G);
      msg(G, 'bossSoon', -1, 'bad', (G.bossSpot[0] + 0.5) * T, (G.bossSpot[1] + 0.5) * T);
    }
    if (G.bossT <= 0) {
      const [x, y] = G.bossSpot || pickBossSpot(G);
      G.bossSpot = null;
      const b = addUnit(G, 'boss', -1, (x + 0.5) * T, (y + 0.5) * T);
      b.life = BOSS_LIFE;
      G.boss = b.id;
      G.events.push({ e: 'w', x: b.x | 0, y: b.y | 0 });
      msg(G, 'bossOut', -1, 'bad', b.x, b.y);
    }
  }
  if (G.tick % 100 === 0) {
    for (const i of G.map.fields) {
      if (G.map.tru[i] < G.map.tru0[i] && !G.hres[i] && G.map.terr[i] === SAND) {
        G.map.tru[i] = Math.min(G.map.tru0[i], G.map.tru[i] + 6);
        G.truDirty.add(i);
      }
    }
  }
  if (!G.gold && G.time >= goldAt(G)) goldGlade(G);
  G.bloomT -= DT;
  if (G.bloomT <= 0) {
    G.bloomT = 160 + G.R() * 90;
    if (G.blooms < 10) bloom(G);
  }
  if (G.tick % 20 === 10) autoDefend(G);
  const limit = G.cfg.settings.limit ?? 0;
  if (limit > 0 && G.time >= limit) finale(G);
}

/**
 * Войска у дома сами защищают базу (раз в секунду, только у живых игроков — боты делают это в botThink):
 * свободные бойцы в DEFEND_R клетках от атакованной постройки идут туда с атакой по пути.
 */
function autoDefend(G: Game): void {
  for (const p of G.players) {
    if (p.bot || !p.alive) continue;
    const hit = ownBlds(G, p.slot).find((b) => G.time - b.lastHit < 2);
    if (!hit) continue;
    const ids: number[] = [];
    for (const e of G.ents.values())
      if (e.cat === 'u' && e.owner === p.slot && e.kind !== 'harv' && e.ord.t === 'idle' && !e.tgt && Math.hypot(e.x - hit.x, e.y - hit.y) < DEFEND_R * T)
        ids.push(e.id);
    if (ids.length) applyCmd(G, p.slot, { t: 'move', ids, x: hit.x, y: hit.y, am: true });
  }
}

/**
 * Сила базы: что стоит всё живое у игрока — войско, хрюкомбайны, постройки (дом — по уровню) — плюс трюфели в закромах.
 * По ней решается финал матча (settings.limit), её же показывает клиент в последние минуты.
 */
export function power(G: Game, slot: number): number {
  const p = G.players[slot];
  if (!p?.alive) return 0;
  let v = p.credits;
  for (const e of G.ents.values()) {
    if (e.owner !== slot || e.hp <= 0) continue;
    if (e.cat === 'u') v += U[e.kind].cost;
    else v += e.kind === 'home' ? 1500 * p.tier : B[e.kind].cost;
  }
  return Math.round(v);
}

/** Время вышло: побеждает самая сильная база, при равенстве — ничья. */
function finale(G: Game): void {
  if (G.over) return;
  let best = -1;
  let bv = -1;
  let tie = false;
  // в кооперативе меряются команды: сила команды — сумма её баз, засчитывается первому живому из команды
  const counted = new Set<number>();
  for (const p of G.players) {
    if (!p.alive) continue;
    let v: number;
    if (G.cfg.settings.coop) {
      if (counted.has(p.slot)) continue;
      v = 0;
      for (const q of G.players)
        if (q.alive && allied(G, p.slot, q.slot)) {
          counted.add(q.slot);
          v += power(G, q.slot);
        }
    } else v = power(G, p.slot);
    if (v > bv) {
      bv = v;
      best = p.slot;
      tie = false;
    } else if (v === bv) tie = true;
  }
  G.over = true;
  G.winner = tie ? -1 : best;
  if (G.winner >= 0) msg(G, 'win', -1, 'good', 0, 0, { nick: G.players[G.winner].nick });
  else msg(G, 'draw', -1, 'good');
}

/* ---------- Размещение построек ---------- */

type Rect = Pick<Bld, 'tx' | 'ty' | 'w' | 'h'>;

/** Можно ли поставить постройку: трава, свободно, не дальше 6 клеток от своих построек. */
export function canPlaceRaw(terr: Uint8Array, occ: Int32Array, own: readonly Rect[], k: BldKind, tx: number, ty: number, margin: boolean): boolean {
  const d = B[k];
  if (tx < 0 || ty < 0 || tx + d.w > MW || ty + d.h > MH) return false;
  for (let y = ty; y < ty + d.h; y++)
    for (let x = tx; x < tx + d.w; x++) {
      const i = y * MW + x;
      if (terr[i] !== GRASS || occ[i]) return false;
    }
  let near = false;
  for (const b of own) {
    const gx = Math.max(b.tx - (tx + d.w), tx - (b.tx + b.w), 0);
    const gy = Math.max(b.ty - (ty + d.h), ty - (b.ty + b.h), 0);
    if (Math.max(gx, gy) <= 6) {
      near = true;
      break;
    }
  }
  if (!near) return false;
  if (margin)
    for (let y = ty - 1; y <= ty + d.h; y++)
      for (let x = tx - 1; x <= tx + d.w; x++) {
        if (x < 0 || y < 0 || x >= MW || y >= MH) continue;
        const i = y * MW + x;
        if (occ[i] || terr[i] === ROCK) return false;
      }
  return true;
}

/** Дёрн 2×2: на песке у своих построек, не на трюфелях, камнях и постройках. */
export function canTurfRaw(terr: Uint8Array, occ: Int32Array, tru: Float32Array, own: readonly Rect[], tx: number, ty: number): boolean {
  if (tx < 0 || ty < 0 || tx + 2 > MW || ty + 2 > MH) return false;
  let sand = 0;
  for (let y = ty; y < ty + 2; y++)
    for (let x = tx; x < tx + 2; x++) {
      const i = y * MW + x;
      if (terr[i] === ROCK || occ[i] || tru[i] >= 1) return false;
      if (terr[i] === SAND) sand++;
    }
  if (!sand) return false;
  for (const b of own) {
    const gx = Math.max(b.tx - (tx + 2), tx - (b.tx + b.w), 0);
    const gy = Math.max(b.ty - (ty + 2), ty - (b.ty + b.h), 0);
    if (Math.max(gx, gy) <= 6) return true;
  }
  return false;
}

export function ownBlds(G: Game, slot: number): Bld[] {
  const a: Bld[] = [];
  for (const e of G.ents.values()) if (e.cat === 'b' && e.owner === slot) a.push(e);
  return a;
}

export function canPlace(G: Game, slot: number, k: BldKind, tx: number, ty: number, margin: boolean): boolean {
  return canPlaceRaw(G.map.terr, G.occ, ownBlds(G, slot), k, tx, ty, margin);
}

function pushOut(G: Game, b: Bld): void {
  for (const e of G.ents.values()) {
    if (e.cat !== 'u') continue;
    const i = tileOf(e.x, e.y);
    if (G.occ[i] !== b.id) continue;
    const j = nearestWalk(G, i, e.mode, i);
    if (j >= 0) {
      e.x = tcx(j);
      e.y = tcy(j);
      e.path = null;
    }
  }
}

function formationTiles(G: Game, x: number, y: number, n: number): number[] {
  let s = tileOf(x, y);
  if (!walk(G, s, 0)) {
    s = nearestWalk(G, s, 0, s);
    if (s < 0) return [tileOf(x, y)];
  }
  const out = [s];
  const seen = new Set([s]);
  for (let k = 0; k < out.length && out.length < n; k++) {
    const i = out[k];
    const ix = i % MW;
    const iy = (i / MW) | 0;
    for (const [dx, dy] of NEIGH8) {
      const nx = ix + dx;
      const ny = iy + dy;
      if (nx < 0 || ny < 0 || nx >= MW || ny >= MH) continue;
      const j = ny * MW + nx;
      if (seen.has(j) || !walk(G, j, 0)) continue;
      seen.add(j);
      out.push(j);
      if (out.length >= n) break;
    }
  }
  return out;
}
const NEIGH8 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
] as const;

/* ---------- Команды игроков ---------- */

function ownUnits(G: Game, slot: number, ids: unknown): Unit[] {
  const a: Unit[] = [];
  if (!Array.isArray(ids)) return a;
  for (const id of ids.slice(0, 80)) {
    const e = G.ents.get(id as number);
    if (e && e.cat === 'u' && e.owner === slot) a.push(e);
  }
  return a;
}

const isBldKind = (k: unknown): k is BldKind => typeof k === 'string' && Object.prototype.hasOwnProperty.call(B, k);
const isUnitKind = (k: unknown): k is UnitKind => typeof k === 'string' && Object.prototype.hasOwnProperty.call(U, k);

/** Применить команду игрока. Команда приходит с телефона, поэтому каждое поле проверяется здесь. */
export function applyCmd(G: Game, slot: number, c: Cmd): void {
  const p = G.players[slot];
  if (!p || !p.alive || G.over || !c || typeof c !== 'object') return;
  switch (c.t) {
    case 'move': {
      const us = ownUnits(G, slot, c.ids);
      if (!us.length) return;
      const x = +c.x;
      const y = +c.y;
      if (!isFinite(x) || !isFinite(y)) return;
      const tiles = formationTiles(G, x, y, us.length);
      us.sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y));
      const exact = walk(G, tileOf(x, y), 0);
      us.forEach((u, i) => {
        const ti = tiles[Math.min(i, tiles.length - 1)];
        const px = i === 0 && exact ? x : tcx(ti);
        const py = i === 0 && exact ? y : tcy(ti);
        u.ord = { t: 'move', am: !!c.am };
        u.flee = false;
        u.tgt = 0;
        if (u.kind === 'harv') {
          unreserve(G, u);
          u.ord.am = false;
        }
        setDest(G, u, px, py);
      });
      return;
    }
    case 'attack': {
      const t = G.ents.get(c.target);
      if (!t || t.owner === slot || allied(G, slot, t.owner)) return;
      for (const u of ownUnits(G, slot, c.ids)) {
        if (u.kind === 'harv') continue;
        u.ord = { t: 'attack' };
        u.tgt = t.id;
        u.repT = 0;
        u.path = null;
      }
      return;
    }
    case 'harvest': {
      const ti = (c.ty | 0) * MW + (c.tx | 0);
      if (ti < 0 || ti >= N || G.map.tru[ti] < 1) return;
      for (const u of ownUnits(G, slot, c.ids)) {
        if (u.kind !== 'harv') continue;
        unreserve(G, u);
        u.stay = false;
        u.flee = false;
        u.ord = { t: 'idle' };
        u.ht = ti;
        G.hres[ti] = u.id;
        setDest(G, u, tcx(ti), tcy(ti));
        u.hs = 'go';
      }
      return;
    }
    case 'return': {
      // на склад: сдать, что везёт (пустой — просто доехать), и ждать там — спасти от волков и врагов
      for (const u of ownUnits(G, slot, c.ids))
        if (u.kind === 'harv') {
          unreserve(G, u);
          u.ord = { t: 'idle' };
          u.stay = true;
          u.flee = false;
          u.path = null;
          u.hs = 'ret';
        }
      return;
    }
    case 'stop': {
      for (const u of ownUnits(G, slot, c.ids)) {
        u.ord = { t: 'idle' };
        u.tgt = 0;
        u.path = null;
        u.gx = u.x;
        u.gy = u.y;
        if (u.kind === 'harv') {
          // «Стоп» у хрюкомбайна — снова за работу (и после склада тоже)
          unreserve(G, u);
          u.stay = false;
          u.flee = false;
          u.hs = 'seek';
          u.hwait = 4;
        }
      }
      return;
    }
    case 'build': {
      if (!isBldKind(c.k) || c.k === 'home') return;
      const d = B[c.k];
      if (p.bqs.length >= p.slots || p.credits < d.cost) return;
      if (d.tier && p.tier < d.tier) return;
      if (d.req && !ownBlds(G, slot).some((b) => b.kind === d.req)) return;
      if (c.k === 'yard' && ownBlds(G, slot).filter((b) => b.kind === 'yard').length + p.bqs.filter((q) => q.k === 'yard').length >= MAX_YARDS) return;
      p.credits -= d.cost;
      p.bqs.push({ k: c.k, prog: 0, ready: false });
      return;
    }
    case 'cancelBuild': {
      let i = -1;
      for (let j = p.bqs.length - 1; j >= 0; j--)
        if (!c.k || p.bqs[j].k === c.k) {
          i = j;
          break;
        }
      if (i >= 0) {
        p.credits += B[p.bqs[i].k].cost;
        p.bqs.splice(i, 1);
      }
      return;
    }
    case 'place': {
      const qi = p.bqs.findIndex((q) => q.ready && q.k === c.k);
      if (qi < 0) return;
      const tx = c.tx | 0;
      const ty = c.ty | 0;
      if (!canPlace(G, slot, c.k, tx, ty, false)) return;
      const b = addBuilding(G, c.k, slot, tx, ty);
      p.bqs.splice(qi, 1);
      p.st.built++;
      G.events.push({ e: 'b', x: b.x | 0, y: b.y | 0, w: b.w });
      pushOut(G, b);
      if (c.k === 'silo') {
        const u = spawnFrom(G, b, 'harv');
        u.hs = 'seek';
      }
      return;
    }
    case 'train': {
      const b = G.ents.get(c.bid);
      if (!b || b.cat !== 'b' || b.owner !== slot) return;
      const list = TRAIN[b.kind];
      if (!list || !isUnitKind(c.k) || !list.includes(c.k)) return;
      const d = U[c.k];
      if (d.tier && p.tier < d.tier) return;
      if (b.q.length >= 5 || p.credits < d.cost) return;
      p.credits -= d.cost;
      b.q.push(c.k);
      b.lastK = c.k;
      return;
    }
    case 'loop': {
      const b = G.ents.get(c.bid);
      if (!b || b.cat !== 'b' || b.owner !== slot) return;
      const list = TRAIN[b.kind];
      if (!list) return;
      b.loop = !b.loop;
      b.pend = null;
      if (b.loop && !b.q.length) {
        const k = isUnitKind(c.k) && list.includes(c.k) ? c.k : b.lastK || list[0];
        const d = U[k];
        if (!(d.tier && p.tier < d.tier)) {
          if (p.credits >= d.cost) {
            p.credits -= d.cost;
            b.q.push(k);
          } else b.pend = k;
          b.lastK = k;
        }
      }
      return;
    }
    case 'untrain': {
      const b = G.ents.get(c.bid);
      if (!b || b.cat !== 'b' || b.owner !== slot || !b.q.length) return;
      const k = b.q.pop()!;
      p.credits += U[k].cost;
      if (!b.q.length) {
        b.prog = 0;
        b.stall = false;
        b.loop = false;
        b.pend = null;
      }
      return;
    }
    case 'upgrade': {
      if (p.tier >= 3 || p.upg) return;
      const up = UPG[(p.tier + 1) as 2 | 3];
      if (p.credits < up.cost) return;
      p.credits -= up.cost;
      p.upg = { prog: 0 };
      return;
    }
    case 'rally': {
      const b = G.ents.get(c.bid);
      if (!b || b.cat !== 'b' || b.owner !== slot || !TRAIN[b.kind]) return;
      const x = +c.x;
      const y = +c.y;
      if (!isFinite(x) || !isFinite(y)) return;
      b.rally = [x | 0, y | 0];
      return;
    }
    case 'sell': {
      const b = G.ents.get(c.bid);
      if (!b || b.cat !== 'b' || b.owner !== slot || b.kind === 'home') return;
      let refund = Math.floor((B[b.kind].cost * 0.5 * b.hp) / b.maxHp);
      for (const k of b.q) refund += U[k].cost;
      p.credits += refund;
      removeEnt(G, b);
      return;
    }
    case 'turf': {
      const tx = c.tx | 0;
      const ty = c.ty | 0;
      if (p.credits < TURF_COST || !canTurfRaw(G.map.terr, G.occ, G.map.tru, ownBlds(G, slot), tx, ty)) return;
      p.credits -= TURF_COST;
      const tiles: number[] = [];
      for (let y = ty; y < ty + 2; y++)
        for (let x = tx; x < tx + 2; x++) {
          const i = y * MW + x;
          if (G.map.terr[i] === SAND) {
            G.map.terr[i] = GRASS;
            tiles.push(i);
            G.turf.push(i);
          }
        }
      G.events.push({ e: 'g', tiles });
      return;
    }
    case 'repair': {
      const b = G.ents.get(c.bid);
      if (!b || b.cat !== 'b' || b.owner !== slot) return;
      b.rep = b.rep ? false : b.hp < b.maxHp;
      return;
    }
    case 'surrender': {
      eliminate(G, slot);
      return;
    }
    case 'ability': {
      const p = G.players[slot];
      if (!p.alive || G.time - p.ab < ABIL_CD) return;
      p.ab = G.time;
      // Наф-Наф «Стены»: постройки сразу чинятся на долю прочности
      if (p.clan === 2) for (const b of ownBlds(G, slot)) b.hp = Math.min(b.maxHp, b.hp + b.maxHp * ABIL.walls);
      return;
    }
  }
}
