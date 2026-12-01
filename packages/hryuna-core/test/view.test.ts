import { describe, expect, it } from 'vitest';
import { advance, applyFrame, newGame, shadowGame, viewer, visibility, MW, N, T } from '../src';
import type { Game, HFrame } from '../src';

const bots = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 'b' + i, nick: 'B' + i, clan: i % 4, bot: true }));
const tile = (x: number, y: number) => Math.min(95, Math.max(0, (y / T) | 0)) * MW + Math.min(95, Math.max(0, (x / T) | 0));

/** Матч ботов с четырьмя «телефонами»: кадр каждые 2 шага (10 в секунду), как будет на сервере. */
function run(seed: number, ticks: number, check: (G: Game, S: Game[], vis: Uint8Array[], frames: HFrame[]) => void): { G: Game; S: Game[]; bytes: number; n: number } {
  const G = newGame(seed, bots(4));
  const vs = [0, 1, 2, 3].map((s) => viewer(G, s));
  const S = [0, 1, 2, 3].map(() => shadowGame(G.cfg));
  let bytes = 0;
  let n = 0;
  for (let t = 0; t < ticks && !G.over; t++) {
    advance(G);
    for (const v of vs) v.collect(G.events);
    G.events.length = 0;
    if (t % 2 && t < ticks - 1 && !G.over) continue;
    const frames = vs.map((v) => v.frame());
    frames.forEach((f, s) => {
      const wire = JSON.stringify(f);
      bytes += wire.length;
      n++;
      applyFrame(S[s], JSON.parse(wire) as HFrame, s);
      S[s].events.length = 0;
    });
    check(
      G,
      S,
      [0, 1, 2, 3].map((s) => visibility(G, s)),
      frames,
    );
  }
  return { G, S, bytes, n };
}

describe('сетевой матч: поле зрения', () => {
  it('телефон не знает лишнего: чужие юниты только на виду, чужих денег и очередей нет', () => {
    let checks = 0;
    run(7, 6000, (G, S, vis, frames) => {
      for (let s = 0; s < 4; s++) {
        for (const e of S[s].ents.values()) {
          if (e.owner === s || e.id === G.boss) continue;
          if (e.cat === 'u') {
            const g = G.ents.get(e.id);
            expect(g, `игрок ${s} держит погибшего ${e.id}`).toBeDefined();
            expect(vis[s][tile(g!.x, g!.y)], `юнит ${e.id} у игрока ${s} вне поля зрения`).toBe(1);
          }
          else expect(e.q.length, 'чужая очередь обучения').toBe(0);
        }
        for (const p of S[s].players) if (p.slot !== s) expect(p.credits).toBe(1500);
        const wire = JSON.stringify(frames[s]);
        // сообщения — только свои и общие
        for (const ev of frames[s].ev) if (ev.e === 'm') expect([s, -1]).toContain(ev.to);
        expect(wire).not.toMatch(/"credits":(?!\d)/);
        checks++;
      }
    });
    expect(checks).toBeGreaterThan(1000);
  }, 60000);

  it('что видно — совпадает с сервером: свои целиком, чужие на виду, карта на виду', () => {
    const { G, S, bytes, n } = run(11, 6000, () => undefined);
    for (let s = 0; s < 4; s++) {
      const vis = visibility(G, s);
      for (const e of G.ents.values()) {
        const seen = e.owner === s || e.id === G.boss || (e.cat === 'u' ? vis[tile(e.x, e.y)] : true);
        if (!seen || e.cat === 'b') continue;
        const m = S[s].ents.get(e.id);
        expect(m, `игрок ${s} не видит ${e.kind} ${e.id}`).toBeDefined();
        expect(Math.abs(m!.x - e.x)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(m!.hp - e.hp)).toBeLessThanOrEqual(0.5);
      }
      for (const b of G.ents.values()) if (b.cat === 'b' && b.owner === s) expect(S[s].ents.get(b.id)?.hp).toBe(Math.round(b.hp));
      expect(S[s].players[s].credits).toBe(Math.floor(G.players[s].credits));
      for (let i = 0; i < N; i++) {
        if (!vis[i]) continue;
        expect(S[s].map.terr[i]).toBe(G.map.terr[i]);
        expect(S[s].map.tru[i]).toBe(Math.round(G.map.tru[i]));
      }
    }
    // трафик: в среднем меньше 2 КБ JSON на кадр (до сжатия), 10 кадров в секунду
    expect(bytes / n).toBeLessThan(2048);
  }, 60000);

  it('переподключение: после reset кадр полный, телефон с нуля видит то же', () => {
    const G = newGame(3, bots(4));
    const v = viewer(G, 0);
    for (let t = 0; t < 2400; t++) {
      advance(G);
      G.events.length = 0;
      if (t % 2 === 0) v.frame();
    }
    v.reset();
    const S = shadowGame(G.cfg);
    applyFrame(S, v.frame(), 0);
    const own = [...G.ents.values()].filter((e) => e.owner === 0).map((e) => e.id).sort();
    const got = [...S.ents.values()].filter((e) => e.owner === 0).map((e) => e.id).sort();
    expect(got).toEqual(own);
    expect(S.players[0].credits).toBe(Math.floor(G.players[0].credits));
  });
});
