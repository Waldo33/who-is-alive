/**
 * «Хрюна» — числа и правила. Перенесено из прототипа (sim.js) один к одному, тексты — в locale.
 * Координаты внутри симуляции — в «пикселях клетки» T = 32 (как в прототипе); клиент рисует в своём масштабе.
 */

export const T = 32;
export const MW = 96;
export const MH = 96;
export const N = MW * MH;
export const TPS = 20;
export const DT = 1 / TPS;

export const SAND = 0;
export const GRASS = 1;
export const ROCK = 2;
export type Terrain = typeof SAND | typeof GRASS | typeof ROCK;

export type UnitKind = 'harv' | 'fork' | 'sling' | 'cycle' | 'boar' | 'cat' | 'wolf' | 'boss';
export type BldKind = 'home' | 'silo' | 'trough' | 'pen' | 'shop' | 'tower' | 'yard';
export type Armor = 'light' | 'heavy';
export interface Mult {
  light: number;
  heavy: number;
  building: number;
}

export interface UnitDef {
  cost: number;
  hp: number;
  spd: number;
  armor: Armor;
  time: number;
  pop: number;
  r: number;
  sight: number;
  tier?: number;
  dmg?: number;
  cd?: number;
  range?: number;
  minRange?: number;
  splash?: number;
  /** Вид снаряда: 0 — жёлудь, 1 — ядро желудомёта; без поля — удар вблизи. */
  proj?: number;
  mult?: Mult;
}

export interface BldDef {
  cost: number;
  w: number;
  h: number;
  /** У дома — по уровням. */
  hp: number | readonly number[];
  time?: number;
  sight: number;
  tier?: number;
  req?: BldKind;
  dmg?: number;
  cd?: number;
  range?: number;
  mult?: Mult;
}

/** Кланы: 0 Ниф-Ниф, 1 Нуф-Нуф, 2 Наф-Наф, 3 Хрум-Хрум (описания — в словаре). */
export const CLAN_COUNT = 4;

export const U: Record<UnitKind, UnitDef> = {
  harv: { cost: 300, hp: 500, spd: 1.5, armor: 'heavy', time: 10, pop: 1, r: 13, sight: 4 },
  fork: { cost: 60, hp: 115, spd: 2.2, armor: 'light', time: 4, pop: 1, r: 9, sight: 5, dmg: 11, cd: 0.8, range: 1.1, mult: { light: 0.6, heavy: 1.15, building: 0.4 } },
  sling: { cost: 90, hp: 90, spd: 2.0, armor: 'light', time: 5, pop: 1, r: 9, sight: 6, dmg: 15, cd: 1.1, range: 5, proj: 0, mult: { light: 1.5, heavy: 0.5, building: 0.25 } },
  cycle: { cost: 200, hp: 270, spd: 3.4, armor: 'light', time: 7, pop: 2, r: 11, sight: 7, dmg: 10, cd: 0.45, range: 4, proj: 0, mult: { light: 2, heavy: 0.5, building: 0.3 } },
  boar: { cost: 320, hp: 650, spd: 1.7, armor: 'heavy', time: 9, pop: 2, r: 13, sight: 5, dmg: 38, cd: 1.4, range: 1.3, mult: { light: 1, heavy: 1.1, building: 2 } },
  cat: { cost: 500, hp: 260, spd: 1.3, armor: 'heavy', time: 14, pop: 3, r: 13, sight: 8, tier: 3, dmg: 75, cd: 3.2, range: 8, minRange: 2, splash: 1.3, proj: 1, mult: { light: 0.8, heavy: 1.2, building: 2 } },
  wolf: { cost: 0, hp: 2400, spd: 2.6, armor: 'heavy', time: 0, pop: 0, r: 16, sight: 10, dmg: 70, cd: 1, range: 1.2, mult: { light: 1, heavy: 1, building: 0 } },
  boss: { cost: 0, hp: 6000, spd: 2.1, armor: 'heavy', time: 0, pop: 0, r: 20, sight: 12, dmg: 70, cd: 1.6, range: 1.6, splash: 1.25, mult: { light: 1, heavy: 1, building: 0 } },
};

export const B: Record<BldKind, BldDef> = {
  home: { cost: 0, w: 3, h: 3, hp: [4000, 6500, 10000], sight: 7 },
  silo: { cost: 600, w: 3, h: 2, hp: 1000, time: 12, sight: 5 },
  trough: { cost: 200, w: 2, h: 2, hp: 450, time: 6, sight: 3 },
  pen: { cost: 300, w: 2, h: 2, hp: 750, time: 8, sight: 4 },
  shop: { cost: 700, w: 3, h: 3, hp: 1100, time: 16, sight: 4, tier: 2 },
  yard: { cost: 400, w: 2, h: 2, hp: 600, time: 10, sight: 4 },
  tower: { cost: 350, w: 2, h: 2, hp: 700, time: 10, sight: 7, req: 'pen', dmg: 16, cd: 1, range: 6.5, mult: { light: 1.2, heavy: 1, building: 0 } },
};

export const UK: readonly UnitKind[] = ['harv', 'fork', 'sling', 'cycle', 'boar', 'cat', 'wolf', 'boss'];
export const BK: readonly BldKind[] = ['home', 'silo', 'trough', 'pen', 'shop', 'tower', 'yard'];
/** Улучшение дома: на уровень 2 и 3. */
export const UPG: Record<2 | 3, { cost: number; time: number }> = { 2: { cost: 800, time: 25 }, 3: { cost: 1500, time: 35 } };
export const TRAIN: Partial<Record<BldKind, readonly UnitKind[]>> = { silo: ['harv'], pen: ['fork', 'sling'], shop: ['cycle', 'boar', 'cat'] };
/** Что можно строить (дом не строится). */
export const STRUCTS: readonly BldKind[] = ['silo', 'yard', 'trough', 'pen', 'shop', 'tower'];
export const POP_BASE = 10;
export const POP_MAX = 120;
export const TROUGH_POP = 8;
/** Свинарник и мастерская сами дают место войску (корыто — сверх того), чтобы не упираться в лимит. */
export const PEN_POP = 8;
/** Хрюкомбайн погиб — вернётся такая доля цены. */
export const HARV_REFUND = 1 / 3;
/** Догоняющий: войско меньше половины, чем у лидера, — склад принимает трюфелей больше на эту долю. */
export const CATCHUP_BONUS = 0.5;
/** Способность клана: раз в ABIL_CD секунд, действует ABIL_DUR секунд (кроме мгновенного ремонта Наф-Нафа). */
export const ABIL_CD = 90;
export const ABIL_DUR = 10;
/** Ниф-Ниф «Рывок» — скорость войск; Нуф-Нуф «Жатва» — копание; Наф-Наф «Стены» — постройки чинятся на долю;
 *  Хрум-Хрум «Ярость» — урон. */
export const ABIL = { dash: 1.5, harvest: 3, walls: 0.3, rage: 1.4 } as const;
/** Войска у дома сами идут на тех, кто бьёт базу: радиус от постройки, клеток. */
export const DEFEND_R = 14;
export const TIER_POP = [0, 0, 10, 20] as const;
export const MAX_YARDS = 3;
export const slotsOf = (nYards: number): number => 1 + Math.min(MAX_YARDS, nYards);
export const TURF_COST = 25;
export const STORE_BASE = 1500;
export const STORE_SILO = 2000;
export const BOSS_REWARD = 2500;
export const BOSS_KILL_BONUS = 300;
export const BOSS_LIFE = 150;
export const HOME_INCOME = 1.5;
export const WOLF_BOUNTY = 400;
/** Хрюкомбайн убегает к складу, если его бьют, и возвращается к трюфелям после стольких секунд тишины. */
export const HARV_CALM_S = 15;
/** Сложность ботов (settings.bots): скорость копания, первая волна, рост волны, пауза между волнами. */
export const BOT_LEVELS = [
  { hrate: 0.7, wave: 14, grow: 3, gap: 50, spare: 1200 },
  { hrate: 1, wave: 10, grow: 4, gap: 30, spare: 900 },
  { hrate: 1.15, wave: 8, grow: 5, gap: 25, spare: 300 },
] as const;
export const botLevel = (b: number | undefined) => BOT_LEVELS[b === 0 || b === 2 ? b : 1];
/** Углы стартов: [зеркально по x, зеркально по y]. */
export const CORNERS: readonly (readonly [number, number])[] = [
  [0, 0],
  [1, 1],
  [1, 0],
  [0, 1],
];

export interface ClanMods {
  spd: number;
  bspd: number;
  hrate: number;
  hcap: number;
  bhp: number;
  tdmg: number;
  dmg: number;
}

export function clanMods(clan: number): ClanMods {
  return {
    spd: clan === 0 ? 1.15 : 1,
    bspd: clan === 0 ? 1.25 : 1,
    hrate: clan === 1 ? 1.15 : 1,
    hcap: clan === 1 ? 60 : 0,
    bhp: clan === 2 ? 1.3 : 1,
    tdmg: clan === 2 ? 1.2 : 1,
    dmg: clan === 3 ? 1.15 : 1,
  };
}

export function bldMaxHp(kind: BldKind, clan: number, tier: number): number {
  const d = B[kind];
  const base = Array.isArray(d.hp) ? (d.hp as readonly number[])[(tier || 1) - 1] : (d.hp as number);
  return Math.round(base * clanMods(clan).bhp);
}

/** Полцены постройки (у дома — от 1500) — столько стоит починка с нуля до полного здоровья. */
export function repairCost(kind: BldKind): number {
  return (kind === 'home' ? 1500 : B[kind].cost) * 0.5;
}
