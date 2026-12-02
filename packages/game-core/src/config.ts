/**
 * Все числа баланса — в одном месте (раздел 16 ТЗ).
 * Хост рассылает итоговый конфиг в match_start, поэтому у всех клиентов он одинаковый.
 */
export const DEFAULT_CONFIG = {
  // арена и толпа
  logicalWidth: 180,
  logicalHeight: 320,
  arenaWidth: 180,
  arenaHeight: 260,
  navCellSize: 4, // пикс., сетка поиска пути
  entitiesTotal: 32, // игроки + боты
  entitySpeed: 18, // пикс./с, одинаково для всех

  // раунд и матч
  countdownSec: 3,
  roundSec: 75,
  // «Кто ещё живой?» в конце дубля: живые ставят свою метку (вырезанные — по ходу дубля)
  accuseSec: 6,
  kidsAccuseSec: 8,
  // Разоблачение: барабанная дробь → повтор последних N с в ускорении → финальный кадр.
  // В ТЗ на всю фазу 8 с, но повтор 20 с ×2,5 сам длится 8 с, поэтому фаза = 1 + 8 + 3 = 12 с.
  revealDrumSec: 1,
  revealReplaySec: 20,
  revealSpeed: 2.5,
  revealFinalSec: 3,
  resultsSec: 5,
  autoNextSec: 10,
  // 8, а не 5 из ТЗ: по симуляции при 5 матч кончался за 2 раунда, при 8 — около 3,5 раунда и ~5 минут
  scoreToWin: 8,
  // дубль кончается, когда живым остался один (в пробном дубле — нет)
  endWhenLastAlive: true,
  maxRounds: 5,
  // тема всех дублей: -1 — случайный порядок (themes.ts); песочница: ?dev&theme=4
  fixedTheme: -1,
  // тема первого дубля каждого матча: -1 — нет; в новогодний сезон — «Корпоратив» (seasonLeadTheme)
  leadTheme: -1,
  // «Купальская ночь» — финал: у лидера матч-бол (столько очков) → с этим шансом следующий дубль — ночь, и она последняя
  nightFinaleScore: 6,
  nightFinaleChance: 0.5,

  // боты
  botWanderRadius: [20, 80] as [number, number],
  botPauseSec: [0.8, 3.0] as [number, number],
  botTargetWeights: { random: 0.7, interest: 0.2, star: 0.1 },
  botTurnChance: 0.15,
  botEmoteChance: 0.08,
  botCrowdReactMs: [0, 300] as [number, number],
  // статисты тоже хватают звёзды: подбор звезды — подозрение, а не доказательство
  botStarTakeChance: 0.25,
  // «Чудачества»: изредка бот ведёт себя как живой игрок — ложный след для охотников.
  // Частота — эпизодов в минуту на одного бота (28 ботов × 0,1 ≈ 3 эпизода за раунд).
  botQuirkPerMin: 0.1,
  botQuirkWeights: { zigzag: 0.3, stalker: 0.25, starRun: 0.2, emoteSpam: 0.15, late: 0.1 },

  // удары
  attackRange: 14,
  tapTolerance: 10,
  attacksPerRound: 3,
  attackConfirm: 'tap' as 'tap' | 'hold',
  holdMs: 250,
  missStunSec: 2,
  missMarkSec: 2,
  startleRadius: 24,
  startleSec: 0.5,
  startleStepPx: 4,

  // ИИ-соперники (песочница, «Играть с ботами», подмена ушедших): по уровню сложности [лёгкая, обычная, жёсткая].
  // Разогрев — первые секунды дубля ИИ не бьёт и не идёт на подозреваемых: игрок успевает осмотреться.
  aiWarmupSec: [15, 10, 6] as [number, number, number],
  // реакция: от решения «это живой» до удара, мс
  aiReactMs: [[1000, 2200], [500, 1300], [250, 800]] as [[number, number], [number, number], [number, number]],
  // столько подозрения нужно, чтобы бить (звезда +7, удар на глазах +9, опоздал к жесту +3)
  aiSuspectMin: [11, 7, 6] as [number, number, number],
  // множитель случайных ударов наугад
  aiRandomHitMul: [0.3, 0.8, 1] as [number, number, number],

  // «Море волнуется»
  crowdCmdIntervalSec: [10, 15] as [number, number],
  // нарастание: к началу сужения интервал сжимается до этого (линейно по ходу дубля)
  crowdCmdIntervalEndSec: [5, 7] as [number, number],
  // «Толпа решает» (со 2-го дубля): команда без названия — угадай жест большинства.
  // За crowdMoodLeadMs до неё толпа «разогревается» нужным жестом — подсказка внимательным.
  // режиссёр жест больше не «прячет»: не названный жест загадывает только вырезанный «Хлопушкой» (решение владельца, 22.11.2026)
  crowdVoteChance: 0,
  crowdVoteMajority: 0.65, // доля ботов, выбравших жест большинства; остальные — вразнобой
  crowdMoodLeadMs: 3000,
  // Стоп-кадр: мир замирает и сереет, пока игроки выбирают команду.
  // Нажал во время паузы — выполнишь вместе с толпой; после паузы — опоздал, и это видно.
  crowdPauseMs: 1500,
  kidsPauseMs: 2500,
  crowdLateMs: 1000, // сколько после паузы ещё можно нажать (с опозданием)
  freezeSec: 2,
  jumpSec: 0.6,
  danceSec: 2,

  // «Хлопушка»: вырезанный сам подаёт команду толпе
  ghostClaps: 2,
  ghostClapCooldownSec: 12,

  // «Условия съёмки» (mods.ts): со 2-го дубля — случайное правило дубля
  roundMods: true,
  roundModChance: 0.75,

  // Прожектор режиссёра: кто не повторил названный жест (не нажал, не тот, опоздал) — над ним
  // круг, в котором ещё несколько человечков. Улика «где-то тут», а не указатель.
  spotSec: 3.5,
  spotRadius: 20,
  spotJitter: 8,

  // Звёзды. Раньше все три лежали на поле с первой секунды, и «бегу по звёздам» выигрывал дубль за
  // секунды (у владельца: игра превратилась в «собери 3 звезды», 23.11.2026). Теперь на поле не больше
  // двух, в начале — одна, остальные появляются по одной (starRespawnSec): третью придётся ждать на виду.
  maxStars: 2,
  starsAtStart: 1,
  starRespawnSec: 6,
  starsToWin: 3,
  starPickupRadius: 6,

  // Рассудок («Купальская ночь», sanity.ts). Одиночка без цветов и без углей — на нуле к ~80-й с, в толпе — к ~100-й;
  // кто держится у углей, жестов и цветов — доживает до охоты Лешего (LESHY_HUNT_SEC): ночь кончает он.
  // Симуляция (pnpm sim -- --cfg '{"fixedTheme":7}'): сгинули в тумане ~11% игроков, минимум в среднем ~50.
  sanityStart: 100,
  sanityDrainAtSec: [20, 45, 75] as number[], // границы сумерек, ночи, глухой ночи и «за полночь»
  sanityDrainRate: [0.7, 1.1, 1.6, 2.0] as number[], // ед./с в каждой части
  sanityNightSec: 60, // за сколько секунд сумерки становятся ночью (облик)
  sanityStages: [70, 45, 25] as [number, number, number], // «Шёпот», «Морок», «Кошмар»
  sanityCrowdRadius: 20, // толпа рядом успокаивает
  sanityCrowdMin: 4, // сколько человечков рядом (кроме себя) — уже толпа
  sanityCrowdMul: 0.7,
  sanityFireRadius: 30, // у костра рассудок не падает, а растёт
  sanityFireGain: 0.6,
  sanityFireOutSec: 50, // к этой секунде костёр прогорает — остаются угли
  sanityEmberRadius: 24, // у углей рассудок не падает (и не растёт); свет — как у факела
  sanityFlower: 15,
  sanityFlowerSlow: 0.1, // каждый цветок в венке — падение на 10% медленнее
  sanityGesture: 5,
  sanitySlip: 8,
  sanityBotHit: 15,
  sanityNearCut: 5,
  sanityNearRadius: 24,
  // Кикиморы («Кошмар», рассудок ниже sanityStages[2]): видит только свой игрок
  kikiMoreAt: [15, 6] as [number, number], // ниже — вторая и третья
  kikiWarnMs: 1500, // рябь на воде до появления
  kikiGapMs: 3000, // не чаще одной новой
  kikiSpeed: [12, 16] as [number, number], // пикс./с у порога и на нуле (человечек — 18)
  kikiTouch: 6,
  kikiSpawnMinDist: 60,
  kikiHp: 2,
  kikiBanish: 15, // отбил — рассудок вернулся
  kikiDreadRadius: 30,
  kikiDreadMul: 1.5,
  // Купальские обряды (команды толпы в теме с рассудком)
  torchMs: 10000, // «Факел!» вовремя — столько горит факел после окна команды
  torchRadius: 24, // ближе света кикимора не подходит (и столько же на поле светлеет)
  danceRing: 8, // «Хоровод!» рядом с другими танцующими — ещё к рассудку
  danceRingMin: 2,
  nightMaxSec: 300, // таймера нет — ночь до последнего живого (охота Лешего, sanity.ts › LESHY_HUNT_SEC); это потолок
  leshyLeadSec: 8, // шаги Лешего слышны за столько секунд до «Тсс!»
  leshyQuietSec: 14, // столько секунд после его прихода обычных команд нет
  nightCrowdMul: 1.4, // обычные команды ночью реже во столько раз
  leshyDoomSins: 2, // столько провинностей (не повторил жест) — Леший заберёт, даже если замер
  leshyWatchMs: 1500, // после окна ответа Леший ещё стоит и смотрит: кто шевельнётся — того и заберёт
  leshyPauseMs: 4000, // стоп-кадр Лешего длиннее обычного: он выходит на поляну, озирается и уходит
  // «Перепуг»: бот вздрагивает и убегает от пустоты — ложный след для охотников (эпизодов в минуту на бота к глухой ночи)
  botPanicPerMin: 0.12,

  // шеф в офисе (boss.ts): поворот перед взглядом (успеть замереть), сколько смотрит, пауза после;
  // выговор — минус ударов на подвал и метка на виду; доля ботов, что не успевают «заработаться»
  // шеф пока выключен (решение владельца 26.11: сначала выложить только удары офис/подвал); включить — boss: true
  boss: false,
  bossWarnMs: 900,
  kidsBossWarnMs: 1400,
  bossLookMs: 2200,
  bossRestMs: [400, 1400] as [number, number],
  bossPenalty: 2,
  bossMarkSec: 2,
  bossBotSlip: 0.1,

  // «Казино» (slots.ts): обычный дубль, но вместо «Море волнуется» — «Крутка»: лампы мигают slotWarnMs,
  // мир замирает на slotPauseMs (автомат опускается, три вращения, итог). «Крутки» — как жесты: сначала
  // каждые slotEverySec, к концу дубля чаще (slotEveryEndSec), за дубль 3–5.
  slotEverySec: [9, 17] as [number, number],
  slotEveryEndSec: [5, 10] as [number, number],
  slotWarnMs: 1500,
  slotPauseMs: 7100, // ≥ SLOT_PAUSE_NEED: падение 0,4 с и три окна вращений
  slotBuffSec: 8, // молния и гиря действуют столько, с конца стоп-кадра
  slotFastMul: 1.4,
  slotSlowMul: 0.6,
  slotSpotSec: 3, // прожектор над тем, кому выпал
  slotPeekSec: 2.5, // камера: столько подсвечен соперник
  // шансы — на одно вращение (их три за «Крутку»).
  // Череп по сложности [лёгкая, обычная, жёсткая]; на лёгкой не вырезает, а сжигает звезду
  slotSkull: [0.015, 0.01, 0.02] as [number, number, number],
  slotOdds: {
    seven: 0.012, // +1 очко матча
    star: 0.025, // +1 звезда
    fist: 0.045, // +1 удар
    peek: 0.03, // камера: подсветка соперника
    bolt: 0.035, // молния: быстрее
    spot: 0.03, // прожектор на тебя
    weight: 0.03, // гиря: медленнее
    reel: 0.03, // плёнка кончилась: −1 удар
  },

  // сужение
  zoneStartBeforeEndSec: 20,
  zoneShrinkSec: 15,
  zoneFinalAreaRatio: 0.5,

  // очки
  // bounty — «Награда за голову»: столько получает выбивший или угадавший лидера и столько теряет лидер
  points: { kill: 1, survive: 1, stars: 2, accuse: 1, bounty: 2, clap: 1, revenge: 1 },

  // сеть
  hostTickHz: 20,
  cmdBatchMs: 200,
  snapEveryMs: 2000,
  renderDelayMs: 100,
  hostLostSec: 5,

  // режим для детей (настройка хоста)
  kidsMode: false,
  // «Жёсткие съёмки» (настройка комнаты): весь матч как «Жёсткий дубль» — не повторил названный жест толпы — вырезан
  strictCrowd: false,
  // Первый матч новичка (решение владельца 01.12.2026, отзыв из Threads): без условий съёмки, стоп-кадр первых
  // команд матча длиннее (newbiePauseMs, дальше — обычный), ИИ не подаёт «Хлопушку» в дублях 1–2 и дольше
  // не бьёт в первом (newbieAiWarmupSec). Очки до победы и тему первого дубля задаёт сервер (room.ts › start).
  // С 02.12.2026 (казуальность): ИИ — как на лёгкой, только площадки без изнанки, без «Награды за голову»,
  // в первом дубле нет «Кто тут актёр?» в конце; 3 дубля по 50 с (room.ts › NEWBIE). Реванш — уже обычный матч.
  newbie: false,
  newbiePauseMs: [2500, 2000] as number[],
  newbieAiWarmupSec: 25,
};

export type GameConfig = typeof DEFAULT_CONFIG;

export function makeConfig(overrides: Partial<GameConfig> = {}): GameConfig {
  return { ...DEFAULT_CONFIG, ...overrides };
}

export const TICK_MS = 50; // 20 Гц, фиксированный шаг симуляции

export function crowdPauseMs(cfg: GameConfig): number {
  return cfg.kidsMode ? cfg.kidsPauseMs : cfg.crowdPauseMs;
}

/** Уровень сложности матча для ИИ: 0 — лёгкая (детский режим и первый матч новичка), 1 — обычная, 2 — жёсткая (жёсткие съёмки). */
export function aiLevel(cfg: GameConfig): 0 | 1 | 2 {
  return cfg.strictCrowd ? 2 : cfg.kidsMode || cfg.newbie ? 0 : 1;
}

export function revealMs(cfg: GameConfig): number {
  return (cfg.revealDrumSec + cfg.revealReplaySec / cfg.revealSpeed + cfg.revealFinalSec) * 1000;
}
