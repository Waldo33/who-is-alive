import { describe, expect, it } from 'vitest';
import { ABIL_CD, GRASS, MW, abilOn, PEN_POP, POP_BASE, ROCK, U, addBuilding, addUnit, advance, recalcPop, fingerprint, genMap, newGame, power } from '../src';
import type { Game, GameEvent } from '../src';

const bots = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 'b' + i, nick: 'B' + i, clan: i % 4, bot: true }));

function run(G: Game, ticks: number, onEv?: (e: GameEvent) => void): void {
  for (let i = 0; i < ticks && !G.over; i++) {
    advance(G);
    if (onEv) for (const e of G.events) onEv(e);
    G.events.length = 0;
  }
}

describe('карта', () => {
  it('одно зерно — одна карта, четыре старта зеркальны', () => {
    const a = genMap(42);
    const b = genMap(42);
    expect(Array.from(a.terr)).toEqual(Array.from(b.terr));
    expect(a.fields.length).toBeGreaterThan(100);
    for (let y = 0; y < 96; y++)
      for (let x = 0; x < 96; x++) expect(a.terr[y * MW + x]).toBe(a.terr[(95 - y) * MW + (95 - x)]);
  });
  it('у дома трава, а не камень', () => {
    const m = genMap(7);
    for (let y = 8; y < 11; y++) for (let x = 8; x < 11; x++) expect(m.terr[y * MW + x]).toBe(GRASS);
    expect(m.terr[9 * MW + 9]).not.toBe(ROCK);
  });
});

describe('матч', () => {
  it('одно зерно → один и тот же матч', () => {
    const a = newGame(123, bots(4));
    const b = newGame(123, bots(4));
    run(a, 1200);
    run(b, 1200);
    expect(fingerprint(a)).toBe(fingerprint(b));
    const c = newGame(124, bots(4));
    run(c, 1200);
    expect(fingerprint(c)).not.toBe(fingerprint(a));
  });

  it('боты строятся, копают и держат инварианты', () => {
    const G = newGame(5, bots(4));
    let built = 0;
    run(G, 20 * 240, (e) => {
      if (e.e === 'b') built++;
    });
    expect(built).toBeGreaterThan(4);
    for (const p of G.players) {
      expect(p.credits).toBeGreaterThanOrEqual(0);
      expect(p.credits).toBeLessThanOrEqual(p.cap + 1e-6);
      expect(p.st.harv).toBeGreaterThan(0);
    }
    for (const e of G.ents.values()) {
      expect(Number.isFinite(e.x) && Number.isFinite(e.y)).toBe(true);
      expect(e.hp).toBeGreaterThan(0);
    }
  });

  it('чужая команда не трогает чужих свиней', () => {
    const G = newGame(9, bots(2));
    const enemy = [...G.ents.values()].find((e) => e.cat === 'u' && e.owner === 1)!;
    const before = [enemy.x, enemy.y];
    for (let i = 0; i < 40; i++) advance(G, i === 0 ? [[0, { t: 'move', ids: [enemy.id], x: 10, y: 10 }]] : []);
    expect(enemy.cat === 'u' && enemy.ord.t).not.toBe('move');
    expect([enemy.x, enemy.y]).not.toEqual([10, 10]);
    expect(before.length).toBe(2);
  });

  it('мусор вместо команды не роняет симуляцию', () => {
    const G = newGame(3, [{ id: 'me', nick: 'Я', clan: 0 }, ...bots(1)]);
    const junk = [{ t: 'build', k: '__proto__' }, { t: 'train', bid: 1, k: 'boss' }, { t: 'move', ids: 'x', x: NaN, y: 1 }, null, { t: 'place', k: 'home', tx: 1e9, ty: -5 }];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect(() => advance(G, junk.map((c) => [0, c as any] as const))).not.toThrow();
    expect(G.players[0].credits).toBeCloseTo(1500.075, 3); // только доход дома за шаг
  });

  it('передышка: боты не идут волной на игрока, пока она идёт', () => {
    const G = newGame(777, [{ id: 'me', nick: 'Я', clan: 0 }, ...bots(3)], { peace: 300 });
    let hits = 0;
    const home0 = [...G.ents.values()].find((e) => e.cat === 'b' && e.kind === 'home' && e.owner === 0)!;
    for (let i = 0; i < 20 * 290; i++) {
      advance(G);
      for (const e of G.events) if (e.e === 'm' && e.k === 'baseAttacked' && e.to === 0) hits++;
      G.events.length = 0;
    }
    expect(hits).toBe(0);
    expect(home0.hp).toBe(home0.maxHp);
    expect(G.players[0].alive).toBe(true);
    const home = [...G.ents.values()].find((e) => e.cat === 'b' && e.kind === 'home' && e.owner === 0)!;
    expect(home.hp).toBe(home.maxHp);
  });
});

describe('хрюкомбайн', () => {
  const me = () => newGame(11, [{ id: 'me', nick: 'Я', clan: 0 }, ...bots(1)], { peace: 300 });
  const myHarv = (G: Game) => [...G.ents.values()].find((e) => e.cat === 'u' && e.kind === 'harv' && e.owner === 0) as Extract<Game['ents'] extends Map<number, infer E> ? E : never, { cat: 'u' }>;

  it('«На склад»: сдаёт трюфели и ждёт у склада, за трюфелями не едет; тап по трюфелям — снова в работу', () => {
    const G = me();
    run(G, 20 * 20); // поработал
    const h = myHarv(G);
    expect(h.load).toBeGreaterThan(0);
    advance(G, [[0, { t: 'return', ids: [h.id] }]]);
    run(G, 20 * 60);
    expect(h.hs).toBe('park');
    expect(h.load).toBe(0);
    const at = [h.x, h.y];
    run(G, 20 * 30);
    expect([h.x, h.y]).toEqual(at);
    const ti = G.map.tru.findIndex((v) => v >= 50);
    advance(G, [[0, { t: 'harvest', ids: [h.id], tx: ti % MW, ty: Math.floor(ti / MW) }]]);
    run(G, 20 * 60);
    expect(h.hs).not.toBe('park');
    expect(h.load).toBeGreaterThan(0);
  });

  it('увели руками — ждёт на месте; «Стоп» — снова за трюфели', () => {
    const G = me();
    const h = myHarv(G);
    advance(G, [[0, { t: 'move', ids: [h.id], x: h.x + 32, y: h.y }]]);
    run(G, 20 * 20);
    expect(h.hs).toBe('park');
    advance(G, [[0, { t: 'stop', ids: [h.id] }]]);
    run(G, 20 * 40);
    expect(h.hs).not.toBe('park');
  });

  it('бьют в поле — бежит к складу и сам возвращается к трюфелям, когда стало тихо', () => {
    const G = me();
    const h = myHarv(G);
    for (let i = 0; i < 20 * 60 && h.hs !== 'harv'; i++) run(G, 1);
    expect(h.hs).toBe('harv');
    h.lastHit = G.time; // удар (как от волка): damage() ставит lastHit
    run(G, 20 * 3);
    expect(h.flee).toBe(true);
    expect(['ret', 'toS', 'unl', 'park']).toContain(h.hs);
    let parked = false;
    for (let i = 0; i < 20 * 14; i++) {
      run(G, 1);
      if (h.hs === 'park') parked = true;
    }
    expect(parked).toBe(true);
    expect(h.load).toBe(0);
    run(G, 20 * 5); // 15 секунд тишины прошли — снова за работу
    expect(h.flee).toBe(false);
    expect(h.hs).not.toBe('park');
  });

  it('стоит дешевле: 300', () => {
    expect(U.harv.cost).toBe(300);
  });
});

describe('финал и сложность', () => {
  it('время вышло — матч кончается, побеждает сильнейшая база', () => {
    const G = newGame(31, bots(4), { limit: 60 });
    run(G, 20 * 61);
    expect(G.over).toBe(true);
    const best = Math.max(...G.players.map((p) => power(G, p.slot)));
    expect(G.winner).toBeGreaterThanOrEqual(0);
    expect(power(G, G.winner)).toBe(best);
  });

  it('по умолчанию матч длится 15 минут, limit 0 — без финала', () => {
    expect(newGame(1, bots(2)).cfg.settings.limit).toBe(900);
    const G = newGame(32, bots(2), { limit: 0, wolf: false });
    run(G, 20 * 30);
    expect(G.over).toBe(false);
  });

  it('лёгкие боты копают медленнее злых', () => {
    const dug = (b: 0 | 2) => {
      const G = newGame(40, bots(4), { bots: b, wolf: false });
      run(G, 20 * 180);
      return G.players.reduce((a, p) => a + p.st.harv, 0);
    };
    expect(dug(0)).toBeLessThan(dug(2) * 0.8);
  });
});

describe('экономика', () => {
  it('свинарник сам даёт место войску', () => {
    const G = newGame(50, bots(2), { wolf: false });
    recalcPop(G);
    const cap0 = G.players[0].popCap;
    expect(cap0).toBe(POP_BASE);
    const home = [...G.ents.values()].find((e) => e.cat === 'b' && e.kind === 'home' && e.owner === 0)!;
    addBuilding(G, 'pen', 0, (home as { tx: number }).tx + 4, (home as { ty: number }).ty + 4);
    recalcPop(G);
    expect(G.players[0].popCap).toBe(cap0 + PEN_POP);
  });

  it('погиб хрюкомбайн — треть цены назад', () => {
    const G = newGame(51, bots(2), { wolf: false });
    const p = G.players[0];
    p.credits = 0;
    const h = [...G.ents.values()].find((e) => e.cat === 'u' && e.kind === 'harv' && e.owner === 0)!;
    const foe = addUnit(G, 'fork', 1, h.x + 20, h.y);
    h.hp = 1;
    advance(G, [[1, { t: 'attack', ids: [foe.id], target: h.id }]]);
    for (let i = 0; i < 200 && G.ents.has(h.id); i++) advance(G);
    expect(G.ents.has(h.id)).toBe(false);
    expect(p.credits).toBeGreaterThanOrEqual(Math.floor(U.harv.cost / 3));
  });

  it('отстающий: войско меньше половины, чем у лидера', () => {
    const G = newGame(52, bots(2), { wolf: false });
    const home = [...G.ents.values()].find((e) => e.cat === 'b' && e.kind === 'home' && e.owner === 1)!;
    for (let i = 0; i < 6; i++) addUnit(G, 'boar', 1, home.x + 40 + i * 10, home.y + 60);
    recalcPop(G);
    expect(G.players[0].behind).toBe(true);
    expect(G.players[1].behind).toBe(false);
  });
});

describe('способность клана и защита базы', () => {
  it('способность: включается сразу, потом ждёт перезарядку; Наф-Наф чинит постройки', () => {
    const G = newGame(60, [{ id: 'me', nick: 'Я', clan: 2 }, { id: 'x', nick: 'X', clan: 3 }], { wolf: false });
    const home = [...G.ents.values()].find((e) => e.cat === 'b' && e.kind === 'home' && e.owner === 0)!;
    home.hp = home.maxHp / 2;
    advance(G, [[0, { t: 'ability' }]]);
    expect(home.hp).toBeGreaterThan(home.maxHp / 2 + home.maxHp * 0.25);
    const t0 = G.players[0].ab;
    advance(G, [[0, { t: 'ability' }]]);
    expect(G.players[0].ab).toBe(t0);
    advance(G, [[1, { t: 'ability' }]]);
    expect(abilOn(G, 1, 3)).toBe(true);
    run(G, 20 * 11);
    expect(abilOn(G, 1, 3)).toBe(false);
    run(G, 20 * ABIL_CD);
    advance(G, [[0, { t: 'ability' }]]);
    expect(G.players[0].ab).toBeGreaterThan(t0);
  });

  it('свободные бойцы у дома сами идут на тех, кто бьёт базу', () => {
    const G = newGame(61, [{ id: 'me', nick: 'Я', clan: 0 }, ...bots(1)], { wolf: false });
    const home = [...G.ents.values()].find((e) => e.cat === 'b' && e.kind === 'home' && e.owner === 0)!;
    const guard = addUnit(G, 'fork', 0, home.x + 5 * 32, home.y);
    run(G, 20);
    expect(guard.ord.t).toBe('idle');
    home.lastHit = G.time;
    run(G, 21);
    expect(guard.ord.t).toBe('move');
    expect(guard.ord.am).toBe(true);
  });
});

describe('режимы', () => {
  it('быстрый бой: у всех сразу свинарник и отряд', () => {
    const G = newGame(70, bots(4), { army: true, limit: 300, peace: 0 });
    for (const p of G.players) {
      const mine = [...G.ents.values()].filter((e) => e.owner === p.slot);
      expect(mine.some((e) => e.cat === 'b' && e.kind === 'pen')).toBe(true);
      expect(mine.filter((e) => e.cat === 'u' && e.kind !== 'harv').length).toBeGreaterThanOrEqual(12);
    }
    run(G, 20 * 301);
    expect(G.over).toBe(true);
  });
});

