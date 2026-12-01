import { botThink } from './bots';
import { applyCmd, createGame, step } from './sim';
import type { Cmd, Game, GameConfig, GameSettings, PlayerSpec } from './types';

/** Длина матча: 15 минут, потом побеждает самая сильная база (sim.ts › power). */
export const MATCH_LIMIT_S = 900;

export const DEFAULT_SETTINGS: GameSettings = { credits: 1500, fog: true, wolf: true, limit: MATCH_LIMIT_S };

export function newGame(seed: number, players: PlayerSpec[], settings: Partial<GameSettings> = {}): Game {
  const cfg: GameConfig = { seed: seed >>> 0, players, settings: { ...DEFAULT_SETTINGS, ...settings } };
  return createGame(cfg);
}

/**
 * Такт матча, как у хоста в прототипе: команды игроков → боты (каждый раз в секунду, вразнобой) → шаг.
 * События шага остаются в G.events — их забирает тот, кто рисует или рассылает.
 */
export function advance(G: Game, cmds: readonly (readonly [number, Cmd])[] = []): void {
  for (const [slot, c] of cmds) applyCmd(G, slot, c);
  for (const p of G.players) if (p.bot && p.alive && G.tick % 20 === (p.slot * 5) % 20) botThink(G, p);
  step(G);
}

/** Короткий отпечаток состояния: одно зерно и те же команды → тот же отпечаток. */
export function fingerprint(G: Game): string {
  let h = 2166136261;
  const mix = (v: number) => {
    h ^= Math.round(v * 16) | 0;
    h = Math.imul(h, 16777619);
  };
  mix(G.tick);
  for (const e of G.ents.values()) {
    mix(e.id);
    mix(e.x);
    mix(e.y);
    mix(e.hp);
  }
  for (const p of G.players) mix(p.credits);
  return (h >>> 0).toString(16);
}
