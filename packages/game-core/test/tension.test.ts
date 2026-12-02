import { describe, expect, it } from 'vitest';
import { AiPlayer, MatchSim, bossDoor, bossWatching, hasSanity, hasSlots, inBossCone, makeConfig, roundMod } from '../src';
import type { GameConfig } from '../src';
import type { CrowdKind, WorldEvent } from '../src';

const players = ['a', 'b', 'c', 'd'].map((pid, i) => ({ pid, name: pid, color: i }));
const KINDS: CrowdKind[] = ['freeze', 'jump', 'dance'];

/**
 * Матч, который начинается обычным дублем: не «Купальской ночью» (она занимает весь матч)
 * и не «Казино» (вместо жестов там «Крутка»).
 */
function dayMatch(cfg: GameConfig, seed: number, ps = players): MatchSim {
  for (let s = seed; ; s++) {
    const sim = new MatchSim(cfg, ps, s);
    if (!hasSanity(sim.theme) && !hasSlots(sim.theme)) return sim;
  }
}

function runUntil(sim: MatchSim, pred: () => boolean, maxTicks = 20 * 200): void {
  for (let i = 0; i < maxTicks && !pred(); i++) sim.tick();
}

/** Доступ к закрытому для настройки сценария (только в тестах). */
type Inner = { round: number; crowdCount: number; mod: number; scheduleCrowd(from: number): void };
const inner = (sim: MatchSim) => sim as unknown as Inner;

describe('Напряжение: новые механики', () => {
  it('звёзды выходят по одной: в начале одна, на поле не больше двух', () => {
    const sim = new MatchSim(makeConfig({ roundMods: false, botStarTakeChance: 0 }), players, 41);
    runUntil(sim, () => sim.phase === 'play');
    sim.tick();
    expect(sim.world.stars.size).toBe(1);
    let most = 0;
    let second = -1;
    for (let i = 0; i < 20 * 30 && sim.phase === 'play'; i++) {
      sim.tick();
      most = Math.max(most, sim.world.stars.size);
      if (second < 0 && sim.world.stars.size >= 2) second = sim.world.time - sim.playStart;
    }
    expect(most).toBeLessThanOrEqual(sim.cfg.maxStars);
    expect(second).toBeGreaterThanOrEqual(sim.cfg.starRespawnSec * 1000 - 100);
  });

  it('три звезды не сгорают, даже если собравшего вычислили: у него крадут очко', () => {
    const play = (caught: boolean) => {
      const sim = dayMatch(makeConfig({ roundMods: false }), 42, players.slice(0, 3));
      runUntil(sim, () => sim.phase === 'play');
      sim.tick();
      const a = sim.playerRound('a')!;
      if (caught) {
        // вычислил вырезанный — меткой «?» по ходу дубля
        const c = sim.playerRound('c')!;
        c.alive = false;
        c.diedAt = sim.world.time;
        sim.world.push({ t: 'remove', eid: c.eid, cause: 'player', at: sim.world.time });
        sim.intent('c', { k: 'accuse', eid: a.eid });
        sim.tick();
      }
      a.stars = sim.cfg.starsToWin - 1;
      const e = sim.world.get(a.eid)!;
      const st = [...sim.world.stars.values()][0];
      e.x = st.x;
      e.y = st.y;
      runUntil(sim, () => sim.phase === 'reveal');
      expect(sim.summary?.endReason ?? (sim as unknown as { endReason: string }).endReason).toBe('stars');
      runUntil(sim, () => sim.phase === 'results' || sim.phase === 'reveal');
      runUntil(sim, () => !!sim.summary);
      return sim.summary!.points['a'];
    };
    expect(play(false).stars).toBe(2);
    const caught = play(true);
    expect(caught.stars).toBe(2);
    expect(caught.survive).toBe(1);
    expect(caught.stolen).toBe(-1);
  });

  it('статисты тоже берут звёзды — подбор звезды не доказывает, что это игрок', () => {
    let byBots = 0;
    let byPlayers = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const sim = new MatchSim(makeConfig(), players, 500 + seed);
      players.forEach((p, i) => sim.addAgent(new AiPlayer(p.pid, seed * 10 + i)));
      sim.world.listeners.push((ev) => {
        if (ev.t !== 'star_taken') return;
        if (sim.pr.some((p) => p.eid === ev.eid)) byPlayers++;
        else byBots++;
      });
      runUntil(sim, () => sim.phase === 'match_end', 20 * 60 * 12);
    }
    expect(byBots).toBeGreaterThan(0);
    expect(byPlayers).toBeGreaterThan(0);
  });

  it('первый дубль матча — без «Условий съёмки», дальше они бывают', () => {
    const sim = dayMatch(makeConfig({ roundModChance: 1 }), 77);
    expect(sim.mod).toBe(0);
    players.forEach((p, i) => sim.addAgent(new AiPlayer(p.pid, 70 + i)));
    runUntil(sim, () => sim.round === 2, 20 * 60 * 5);
    expect(sim.round).toBe(2);
    expect(sim.mod).toBeGreaterThan(0);
    if (roundMod(sim.mod) === 'onehit') for (const p of sim.pr) expect(p.attacksLeft).toBe(1);
  });

  it('нарастание: к концу дубля команды чаще', () => {
    const first: number[] = [];
    const last: number[] = [];
    for (let seed = 1; seed <= 12; seed++) {
      const sim = new MatchSim(makeConfig({ roundMods: false }), players, 900 + seed);
      const shows: number[] = [];
      sim.world.listeners.push((ev) => ev.t === 'crowd' && shows.push(ev.resumeAt));
      runUntil(sim, () => sim.phase === 'reveal', 20 * 120);
      if (shows.length < 3) continue;
      first.push(shows[1] - shows[0]);
      last.push(shows[shows.length - 1] - shows[shows.length - 2]);
    }
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(first.length).toBeGreaterThan(5);
    expect(avg(last)).toBeLessThan(avg(first));
  });

  it('«Толпа решает»: жест не назван, перед ним толпа разогревается, большинство ботов делает kind', () => {
    const sim = new MatchSim(makeConfig({ crowdVoteChance: 1 }), players, 41);
    runUntil(sim, () => sim.phase === 'play');
    const pe = new Set(sim.pr.map((p) => p.eid));
    const log: WorldEvent[] = [];
    sim.world.listeners.push((ev) => log.push(ev));
    inner(sim).round = 2;
    inner(sim).crowdCount = 1;
    inner(sim).scheduleCrowd(sim.world.time);
    runUntil(sim, () => !!sim.world.crowd);
    const c = sim.world.crowd!;
    expect(c.vote).toBe(true);
    // разогрев: в 3 с до команды — жест настроения (или тишина перед «замри»)
    const lead = log.filter((e) => e.at >= c.showAt - 3100 && e.at < c.showAt);
    if (c.kind === 'freeze') expect(lead.filter((e) => e.t === 'stop').length).toBeGreaterThan(3);
    else expect(lead.filter((e) => e.t === 'act' && e.kind === c.kind && !pe.has(e.eid)).length).toBeGreaterThan(3);
    // после паузы: большинство ботов — kind, но не все
    runUntil(sim, () => sim.world.time > c.resumeAt + 400);
    const acts = log.filter((e): e is Extract<WorldEvent, { t: 'act' }> => e.t === 'act' && e.at >= c.resumeAt && e.at <= c.resumeAt + 350 && !pe.has(e.eid) && KINDS.includes(e.kind as CrowdKind));
    const share = acts.filter((e) => e.kind === c.kind).length / acts.length;
    expect(acts.length).toBeGreaterThan(15);
    expect(share).toBeGreaterThan(0.45);
    expect(share).toBeLessThan(0.9);
    // за неугаданный жест в «Толпа решает» прожектора нет
    runUntil(sim, () => sim.world.time > c.windowEnd + 800);
    expect(log.some((e) => e.t === 'spot' && e.at > c.showAt)).toBe(false);
  });

  it('прожектор: над не повторившим жест — круг со смещённым центром; повторившие вовремя — без него', () => {
    const sim = dayMatch(makeConfig({ roundMods: false, botQuirkPerMin: 0 }), 52, players);
    runUntil(sim, () => sim.phase === 'play');
    const spots: Extract<WorldEvent, { t: 'spot' }>[] = [];
    sim.world.listeners.push((ev) => ev.t === 'spot' && spots.push(ev));
    runUntil(sim, () => !!sim.world.crowd);
    const c = sim.world.crowd!;
    for (const pid of ['a', 'c', 'd']) sim.intent(pid, { k: 'crowd', kind: c.kind });
    runUntil(sim, () => sim.world.time > c.windowEnd + 900);
    expect(spots).toHaveLength(1);
    const b = sim.world.get(sim.playerRound('b')!.eid)!;
    expect(Math.hypot(spots[0].x - b.x, spots[0].y - b.y)).toBeLessThanOrEqual(sim.cfg.spotJitter + 1);
    expect(spots[0].r).toBe(sim.cfg.spotRadius);
    expect(sim.playerRound('b')!.alive).toBe(true);
  });

  it('«Жёсткий дубль»: не повторил или ошибся — вырезан, опоздавший — только подсвечен', () => {
    const sim = dayMatch(makeConfig({ roundMods: false }), 63, players);
    runUntil(sim, () => sim.phase === 'play');
    inner(sim).mod = 1; // hard
    runUntil(sim, () => !!sim.world.crowd);
    const c = sim.world.crowd!;
    const wrong = KINDS.find((k) => k !== c.kind)!;
    sim.intent('a', { k: 'crowd', kind: c.kind });
    sim.intent('b', { k: 'crowd', kind: wrong });
    runUntil(sim, () => sim.world.time >= c.resumeAt + 200);
    sim.intent('d', { k: 'crowd', kind: c.kind }); // опоздал, но повторил
    runUntil(sim, () => sim.world.time > c.windowEnd + 900);
    expect(sim.playerRound('a')!.alive).toBe(true);
    expect(sim.playerRound('b')!.alive).toBe(false);
    expect(sim.playerRound('c')!.alive).toBe(false);
    expect(sim.playerRound('d')!.alive).toBe(true);
  });

  it('«Жёсткие съёмки» (strictCrowd): весь матч не повторил названный жест — вырезан, даже без «Жёсткого дубля»', () => {
    const sim = dayMatch(makeConfig({ roundMods: false, strictCrowd: true }), 7, players);
    runUntil(sim, () => sim.phase === 'play');
    const a = sim.playerRound('a')!;
    runUntil(sim, () => !!sim.world.crowd && !sim.world.crowd.vote);
    const c = sim.world.crowd!;
    // a не нажал ничего — после окна ответа он вырезан
    runUntil(sim, () => sim.world.time > c.windowEnd + 1500);
    expect(a.alive).toBe(false);
  });

  it('«Хлопушка»: вырезанный тайно загадывает жест (не назван, толпа разогревается); живой не может; перезарядка', () => {
    const sim = new MatchSim(makeConfig({ roundMods: false }), players, 84);
    runUntil(sim, () => sim.phase === 'play');
    const a = sim.playerRound('a')!;
    const b = sim.playerRound('b')!;
    const ea = sim.world.get(a.eid)!;
    const eb = sim.world.get(b.eid)!;
    eb.x = ea.x + 5;
    eb.y = ea.y;
    sim.intent('a', { k: 'attack', eid: b.eid });
    sim.tick();
    sim.tick();
    expect(b.alive).toBe(false);
    // живой не подаёт
    const crowds: WorldEvent[] = [];
    sim.world.listeners.push((ev) => ev.t === 'crowd' && crowds.push(ev));
    runUntil(sim, () => sim.ghostCrowdAt() !== null);
    sim.intent('a', { k: 'clap', kind: 'jump' });
    sim.tick();
    expect(crowds).toHaveLength(0);
    sim.intent('b', { k: 'clap', kind: 'jump' });
    sim.tick();
    expect(b.clapsLeft).toBe(sim.cfg.ghostClaps - 1);
    // пока загаданный жест не начался, вторую «Хлопушку» не принимают
    sim.notices = [];
    sim.intent('b', { k: 'clap', kind: 'dance' });
    sim.tick();
    expect(sim.notices.some((n) => n.t === 'denied' && n.reason === 'not_now')).toBe(true);
    // жест начинается после разогрева толпы — не назван и помечен как загаданный вырезанным
    const t0 = sim.world.time;
    runUntil(sim, () => crowds.length > 0);
    expect(sim.world.time - t0).toBeGreaterThanOrEqual(sim.cfg.crowdMoodLeadMs - 100);
    const c = crowds[0] as { kind: string; vote?: boolean; ghost?: boolean };
    expect(c.kind).toBe('jump');
    expect(c.vote).toBe(true);
    expect(c.ghost).toBe(true);
    expect(b.clapsLeft).toBe(sim.cfg.ghostClaps - 1);
  });

  it('жест от вырезанного: не угадавших подсвечивает прожектор, но не вырезает даже в «Жёстком дубле»', () => {
    const sim = new MatchSim(makeConfig({ roundMods: false, botQuirkPerMin: 0 }), players, 87);
    runUntil(sim, () => sim.phase === 'play');
    inner(sim).mod = 1; // hard
    const b = sim.playerRound('b')!;
    b.alive = false;
    sim.world.get(b.eid)!.alive = false;
    const spots: Extract<WorldEvent, { t: 'spot' }>[] = [];
    sim.world.listeners.push((ev) => ev.t === 'spot' && spots.push(ev));
    runUntil(sim, () => sim.ghostCrowdAt() !== null);
    sim.intent('b', { k: 'clap', kind: 'jump' });
    sim.tick();
    runUntil(sim, () => !!sim.world.crowd?.ghost);
    const c = sim.world.crowd!;
    spots.length = 0;
    sim.intent('a', { k: 'crowd', kind: 'jump' }); // угадал
    sim.intent('c', { k: 'crowd', kind: 'dance' }); // не угадал
    // d не нажал ничего
    runUntil(sim, () => sim.world.time > c.windowEnd + 900);
    const near = (pid: string) => {
      const e = sim.world.get(sim.playerRound(pid)!.eid)!;
      return spots.some((s) => Math.hypot(s.x - e.x, s.y - e.y) <= sim.cfg.spotJitter + 1);
    };
    expect(spots).toHaveLength(2);
    expect(near('c')).toBe(true);
    expect(near('d')).toBe(true);
    for (const pid of ['a', 'c', 'd']) expect(sim.playerRound(pid)!.alive).toBe(true);
  });

  it('«Хлопушка» с отдачей: поймала в луч игрока — вырезанному +1 в итогах дубля', () => {
    const sim = dayMatch(makeConfig({ roundMods: false, botQuirkPerMin: 0 }), 87);
    runUntil(sim, () => sim.phase === 'play');
    const b = sim.playerRound('b')!;
    b.alive = false;
    sim.world.get(b.eid)!.alive = false;
    runUntil(sim, () => sim.ghostCrowdAt() !== null);
    sim.intent('b', { k: 'clap', kind: 'jump' });
    sim.tick();
    runUntil(sim, () => !!sim.world.crowd?.ghost);
    const c = sim.world.crowd!;
    sim.intent('a', { k: 'crowd', kind: 'jump' });
    sim.intent('c', { k: 'crowd', kind: 'jump' });
    sim.intent('d', { k: 'crowd', kind: 'dance' }); // не угадал — пойман «Хлопушкой»
    runUntil(sim, () => sim.world.time > c.windowEnd + 900);
    expect(b.clapCatch).toBe(true);
    runUntil(sim, () => sim.phase === 'reveal' || sim.phase === 'results', 20 * 400);
    expect(sim.summary!.points.b.clap).toBe(1);
  });

  it('«Месть»: выбил того, кто вырезал тебя в прошлом дубле, — +1', () => {
    const sim = dayMatch(makeConfig({ roundMods: false, accuseSec: 1 }), 88, players.slice(0, 3));
    const cut = (by: string, victim: string) => {
      const a = sim.playerRound(by)!;
      const v = sim.playerRound(victim)!;
      const ea = sim.world.get(a.eid)!;
      const ev = sim.world.get(v.eid)!;
      ev.x = ea.x + 5;
      ev.y = ea.y;
      sim.intent(by, { k: 'attack', eid: v.eid });
      sim.tick();
      sim.tick();
      expect(v.alive).toBe(false);
    };
    runUntil(sim, () => sim.phase === 'play');
    cut('a', 'b');
    runUntil(sim, () => sim.phase === 'results', 20 * 400);
    expect(sim.summary!.points.b.revenge ?? 0).toBe(0);
    runUntil(sim, () => sim.phase === 'play', 20 * 400);
    runUntil(sim, () => !sim.world.isFrozen() && sim.world.time - sim.playStart > 3000);
    cut('b', 'a');
    runUntil(sim, () => sim.phase === 'results', 20 * 400);
    expect(sim.summary!.points.b.revenge).toBe(1);
  });

  it('«Досъёмка»: людей в кадре не осталось, только ИИ — дубль кончается за 12 с', () => {
    const sim = dayMatch(makeConfig({ roundMods: false }), 89, players.slice(0, 3));
    sim.addAgent(new AiPlayer('b', 5));
    sim.addAgent(new AiPlayer('c', 6));
    runUntil(sim, () => sim.phase === 'play');
    runUntil(sim, () => sim.world.time - sim.playStart > 5000);
    expect(sim.wrapUp).toBe(false);
    const a = sim.playerRound('a')!;
    a.alive = false;
    sim.world.get(a.eid)!.alive = false;
    sim.tick();
    expect(sim.wrapUp).toBe(true);
    const t0 = sim.world.time;
    expect(sim.plannedPlayEnd - t0).toBeLessThanOrEqual(12_000);
    runUntil(sim, () => sim.phase !== 'play');
    // пауза стоп-кадра может чуть отодвинуть конец — но не на минуту
    expect(sim.world.time - t0).toBeLessThan(20_000);
  });

  it('«Досъёмка» не включается, пока в кадре есть человек', () => {
    const sim = dayMatch(makeConfig({ roundMods: false }), 90, players.slice(0, 3));
    sim.addAgent(new AiPlayer('c', 6));
    runUntil(sim, () => sim.phase === 'play');
    const a = sim.playerRound('a')!;
    a.alive = false;
    sim.world.get(a.eid)!.alive = false;
    sim.tick();
    expect(sim.playerRound('b')!.alive).toBe(true);
    expect(sim.wrapUp).toBe(false);
  });

  it('«Хлопушка» во время команды толпы встаёт в очередь, а не «не сейчас»; перед сужением — уже нельзя', () => {
    const sim = dayMatch(makeConfig({ roundMods: false }), 85);
    runUntil(sim, () => sim.phase === 'play');
    const b = sim.playerRound('b')!;
    b.alive = false;
    sim.world.get(b.eid)!.alive = false;
    const crowds: { kind: string; ghost?: boolean; at: number }[] = [];
    sim.world.listeners.push((ev) => ev.t === 'crowd' && crowds.push(ev as never));
    // идёт обычная команда — раньше тут был отказ
    runUntil(sim, () => sim.crowdWindowOpen());
    const busy = sim.world.crowd!;
    sim.notices = [];
    sim.intent('b', { k: 'clap', kind: 'dance' });
    sim.tick();
    expect(sim.notices.some((n) => n.t === 'denied')).toBe(false);
    expect(b.clapsLeft).toBe(sim.cfg.ghostClaps - 1);
    // загаданный жест — следующая команда: после окна текущей и полного разогрева толпы
    runUntil(sim, () => crowds.some((c) => c.ghost));
    const g = crowds.find((c) => c.ghost)!;
    expect(g.kind).toBe('dance');
    expect(g.at).toBeGreaterThanOrEqual(busy.windowEnd + 2000 + sim.cfg.crowdMoodLeadMs);
    // за ~23 с до конца команд уже не будет — «Хлопушку» не принимают
    runUntil(sim, () => sim.world.time >= b.clapAt && sim.ghostCrowdAt() === null);
    expect(sim.phase).toBe('play');
    sim.notices = [];
    sim.intent('b', { k: 'clap', kind: 'jump' });
    sim.tick();
    expect(sim.notices.some((n) => n.t === 'denied' && n.reason === 'not_now')).toBe(true);
  });

  it('«Хлопушка» доступна почти весь дубль: доля времени, когда кнопки открыты, до сужения', () => {
    const sim = new MatchSim(makeConfig({ roundMods: false }), players, 86);
    runUntil(sim, () => sim.phase === 'play');
    let open = 0;
    let total = 0;
    while (sim.phase === 'play' && !sim.zoneStarted) {
      if (sim.world.time > sim.plannedPlayEnd - sim.cfg.zoneStartBeforeEndSec * 1000 - 3000 - sim.cfg.crowdMoodLeadMs - 400) break;
      total++;
      if (sim.ghostCrowdAt() !== null) open++;
      sim.tick();
    }
    expect(open / total).toBeGreaterThan(0.95);
  });

  it('ночь Майами: кто бил, видно всем (attacker в hit) и на «Лёгкой»; днём — тайна', () => {
    const hitOf = (kids: boolean, twist: boolean) => {
      const sim = new MatchSim(makeConfig({ roundMods: false, fixedTheme: 5, kidsMode: kids }), players, 91);
      runUntil(sim, () => sim.phase === 'play');
      if (twist) sim.world.push({ t: 'twist', on: true, at: sim.world.time });
      sim.tick();
      expect(sim.world.twist).toBe(twist);
      const a = sim.playerRound('a')!;
      const b = sim.playerRound('b')!;
      const ea = sim.world.get(a.eid)!;
      const eb = sim.world.get(b.eid)!;
      eb.x = ea.x + 5;
      eb.y = ea.y;
      const hits: WorldEvent[] = [];
      sim.world.listeners.push((ev) => ev.t === 'hit' && hits.push(ev));
      sim.intent('a', { k: 'attack', eid: b.eid });
      sim.tick();
      sim.tick();
      expect(hits).toHaveLength(1);
      return hits[0] as Extract<WorldEvent, { t: 'hit' }>;
    };
    expect(hitOf(false, true).attacker).toBeDefined();
    expect(hitOf(false, false).attacker).toBeUndefined();
    // «Лёгкая» (kidsMode) не прячет замах: кровь выключает только «Без насилия» на устройстве
    expect(hitOf(true, true).attacker).toBeDefined();
    expect(hitOf(true, false).attacker).toBeUndefined();
  });

  it('офис: до подвала бить нельзя, в подвале — 10 ударов на весь дубль, второй подвал не пополняет', () => {
    const sim = new MatchSim(makeConfig({ fixedTheme: 4 }), players, 93);
    runUntil(sim, () => sim.phase === 'play');
    sim.tick();
    expect(sim.world.twist).toBe(false);
    const a = sim.playerRound('a')!;
    const b = sim.playerRound('b')!;
    expect(a.attacksLeft).toBe(0);
    const near = () => {
      const ea = sim.world.get(a.eid)!;
      const eb = sim.world.get(b.eid)!;
      eb.x = ea.x + 5;
      eb.y = ea.y;
    };
    near();
    sim.notices.length = 0;
    sim.intent('a', { k: 'attack', eid: b.eid });
    sim.tick();
    expect(b.alive).toBe(true);
    expect(sim.notices.some((n) => n.t === 'denied' && n.reason === 'not_now')).toBe(true);
    // ждём подвал (расписание изнанки — из зерна)
    runUntil(sim, () => sim.world.twist);
    expect(sim.world.twist).toBe(true);
    expect(a.attacksLeft).toBe(10);
    expect(b.attacksLeft).toBe(10);
    a.attacksLeft = 4;
    runUntil(sim, () => !sim.world.twist || sim.phase !== 'play');
    // снова офис: удар не проходит, запас не тратится
    if (sim.phase === 'play') {
      near();
      sim.intent('a', { k: 'attack', eid: b.eid });
      sim.tick();
      expect(b.alive).toBe(true);
      expect(a.attacksLeft).toBe(4);
      runUntil(sim, () => sim.world.twist || sim.phase !== 'play');
      if (sim.world.twist) expect(a.attacksLeft).toBe(4);
    }
  });

  it('офис: ИИ-игроки не бьют вне подвала, а в подвале дерутся', () => {
    let calm = 0;
    let fights = 0;
    for (let seed = 0; seed < 6; seed++) {
      const sim = new MatchSim(makeConfig({ fixedTheme: 4 }), players, 700 + seed);
      for (const p of players) sim.addAgent(new AiPlayer(p.pid, 700 + seed));
      // удары игроков — по уведомлениям 'attack' (вырезанные толпой и т. п. — тоже 'hit', но не удар)
      for (let i = 0; i < 20 * 60 * 12 && sim.phase !== 'match_end'; i++) {
        // изнанка выключается событием, которое мир применяет в конце шага: смотрим на облик до шага
        const twist = sim.world.twist;
        sim.tick();
        for (const n of sim.notices) {
          if (n.t !== 'attack') continue;
          if (twist) fights++;
          else calm++;
        }
        sim.notices.length = 0;
      }
    }
    expect(calm).toBe(0);
    expect(fights).toBeGreaterThan(0);
  });

  it('шеф: подвал начинается, когда он у двери, в подвале его нет, вернулся — офис', () => {
    const sim = new MatchSim(makeConfig({ fixedTheme: 4, boss: true }), players, 95);
    runUntil(sim, () => sim.phase === 'play');
    sim.tick();
    sim.tick();
    expect(sim.world.boss).not.toBeNull();
    expect(sim.world.boss!.out).toBe(false);
    const door = bossDoor(sim.arena.width);
    runUntil(sim, () => sim.world.twist);
    const b = sim.world.boss!;
    expect(b.out).toBe(true);
    expect(Math.hypot(b.x - door.x, b.y - door.y)).toBeLessThanOrEqual(4);
    runUntil(sim, () => !sim.world.twist || sim.phase !== 'play');
    if (sim.phase === 'play') {
      sim.tick();
      expect(sim.world.boss!.out).toBe(false);
    }
  });

  it('шеф: шевельнулся в конусе — выговор (метка у всех) и минус 2 удара на подвал', () => {
    const sim = new MatchSim(makeConfig({ fixedTheme: 4, boss: true }), players, 96);
    runUntil(sim, () => sim.phase === 'play');
    runUntil(sim, () => bossWatching(sim.world.boss, sim.world.time + 50));
    const b = sim.world.boss!;
    expect(sim.world.twist).toBe(false);
    const a = sim.playerRound('a')!;
    const ea = sim.world.get(a.eid)!;
    // поставить игрока в конус и заставить идти поперёк взгляда
    const d = b.look!.dir;
    const along = 20;
    ea.x = b.x + (d === 3 ? along : d === 2 ? -along : 0);
    ea.y = b.y + (d === 0 ? along : d === 1 ? -along : 0);
    expect(inBossCone(b, d, ea.x, ea.y)).toBe(true);
    const marks: number[] = [];
    sim.world.listeners.push((ev) => ev.t === 'mark' && marks.push(ev.eid));
    sim.intent('a', { k: 'move', x: Math.round(ea.x + (d < 2 ? 6 : 0)), y: Math.round(ea.y + (d < 2 ? 0 : 6)) });
    for (let i = 0; i < 12; i++) sim.tick();
    expect(a.reprimands).toBe(1);
    expect(marks).toContain(a.eid);
    runUntil(sim, () => sim.world.twist);
    expect(a.attacksLeft).toBe(10 - 2 * a.reprimands);
    expect(sim.playerRound('b')!.attacksLeft).toBe(10 - 2 * sim.playerRound('b')!.reprimands);
  });

  it('шеф: выключен по умолчанию — в офисе его нет, удары подвала как обычно', () => {
    const sim = new MatchSim(makeConfig({ fixedTheme: 4 }), players, 98);
    runUntil(sim, () => sim.phase === 'play');
    for (let i = 0; i < 200; i++) sim.tick();
    expect(sim.world.boss).toBeNull();
    runUntil(sim, () => sim.world.twist || sim.phase !== 'play');
    if (sim.world.twist) expect(sim.playerRound('a')!.attacksLeft).toBe(10);
  });

  it('шеф: в других темах его нет', () => {
    const sim = new MatchSim(makeConfig({ fixedTheme: 0 }), players, 97);
    runUntil(sim, () => sim.phase === 'play');
    for (let i = 0; i < 200; i++) sim.tick();
    expect(sim.world.boss).toBeNull();
  });
});

describe('Первый матч новичка (cfg.newbie)', () => {
  it('стоп-кадр первых команд длиннее, потом обычный; условий съёмки нет', () => {
    const cfg = makeConfig({ newbie: true, roundModChance: 1, leadTheme: 0 });
    const sim = new MatchSim(cfg, players, 501);
    expect(sim.theme).toBe(0);
    const pauses: number[] = [];
    sim.world.listeners.push((ev: WorldEvent) => {
      if (ev.t === 'crowd' && !ev.slot && !ev.watchUntil) pauses.push(ev.resumeAt - ev.showAt);
    });
    runUntil(sim, () => sim.round >= 2 && sim.phase === 'play', 20 * 400);
    expect(sim.round).toBeGreaterThanOrEqual(2);
    expect(pauses.slice(0, 3)).toEqual([2500, 2000, cfg.crowdPauseMs]);
    expect(inner(sim).mod).toBe(0);
  });

  it('обычный матч: условия съёмки со 2-го дубля бывают, стоп-кадр обычный', () => {
    const sim = dayMatch(makeConfig({ roundModChance: 1 }), 501);
    const pauses: number[] = [];
    sim.world.listeners.push((ev: WorldEvent) => {
      if (ev.t === 'crowd' && !ev.slot && !ev.watchUntil) pauses.push(ev.resumeAt - ev.showAt);
    });
    runUntil(sim, () => sim.round >= 2 && sim.phase === 'play', 20 * 400);
    expect(pauses[0]).toBe(makeConfig().crowdPauseMs);
    if (!hasSanity(sim.theme) && !hasSlots(sim.theme)) expect(inner(sim).mod).toBeGreaterThan(0);
  });
});

describe('Первый матч новичка: одно новое правило за дубль', () => {
  const NEWBIE = { newbie: true, scoreToWin: 5, maxRounds: 3, roundSec: 50, leadTheme: 0 };
  it('площадки без изнанки, без «Награды за голову», в первом дубле нет «Кто тут актёр?», ~4 минуты', () => {
    for (const seed of [11, 12, 13, 14, 15]) {
      const sim = new MatchSim(makeConfig(NEWBIE), players, seed, 'a');
      players.forEach((p, i) => sim.addAgent(new AiPlayer(p.pid, seed * 10 + i)));
      const phases: string[] = [];
      const themes: number[] = [];
      let guard = 0;
      while (sim.phase !== 'match_end' && guard++ < 20 * 60 * 10) {
        const prev = sim.phase;
        sim.tick();
        if (sim.phase !== prev) phases.push(`${sim.round}:${sim.phase}`);
        if (sim.phase === 'countdown' && themes[sim.round - 1] === undefined) themes[sim.round - 1] = sim.theme;
        expect(sim.bountyPid).toBeNull();
      }
      expect(sim.phase).toBe('match_end');
      expect(sim.round).toBeLessThanOrEqual(3);
      expect(themes[0]).toBe(0);
      for (const th of themes) expect([0, 1, 2, 3]).toContain(th);
      expect(phases).not.toContain('1:accuse');
      expect(sim.now).toBeLessThan(4.5 * 60_000);
    }
  });
});
