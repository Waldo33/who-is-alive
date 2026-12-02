import type { GameMap } from './map';
import type { BldKind, UnitKind } from './rules';

export type Tone = 'info' | 'good' | 'bad';

/** Ключи сообщений игрокам (тексты — в locale). */
export type MsgKey =
  | 'baseAttacked'
  | 'harvAttacked'
  | 'wolfSlain'
  | 'out'
  | 'win'
  | 'draw'
  | 'siloFull'
  | 'wolfLeft'
  | 'bossRage'
  | 'bossLeft'
  | 'bossDown'
  | 'wolfOut'
  | 'bloom'
  | 'bldReady'
  | 'upg2'
  | 'upg3'
  | 'cramped'
  | 'bossSoon'
  | 'bossOut';

export interface Msg {
  e: 'm';
  k: MsgKey;
  /** Кому: номер игрока или -1 — всем. */
  to: number;
  tone: Tone;
  x: number;
  y: number;
  nick?: string;
  kind?: BldKind;
  /** Награды за Матёрого Волка: [ник, трюфели]. */
  gains?: [string, number][];
}

/** Всё, что видно на поле: клиент рисует вспышки, снаряды, пыль. */
export type GameEvent =
  | Msg
  /** Кто-то погиб или постройка разрушена: размер взрыва s, владелец o. */
  | { e: 'd'; x: number; y: number; s: number; o: number }
  /** Выстрел: p — 0 жёлудь, 1 ядро, 2 сторожка. */
  | { e: 's'; p: number; x1: number; y1: number; x2: number; y2: number }
  /** Удар вблизи. */
  | { e: 'h'; x: number; y: number }
  /** Постройка поставлена. */
  | { e: 'b'; x: number; y: number; w: number }
  /** Положен дёрн. */
  | { e: 'g'; tiles: number[] }
  /** Вой Матёрого Волка. */
  | { e: 'w'; x: number; y: number }
  /** Удар Матёрого Волка по площади. */
  | { e: 'q'; x: number; y: number };

/** park — ждёт на месте (отправили на склад или увели руками), пока не дадут трюфели или «Стоп». */
export type HarvState = 'seek' | 'go' | 'harv' | 'ret' | 'toS' | 'unl' | 'park';

export interface Order {
  t: 'idle' | 'move' | 'attack';
  /** Атака по пути (бить всех встречных). */
  am?: boolean;
}

/** Режим проходимости: 0 — обычный, 1 — только песок (волк), 2 — вне зоны баз (Матёрый Волк). */
export type WalkMode = 0 | 1 | 2;

export interface Unit {
  id: number;
  cat: 'u';
  kind: UnitKind;
  owner: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  r: number;
  ord: Order;
  path: number[] | null;
  pi: number;
  dx: number | null;
  dy: number | null;
  tgt: number;
  cd: number;
  face: 1 | -1;
  /** 0 стоит, 1 идёт, 2 бьёт, 3 копает, 4 разгружает. */
  st: 0 | 1 | 2 | 3 | 4;
  gx: number;
  gy: number;
  stuck: number;
  stuckN: number;
  repT: number;
  mode: WalkMode;
  load: number;
  hs: HarvState | null;
  ht: number;
  hwait: number;
  sid: number;
  lastHit: number;
  life: number;
  minion?: boolean;
  crushT?: number;
  dmgBy?: Record<number, number>;
  aggro?: number;
  howlT?: number;
  rage?: boolean;
  /** Хрюкомбайн: после склада — ждать там, а не ехать снова за трюфелями (приказ «На склад»). */
  stay?: boolean;
  /** Хрюкомбайн убежал от атаки к складу: вернётся за трюфелями сам, когда 15 секунд будет тихо. */
  flee?: boolean;
}

export interface Bld {
  id: number;
  cat: 'b';
  kind: BldKind;
  owner: number;
  tx: number;
  ty: number;
  w: number;
  h: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  r: 0;
  /** Очередь обучения. */
  q: UnitKind[];
  prog: number;
  stall: boolean;
  rally: [number, number] | null;
  cd: number;
  tgt: number;
  lastHit: number;
  rep: boolean;
  loop: boolean;
  pend: UnitKind | null;
  lastK: UnitKind | null;
}

export type Ent = Unit | Bld;

export interface BuildSlot {
  k: BldKind;
  prog: number;
  ready: boolean;
}

export interface Player {
  slot: number;
  id: string;
  nick: string;
  clan: number;
  bot: boolean;
  mx: number;
  my: number;
  credits: number;
  alive: boolean;
  tier: number;
  popUsed: number;
  popCap: number;
  /** Стройки дома (готовые ждут, когда их поставят). */
  bqs: BuildSlot[];
  slots: number;
  yards: number;
  upg: { prog: number } | null;
  alertT: number;
  cap: number;
  fullT: number;
  harvs: number;
  ai: { wave: number; lastAtk: number; foe: number; bossT: number };
  st: { killed: number; lost: number; built: number; harv: number };
  /** Отстаёт: войско меньше половины, чем у лидера (CATCHUP_BONUS к сдаче трюфелей). */
  behind?: boolean;
  /** Когда последний раз включал способность клана (игровое время; в начале — можно сразу). */
  ab: number;
}

export interface PlayerSpec {
  id: string;
  nick: string;
  clan: number;
  bot?: boolean;
}

export interface GameSettings {
  credits: number;
  /** Туман войны. */
  fog: boolean;
  /** Волки и Матёрый Волк. */
  wolf: boolean;
  /** Передышка: столько секунд боты не ходят волной на живых игроков (песочница для новичка). */
  peace?: number;
  /** Сложность ботов: 0 — лёгкие, 1 — обычные (по умолчанию), 2 — злые. */
  bots?: 0 | 1 | 2;
  /** Финал: через столько секунд матч кончается, побеждает самая сильная база (power). 0 или нет — без финала. */
  limit?: number;
  /** Быстрый бой: у каждого сразу свинарник и отряд (6 вилочников, 4 пращника). */
  army?: boolean;
  /** Испытание: боты копают быстрее на эту долю (0,1 — на 10%). */
  boost?: number;
  /** Вместе против ботов: живые игроки — одна команда (общий обзор, друг друга не бьют), боты — другая. */
  coop?: boolean;
}

export interface GameConfig {
  seed: number;
  players: PlayerSpec[];
  settings: GameSettings;
}

export interface Game {
  cfg: GameConfig;
  map: GameMap;
  tick: number;
  time: number;
  ents: Map<number, Ent>;
  nid: number;
  /** id постройки на клетке. */
  occ: Int32Array;
  /** Какой хрюкомбайн занял клетку с трюфелями. */
  hres: Int32Array;
  /** Клетки возле построек (Матёрый Волк туда не ходит). */
  zone: Uint8Array;
  players: Player[];
  /** События шага: клиент забирает и очищает. */
  events: GameEvent[];
  truDirty: Set<number>;
  R: () => number;
  wolf: number;
  wolfT: number;
  bloomT: number;
  /** Золотая поляна в центре уже проросла. */
  gold?: boolean;
  blooms: number;
  turf: number[];
  boss: number;
  bossT: number;
  bossSpot: [number, number] | null;
  over: boolean;
  winner: number;
  cells: Ent[][] | null;
}

/** Команда игрока. Приходит с телефона — всё проверяется в applyCmd. */
export type Cmd =
  | { t: 'move'; ids: number[]; x: number; y: number; am?: boolean }
  | { t: 'attack'; ids: number[]; target: number }
  | { t: 'harvest'; ids: number[]; tx: number; ty: number }
  | { t: 'return'; ids: number[] }
  | { t: 'stop'; ids: number[] }
  | { t: 'build'; k: BldKind }
  | { t: 'cancelBuild'; k?: BldKind }
  | { t: 'place'; k: BldKind; tx: number; ty: number }
  | { t: 'train'; bid: number; k: UnitKind }
  | { t: 'loop'; bid: number; k?: UnitKind }
  | { t: 'untrain'; bid: number }
  | { t: 'upgrade' }
  | { t: 'rally'; bid: number; x: number; y: number }
  | { t: 'sell'; bid: number }
  | { t: 'turf'; tx: number; ty: number }
  | { t: 'repair'; bid: number }
  | { t: 'surrender' }
  /** Способность клана (ABIL). */
  | { t: 'ability' };
