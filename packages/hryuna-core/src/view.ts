import { addBuilding, addUnit, allied, createGame } from './sim';
import { B, BK, MH, MW, N, T, U, UK } from './rules';
import type { BldKind, UnitKind } from './rules';
import type { Bld, BuildSlot, Game, GameConfig, GameEvent, Player, Unit } from './types';

/**
 * Что видит игрок в сетевом матче. Матч считает сервер, телефону уходит только поле зрения его
 * поросят и построек (туман войны — на сервере, а не в телефоне): иначе подправленный клиент
 * увидел бы всю карту и чужие деньги. Устроено как у Массовки (packages/net — «никто не знает
 * лишнего»), но проще: кадр 10 раз в секунду, только то, что изменилось.
 *
 * Сервер: viewer(G, slot) → frame() после каждого кадра. Телефон: shadowGame(cfg) → applyFrame().
 * Публичное всем: ники и кланы, кто жив и уровень дома (видно в итогах), Матёрый Волк (его полоса
 * здоровья — над картой у всех, место объявляют сообщением).
 */

/** Юнит: [0, id, вид, владелец, x, y, hp, maxHp, st, face, груз, ярость]. */
/** Постройка: [1, id, вид, владелец, tx, ty, hp, maxHp, ремонт, простой, (своя: прогресс‰, повтор, ...очередь)]. */
export type ERec = number[];

/** Своё: деньги, население, стройка — только хозяину. */
export interface MeRec {
  credits: number;
  alive: boolean;
  tier: number;
  popUsed: number;
  popCap: number;
  bqs: BuildSlot[];
  slots: number;
  yards: number;
  upg: { prog: number } | null;
  alertT: number;
  cap: number;
  fullT: number;
  harvs: number;
  st: Player['st'];
  /** Способность клана: когда включал (новое поле — старые вкладки его не ждут). */
  ab?: number;
}

export interface HFrame {
  tick: number;
  /** Игровое время, секунды (тысячные). */
  time: number;
  /** Новое и изменившееся в поле зрения. */
  up: ERec[];
  /** Пропало из виду: юнит ушёл в туман или погиб, постройку видно разрушенной. */
  del: number[];
  me?: MeRec;
  /** Кто жив и уровень дома — по игрокам: [жив 0/1, уровень]. */
  ps?: [number, number][];
  /** Клетки, которые изменились на виду: [клетка, тип, ...] и [клетка, трюфели, ...]. */
  terr?: number[];
  tru?: number[];
  ev: GameEvent[];
  /** Матёрый Волк: id (0 — нет) и место будущего появления. */
  boss?: [number, [number, number] | null];
  /** Матч окончен: победитель (-1 — ничья). */
  over?: number;
}

const q = (v: number) => Math.round(v);

function unitRec(u: Unit): ERec {
  return [0, u.id, UK.indexOf(u.kind), u.owner, q(u.x), q(u.y), q(u.hp), u.maxHp, u.st, u.face, q(u.load), u.rage ? 1 : 0];
}

function bldRec(b: Bld, own: boolean): ERec {
  const r = [1, b.id, BK.indexOf(b.kind), b.owner, b.tx, b.ty, q(b.hp), q(b.maxHp), b.rep ? 1 : 0, b.stall ? 1 : 0];
  if (own) r.push(Math.floor(b.prog * 1000), b.loop ? 1 : 0, ...b.q.map((k) => UK.indexOf(k)));
  return r;
}

function meRec(p: Player): MeRec {
  return {
    credits: Math.floor(p.credits),
    alive: p.alive,
    tier: p.tier,
    popUsed: p.popUsed,
    popCap: p.popCap,
    bqs: p.bqs.map((s) => ({ k: s.k, prog: Math.floor(s.prog * 1000) / 1000, ready: s.ready })),
    slots: p.slots,
    yards: p.yards,
    upg: p.upg ? { prog: Math.floor(p.upg.prog * 1000) / 1000 } : null,
    alertT: p.alertT,
    cap: p.cap,
    fullT: p.fullT,
    harvs: p.harvs,
    st: { ...p.st, harv: Math.floor(p.st.harv) },
    ab: p.ab,
  };
}

/** Поле зрения игрока: те же круги, что рисует туман на телефоне. Выбыл или матч кончился — видно всё. */
export function visibility(G: Game, slot: number, out: Uint8Array = new Uint8Array(N)): Uint8Array {
  out.fill(0);
  const me = G.players[slot];
  if (!me || !me.alive || G.over) return out.fill(1);
  const mark = (x: number, y: number, r: number) => {
    const cx = (x / T) | 0;
    const cy = (y / T) | 0;
    const r2 = r * r;
    for (let dy = -r; dy <= r; dy++) {
      const yy = cy + dy;
      if (yy < 0 || yy >= MH) continue;
      for (let dx = -r; dx <= r; dx++) {
        const xx = cx + dx;
        if (xx < 0 || xx >= MW || dx * dx + dy * dy > r2) continue;
        out[yy * MW + xx] = 1;
      }
    }
  };
  for (const e of G.ents.values()) {
    // в кооперативе обзор общий: союзник видит то же, что и ты
    if (e.owner !== slot && !allied(G, e.owner, slot)) continue;
    if (e.cat === 'u') mark(e.x, e.y, U[e.kind].sight);
    else mark(e.x, e.y, B[e.kind].sight + 1);
  }
  return out;
}

const tileAt = (x: number, y: number) => Math.min(MH - 1, Math.max(0, (y / T) | 0)) * MW + Math.min(MW - 1, Math.max(0, (x / T) | 0));

function bldSeen(vis: Uint8Array, b: { tx: number; ty: number; kind: BldKind }): boolean {
  const d = B[b.kind];
  for (let y = b.ty; y < b.ty + d.h; y++) for (let x = b.tx; x < b.tx + d.w; x++) if (vis[y * MW + x]) return true;
  return false;
}

function eventSeen(vis: Uint8Array, ev: GameEvent, slot: number): GameEvent | null {
  switch (ev.e) {
    case 'm':
      return ev.to === -1 || ev.to === slot ? ev : null;
    case 's':
      return vis[tileAt(ev.x1, ev.y1)] || vis[tileAt(ev.x2, ev.y2)] ? ev : null;
    case 'g': {
      const tiles = ev.tiles.filter((i) => vis[i]);
      return tiles.length ? { e: 'g', tiles } : null;
    }
    default:
      return vis[tileAt(ev.x, ev.y)] ? ev : null;
  }
}

export interface Viewer {
  readonly slot: number;
  /** События шагов с прошлого кадра: сервер складывает G.events после каждого шага. */
  collect(events: readonly GameEvent[]): void;
  /** Кадр для телефона: всё, что изменилось в поле зрения с прошлого кадра. */
  frame(): HFrame;
  /** Начать заново (переподключение): следующий кадр — полный. */
  reset(): void;
}

/** Состояние одного зрителя на сервере: что ему уже отправлено. */
export function viewer(G: Game, slot: number): Viewer {
  const vis = new Uint8Array(N);
  let sent = new Map<number, string>();
  let terr0 = new Uint8Array(N);
  let tru0 = new Uint16Array(N);
  let me0 = '';
  let ps0 = '';
  let boss0 = '';
  let overSent = false;
  let pending: GameEvent[] = [];
  const base = () => {
    // телефон строит карту из зерна сам: отличия считаются от карты начала матча
    const g0 = createGame(G.cfg);
    terr0 = Uint8Array.from(g0.map.terr);
    tru0 = Uint16Array.from(g0.map.tru, q);
  };
  base();
  return {
    slot,
    collect(events) {
      for (const ev of events) pending.push(ev);
      // долгий обрыв — не копить бесконечно: старые вспышки и выстрелы не нужны
      if (pending.length > 2000) pending = pending.slice(-500);
    },
    reset() {
      sent = new Map();
      me0 = ps0 = boss0 = '';
      overSent = false;
      pending = [];
      base();
    },
    frame() {
      visibility(G, slot, vis);
      const up: ERec[] = [];
      const del: number[] = [];
      const seenNow = new Set<number>();
      for (const e of G.ents.values()) {
        const own = e.owner === slot;
        let show: boolean;
        if (e.cat === 'u') show = own || e.id === G.boss || !!vis[tileAt(e.x, e.y)];
        else show = own || bldSeen(vis, e);
        if (!show) continue;
        seenNow.add(e.id);
        const rec = e.cat === 'u' ? unitRec(e) : bldRec(e, own);
        const key = rec.join(',');
        if (sent.get(e.id) !== key) {
          sent.set(e.id, key);
          up.push(rec);
        }
      }
      for (const [id, key] of sent) {
        if (seenNow.has(id)) continue;
        const r = key.split(',').map(Number);
        if (r[0] === 1) {
          // постройка в тумане остаётся, какой её видели; пропадает, только когда видно, что её нет
          if (G.ents.has(id) || !bldSeen(vis, { tx: r[4], ty: r[5], kind: BK[r[2]] })) continue;
        }
        sent.delete(id);
        del.push(id);
      }
      const f: HFrame = { tick: G.tick, time: Math.round(G.time * 1000) / 1000, up, del, ev: [] };
      for (const ev of pending) {
        const v = eventSeen(vis, ev, slot);
        if (v) f.ev.push(v);
      }
      pending = [];
      const terr: number[] = [];
      const tru: number[] = [];
      for (let i = 0; i < N; i++) {
        if (!vis[i]) continue;
        const t = G.map.terr[i];
        if (t !== terr0[i]) {
          terr0[i] = t;
          terr.push(i, t);
        }
        const v = q(G.map.tru[i]);
        if (v !== tru0[i]) {
          tru0[i] = v;
          tru.push(i, v);
        }
      }
      if (terr.length) f.terr = terr;
      if (tru.length) f.tru = tru;
      const me = meRec(G.players[slot]);
      const mk = JSON.stringify(me);
      if (mk !== me0) {
        me0 = mk;
        f.me = me;
      }
      const ps = G.players.map((p): [number, number] => [p.alive ? 1 : 0, p.tier]);
      const pk = JSON.stringify(ps);
      if (pk !== ps0) {
        ps0 = pk;
        f.ps = ps;
      }
      const boss: [number, [number, number] | null] = [G.boss, G.bossSpot];
      const bk = JSON.stringify(boss);
      if (bk !== boss0) {
        boss0 = bk;
        f.boss = boss;
      }
      if (G.over && !overSent) {
        overSent = true;
        f.over = G.winner;
      }
      return f;
    },
  };
}

/**
 * Матч на телефоне в сетевой игре: та же карта из зерна, а постройки, юниты и деньги — только из кадров
 * сервера. Сцена рисует его так же, как песочницу (G.ents, G.players, G.map), но шагов не делает.
 */
export function shadowGame(cfg: GameConfig): Game {
  const S = createGame(cfg);
  S.ents.clear();
  S.occ.fill(0);
  S.nid = 1;
  return S;
}

function fillOcc(S: Game, b: { tx: number; ty: number; kind: BldKind }, id: number): void {
  const d = B[b.kind];
  for (let y = b.ty; y < b.ty + d.h; y++) for (let x = b.tx; x < b.tx + d.w; x++) S.occ[y * MW + x] = id;
}

/** Применить кадр сервера к теневому матчу. События кладёт в S.events — сцена разберёт их как в песочнице. */
export function applyFrame(S: Game, f: HFrame, slot: number): void {
  S.tick = f.tick;
  S.time = f.time;
  for (const id of f.del) {
    const e = S.ents.get(id);
    if (!e) continue;
    if (e.cat === 'b' && S.occ[e.ty * MW + e.tx] === id) fillOcc(S, e, 0);
    S.ents.delete(id);
  }
  for (const r of f.up) {
    const id = r[1];
    let e = S.ents.get(id);
    if (r[0] === 0) {
      const kind: UnitKind = UK[r[2]];
      if (!e || e.cat !== 'u' || e.kind !== kind) {
        S.nid = id;
        e = addUnit(S, kind, r[3], r[4], r[5]);
      }
      const u = e as Unit;
      u.owner = r[3];
      u.x = r[4];
      u.y = r[5];
      u.hp = r[6];
      u.maxHp = r[7];
      u.st = r[8] as Unit['st'];
      u.face = r[9] as 1 | -1;
      u.load = r[10];
      u.rage = !!r[11];
    } else {
      const kind: BldKind = BK[r[2]];
      if (!e || e.cat !== 'b' || e.kind !== kind) {
        S.nid = id;
        // владелец мог быть неизвестен (чужой) — addBuilding считает прочность по клану: перепишем ниже
        e = addBuilding(S, kind, r[3], r[4], r[5]);
      }
      const b = e as Bld;
      b.owner = r[3];
      b.hp = r[6];
      b.maxHp = r[7];
      b.rep = !!r[8];
      b.stall = !!r[9];
      if (r[3] === slot && r.length > 10) {
        b.prog = r[10] / 1000;
        b.loop = !!r[11];
        b.q = r.slice(12).map((k) => UK[k]);
      }
      fillOcc(S, b, id);
    }
  }
  if (f.me) Object.assign(S.players[slot], f.me);
  if (f.ps) f.ps.forEach(([alive, tier], i) => {
    if (!S.players[i]) return;
    S.players[i].alive = !!alive;
    S.players[i].tier = tier;
  });
  if (f.terr) for (let k = 0; k < f.terr.length; k += 2) S.map.terr[f.terr[k]] = f.terr[k + 1];
  if (f.tru)
    for (let k = 0; k < f.tru.length; k += 2) {
      S.map.tru[f.tru[k]] = f.tru[k + 1];
      S.truDirty.add(f.tru[k]);
    }
  if (f.boss) {
    S.boss = f.boss[0];
    S.bossSpot = f.boss[1];
  }
  if (f.over !== undefined) {
    S.over = true;
    S.winner = f.over;
  }
  for (const ev of f.ev) S.events.push(ev);
}
