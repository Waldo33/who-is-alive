import type { BldKind, UnitKind } from './rules';
import type { Msg, MsgKey } from './types';

/** Тексты «Хрюны». Одна структура для ru и en (тип HDict). Подстановки — {nick}, {b}, {n}. */

/** Задания дня: что посчитать за матч (apps/hryuna-web/src/progress.ts). */
export type DailyId = 'win' | 'kill' | 'harv' | 'build' | 'play';

export type TipId = 'attack' | 'move' | 'back' | 'stop' | 'ret' | 'half' | 'army' | 'build' | 'loop' | 'untrain' | 'unbuild' | 'fix' | 'place';

export interface HDict {
  title: string;
  clans: { name: string; tag: string; desc: string }[];
  colors: string[];
  units: Record<UnitKind, { name: string; desc: string }>;
  blds: Record<BldKind, { name: string; desc: string }>;
  tiers: string[];
  /** Что даёт улучшение дома до уровня i. */
  tierDesc: string[];
  /** Подсказки к кнопкам приказов. */
  tips: Record<TipId, { name: string; desc: string }>;
  msg: Record<MsgKey, string>;
  /** Главное меню (как у Массовки) и лист настроек. */
  menu: {
    tagline: string;
    play: string;
    friends: string;
    soon: string;
    pickClan: string;
    settings: string;
    language: string;
    music: string;
    sfx: string;
    on: string;
    off: string;
    howTo: string;
    rules: string[];
    close: string;
    toMenu: string;
    haveCode: string;
    join: string;
    room: string;
    invite: string;
    /** Подпись к ссылке-приглашению (в Telegram — в окне выбора чата). */
    inviteText: string;
    copied: string;
    name: string;
    start: string;
    waitHost: string;
    /** Хозяин выбирает: каждый за себя или все люди вместе против ботов. */
    ffa: string;
    coop: string;
    botsFill: string;
    back: string;
    host: string;
    offline: string;
    link: string;
    lastMatch: string;
    winner: string;
    draw: string;
    resLine: string;
    still: string;
    errors: Record<'full' | 'no_room' | 'started' | 'bad_msg' | 'not_host' | 'net', string>;
    /** Сложность ботов на экране выбора клана: лёгкие, обычные, злые. */
    botsLabel: string;
    bots: [string, string, string];
    /** Уровень славы: «Ур. {n} · {t}». */
    level: string;
    daily: string;
    dailyDone: string;
    /** Клан недели в меню. */
    clanWeek: string;
    quick: string;
    ladder: string;
    ladderDone: string;
  };
  /** Звания по уровням славы (с 1-го). */
  titles: string[];
  /** Задания дня, {n} — сколько нужно. */
  dailies: Record<DailyId, string>;
  ui: {
    build: string;
    /** Золотая поляна проросла в центре карты. */
    gold: string;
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
    needReq: string;
    slotsBusy: string;
    building: string;
    readyTap: string;
    queueFull: string;
    maxYards: string;
    upgrading: string;
    maxTier: string;
    squad: string;
    /** Цели первых матчей (≤ 17 знаков: на экране «1/5 » перед ними). */
    goals: string[];
    goalDone: string;
    goalsAll: string;
    finalSoon: string;
    finalMin: string;
    timeUp: string;
    gloryGain: string;
    levelUp: string;
    dailyDone: string;
    dailyLeft: string;
    /** Совет после поражения: почему проиграл и что попробовать (≤ 2 строки по 20 знаков). */
    why: { harv: string; up: string; army: string; tower: string; power: string };
    /** Способность клана по номеру клана. */
    abil: { name: string; desc: string }[];
    abilWait: string;
    /** Отряды 1-2-3 у левого края поля. */
    squadH: string;
    squadB: string;
    squadSaved: string;
    strongVs: string;
    armor: { light: string; heavy: string; building: string };
    ladderUp: string;
    unlocked: string;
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
    pen: { name: 'Свинарник', desc: 'Вилочники и пращники, +8 к лимиту войска' },
    shop: { name: 'Мастерская', desc: 'Кабаны, хрюкоциклы, желудомёты, +8 к лимиту' },
    yard: { name: 'Стройдвор', desc: 'Ещё одна стройка одновременно' },
    tower: { name: 'Сторожка', desc: 'Обстреливает врагов' },
  },
  tiers: ['', 'Соломенный дом', 'Дом из хвороста', 'Кирпичный дом'],
  tierDesc: ['', '', 'Мастерская, +10 к войску, дом прочнее', 'Желудомёт, +10 к войску, дом прочнее'],
  tips: {
    attack: { name: 'Атака', desc: 'Тап по земле — идут и бьют всех врагов по пути' },
    move: { name: 'Идти', desc: 'Следующий тап — идут, не отвлекаясь на врагов' },
    back: { name: 'Домой', desc: 'Отступить к дому. Хрюкомбайн ждёт там' },
    stop: { name: 'Стоп', desc: 'Встать на месте. Хрюкомбайн — снова за трюфели' },
    ret: { name: 'На склад', desc: 'Сдать трюфели и ждать у склада. Тап по трюфелям — снова за работу' },
    half: { name: 'Половина', desc: 'Оставить в выборе половину отряда — разделить войско' },
    army: { name: 'Армия', desc: 'Выбрать всё войско' },
    build: { name: 'Стройка', desc: 'Снять выбор и открыть стройку' },
    loop: { name: 'Повтор', desc: 'Заказывать отряды без конца' },
    untrain: { name: 'Отмена', desc: 'Убрать последнего из очереди, трюфели вернутся' },
    unbuild: { name: 'Отмена', desc: 'Отменить последнюю стройку, трюфели вернутся' },
    fix: { name: 'Ремонт', desc: 'Чинить за трюфели' },
    place: { name: 'Куда ставить', desc: 'Тап по траве у базы — сдвинуть, галочка — поставить' },
  },
  msg: {
    baseAttacked: 'Нашу базу атакуют!',
    harvAttacked: 'Хрюкомбайн под атакой!',
    wolfSlain: '{nick}: Серый Волк повержен, +400',
    out: 'Выбывает: {nick}',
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
  menu: {
    tagline: 'Три поросёнка, одна ферма. Строй дом, копай трюфели, отбивайся от волков и соседей.',
    play: 'Играть',
    friends: 'С друзьями',
    soon: 'скоро',
    pickClan: 'Выберите клан',
    settings: 'Настройки',
    language: 'Язык',
    music: 'Музыка',
    sfx: 'Звуки',
    on: 'Вкл',
    off: 'Выкл',
    howTo: 'Как играть',
    rules: [
      'Тап по своим — выбрать, по земле — идти, по чужим — атаковать.',
      'Хрюкомбайны копают трюфели: это деньги на стройку и армию.',
      'Строй внизу экрана: заказ, ждёшь, тап по готовому — и ставишь у базы.',
      'Улучшай дом: солома, хворост, кирпич открывают новые войска.',
      'Матч — 15 минут: победа, если твой дом остался последним или если твоя база сильнее всех к финалу. Берегись Матёрого Волка.',
    ],
    close: 'Закрыть',
    toMenu: 'Меню',
    haveCode: 'У меня есть код',
    join: 'Войти',
    room: 'Комната',
    invite: 'Позвать друзей',
    inviteText: 'Зову в Хрюну: битва поросят за трюфели. Заходи в мою комнату!',
    copied: 'Ссылка скопирована',
    name: 'Имя',
    start: 'Начать',
    waitHost: 'Ждём, когда хозяин начнёт',
    ffa: 'Каждый за себя',
    coop: 'Вместе против ботов',
    botsFill: 'Пустые места займут боты',
    back: 'Назад',
    host: 'хозяин',
    offline: 'нет связи',
    link: 'Связь пропала, возвращаемся…',
    lastMatch: 'Прошлый матч',
    winner: 'Победа: {nick}',
    draw: 'Ничья',
    resLine: 'разбил {k} · накопал {h}',
    still: 'Матч ещё идёт',
    errors: {
      full: 'Все места заняты, попробуйте позже',
      no_room: 'Такой комнаты нет',
      started: 'Матч в этой комнате уже идёт',
      bad_msg: 'Что-то пошло не так',
      not_host: 'Начать может только хозяин',
      net: 'Нет связи с сервером',
    },
    botsLabel: 'Боты',
    bots: ['Лёгкие', 'Обычные', 'Злые'],
    level: 'Ур. {n} · {t}',
    daily: 'Задание дня',
    dailyDone: 'выполнено',
    clanWeek: 'Клан недели: {clan} · +{n} славы за бой',
    quick: 'Быстрый бой',
    ladder: 'Испытание {n}/10',
    ladderDone: 'Все испытания',
  },
  titles: ['Поросёнок', 'Подсвинок', 'Хрюн', 'Копатель', 'Боров', 'Хряк', 'Вожак', 'Атаман', 'Князь фермы', 'Король трюфелей'],
  dailies: {
    win: 'Выиграй матч',
    kill: 'Разбей {n} врагов',
    harv: 'Накопай {n} трюфелей',
    build: 'Построй {n} построек',
    play: 'Сыграй {n} матча',
  },
  ui: {
    build: 'Стройка',
    gold: 'Золотая поляна в центре!',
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
    hint: 'Тап — выбрать, тап по земле — идти',
    needTier: 'Нужен: {t}',
    needReq: 'Сначала: {b}',
    slotsBusy: 'Все стройки заняты: нужен стройдвор',
    building: 'Строится: {n}%',
    readyTap: 'Готово! Тап — выбрать место',
    queueFull: 'Очередь полна',
    maxYards: 'Стройдворов уже хватит',
    upgrading: 'Дом улучшается: {n}%',
    maxTier: 'Лучше дома не бывает',
    squad: 'Отряд',
    goals: ['Построй свинарник', 'Обучи 5 бойцов', 'Закажи хрюкомбайн', 'Улучши дом', 'Разбей 5 врагов'],
    goalDone: 'Цель выполнена!',
    goalsAll: 'Все цели! Дальше сам',
    finalSoon: '3 минуты до финала: победит сильнейшая база',
    finalMin: 'Минута до финала!',
    timeUp: 'Время вышло',
    gloryGain: '+{n} славы',
    levelUp: 'Новое звание:',
    dailyDone: 'Задание дня +{n}',
    dailyLeft: 'Задание: {p}/{n}',
    why: {
      harv: 'Мало трюфелей: больше хрюкомбайнов',
      up: 'Улучши дом: откроются кабаны',
      army: 'Держи войско у дома, не по одному',
      tower: 'Сторожки у дома держат натиск',
      power: 'Сила базы: {p}-е место. Копи войско',
    },
    abil: [
      { name: 'Рывок', desc: 'Войска бегут в полтора раза быстрее 10 секунд' },
      { name: 'Жатва', desc: 'Хрюкомбайны копают втрое быстрее 10 секунд' },
      { name: 'Стены', desc: 'Все постройки сразу чинятся на треть' },
      { name: 'Ярость', desc: 'Войска бьют на 40% сильнее 10 секунд' },
    ],
    abilWait: 'Готово через {n} с',
    squadH: 'Отряд {n}',
    squadB: 'Тап — выбрать отряд. Выбери свиней и подержи кнопку — записать',
    squadSaved: 'Отряд {n} записан',
    strongVs: 'Силён против: {t}',
    armor: { light: 'лёгких', heavy: 'тяжёлых', building: 'построек' },
    ladderUp: 'Испытание {n} пройдено!',
    unlocked: 'Новое: {list}',
  },
};

const en: HDict = {
  title: 'Dunesty',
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
    pen: { name: 'Pigpen', desc: 'Pitchforks and slingers, +8 army limit' },
    shop: { name: 'Workshop', desc: 'Boars, hogcycles, acornpults, +8 army limit' },
    yard: { name: 'Builder yard', desc: 'One more build at a time' },
    tower: { name: 'Watchtower', desc: 'Shoots at enemies' },
  },
  tiers: ['', 'Straw house', 'Stick house', 'Brick house'],
  tierDesc: ['', '', 'Workshop, +10 army, sturdier house', 'Acornpult, +10 army, sturdier house'],
  tips: {
    attack: { name: 'Attack', desc: 'Tap ground: go and hit every enemy on the way' },
    move: { name: 'Move', desc: 'Next tap: go and ignore enemies' },
    back: { name: 'Retreat', desc: 'Fall back to the house. Harvesters wait there' },
    stop: { name: 'Stop', desc: 'Hold still. Harvesters go back to digging' },
    ret: { name: 'To silo', desc: 'Unload and wait at the silo. Tap truffles to send back to work' },
    half: { name: 'Half', desc: 'Keep half of the squad selected to split your army' },
    army: { name: 'Army', desc: 'Select the whole army' },
    build: { name: 'Build', desc: 'Deselect and open the build menu' },
    loop: { name: 'Repeat', desc: 'Keep ordering troops' },
    untrain: { name: 'Cancel', desc: 'Drop the last one from the queue, refund' },
    unbuild: { name: 'Cancel', desc: 'Cancel the last build, refund' },
    fix: { name: 'Repair', desc: 'Repair for truffles' },
    place: { name: 'Where to put it', desc: 'Tap grass near base to move, check mark to place' },
  },
  msg: {
    baseAttacked: 'Our base is under attack!',
    harvAttacked: 'Harvester under attack!',
    wolfSlain: '{nick}: Grey Wolf down, +400',
    out: 'Out: {nick}',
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
  menu: {
    tagline: 'Three little pigs, one farm. Build a house, dig truffles, fight off wolves and neighbours.',
    play: 'Play',
    friends: 'With friends',
    soon: 'soon',
    pickClan: 'Pick a clan',
    settings: 'Settings',
    language: 'Language',
    music: 'Music',
    sfx: 'Sounds',
    on: 'On',
    off: 'Off',
    howTo: 'How to play',
    rules: [
      'Tap your pigs to select, ground to move, enemies to attack.',
      'Harvesters dig truffles: money for buildings and troops.',
      'Build from the bottom panel: order, wait, tap when ready and place near base.',
      'Upgrade your house: straw, sticks, brick unlock new troops.',
      'A match lasts 15 minutes: win with the last house standing, or the strongest base at the finale. Beware the Alpha Wolf.',
    ],
    close: 'Close',
    toMenu: 'Menu',
    haveCode: 'I have a code',
    join: 'Join',
    room: 'Room',
    invite: 'Invite friends',
    inviteText: 'Join me in Dunesty: piglets fight for truffles. Come to my room!',
    copied: 'Link copied',
    name: 'Name',
    start: 'Start',
    waitHost: 'Waiting for the host to start',
    ffa: 'Free for all',
    coop: 'Team up vs bots',
    botsFill: 'Bots take the empty seats',
    back: 'Back',
    host: 'host',
    offline: 'offline',
    link: 'Connection lost, reconnecting…',
    lastMatch: 'Last match',
    winner: 'Winner: {nick}',
    draw: 'Draw',
    resLine: 'beat {k} · dug {h}',
    still: 'The match is still on',
    errors: {
      full: 'All seats are taken, try later',
      no_room: 'No such room',
      started: 'A match is already on in this room',
      bad_msg: 'Something went wrong',
      not_host: 'Only the host can start',
      net: 'No connection to the server',
    },
    botsLabel: 'Bots',
    bots: ['Easy', 'Normal', 'Fierce'],
    level: 'Lv {n} · {t}',
    daily: 'Daily task',
    dailyDone: 'done',
    clanWeek: 'Clan of the week: {clan} · +{n} glory a match',
    quick: 'Quick battle',
    ladder: 'Trial {n}/10',
    ladderDone: 'All trials',
  },
  titles: ['Piglet', 'Shoat', 'Grunter', 'Digger', 'Barrow', 'Hog', 'Leader', 'Chieftain', 'Farm Prince', 'Truffle King'],
  dailies: {
    win: 'Win a match',
    kill: 'Defeat {n} enemies',
    harv: 'Dig {n} truffles',
    build: 'Build {n} buildings',
    play: 'Play {n} matches',
  },
  ui: {
    build: 'Build',
    gold: 'Golden glade in the center!',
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
    hint: 'Tap to select, tap ground to move',
    needTier: 'Needs: {t}',
    needReq: 'First build: {b}',
    slotsBusy: 'All builders busy: build a yard',
    building: 'Building: {n}%',
    readyTap: 'Ready! Tap to pick a spot',
    queueFull: 'Queue is full',
    maxYards: 'Enough builder yards',
    upgrading: 'Upgrading house: {n}%',
    maxTier: 'Best house there is',
    squad: 'Squad',
    goals: ['Build a pigpen', 'Train 5 troops', 'Order a harvester', 'Upgrade house', 'Defeat 5 enemies'],
    goalDone: 'Goal done!',
    goalsAll: 'All goals! On your own',
    finalSoon: '3 minutes to the finale: strongest base wins',
    finalMin: 'One minute to the finale!',
    timeUp: 'Time is up',
    gloryGain: '+{n} glory',
    levelUp: 'New rank:',
    dailyDone: 'Daily task +{n}',
    dailyLeft: 'Task: {p}/{n}',
    why: {
      harv: 'Few truffles: build more harvesters',
      up: 'Upgrade your house to unlock boars',
      army: 'Keep your army together at home',
      tower: 'Towers by the house hold the line',
      power: 'Base power: place {p}. Build an army',
    },
    abil: [
      { name: 'Dash', desc: 'Troops run 50% faster for 10 seconds' },
      { name: 'Reap', desc: 'Harvesters dig 3× faster for 10 seconds' },
      { name: 'Walls', desc: 'All buildings repair a third at once' },
      { name: 'Rage', desc: 'Troops hit 40% harder for 10 seconds' },
    ],
    abilWait: 'Ready in {n} s',
    squadH: 'Squad {n}',
    squadB: 'Tap to select. Select pigs and hold the button to save',
    squadSaved: 'Squad {n} saved',
    strongVs: 'Strong vs: {t}',
    armor: { light: 'light', heavy: 'heavy', building: 'buildings' },
    ladderUp: 'Trial {n} cleared!',
    unlocked: 'New: {list}',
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
