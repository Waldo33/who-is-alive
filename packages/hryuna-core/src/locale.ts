import type { BldKind, UnitKind } from './rules';
import type { Msg, MsgKey } from './types';

/** Тексты «Хрюны». Одна структура для ru и en (тип HDict). Подстановки — {nick}, {b}, {n}. */

export interface HDict {
  title: string;
  clans: { name: string; tag: string; desc: string }[];
  colors: string[];
  units: Record<UnitKind, { name: string; desc: string }>;
  blds: Record<BldKind, { name: string; desc: string }>;
  tiers: string[];
  msg: Record<MsgKey, string>;
  ui: {
    build: string;
    army: string;
    home: string;
    stop: string;
    cancel: string;
    place: string;
    upgrade: string;
    queue: string;
    ready: string;
    noPlace: string;
    noMoney: string;
    noArmy: string;
    win: string;
    lose: string;
    again: string;
    you: string;
    bot: string;
    boss: string;
    bossRage: string;
    bossSoon: string;
    hint: string;
    needTier: string;
    needPen: string;
    slotsBusy: string;
  };
}

const ru: HDict = {
  title: 'Хрюна',
  clans: [
    { name: 'Ниф-Ниф', tag: 'Соломенный клан', desc: 'Войска быстрее на 15%, стройка быстрее на 25%' },
    { name: 'Нуф-Нуф', tag: 'Клан хвороста', desc: 'Хрюкомбайны копают быстрее и везут больше' },
    { name: 'Наф-Наф', tag: 'Кирпичный клан', desc: 'Постройки прочнее, сторожки бьют сильнее' },
    { name: 'Хрум-Хрум', tag: 'Желудёвый клан', desc: 'Войска бьют на 15% сильнее' },
  ],
  colors: ['Красные', 'Голубые', 'Жёлтые', 'Зелёные'],
  units: {
    harv: { name: 'Хрюкомбайн', desc: 'Копает трюфели и везёт на склад' },
    fork: { name: 'Вилочник', desc: 'Дешёвая пехота, вилы пробивают броню' },
    sling: { name: 'Пращник', desc: 'Стреляет желудями издалека' },
    cycle: { name: 'Хрюкоцикл', desc: 'Быстрый налётчик' },
    boar: { name: 'Кабан', desc: 'Таран: крушит постройки, давит пехоту' },
    cat: { name: 'Желудомёт', desc: 'Бьёт далеко и по площади' },
    wolf: { name: 'Серый Волк', desc: 'Охотится в пустоши' },
    boss: { name: 'Матёрый Волк', desc: 'Вожак стаи, награда по вкладу' },
  },
  blds: {
    home: { name: 'Дом', desc: 'Потеряете дом — выбываете' },
    silo: { name: 'Склад', desc: 'Сюда везут трюфели. Хрюкомбайн в подарок' },
    trough: { name: 'Корыто', desc: '+8 к лимиту войска' },
    pen: { name: 'Свинарник', desc: 'Вилочники и пращники' },
    shop: { name: 'Мастерская', desc: 'Кабаны, хрюкоциклы, желудомёты' },
    yard: { name: 'Стройдвор', desc: 'Ещё одна стройка одновременно' },
    tower: { name: 'Сторожка', desc: 'Обстреливает врагов' },
  },
  tiers: ['', 'Соломенный дом', 'Дом из хвороста', 'Кирпичный дом'],
  msg: {
    baseAttacked: 'Нашу базу атакуют!',
    harvAttacked: 'Хрюкомбайн под атакой!',
    wolfSlain: '{nick}: Серый Волк повержен, +400',
    out: '{nick} выбывает',
    win: 'Победа: {nick}!',
    draw: 'Ничья',
    siloFull: 'Склады полны: стройте склад',
    wolfLeft: 'Серый Волк ушёл в лес',
    bossRage: 'Матёрый Волк в ярости!',
    bossLeft: 'Матёрый Волк ушёл. Вернётся',
    bossDown: 'Матёрый Волк повержен! {n}',
    wolfOut: 'Серый Волк на охоте! Уводите хрюкомбайны на траву',
    bloom: 'Проросла грибница: свежие трюфели',
    bldReady: '{b}: можно ставить',
    upg2: 'Дом из хвороста: открыта мастерская',
    upg3: 'Кирпичный дом: открыт желудомёт',
    cramped: 'Войску тесно: поставьте корыто',
    bossSoon: 'Земля дрожит: скоро Матёрый Волк',
    bossOut: 'Матёрый Волк вышел на охоту!',
  },
  ui: {
    build: 'Стройка',
    army: 'Армия',
    home: 'Дом',
    stop: 'Стоп',
    cancel: 'Отмена',
    place: 'Поставить',
    upgrade: 'Улучшить',
    queue: 'Очередь',
    ready: 'Готово',
    noPlace: 'Сюда нельзя: нужна трава у базы',
    noMoney: 'Не хватает трюфелей',
    noArmy: 'Армии пока нет',
    win: 'Победа!',
    lose: 'Дом разрушен',
    again: 'Ещё раз',
    you: 'вы',
    bot: 'бот',
    boss: 'Матёрый Волк',
    bossRage: 'В ярости',
    bossSoon: 'Скоро',
    hint: 'Тап — выбрать, тап по земле — идти. Долгое нажатие и тянуть — рамка',
    needTier: 'Нужен дом получше',
    needPen: 'Сначала свинарник',
    slotsBusy: 'Все стройки заняты',
  },
};

const en: HDict = {
  title: 'Hryuna',
  clans: [
    { name: 'Nif-Nif', tag: 'Straw clan', desc: 'Troops 15% faster, building 25% faster' },
    { name: 'Nuf-Nuf', tag: 'Stick clan', desc: 'Harvesters dig faster and carry more' },
    { name: 'Naf-Naf', tag: 'Brick clan', desc: 'Sturdier buildings, stronger towers' },
    { name: 'Krum-Krum', tag: 'Acorn clan', desc: 'Troops hit 15% harder' },
  ],
  colors: ['Red', 'Cyan', 'Yellow', 'Green'],
  units: {
    harv: { name: 'Snoutvester', desc: 'Digs truffles, hauls them to a silo' },
    fork: { name: 'Pitchfork', desc: 'Cheap infantry, pierces armor' },
    sling: { name: 'Slinger', desc: 'Shoots acorns from afar' },
    cycle: { name: 'Hogcycle', desc: 'Fast raider' },
    boar: { name: 'Boar', desc: 'Ram: wrecks buildings, tramples infantry' },
    cat: { name: 'Acornpult', desc: 'Long range, area damage' },
    wolf: { name: 'Grey Wolf', desc: 'Hunts in the wasteland' },
    boss: { name: 'Alpha Wolf', desc: 'Pack leader, reward by damage' },
  },
  blds: {
    home: { name: 'House', desc: 'Lose the house and you are out' },
    silo: { name: 'Silo', desc: 'Truffles go here. Comes with a harvester' },
    trough: { name: 'Trough', desc: '+8 army limit' },
    pen: { name: 'Pigpen', desc: 'Pitchforks and slingers' },
    shop: { name: 'Workshop', desc: 'Boars, hogcycles, acornpults' },
    yard: { name: 'Builder yard', desc: 'One more build at a time' },
    tower: { name: 'Watchtower', desc: 'Shoots at enemies' },
  },
  tiers: ['', 'Straw house', 'Stick house', 'Brick house'],
  msg: {
    baseAttacked: 'Our base is under attack!',
    harvAttacked: 'Harvester under attack!',
    wolfSlain: '{nick}: Grey Wolf down, +400',
    out: '{nick} is out',
    win: 'Victory: {nick}!',
    draw: 'Draw',
    siloFull: 'Silos are full: build a silo',
    wolfLeft: 'The Grey Wolf went back to the woods',
    bossRage: 'The Alpha Wolf is enraged!',
    bossLeft: 'The Alpha Wolf left. It will be back',
    bossDown: 'Alpha Wolf down! {n}',
    wolfOut: 'Grey Wolf on the hunt! Move harvesters to grass',
    bloom: 'Mycelium sprouted: fresh truffles',
    bldReady: '{b}: ready to place',
    upg2: 'Stick house: workshop unlocked',
    upg3: 'Brick house: acornpult unlocked',
    cramped: 'Army is cramped: build a trough',
    bossSoon: 'The ground shakes: Alpha Wolf soon',
    bossOut: 'The Alpha Wolf is on the hunt!',
  },
  ui: {
    build: 'Build',
    army: 'Army',
    home: 'House',
    stop: 'Stop',
    cancel: 'Cancel',
    place: 'Place',
    upgrade: 'Upgrade',
    queue: 'Queue',
    ready: 'Ready',
    noPlace: 'Not here: needs grass near base',
    noMoney: 'Not enough truffles',
    noArmy: 'No army yet',
    win: 'Victory!',
    lose: 'House destroyed',
    again: 'Again',
    you: 'you',
    bot: 'bot',
    boss: 'Alpha Wolf',
    bossRage: 'Enraged',
    bossSoon: 'Soon',
    hint: 'Tap to select, tap ground to move. Long-press and drag to box',
    needTier: 'Needs a better house',
    needPen: 'Build a pigpen first',
    slotsBusy: 'All builders are busy',
  },
};

export const HRY_DICTS: Record<'ru' | 'en', HDict> = { ru, en };

export function hfmt(s: string, p: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(p[k] ?? ''));
}

/** Текст сообщения симуляции на языке игрока. */
export function msgText(d: HDict, m: Msg): string {
  const n = (m.gains || []).map(([nick, g]) => `${nick} +${g}`).join(', ');
  return hfmt(d.msg[m.k], { nick: m.nick ?? '', b: m.kind ? d.blds[m.kind].name : '', n });
}
