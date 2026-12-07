import { PAL } from '@kto/assets';

/**
 * Темы доски «Блиц-клуба» — площадки Массовки как залы клуба (решение владельца, 08.12.2026: «9 тем в
 * настройках, музычка тоже чуть меняется»). Тема — только облик и звук у одного игрока: доска, светотень
 * фигур, рамка, фон за экраном и стиль музыки. Правила, задачи и сервер её не знают; соперники видят свою.
 * Цвета — только PAL, без полупрозрачности. Выбор хранится в localStorage (`blitz:board`).
 */
export type BoardId = 'club' | 'casino' | 'miami' | 'neon' | 'party' | 'kupala' | 'ice' | 'moon' | 'kitchen';

/** Светотень крупных фигур: уровни от глубокой тени до блика, контур, пояски, глаз коня. */
export interface Shade {
  lv: string[];
  o: string;
  x: string;
  e: string;
}

/** Фактура клеток. */
export type Grain = 'wood' | 'felt' | 'sand' | 'none' | 'snow' | 'moss' | 'ice' | 'crater' | 'tile';
/** Украшение рамки. */
export type Trim = 'brass' | 'chips' | 'shells' | 'neon' | 'garland' | 'twigs' | 'frost' | 'rivets' | 'steel';
/** Что летает над фоном экрана. */
export type Air = 'none' | 'snow' | 'stars' | 'fireflies' | 'bubbles';
/** Что живёт над доской в партии (редко и мелко — читать позицию не мешает). */
export type Play = 'none' | 'coins' | 'glints' | 'scan' | 'snow' | 'fireflies' | 'motes' | 'steam';

/** Приправа музыки: свой «инструмент» темы поверх аккордов. */
export type Spice = 'brush' | 'chips' | 'surf' | 'gate' | 'bells' | 'crickets' | 'wind' | 'sonar' | 'sizzle';

export interface MusicStyle {
  /** Аккорды меню, 4 такта (MIDI, первый — бас). */
  chords: number[][];
  /** Сдвиг мелодии меню, полутона. */
  shift: number;
  bpm: number;
  /** Свинг меню: длина нечётной шестнадцатой (1 — ровно). */
  swing: number;
  lead: OscillatorType;
  pad: OscillatorType;
  /** Корни аккордов партии, 4 такта. */
  roots: number[];
  /** Минорная терция в аккордах партии (иначе мажор). */
  minor: boolean[];
  matchBpm: number;
  bass: OscillatorType;
  spice: Spice;
}

export interface BoardTheme {
  id: BoardId;
  light: string;
  dark: string;
  lightGrain: string;
  darkGrain: string;
  lightEdge: string;
  darkEdge: string;
  /** Тени фигур и нижняя фаска клеток. */
  lightShade: string;
  darkShade: string;
  grain: Grain;
  /** Рамка: внешний край, тело, блик сверху, тень снизу, нить у клеток, уголки. */
  frameEdge: string;
  frame: string;
  frameHi: string;
  frameLo: string;
  thread: string;
  corner: string;
  trim: Trim;
  w: Shade;
  b: Shade;
  /** Фон экрана: основа и клетки узора. */
  bg: string;
  bgCell: string;
  air: Air;
  /** Частицы над доской в партии. */
  play: Play;
  /** Блеск: по фигурам раз в несколько секунд прокатывается волна (фигура на миг светлее). */
  shine: boolean;
  /** Пыль из-под поставленной фигуры. */
  dust: string;
  /** Точки возможных ходов и рамка выбранной фигуры — где зелёные сливаются с доской. */
  mark?: string;
  sel?: string;
  /** Праздничный колпак на короле (Корпоратив). */
  hat?: boolean;
  music: MusicStyle;
}

const IVORY: Shade = { lv: [PAL.fawn, PAL.tan, PAL.peach, PAL.sand, PAL.sand, PAL.white], o: PAL.ink, x: PAL.umber, e: PAL.ink };
const EBONY: Shade = { lv: [PAL.ink, PAL.night, PAL.night, PAL.dusk, PAL.steel, PAL.slate], o: PAL.ink, x: PAL.ink, e: PAL.yellow };
const SNOW: Shade = { lv: [PAL.slate, PAL.mist, PAL.white, PAL.white, PAL.white, PAL.white], o: PAL.ink, x: PAL.steel, e: PAL.ink };

/** Клубный лаунж и напряжённый пульс — как было до тем. */
const CLUB_MUSIC: MusicStyle = {
  chords: [
    [48, 55, 59, 64],
    [45, 52, 55, 60],
    [50, 57, 60, 65],
    [43, 53, 59, 62],
  ],
  shift: 0,
  bpm: 92,
  swing: 1.2,
  lead: 'square',
  pad: 'triangle',
  roots: [45, 41, 38, 40],
  minor: [true, false, true, false],
  matchBpm: 116,
  bass: 'square',
  spice: 'brush',
};

export const BOARD_THEMES: readonly BoardTheme[] = [
  {
    id: 'club',
    light: PAL.tan,
    dark: PAL.brick,
    lightGrain: PAL.peach,
    darkGrain: PAL.fawn,
    lightEdge: PAL.peach,
    darkEdge: PAL.clay,
    lightShade: PAL.fawn,
    darkShade: PAL.umber,
    grain: 'wood',
    frameEdge: PAL.plum,
    frame: PAL.umber,
    frameHi: PAL.rust,
    frameLo: PAL.plum,
    thread: PAL.amber,
    corner: PAL.amber,
    trim: 'brass',
    w: IVORY,
    b: EBONY,
    bg: PAL.ink,
    bgCell: PAL.night,
    air: 'none',
    play: 'none',
    shine: false,
    dust: PAL.mist,
    music: CLUB_MUSIC,
  },
  {
    // Казино: зелёное сукно, фишки по рамке, фигуры — золото и рубин; лаунж в фа мажоре со звоном фишек
    id: 'casino',
    mark: PAL.yellow,
    sel: PAL.white,
    light: PAL.forest,
    dark: PAL.pine,
    lightGrain: PAL.green,
    darkGrain: PAL.deep,
    lightEdge: PAL.green,
    darkEdge: PAL.forest,
    lightShade: PAL.pine,
    darkShade: PAL.deep,
    grain: 'felt',
    frameEdge: PAL.ink,
    frame: PAL.wine,
    frameHi: PAL.red,
    frameLo: PAL.plum,
    thread: PAL.amber,
    corner: PAL.yellow,
    trim: 'chips',
    w: { lv: [PAL.umber, PAL.rust, PAL.amber, PAL.amber, PAL.yellow, PAL.white], o: PAL.ink, x: PAL.umber, e: PAL.ink },
    b: { lv: [PAL.ink, PAL.plum, PAL.wine, PAL.wine, PAL.red, PAL.coral], o: PAL.ink, x: PAL.ink, e: PAL.yellow },
    bg: PAL.plum,
    bgCell: PAL.grape,
    air: 'none',
    play: 'coins',
    shine: true,
    dust: PAL.yellow,
    music: {
      chords: [
        [41, 57, 60, 64],
        [38, 53, 57, 60],
        [43, 58, 62, 65],
        [36, 52, 58, 62],
      ],
      shift: 5,
      bpm: 100,
      swing: 1.25,
      lead: 'triangle',
      pad: 'triangle',
      roots: [38, 46, 43, 45],
      minor: [true, false, true, false],
      matchBpm: 112,
      bass: 'triangle',
      spice: 'chips',
    },
  },
  {
    // Майами, день: песок и море, фигуры — белые и розовые; солнечный синтипоп, прибой
    id: 'miami',
    light: PAL.sand,
    dark: PAL.blue,
    lightGrain: PAL.peach,
    darkGrain: PAL.cyan,
    lightEdge: PAL.white,
    darkEdge: PAL.cyan,
    lightShade: PAL.tan,
    darkShade: PAL.navy,
    grain: 'sand',
    frameEdge: PAL.ink,
    frame: PAL.orchid,
    frameHi: PAL.coral,
    frameLo: PAL.grape,
    thread: PAL.white,
    corner: PAL.yellow,
    trim: 'shells',
    w: { lv: [PAL.tan, PAL.peach, PAL.sand, PAL.white, PAL.white, PAL.white], o: PAL.ink, x: PAL.fawn, e: PAL.ink },
    b: { lv: [PAL.grape, PAL.grape, PAL.orchid, PAL.orchid, PAL.coral, PAL.peach], o: PAL.ink, x: PAL.ink, e: PAL.yellow },
    bg: PAL.grape,
    bgCell: PAL.orchid,
    air: 'none',
    play: 'glints',
    shine: true,
    dust: PAL.sand,
    music: {
      chords: [
        [41, 57, 60, 64],
        [43, 55, 59, 62],
        [40, 55, 59, 64],
        [45, 52, 57, 60],
      ],
      shift: 0,
      bpm: 104,
      swing: 1,
      lead: 'sawtooth',
      pad: 'triangle',
      roots: [41, 43, 40, 45],
      minor: [false, false, true, true],
      matchBpm: 118,
      bass: 'sawtooth',
      spice: 'surf',
    },
  },
  {
    // Майами, ночь: неон на тёмной доске, фигуры — голубые и розовые; ночной синтвейв с «пульсом»
    id: 'neon',
    mark: PAL.cyan,
    sel: PAL.white,
    light: PAL.grape,
    dark: PAL.night,
    lightGrain: PAL.orchid,
    darkGrain: PAL.dusk,
    lightEdge: PAL.orchid,
    darkEdge: PAL.dusk,
    lightShade: PAL.plum,
    darkShade: PAL.ink,
    grain: 'none',
    frameEdge: PAL.ink,
    frame: PAL.ink,
    frameHi: PAL.night,
    frameLo: PAL.ink,
    thread: PAL.magenta,
    corner: PAL.cyan,
    trim: 'neon',
    w: { lv: [PAL.navy, PAL.blue, PAL.blue, PAL.cyan, PAL.cyan, PAL.white], o: PAL.ink, x: PAL.navy, e: PAL.ink },
    b: { lv: [PAL.wine, PAL.magenta, PAL.magenta, PAL.coral, PAL.coral, PAL.white], o: PAL.ink, x: PAL.ink, e: PAL.yellow },
    bg: PAL.ink,
    bgCell: PAL.plum,
    air: 'stars',
    play: 'scan',
    shine: true,
    dust: PAL.magenta,
    music: {
      chords: [
        [45, 55, 60, 64],
        [41, 57, 60, 64],
        [38, 57, 60, 65],
        [40, 56, 59, 62],
      ],
      shift: -3,
      bpm: 96,
      swing: 1,
      lead: 'square',
      pad: 'sawtooth',
      roots: [45, 41, 38, 40],
      minor: [true, false, true, false],
      matchBpm: 122,
      bass: 'sawtooth',
      spice: 'gate',
    },
  },
  {
    // Корпоратив: снег и ёлочная зелень, гирлянда по рамке, колпак на короле; бубенцы
    id: 'party',
    mark: PAL.amber,
    sel: PAL.yellow,
    light: PAL.mist,
    dark: PAL.pine,
    lightGrain: PAL.white,
    darkGrain: PAL.forest,
    lightEdge: PAL.white,
    darkEdge: PAL.forest,
    lightShade: PAL.slate,
    darkShade: PAL.deep,
    grain: 'snow',
    frameEdge: PAL.ink,
    frame: PAL.wine,
    frameHi: PAL.red,
    frameLo: PAL.plum,
    thread: PAL.white,
    corner: PAL.yellow,
    trim: 'garland',
    w: IVORY,
    b: EBONY,
    bg: PAL.deep,
    bgCell: PAL.night,
    air: 'snow',
    play: 'snow',
    shine: true,
    dust: PAL.white,
    hat: true,
    music: {
      chords: [
        [48, 55, 60, 64],
        [45, 57, 60, 64],
        [41, 57, 60, 65],
        [43, 55, 59, 65],
      ],
      shift: 0,
      bpm: 108,
      swing: 1.15,
      lead: 'sine',
      pad: 'triangle',
      roots: [48, 45, 41, 43],
      minor: [false, true, false, false],
      matchBpm: 120,
      bass: 'triangle',
      spice: 'bells',
    },
  },
  {
    // Купальская ночь: мох и болото, деревянные фигуры, светлячки; дудочка в ре миноре, сверчки
    id: 'kupala',
    mark: PAL.amber,
    sel: PAL.yellow,
    light: PAL.forest,
    dark: PAL.deep,
    lightGrain: PAL.pine,
    darkGrain: PAL.night,
    lightEdge: PAL.green,
    darkEdge: PAL.pine,
    lightShade: PAL.pine,
    darkShade: PAL.ink,
    grain: 'moss',
    frameEdge: PAL.ink,
    frame: PAL.umber,
    frameHi: PAL.brick,
    frameLo: PAL.plum,
    thread: PAL.pine,
    corner: PAL.yellow,
    trim: 'twigs',
    w: IVORY,
    b: { lv: [PAL.ink, PAL.plum, PAL.umber, PAL.umber, PAL.brick, PAL.fawn], o: PAL.ink, x: PAL.ink, e: PAL.yellow },
    bg: PAL.ink,
    bgCell: PAL.deep,
    air: 'fireflies',
    play: 'fireflies',
    shine: true,
    dust: PAL.green,
    music: {
      chords: [
        [38, 57, 62, 65],
        [36, 55, 60, 64],
        [34, 53, 58, 62],
        [33, 52, 57, 61],
      ],
      shift: -2,
      bpm: 80,
      swing: 1.15,
      lead: 'triangle',
      pad: 'sine',
      roots: [38, 36, 34, 33],
      minor: [true, false, false, false],
      matchBpm: 108,
      bass: 'triangle',
      spice: 'crickets',
    },
  },
  {
    // Лёд: каток с трещинами, фигуры — снег и синий лёд; прозрачные колокольчики, ветер
    id: 'ice',
    light: PAL.mist,
    dark: PAL.slate,
    lightGrain: PAL.white,
    darkGrain: PAL.mist,
    lightEdge: PAL.white,
    darkEdge: PAL.mist,
    lightShade: PAL.slate,
    darkShade: PAL.steel,
    grain: 'ice',
    frameEdge: PAL.ink,
    frame: PAL.navy,
    frameHi: PAL.blue,
    frameLo: PAL.dusk,
    thread: PAL.cyan,
    corner: PAL.white,
    trim: 'frost',
    w: SNOW,
    b: { lv: [PAL.ink, PAL.night, PAL.dusk, PAL.navy, PAL.navy, PAL.blue], o: PAL.ink, x: PAL.ink, e: PAL.amber },
    bg: PAL.night,
    bgCell: PAL.navy,
    air: 'snow',
    play: 'snow',
    shine: true,
    dust: PAL.white,
    music: {
      chords: [
        [40, 55, 59, 66],
        [36, 52, 55, 59],
        [43, 54, 59, 62],
        [38, 54, 57, 62],
      ],
      shift: 4,
      bpm: 84,
      swing: 1,
      lead: 'sine',
      pad: 'sine',
      roots: [40, 36, 43, 38],
      minor: [true, false, false, false],
      matchBpm: 112,
      bass: 'triangle',
      spice: 'wind',
    },
  },
  {
    // Луна: реголит с кратерами, звёзды за экраном; медленный космос, сонар
    id: 'moon',
    light: PAL.slate,
    dark: PAL.steel,
    lightGrain: PAL.mist,
    darkGrain: PAL.dusk,
    lightEdge: PAL.mist,
    darkEdge: PAL.slate,
    lightShade: PAL.steel,
    darkShade: PAL.dusk,
    grain: 'crater',
    frameEdge: PAL.ink,
    frame: PAL.dusk,
    frameHi: PAL.steel,
    frameLo: PAL.night,
    thread: PAL.mist,
    corner: PAL.orange,
    trim: 'rivets',
    w: IVORY,
    b: EBONY,
    bg: PAL.ink,
    bgCell: PAL.ink,
    air: 'stars',
    play: 'motes',
    shine: true,
    dust: PAL.slate,
    music: {
      chords: [
        [36, 55, 59, 66],
        [33, 52, 55, 59],
        [41, 57, 60, 64],
        [43, 55, 62, 66],
      ],
      shift: 7,
      bpm: 76,
      swing: 1,
      lead: 'sine',
      pad: 'triangle',
      roots: [40, 36, 45, 47],
      minor: [true, false, true, false],
      matchBpm: 110,
      bass: 'sine',
      spice: 'sonar',
    },
  },
  {
    // Кухня: бело-синий кафель, фигуры — солонки и перечницы; бодрый свинг, шкворчание
    id: 'kitchen',
    light: PAL.white,
    dark: PAL.blue,
    lightGrain: PAL.mist,
    darkGrain: PAL.navy,
    lightEdge: PAL.white,
    darkEdge: PAL.cyan,
    lightShade: PAL.mist,
    darkShade: PAL.navy,
    grain: 'tile',
    frameEdge: PAL.ink,
    frame: PAL.steel,
    frameHi: PAL.mist,
    frameLo: PAL.dusk,
    thread: PAL.white,
    corner: PAL.mist,
    trim: 'steel',
    w: IVORY,
    b: { lv: [PAL.ink, PAL.umber, PAL.umber, PAL.brick, PAL.fawn, PAL.tan], o: PAL.ink, x: PAL.ink, e: PAL.yellow },
    bg: PAL.umber,
    bgCell: PAL.rust,
    air: 'bubbles',
    play: 'steam',
    shine: true,
    dust: PAL.white,
    music: {
      chords: [
        [48, 57, 60, 64],
        [45, 55, 60, 64],
        [50, 57, 60, 65],
        [43, 53, 59, 64],
      ],
      shift: 0,
      bpm: 118,
      swing: 1.3,
      lead: 'square',
      pad: 'square',
      roots: [48, 41, 43, 48],
      minor: [false, false, false, false],
      matchBpm: 124,
      bass: 'square',
      spice: 'sizzle',
    },
  },
];

const KEY = 'blitz:board';
let current: BoardTheme = BOARD_THEMES[0];
try {
  const id = localStorage.getItem(KEY);
  current = BOARD_THEMES.find((t) => t.id === id) ?? current;
} catch {
  /* приватный режим */
}

/** Тема доски этого телефона. */
export function boardTheme(): BoardTheme {
  return current;
}

export function setBoardTheme(id: BoardId): void {
  current = BOARD_THEMES.find((t) => t.id === id) ?? BOARD_THEMES[0];
  try {
    localStorage.setItem(KEY, current.id);
  } catch {
    /* приватный режим */
  }
}
