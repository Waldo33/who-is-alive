import * as Phaser from 'phaser';
import { FACE_EYES, FACE_H, FACE_W, LESHY_H, LESHY_W, leshyFace, type LeshyKey } from './leshy-art';
import { giantEnd, giantPose, makeLeshy, makeNightVeil, makeTorchHole } from './night-art';
import { PAL, PLAYER_COLORS, hexToInt } from '@kto/assets';
import {
  LocalSession,
  createLocalSession,
  recordRound,
  TICK_MS,
  makeConfig,
  makeReplay,
  tp,
  fmt,
  DICTS,
  THEME_RULES,
  roundMod,
  hasSanity,
  sanityStage,
  nightLevel,
  playLenSec,
  leshyVisits,
  isLeshyCrowd,
  nightDeaths,
  nightCause,
  skullClipFrom,
  skullSpin,
  fireLevel,
  LAG_GRACE_MS,
  bountyLeader,
  canFight,
  fightAttacks,
  bossDoor,
  bossLooking,
  bossWatching,
  inBossCone,
  BOSS_RANGE,
  BOSS_SPREAD,
  WALK_TOP,
  hasSlots,
  SLOT_SYMBOLS,
  slotWindow,
} from '@kto/game-core';
import { SlotScreen } from './slot-ui';
import { reelLandMs, slotSpinAt, slotStops, stripSymbol } from './clip-slot';
import { SYM_W, makeSlotSymbols } from './slot-art';
import type { AwardId, ClientSession, CrowdKind, Dict, Entity, GameConfig, Lang, Moment, Notice, RoundSummary, SlotRecord, ThemeText, World, WorldEvent } from '@kto/game-core';
import { resultCardFile } from './card';
import { Tutorial, tutorialDone } from './tutorial';
import { mildOn } from '../ui/topbar';
import { SWING_HIT, aim, armed, armsOf, bodyPose, drawAir, drawFloor, killsFromLog, makeKill, weaponSfx } from './gore';
import type { ArmColors } from './gore';
import type { Kill, Px } from './gore';
import { syncVideoSwitch, videoOff } from './video-switch';
import { clipSupported, clipViaTelegram, openClipOverlay, openFilmOverlay, preloadClipForTelegram, recordClipInBackground, shareClipInTelegram } from './clip-ui';
import type { FilmFeed } from './clip-ui';
import { FilmScene, filmInput } from './film';
import type { FilmTake } from './film';
import { Audio } from './audio';
import type { Sfx } from './audio';
import { frameFor } from './frames';
import type { CharFrame } from './frames';
import type { FontColor } from './font';
import { registerFonts } from './font';
import {
  CH_H, CH_W, F, OL_H, OL_W,
  makeArenaBackground, makeArrow, makeGear, makeHudIcons, makeCharacterSheets, makeHedge, makeIconSheet, makeIcons, makeAwardIcons, AWARD_ICON, AWARD_ICON_IDS, makeMark, makePigeon,
  makePoof, makeProp, makeRing, makeShadow, makeStar, makeStarFlash, makeStunStars, makeVignette,
} from './sprites';
import { skinArt, skinFrame } from './skins/skin-art';
import type { SkinArt } from './skins/skin-art';
import { AURA_BOTTOM, AURA_TOP, AURA_X, auraFx, auraPixels, auraStep } from './skins/aura';
import { POSE_FRAMES, poseSheet } from './skins/poses';
import type { PoseProp } from './skins/poses';
import type { EffectId } from '@kto/game-core';
import { isThemeLoaded, loadTheme, lookCount, preloadThemes, themeLook, themePack, variantOf } from './themes';
import type { Look } from './themes';
import { haptic, inviteLink, setClosingConfirmation } from '../lib/telegram';
import { canvas, px as ppx } from './pixels';
import { clearErrorScene, setErrorScene } from '../lib/crumbs';

/** Постоянные кнопки «автопилот» и «эмоция» в нижней панели (выключены — не пользовались). */
const HUD_EXTRAS = false;
const AY = 24; // верх арены на экране
const CROWD_KINDS: CrowdKind[] = ['freeze', 'jump', 'dance'];
/** Половина заката/рассвета: столько сгущаются сумерки, столько же проступает новый облик. */
const DUSK_HALF_MS = 1400;
const PANEL_Y = 284;
/** Момент триумфа победителя матча (2,8 с было мало — владелец, ноябрь 2026) и когда его можно пропустить тапом. */
const TRIUMPH_MS = 5000;
const TRIUMPH_SKIP_MS = 1500;
/** Кнопка клипа выбывшего в дубле — в шапке, между разделителями (x 37 и 105) на месте ударов и звёзд. */
const CLIP_HUD: [number, number, number, number] = [39, 3, 65, 18];
const ME = 'me';
const COLOR_FONT: FontColor[] = ['red', 'blue', 'yellow', 'green'];

export interface SceneInit {
  /** «Фильм матча» с игрового сервера (комната); нет — фильм монтирует телефон. */
  film?: FilmFeed;
  playerName: string;
  /** Песочница: свой скин (`?dev&skin=kotBanan`); `skinAi` — и у первого ИИ (проверить, что чужой на поле не виден). */
  skin?: string;
  skinAi?: boolean;
  /** Песочница: свой эффект на персонаже (`?dev&fx=holo`); с `skinAi` — и у первого ИИ. */
  fx?: string;
  fontFamily: string;
  audio: Audio;
  cfg?: Partial<GameConfig>;
  seed?: number;
  onExit?: () => void;
  /** Поделиться текстом и, если есть, файлами (карточка, клип). Вызывается из жеста пользователя. */
  onShare?: (text: string, files?: File[]) => void | Promise<void>;
  /** Открыть настройки (шестерёнка в углу). Без него — кнопка просто включает и выключает звук. */
  onSettings?: () => void;
  /** Сохранить файл на устройство (клип). */
  onSave?: (file: File) => void;
  lang?: Lang;
  /** Источник игры; по умолчанию — песочница с ИИ. Сеть подставляет сюда хост или гостя. */
  createSession?: (cfg: GameConfig, players: { pid: string; name: string; color: number }[], seed: number) => ClientSession;
  /** Только для отладки (?dev&speed=4): ускорение времени. */
  timeScale?: number;
  /** «Пробный дубль»: сценарий обучения поверх песочницы без ИИ (tutorial.ts). */
  tutorial?: { onDone: () => void; onSkip: () => void };
  /**
   * Матч с ИИ (песочница на сайте): в конце матча вместо «Поделиться» — «С друзьями»,
   * переход к созданию настоящей комнаты. Вызывается из жеста (отпускание).
   */
  onInvite?: () => void;
  /** Аналитика (lib/analytics › track): ход матча глазами этого игрока. В обучении молчит. */
  onEvent?: (name: string, props?: Record<string, string | number | boolean | null>) => void;
  /**
   * Зритель (опоздал к матчу): смотрит с задержкой, ничего не нажимает, своего персонажа нет.
   * watching — трансляция уже идёт (виден дубль с начала).
   */
  spectator?: { delaySec: number; watching: () => boolean };
  /** Режиссёр жмёт «Ещё дубль»: true — комната сама начала новый матч (пришли новые игроки). */
  onRematch?: () => boolean;
  /** Итоги матча на экране (триумф закончился или его не было) — раз за матч: комната показывает «Снято за матч». */
  onMatchEndShown?: () => void;
  /**
   * Клип выбывшего монтирует игровой сервер (комната): файл или null — тогда клип пишет телефон.
   * onEta — сколько мс ждать (для прогресса на кнопке).
   */
  deathClip?: (round: number, mild: boolean, onEta: (ms: number) => void) => Promise<File | null>;
}

interface EntityView {
  spr: Phaser.GameObjects.Image;
  ol: Phaser.GameObjects.Image;
  shadow: Phaser.GameObjects.Image;
  stun: Phaser.GameObjects.Image;
  mark: Phaser.GameObjects.Image;
  q: Phaser.GameObjects.Image;
  poof: Phaser.GameObjects.Image;
}

interface Button {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  icon?: string;
  label?: string;
  visible: () => boolean;
  onDown?: () => void;
  onUp?: () => void;
  pressed?: boolean;
  accent?: string;
  /** Не удалять вместе с кнопками экранов фаз (clearOverlay). */
  keep?: boolean;
  /**
   * Зона нажатия [x, y, w, h], если рисунок мельче пальца: не меньше 30×30 лог. px —
   * при самом мелком масштабе (×1,5, SE в Safari) это 45×45 CSS px, минимум Apple 44×44.
   */
  hit?: [number, number, number, number];
  /** Кнопка экрана итогов: главная (янтарь), вторая (night + рамка amber), плашка (неактивная). */
  kind?: 'primary' | 'secondary' | 'plate';
  /** Заливка главной кнопки 0…1 (обратный отсчёт до следующего дубля). */
  fill?: () => number;
}

/** Кнопка в ряду итогов: ширина — по тексту (поля ≥ 6 px), остаток ряда — кнопке с flex. */
interface RowButton {
  id: string;
  kind: 'primary' | 'secondary' | 'plate';
  label?: string;
  icon?: string;
  flex?: boolean;
  onTap?: () => void;
  /** Системное меню «Поделиться» — только по отпусканию пальца. */
  release?: boolean;
  fill?: () => number;
}

interface Pigeon {
  hx: number;
  hy: number;
  x: number;
  y: number;
  state: 'idle' | 'fly' | 'gone';
  t: number;
  spr: Phaser.GameObjects.Image;
}

/** Клип выбывшего: момент выбивания, состояние монтажа; killer — кто выбил (известен после разоблачения). */
interface DeathClip {
  eid: number;
  at: number;
  /** Дубль, в котором выбили: клип, который уже монтируется или готов, переживает конец дубля и следующий. */
  round: number;
  status: 'offer' | 'rendering' | 'ready';
  progress: number;
  file: File | null;
  killer?: number;
  /** Игрок сам нажал «Клип» — готовый клип в Telegram грузим заранее (к «Отправить» ссылка готова). */
  asked?: boolean;
  /** Идёт отправка в Telegram (ждём загрузку): повторные нажатия не открывают новых окон. */
  sharing?: boolean;
}

export class GameScene extends Phaser.Scene {
  private init0!: SceneInit;
  private lang: Lang = 'ru';
  private t: Dict = DICTS.ru;
  /** Единственный источник состояния игры для экрана: локальная симуляция, хост или гость. */
  sim!: ClientSession;
  private cfg!: GameConfig;
  private audio!: Audio;
  private views: EntityView[] = [];
  /** Шеф в офисе (game-core › boss.ts): фигура, тень, конус взгляда и дверь, подписи «Выговор!» над пойманными. */
  private bossSpr: Phaser.GameObjects.Image | null = null;
  private bossShadow: Phaser.GameObjects.Image | null = null;
  private bossG: Phaser.GameObjects.Graphics | null = null;
  private bossNotes: { eid: number; at: number; txt: Phaser.GameObjects.BitmapText }[] = [];
  /** Взгляд шефа, на который уже прозвучало «Кхм» (from), и показана ли за матч подсказка «замри». */
  private bossAhemFor = -1;
  private bossTipShown = false;
  private starSprites = new Map<number, Phaser.GameObjects.Image>();
  private hedges: Phaser.GameObjects.TileSprite[] = [];
  private props: { spr: Phaser.GameObjects.Image; kind: string }[] = [];
  /** «Казино»: автомат «Крутки» (вместо жестов толпы). */
  private slotScreen: SlotScreen | null = null;
  private slotFxG!: Phaser.GameObjects.Graphics;
  private peekT!: Phaser.GameObjects.BitmapText;
  /** «Крутка»: в это время мира оборвать музыку (мир замер); 0 — не надо. */
  private slotCutAt = 0;
  private ground!: Phaser.GameObjects.Image;
  /** Тема, под которую сейчас одеты земля, предметы, стенка зоны и зверьки. */
  /** Текущий облик на поле: «тема_облик» (облик 1 — изнанка темы). */
  private lookKey = '';
  /** Свои действия текущего облика темы (эмоции и команды толпы) и его иконки команд. */
  private lookActs: Look['acts'];
  private lookIcons: Look['icons'];
  /** «25-й кадр»: сущность, которая на миг показана в облике изнанки, и до какого времени. */
  private flash25: { eid: number; until: number } | null = null;
  private next25 = 0;
  /** «Вклеенный кадр»: до какого времени (performance.now) весь мир показан в облике изнанки. */
  private cut25Until = 0;
  /** Мигание света при смене изнанки: время начала (performance.now), 0 — нет. */
  private flicker = 0;
  private blackout!: Phaser.GameObjects.Rectangle;
  private duskVeil!: Phaser.GameObjects.Rectangle;
  private pulseVeil!: Phaser.GameObjects.Rectangle;
  private sirenVeil!: Phaser.GameObjects.Rectangle;
  /** Плавная смена облика (закат/рассвет): какой облик показан, идёт ли переход, для какой темы и какого мира. */
  private duskShown = 0;
  private dusk: { from: number; to: number; t0: number } | null = null;
  private duskTheme = -1;
  private duskWorld: World | null = null;
  /** Мигалка «звёзд розыска»: время начала. */
  private siren = 0;
  /** Ночь темы с `night` («Купальская ночь»): вуаль с просветом у костра и сплошная — когда костёр прогорел. */
  private nightVeil!: Phaser.GameObjects.RenderTexture;
  /** Рассудок (тема с рассудком): тьма по краям своего экрана, свеча на панели, стадия и «сердце». */
  private madVeil!: Phaser.GameObjects.Image;
  private candleG!: Phaser.GameObjects.Graphics;
  private sanPrev = 100;
  private sanTrend = 0;
  private sanTrendAt = 0;
  private sanityStageShown = -1;
  private lastSanity = 100;
  /** Когда Леший забрал меня (время сцены): до конца скримера лес молчит. */
  private screamerAt = -1e9;
  /** Свои кикиморы (видит только тот, за кем пришли): спрайт и сглаженная позиция. */
  private kikiViews = new Map<number, { spr: Phaser.GameObjects.Image; x: number; y: number; seen: number }>();
  private kikiG!: Phaser.GameObjects.Graphics;
  /** «Краем глаза»: в «Мороке» и «Кошмаре» тень мелькает у края своего экрана и пропадает. */
  private glimpse!: Phaser.GameObjects.Image;
  private glimpseAt = 0;
  /** «Факел!» вовремя: у кого (eid) и до какого времени мира горит факел — по событиям `act`, у всех одинаково. */
  private torches = new Map<number, number>();
  private torchG!: Phaser.GameObjects.Graphics;
  /** «Тсс!»: огромная тень ползёт по лугу в стоп-кадре. */
  private giant!: Phaser.GameObjects.Image;
  private giantFor = -1;
  private dreadAt = 0;
  /** Сколько своих провинностей уже показали (-1 — дубль не начат). */
  private sinsShown = -1;
  /** Когда грохнул шаг Лешего: ночь на миг темнеет. */
  private stepDarkAt = 0;
  private giantFrame = -1;
  private giantShadow?: Phaser.GameObjects.Graphics;
  private giantStrike: { x: number; y: number; at: number } | null = null;
  private giantDust: { x: number; y: number; dx: number; t0: number }[] = [];
  /** Приходы Лешего за ночь (sanity.ts › leshyVisits): «Ау», шаги, тишина; настоящий — выходит и забирает, ложный — уходит. */
  private leshy = { round: -1, idx: 0, sec: 0, stage: 'wait' as 'wait' | 'near' | 'over' | 'leave' | 'done', nextAt: 0, steps: 0, warn: -1 };
  /** Галлюцинация на «Мороке»: у фигуры (индекс) на миг вместо лица — тьма и белые глаза. */
  private halluc: { idx: number; until: number } | null = null;
  private hallucAt = 0;
  private glimpseOff = 0;
  private heartAt = 0;
  private pigeons: Pigeon[] = [];
  private ui!: Phaser.GameObjects.Graphics;
  private fxG!: Phaser.GameObjects.Graphics;
  private arrow!: Phaser.GameObjects.Image;
  private ring!: Phaser.GameObjects.Image;
  /** «Где я»: расходящиеся круги вокруг своего персонажа в начале дубля. */
  private findMe!: Phaser.GameObjects.Graphics;
  private findMeAt = -1e9;
  private myColor = 0xffffff;
  /** Корона над лучшим в дубле на финальном кадре разоблачения. */
  private crown!: Phaser.GameObjects.Image;
  private crownEid = -1;
  /** Момент триумфа победителя матча уже показан (до следующего матча). */
  private triumphShown = false;
  /** Итоги матча уже показаны (onMatchEndShown — раз за матч). */
  private endShown = false;
  private hud: Record<string, Phaser.GameObjects.BitmapText> = {};
  private hudIcons: Phaser.GameObjects.Image[] = [];
  private hudStars: Phaser.GameObjects.Image[] = [];
  private hudThreat?: Phaser.GameObjects.Image;
  private hudSep?: Phaser.GameObjects.Graphics;
  private buttons: Button[] = [];
  private btnObjs = new Map<string, { icon?: Phaser.GameObjects.Image; text?: Phaser.GameObjects.BitmapText }>();
  private ovObjs: Phaser.GameObjects.GameObject[] = [];
  private ui2!: Phaser.GameObjects.Graphics;
  /** Отдельная камера для интерфейса стоп-кадра: основная сереет, а кнопки команд остаются цветными. */
  private uiCam!: Phaser.Cameras.Scene2D.Camera;
  private uiSet = new Set<Phaser.GameObjects.GameObject>();
  private crowdG!: Phaser.GameObjects.Graphics;
  private grayFx: Phaser.FX.ColorMatrix | null = null;
  private wasBw = 0;
  /** «Купальская ночь»: в этом дубле успела наступить ночь (иначе итоги — обычные, цветные). */
  private nightFell = false;
  private nightRound = -1;
  /** Часы дубля на последнем кадре игры: по ним костёр в повторе и в итогах горит так, как горел тогда. */
  private endPlaySec = 0;
  /** Идёт триумф «Купальской ночи»: цветок цветной, остальное нарисовано серым (фильтр снят). */
  private fernOn = false;
  private freezeVeil!: Phaser.GameObjects.Rectangle;
  private dim!: Phaser.GameObjects.Rectangle;
  private overlayPhase = '';
  private ovDyn: Record<string, Phaser.GameObjects.BitmapText> = {};
  /** Полоска обратного отсчёта до следующего дубля (итоги дубля). */
  private autoBar: Phaser.GameObjects.Graphics | null = null;
  private autoTotal = 1;
  private crowdIcon!: Phaser.GameObjects.Image;
  private crowdText!: Phaser.GameObjects.BitmapText;
  private toast!: Phaser.GameObjects.BitmapText;
  private toastUntil = 0;
  /** Итоги дубля, по которым уже показали очки за кадром и «Месть». */
  private bonusFor: object | null = null;
  /** «Досъёмка» уже объявлена в этом дубле. */
  private wasWrap = false;
  private acc = 0;
  private hitStop = 0;
  private replay: World | null = null;
  private trails = new Map<number, { x: number; y: number }[]>();
  private revealStartNow = 0;
  private finalSoundsPlayed = false;
  private confetti: { x: number; y: number; vx: number; vy: number; c: number }[] = [];
  private stepSoundAt = 0;
  private lastAttackAt = -9999;
  /** По кому был последний свой удар: итог удара звучит как свой (награда), а не как чужой. */
  private lastAttackEid = -1;
  /** Сколько звёзд взял сам в этом дубле: каждая следующая звучит на тон выше. */
  private myStarsTaken = 0;
  /** Кто вырезал меня в этом дубле (аналитика round_end). */
  private outBy: 'director' | 'player' | null = null;
  /** Замах своего персонажа к цели — сразу по нажатию, до ответа хоста. */
  private lunge: { dx: number; dy: number; start: number } | null = null;
  /** Вспышки замаха у цели (белая обводка цели и искры), мс с начала. */
  private swingFx: { eid: number; x: number; y: number; t: number }[] = [];
  private holdTarget: { eid: number; at: number } | null = null;
  private iconNames: string[] = [];
  private flashes: { x: number; y: number; t: number }[] = [];
  private musicResumeAt = 0;
  private crowdChoice: CrowdKind | null = null;
  /** Своё нажатие на последнюю команду: опоздал ли (после стоп-кадра — сервер высветит, match.ts › judgeTick). */
  private crowdPress: { warnAt: number; late: boolean } | null = null;
  /** Команда толпы, которую ещё не посчитали для аналитики (round_end › crowd*): итог — на следующей или в конце дубля. */
  private crowdSeen: { warnAt: number; kind: string; vote: boolean; alive: boolean } | null = null;
  private crowdTally = { n: 0, ok: 0, late: 0, wrong: 0, miss: 0 };
  /** Дублей матча, где у игрока больше всех очков (аналитика match_end). */
  private bestTakes = 0;
  private tut: Tutorial | null = null;
  private coachG!: Phaser.GameObjects.Graphics;
  private focusG!: Phaser.GameObjects.Graphics;
  private plateG!: Phaser.GameObjects.Graphics;
  private coachL1!: Phaser.GameObjects.BitmapText;
  private coachL2!: Phaser.GameObjects.BitmapText;
  private coachNext!: Phaser.GameObjects.BitmapText;
  /** Зритель: «Ты зритель» и задержка / «ждём новый дубль» в нижней панели. */
  private specL1: Phaser.GameObjects.BitmapText | null = null;
  private specL2: Phaser.GameObjects.BitmapText | null = null;
  /** Подсказка «впервые видишь» в настоящей игре (две строки, до времени). */
  private coachTip: { lines: readonly string[]; until: number } | null = null;
  /** Новичку: когда подсказать «как искать живого» — в первую спокойную минуту после этого момента. */
  private huntTipAt = 0;
  private clapSentAt = 0;
  /** Выбивание оружием (облик с kill: 'weapon'): замахи, брызги, пятна и тела — до конца дубля. */
  private goreG!: Phaser.GameObjects.Graphics;
  private spotG!: Phaser.GameObjects.Graphics;
  private kills: LiveKill[] = [];
  private bodies: Phaser.GameObjects.Image[] = [];
  /** Повтор на разоблачении: удары оружием по журналу дубля и время повтора (null — повтор не идёт). */
  private replayKills = new Map<number, Kill>();
  /** Повтор: кто бил → его удары (он замахивается). */
  private replayBy = new Map<number, Kill[]>();
  private replayT: number | null = null;
  /**
   * «Купальская ночь»: повтор — плёнка с той ночи. Время повтора неравномерное (узлы [стена, мир], мс от
   * начала повтора / мировое): у каждой смерти замедление и стоп-кадр, остальное быстрее; длина та же.
   */
  private replayWarp: [number, number][] = [];
  private replayHold = false;
  private replayOn = false;
  /** Удары Лешего в журнале дубля: warnAt его «Тсс!» → где и когда забрал. */
  private replayLeshy = new Map<number, { x: number; y: number; at: number }>();
  private replayDeaths: { at: number; leshy: boolean }[] = [];
  /** «Казино» в повторе: когда встаёт третий череп (звук и вспышка — один раз). */
  private replaySkulls: { land: number; done: boolean }[] = [];
  /** «Казино» в повторе: последняя «Крутка» — табло над актёрами держится ещё чуть после неё. */
  private slotLinger: { warnAt: number; showAt: number; resumeAt: number } | null = null;
  /** Символы табло над актёрами (по три на актёра). */
  private miniSyms: Phaser.GameObjects.Image[] = [];
  private replayDeathIdx = 0;
  private pxCache = new Map<string, number>();
  private noPoof = new Set<number>();
  /** Переодевание при смене облика (ThemePack.dressUp): когда началось и в какую сторону. */
  private dress: { at: number; on: boolean } | null = null;
  private dressTheme = -1;
  private dressLk = -1;
  /** Прожекторы режиссёра на поле (время мира). */
  private spots: { x: number; y: number; r: number; at: number; until: number }[] = [];
  private wasFrozen = false;
  private deathObjs: Phaser.GameObjects.GameObject[] = [];
  /** Счётчик текстур крови на экране (у каждого удара — своя). */
  private bloodN = 0;
  private ghostUi: Phaser.GameObjects.GameObject[] = [];
  private starPos = new Map<number, { x: number; y: number }>();
  /** Дубли матча для «Фильма матча» (если его не смонтирует сервер): запись раунда переживает следующий раунд. */
  private takes: FilmTake[] = [];
  private cardFile: File | null = null;
  private closeClip: (() => void) | null = null;
  /** Клип выбывшего: последние секунды перед выбиванием, монтируется в фоне — призрак смотрит игру дальше. */
  /** Клип выбывшего. killer — кто выбил (известно только после разоблачения: тогда клип пересобирается с именами). */
  private deathClip: DeathClip | null = null;

  constructor() {
    super('game');
  }

  init(data: SceneInit): void {
    this.init0 = data;
    // аварийный выключатель видео: спросить сервер (в комнате о смене скажет связь)
    void syncVideoSwitch();
    this.lang = data.lang ?? 'ru';
    this.t = DICTS[this.lang];
    this.audio = data.audio;
    this.views = [];
    this.starSprites.clear();
    this.kikiViews.clear();
    this.torches.clear();
    this.hedges = [];
    this.props = [];
    this.slotScreen = null;
    this.slotCutAt = 0;
    this.pigeons = [];
    this.buttons = [];
    this.btnObjs.clear();
    this.hud = {};
    this.hudIcons = [];
    this.hudStars = [];
    this.overlayPhase = '';
    this.replay = null;
    this.confetti = [];
    this.ovObjs = [];
    this.uiSet = new Set();
    this.grayFx = null;
    this.wasFrozen = false;
    this.deathObjs = [];
    this.ghostUi = [];
    this.starPos = new Map();
    this.takes = [];
    this.cardFile = null;
    this.deathClip = null;
  }

  create(): void {
    this.cfg = makeConfig(this.init0.cfg);
    this.audio.setKids(this.cfg.kidsMode);
    const names = [this.init0.playerName || this.t.game.you, ...this.botNames()];
    const players = names.map((name, i) => ({
      pid: i === 0 ? ME : `ai${i}`,
      name,
      color: i,
      ...(this.init0.skin && (i === 0 || (i === 1 && this.init0.skinAi)) ? { skin: this.init0.skin } : {}),
      ...(this.init0.fx && (i === 0 || (i === 1 && this.init0.skinAi)) ? { fx: this.init0.fx } : {}),
    }));
    const seed = this.init0.seed ?? (Date.now() & 0x7fffffff);
    this.sim = this.init0.createSession?.(this.cfg, players, seed) ?? createLocalSession(this.cfg, players, seed, ME);
    this.cfg = this.sim.cfg; // по сети конфиг задаёт хост
    this.sim.onWorldEvent((ev) => this.onWorldEvent(ev));
    // эффект на персонаже победителя на триумфе: копия поверх картинки — после всех правок кадра
    this.events.on(Phaser.Scenes.Events.POST_UPDATE, () => this.tickAuraExtra());
    this.events.once('shutdown', () => {
      this.sim.dispose();
      setClosingConfirmation(false);
      clearErrorScene();
    });
    // монтаж клипа выбывшего (сервер, запись, отправка в Telegram) живёт дольше сцены: вышел из комнаты
    // или сцену перезапустили — его ответы больше некуда показывать (надпись кнопки уже уничтожена)
    const dropClip = () => {
      this.deathClip = null;
    };
    this.events.once('shutdown', dropClip);
    this.events.once('destroy', dropClip);
    // где игрок — в отчёты об ошибках (lib/errors.ts)
    setErrorScene({ players: players.length, spectator: this.init0.spectator ? 1 : null, tutorial: this.init0.tutorial ? 1 : null });
    this.tut = this.init0.tutorial && this.sim instanceof LocalSession ? new Tutorial(this.sim, this.t.tutorial, this.init0.tutorial.onDone) : null;
    if (this.tut) {
      // обучению нужно знать, что нажал игрок (жест, обвинение), — до того, как это попадёт в симуляцию
      const send = this.sim.intent.bind(this.sim);
      this.sim.intent = (it) => {
        this.tut?.noteIntent(it);
        send(it);
      };
    }
    registerFonts(this, this.init0.fontFamily);
    this.makeTextures();

    const arena = this.sim.arena;
    this.lookKey = '';
    this.flicker = 0;
    this.flash25 = null;
    this.next25 = 0;
    this.ensureLook(0, 0);
    // пакет темы этого дубля — сразу, остальные — в фоне, когда браузер свободен
    void loadTheme(this.sim.theme);
    preloadThemes();
    this.ground = this.add.image(0, AY, 'arena0_0').setOrigin(0, 0).setDepth(0);
    for (const p of arena.props) {
      const spr = this.add.image(p.x, AY + p.y, `prop-${p.kind}-0_0`, 0).setOrigin(0.5, 1).setDepth(AY + p.y);
      this.props.push({ spr, kind: p.kind });
    }
    for (let i = 0; i < 4; i++) this.hedges.push(this.add.tileSprite(0, 0, 8, 8, 'hedge0_0').setOrigin(0, 0).setDepth(900).setVisible(false));

    for (let i = 0; i < this.cfg.entitiesTotal; i++) {
      this.views.push({
        shadow: this.add.image(0, 0, 'shadow').setOrigin(0.5, 0.5),
        ol: this.add.image(0, 0, 'ol0_0', 0).setOrigin(7 / OL_W, 17 / OL_H).setVisible(false),
        spr: this.add.image(0, 0, 'ch0_0', 0).setOrigin(6 / CH_W, 1),
        stun: this.add.image(0, 0, 'stun', 0).setOrigin(0.5, 1).setVisible(false),
        mark: this.add.image(0, 0, 'mark').setOrigin(0.5, 1).setVisible(false),
        q: this.add.image(0, 0, 'qmark').setOrigin(0.5, 1).setVisible(false),
        poof: this.add.image(0, 0, 'poof', 0).setVisible(false),
      });
    }
    this.bossG = this.add.graphics().setDepth(2);
    this.bossShadow = this.add.image(0, 0, 'shadow').setOrigin(0.5, 0.5).setVisible(false);
    this.bossSpr = this.add.image(0, 0, 'ch0_0', 0).setOrigin(6 / CH_W, 1).setVisible(false);
    this.bossNotes = [];
    // свой персонаж (только у себя): кольцо под ногами, стрелка над головой, контур — цветом игрока
    const myColor = hexToInt(PLAYER_COLORS[this.sim.info(this.sim.selfPid)?.color ?? 0]);
    this.myColor = myColor;
    this.ring = this.add.image(0, 0, 'ring').setTint(myColor).setVisible(false);
    // стрелка рисуется сразу цветом игрока (кромка) с белой сердцевиной — без тонировки
    const myIdx = this.sim.info(this.sim.selfPid)?.color ?? 0;
    if (!this.textures.exists('arrow' + myIdx)) this.textures.addCanvas('arrow' + myIdx, makeArrow(PLAYER_COLORS[myIdx]));
    this.arrow = this.add.image(0, 0, 'arrow' + myIdx).setOrigin(0.5, 1).setDepth(800).setVisible(false);
    this.findMe = this.add.graphics().setDepth(799);
    this.crown = this.add.image(0, 0, 'icons', 0).setOrigin(0.5, 1).setScale(2).setDepth(801).setVisible(false);

    const pigeonSpots = [[70, 56], [118, 214], [146, 98], [34, 182], [104, 30]];
    for (const [x, y] of pigeonSpots) {
      this.pigeons.push({ hx: x, hy: y, x, y, state: 'idle', t: Math.random() * 3000, spr: this.add.image(x, AY + y, 'pigeon0_0', 0).setOrigin(0.5, 1) });
    }

    this.add.image(0, AY, 'vignette').setOrigin(0, 0).setDepth(950).setAlpha(0.35);
    this.fxG = this.add.graphics().setDepth(960);
    this.goreG = this.add.graphics().setDepth(1);
    // прожектор: темнота и луч поверх фигур, под эффектами и интерфейсом
    this.spotG = this.add.graphics().setDepth(955);
    // «Казино»: молния и гиря у ног, подсветка соперника от камеры
    this.slotFxG = this.add.graphics().setDepth(958);
    this.peekT = this.txt(0, 0, this.t.slot.peekTag, 'yellow').setOrigin(0.5, 1).setDepth(959).setVisible(false);
    this.ui = this.add.graphics().setDepth(1000);
    this.buildHud();
    this.slotScreen = new SlotScreen({
      scene: this,
      ay: AY,
      txt: (x, y, str, color) => this.txt(x, y, str, color),
      t: this.t.slot,
      play: (sfx, step) => this.audio.play(sfx, step),
      haptic: (k) => haptic(k),
    });
    this.slotScreen.setKids(this.cfg.kidsMode);
    this.buildButtons();
    this.crowdIcon = this.add.image(90, AY + 46, 'icons', 0).setScale(3).setDepth(1500).setVisible(false);
    this.crowdText = this.txt(90, AY + 64, '', 'yellow').setOrigin(0.5, 0).setDepth(1500).setVisible(false);
    this.toast = this.txt(90, PANEL_Y - 14, '', 'sand').setOrigin(0.5, 0).setDepth(1600).setVisible(false);
    this.plateG = this.add.graphics().setDepth(1599);
    this.ui2 = this.add.graphics().setDepth(2050);
    this.dim = this.add.rectangle(0, AY, 180, 260, hexToInt(PAL.ink), 0.45).setOrigin(0, 0).setDepth(39).setVisible(false);
    this.blackout = this.add.rectangle(0, AY, 180, 260, hexToInt(PAL.ink), 0.92).setOrigin(0, 0).setDepth(1000).setVisible(false);
    // цветные вуали поверх поля: закат/рассвет, пульсация ночного клуба, мигалка
    this.duskVeil = this.add.rectangle(0, AY, 180, 260, 0, 0).setOrigin(0, 0).setDepth(998).setVisible(false);
    this.pulseVeil = this.add.rectangle(0, AY, 180, 260, 0, 0).setOrigin(0, 0).setDepth(997).setVisible(false);
    this.sirenVeil = this.add.rectangle(0, AY, 180, 260, 0, 0).setOrigin(0, 0).setDepth(999).setVisible(false);
    // ночь «Купальской ночи»: под интерфейсом и прожектором, над фигурами; у своего рассудка — края темнеют
    if (!this.textures.exists('nightveil')) this.textures.addCanvas('nightveil', makeNightVeil());
    if (!this.textures.exists('madveil')) this.textures.addCanvas('madveil', makeMadVeil());
    // ночь — одна текстура: вуаль, полная тьма, когда костёр прогорел, и просветы вокруг факелов
    if (!this.textures.exists('torchhole')) this.textures.addCanvas('torchhole', makeTorchHole());
    this.nightVeil = this.add.renderTexture(0, AY, 180, 260).setOrigin(0, 0).setDepth(940).setVisible(false);
    this.torchG = this.add.graphics().setDepth(943);
    this.madVeil = this.add.image(0, AY, 'madveil').setOrigin(0, 0).setDepth(945).setVisible(false);
    this.candleG = this.add.graphics().setDepth(1100);
    // кикиморы — поверх тьмы краёв: выходят из неё
    this.addSheet('kikimora', makeKikimora(), KIKI_W, KIKI_H);
    this.addSheet('leshy', makeLeshy(), LESHY_W, LESHY_H);
    this.addSheet('leshyFace', makeLeshyFace(), FACE_W, FACE_H);
    this.addSheet('fern', makeFern(), 15, 15);
    this.kikiG = this.add.graphics().setDepth(946);
    this.glimpse = this.add.image(0, 0, 'kikimora', 0).setOrigin(0.5, 1).setDepth(946).setTintFill(hexToInt(PAL.ink)).setVisible(false);
    // подсказки сверху поля: шаги пробного дубля и «впервые видишь» в настоящей игре
    this.coachG = this.add.graphics().setDepth(1600);
    // затемнение поля вокруг того, что выделяет обучение (на основной камере — под кнопками и подсказкой)
    this.focusG = this.add.graphics().setDepth(1450);
    this.coachL1 = this.txt(90, AY + 5, '', 'white').setDepth(1601);
    this.coachL2 = this.txt(90, AY + 15, '', 'sand').setDepth(1601);
    this.coachNext = this.txt(90, PANEL_Y - 14, '', 'yellow').setDepth(1601).setVisible(false);
    this.setupFreezeFrame();
    // постоянная пометка в нижней панели, пока ты призрак
    this.ghostUi = [
      this.add.image(16, PANEL_Y + 19, 'qmark').setScale(2).setDepth(1101),
      this.txt(25, PANEL_Y + 7, this.t.game.ghost, 'mist').setDepth(1101),
      this.txt(25, PANEL_Y + 19, this.t.game.ghostHint, 'sand').setDepth(1101),
    ];
    for (const o of this.ghostUi) (o as Phaser.GameObjects.Image).setVisible(false);
    this.buildDeathClipButton();

    this.input.addPointer(2);
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onDown(p));
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => this.onUp(p));
    // «Казино»: рычаг автомата тянут пальцем вниз
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      if (p.isDown) this.slotScreen?.move(p.id, p.y);
    });

    this.applyTheme();
    this.syncMusic(true);
    if (!this.audio.enabled && !this.audio.musicEnabled) this.showToast(this.t.game.soundOffHint, 2500);
  }

  /** Музыка по фазе: отсчёт и игра — тема раунда (новый раунд — с начала), обвинение — пульс, дальше — тишина. */
  private syncMusic(restart = false): void {
    const phase = this.sim.phase;
    if (phase === 'countdown' || phase === 'play') {
      this.audio.setMusic('play', this.sim.theme, restart && phase === 'countdown');
      if (phase === 'play' && this.sim.world.isFrozen()) this.audio.cutMusic();
    } else if (this.dreadAfter()) this.audio.setMusic('play', this.sim.theme);
    else if (phase === 'accuse') this.audio.setMusic('accuse');
    else this.audio.setMusic('off');
  }

  /** «Купальская ночь»: страх не отпускает и после дубля — до «Далее» ночь, шкатулка и глаза в лесу. */
  private dreadAfter(): boolean {
    const ph = this.sim.phase;
    return hasSanity(this.sim.theme) && (ph === 'accuse' || ph === 'reveal' || ph === 'results');
  }

  private setupFreezeFrame(): void {
    this.crowdG = this.add.graphics().setDepth(1490);
    this.freezeVeil = this.add.rectangle(0, 0, 180, 320, hexToInt(PAL.slate), 0.35).setOrigin(0, 0).setDepth(1400).setVisible(false);
    const main = this.cameras.main;
    if (this.renderer.type === Phaser.WEBGL && main.postFX) {
      // флаг active у FX камеры не выключает эффект, поэтому переключаем саму матрицу
      this.grayFx = main.postFX.addColorMatrix();
      this.grayFx.reset();
    }
    this.uiCam = this.cameras.add(0, 0, 180, 320).setName('ui');
    this.uiSet.add(this.crowdG).add(this.crowdIcon).add(this.crowdText).add(this.coachG).add(this.coachL1).add(this.coachL2).add(this.coachNext);
    for (const b of this.buttons) {
      if (!b.id.startsWith('crowd-') && !b.id.startsWith('clap-')) continue;
      const icon = this.btnObjs.get(b.id)?.icon;
      if (icon) this.uiSet.add(icon.setDepth(1495));
    }
    main.ignore([...this.uiSet]);
  }

  /** Всё, что не входит в интерфейс стоп-кадра, вторая камера не рисует (и новые объекты тоже). */
  private syncUiCamera(): void {
    const id = this.uiCam.id;
    for (const o of this.children.list) {
      if (this.uiSet.has(o)) continue;
      if (((o as unknown as { cameraFilter: number }).cameraFilter & id) === 0) this.uiCam.ignore(o);
    }
  }

  private botNames(): string[] {
    const a = [...this.t.names.adj];
    const n = [...this.t.names.noun];
    const out: string[] = [];
    for (let i = 0; i < 3; i++) {
      const adj = a.splice(Math.floor(Math.random() * a.length), 1)[0];
      // существительное — такое, чтобы имя влезло в 14 знаков
      const fit = n.filter((w) => adj.length + 1 + w.length <= 14);
      const noun = fit.length ? fit[Math.floor(Math.random() * fit.length)] : n[0];
      n.splice(n.indexOf(noun), 1);
      out.push(`${adj} ${noun}`);
    }
    return out;
  }

  // ───────────── текстуры ─────────────

  private addSheet(key: string, c: HTMLCanvasElement, fw: number, fh: number): void {
    if (this.textures.exists(key)) return;
    const tex = this.textures.addCanvas(key, c)!;
    const n = Math.floor(c.width / fw);
    for (let i = 0; i < n; i++) tex.add(i, 0, i * fw, 0, fw, fh);
  }

  private makeTextures(): void {
    const once = (key: string, f: () => HTMLCanvasElement) => {
      if (!this.textures.exists(key)) this.textures.addCanvas(key, f());
    };
    once('shadow', makeShadow);
    once('ring', makeRing);
    once('mark', () => makeMark('!'));
    once('qmark', () => makeMark('?'));
    once('vignette', () => makeVignette(180, 260));
    this.addSheet('star', makeStar(), 10, 10);
    this.addSheet('starflash', makeStarFlash(), 16, 16);
    this.addSheet('poof', makePoof(), 24, 24);
    this.addSheet('stun', makeStunStars(), 12, 5);
    const icons = makeIcons();
    this.iconNames = icons.names;
    this.addSheet('icons', icons.canvas, 8, 8);
    this.addSheet('awards', makeAwardIcons().canvas, AWARD_ICON, AWARD_ICON);
    if (!this.textures.exists('poses')) {
      const tex = this.textures.addCanvas('poses', poseSheet())!;
      for (const [k, f] of Object.entries(POSE_FRAMES)) tex.add(k, 0, f.x, 0, f.w, f.h);
    }
  }

  /**
   * Текстуры облика темы (толпа, земля, предметы, стенка зоны, зверёк) — по требованию, один раз.
   * Пакет темы должен быть загружен (themes/index.ts), иначе вернётся парк.
   */
  private ensureLook(th: number, lk: number): string {
    const key = isThemeLoaded(th) ? `${th}_${Math.min(lk, lookCount(th) - 1)}` : '0_0';
    if (this.textures.exists('arena' + key)) return key;
    const [t, l] = key.split('_').map(Number);
    const look = themeLook(t, l);
    const s = makeCharacterSheets(look.chars, look.poses);
    this.addSheet('ch' + key, s.body, CH_W, CH_H);
    this.addSheet('ol' + key, s.outline, OL_W, OL_H);
    (look.variants ?? []).forEach((style, i) => {
      const v = makeCharacterSheets(style, look.poses);
      this.addSheet(`ch${key}v${i + 1}`, v.body, CH_W, CH_H);
      this.addSheet(`ol${key}v${i + 1}`, v.outline, OL_W, OL_H);
    });
    this.textures.addCanvas('arena' + key, makeArenaBackground(this.sim.arena, look));
    this.textures.addCanvas('hedge' + key, makeHedge(look));
    this.addSheet('pigeon' + key, makePigeon(look), 6, 6);
    for (const kind of new Set(this.sim.arena.props.map((p) => p.kind))) {
      const [c, fw, fh] = makeProp(kind, look);
      this.addSheet(`prop-${kind}-${key}`, c, fw, fh);
    }
    const ic = look.icons;
    if (ic) this.addSheet('icons' + key, makeIconSheet(CROWD_KINDS.map((k) => ic[k] ?? ['........'])), 8, 8);
    return key;
  }

  /** Текстуры промежуточного облика переодевания темы (ThemePack.dressUp): `chd{тема}[v{i}]`. */
  private ensureDress(th: number): void {
    const du = themePack(th).dressUp;
    if (!du || this.textures.exists('chd' + th)) return;
    const s = makeCharacterSheets(du.look.chars, du.look.poses);
    this.addSheet('chd' + th, s.body, CH_W, CH_H);
    this.addSheet('old' + th, s.outline, OL_W, OL_H);
    (du.look.variants ?? []).forEach((style, i) => {
      const v = makeCharacterSheets(style, du.look.poses);
      this.addSheet(`chd${th}v${i + 1}`, v.body, CH_W, CH_H);
      this.addSheet(`old${th}v${i + 1}`, v.outline, OL_W, OL_H);
    });
  }

  /**
   * Переодевание волной по толпе: у каждой фигуры своя задержка. До неё — прежний вид
   * (на закате — ещё без маски), потом позы dressUp, потом новый облик. null — как обычно.
   */
  private dressFrame(i: number, acting: boolean): { fig: string; frame: number | null } | null {
    const d = this.dress;
    const th = this.sim.theme;
    const du = d && isThemeLoaded(th) ? themePack(th).dressUp : undefined;
    if (!d || !du) return null;
    const total = du.poses.length * du.ms;
    const k = performance.now() - d.at - ((i * 97) % 700);
    if (k >= total) return null;
    const vi = variantOf(i, du.look as Look);
    const dressFig = `d${th}${vi ? 'v' + vi : ''}`;
    if (k < 0) return { fig: d.on ? dressFig : this.charKey(`${th}_${du.to}`, i), frame: null };
    if (acting) return null;
    const seq = d.on ? du.poses : [...du.poses].reverse();
    return { fig: dressFig, frame: F.COUNT + seq[Math.min(seq.length - 1, Math.floor(k / du.ms))] };
  }

  private icon(name: string): number {
    return Math.max(0, this.iconNames.indexOf(name));
  }

  private txt(x: number, y: number, s: string, color: FontColor = 'white'): Phaser.GameObjects.BitmapText {
    return this.add.bitmapText(x, y, 'px-' + color, s).setLetterSpacing(-2);
  }

  // ───────────── HUD и кнопки ─────────────

  private buildHud(): void {
    if (!this.textures.exists('hud')) this.addSheet('hud', makeHudIcons(), 10, 10);
    if (!this.textures.exists('gear')) this.textures.addCanvas('gear', makeGear());
    this.hud.timer = this.txt(3, 7, '0:00', 'sand').setDepth(1100);
    this.hud.round = this.txt(3, -1, '', 'mist').setDepth(1100).setVisible(false);
    // зритель: ни ударов, ни звёзд (звёзды игроков приходят только им лично) — пометка «Ты зритель»
    if (this.init0.spectator) {
      this.specL1 = this.txt(90, PANEL_Y + 7, this.t.game.spectator, 'yellow').setOrigin(0.5, 0).setDepth(1101);
      this.specL2 = this.txt(90, PANEL_Y + 19, '', 'mist').setOrigin(0.5, 0).setDepth(1101);
      return;
    }
    // Шапка — три группы через разделители dusk: время | моё (удары, свои звёзды ★★☆) | чужие звёзды.
    const sep = this.add.graphics().setDepth(1100);
    sep.fillStyle(hexToInt(PAL.dusk)).fillRect(37, 5, 1, 14).fillRect(105, 5, 1, 14);
    this.hudSep = sep;
    for (let i = 0; i < this.cfg.attacksPerRound; i++) {
      this.hudIcons.push(this.add.image(40 + i * 11, 7, 'hud', 0).setOrigin(0, 0).setDepth(1100));
    }
    // счётчик ударов темы-драки (в офисе — до 10 ударов на подвал): рядом с первым кулаком
    this.hud.atkNum = this.txt(52, 7, '0', 'mist').setDepth(1100).setVisible(false);
    // свои звёзды — ячейками до цели дубля: цель «3 звезды» видна без слов
    for (let i = 0; i < this.cfg.starsToWin; i++) {
      this.hudStars.push(this.add.image(74 + i * 9, 7, 'hud', 3).setOrigin(0, 0).setDepth(1100));
    }
    // Чужие — без цветов и имён, по убыванию, под общей пометкой «?»: видно, что кто-то близок
    // к победе (звёздочка мигает), но не видно, кто именно (раздел 5).
    this.hud.q = this.txt(108, 7, '?', 'mist').setDepth(1100);
    this.hudThreat = this.add.image(114, 7, 'hud', 2).setOrigin(0, 0).setDepth(1100).setAlpha(0.45);
    for (let i = 1; i < this.sim.players.length; i++) {
      this.hud['starsOther' + i] = this.txt(116 + i * 10, 7, '0', 'mist').setDepth(1100);
    }
  }

  private buildButtons(): void {
    const play = () => this.sim.phase === 'play' && !!this.me()?.alive;
    // автопилот и эмоция постоянно висели в панели, но ими не пользовались (плейтесты, ноябрь 2026) —
    // убраны с экрана; механика осталась (боты и ИИ-игроки ею живут), вернуть — HUD_EXTRAS = true
    const extra = () => HUD_EXTRAS && play() && !this.init0.tutorial;
    const crowdOpen = () => play() && this.sim.crowdWindowOpen(this.sim.world.time);
    this.buttons.push(
      {
        id: 'autopilot', x: 3, y: PANEL_Y + 3, w: 38, h: 30, icon: 'robot', visible: extra,
        onDown: () => this.sim.intent({ k: 'autopilot', on: true }),
        onUp: () => this.sim.intent({ k: 'autopilot', on: false }),
      },
      { id: 'emote', x: 139, y: PANEL_Y + 3, w: 38, h: 30, icon: 'smile', visible: extra, onDown: () => this.sim.intent({ k: 'emote' }) },
    );
    const kinds: [CrowdKind, string][] = [['freeze', 'hand'], ['jump', 'jump'], ['dance', 'dance']];
    kinds.forEach(([kind, icon], i) => {
      this.buttons.push({
        id: 'crowd-' + kind, x: 45 + i * 31, y: PANEL_Y + 3, w: 29, h: 30, icon, accent: PAL.amber, visible: crowdOpen,
        hit: [44 + i * 31, PANEL_Y, 31, 36],
        onDown: () => {
          const c = this.sim.world.crowd;
          if (c && this.me()?.crowdAnswered === c.warnAt) return;
          this.crowdChoice = kind;
          if (c) this.crowdPress = { warnAt: c.warnAt, late: this.sim.world.time >= c.resumeAt };
          this.sim.intent({ k: 'crowd', kind });
        },
      });
    });
    // «Хлопушка» вырезанного: подать команду толпе — справа в панели, рядом с пометкой «за кадром»
    const clapVis = () => {
      const me = this.me();
      return this.sim.phase === 'play' && !!me && !me.alive && me.clapsLeft > 0 && !hasSlots(this.sim.theme);
    };
    kinds.forEach(([kind, icon], i) => {
      this.buttons.push({
        id: 'clap-' + kind, x: 98 + i * 27, y: PANEL_Y + 3, w: 26, h: 30, icon, accent: PAL.orchid, visible: clapVis,
        hit: [90 + i * 30, PANEL_Y, 30, 36],
        onDown: () => {
          if (!this.clapReady()) {
            this.audio.play('denied');
            this.showToast(this.t.game.denied.not_now, 900);
            return;
          }
          this.clapSentAt = performance.now();
          this.sim.intent({ k: 'clap', kind });
          this.showToast(this.t.game.clapDone, 1200);
        },
      });
    });
    // обучение: «Пропустить» внизу слева (пока не идёт команда толпы — там её кнопки)
    if (this.init0.tutorial) {
      const skip = this.init0.tutorial.onSkip;
      const b: Button = {
        id: 'tut-skip', x: 3, y: PANEL_Y + 3, w: 84, h: 30, label: this.t.tutorial.skip,
        visible: () => !this.sim.crowdWindowOpen(this.sim.world.time),
        onUp: () => skip(),
        // переживает смену оверлеев (отсчёт → дубль → обвинение), иначе кнопку убирало вместе с ними
        keep: true,
      };
      this.buttons.push(b);
      const text = this.txt(b.x + b.w / 2, b.y + 10, b.label!, 'white').setOrigin(0.5, 0).setDepth(2100);
      this.btnObjs.set(b.id, { text });
    }
    // шестерёнка: звук, правила и выход — в листе настроек поверх игры (язык меняется вне матча)
    // шестерёнка 14×14 без рамки (решение владельца: крупнее и похожей на шестерёнку)
    this.buttons.push({
      id: 'sound', x: 159, y: 5, w: 14, h: 14, icon: this.init0.onSettings ? 'gear' : this.audio.enabled ? 'soundOn' : 'soundOff', visible: () => true,
      // рисунок 14×14, а палец — шире: угол 30×30 (заходит на 6 px в поле, там почти не стоят)
      hit: [150, 0, 30, 30],
      onUp: () => {
        if (this.init0.onSettings) {
          this.init0.onSettings();
          return;
        }
        const on = this.audio.toggle();
        const b = this.buttons.find((x) => x.id === 'sound')!;
        b.icon = on ? 'soundOn' : 'soundOff';
        this.btnObjs.get('sound')?.icon?.setFrame(this.icon(b.icon));
        this.showToast(on ? this.t.game.soundOn : this.t.game.soundOff, 1200);
      },
    });
    // зрителю — только шестерёнка: нажимать в чужом матче нечего
    if (this.init0.spectator) this.buttons = this.buttons.filter((b) => b.id === 'sound');
    for (const b of this.buttons) {
      const cog = b.id === 'sound' && b.icon === 'gear';
      const icon = cog
        ? this.add.image(b.x + b.w / 2, b.y + b.h / 2, 'gear').setDepth(1101)
        : b.icon ? this.add.image(b.x + b.w / 2, b.y + b.h / 2, 'icons', this.icon(b.icon)).setDepth(1101) : undefined;
      if (icon && b.id !== 'sound') icon.setScale(2);
      this.btnObjs.set(b.id, { ...this.btnObjs.get(b.id), icon });
    }
  }

  /** «Хлопушка» готова: перезарядка прошла, команда сейчас не идёт (хост всё равно проверит). */
  private clapReady(): boolean {
    const me = this.me();
    const w = this.sim.world;
    return !!me && !me.alive && me.clapsLeft > 0 && w.time >= me.clapAt && performance.now() - this.clapSentAt > 1500 && this.sim.ghostClapOpen(w.time);
  }

  private addOverlayButton(
    id: string, x: number, y: number, w: number, h: number, label: string, onDown: () => void, accent?: string, onRelease = false,
  ): void {
    const phase = this.sim.phase;
    // системные меню (поделиться) открываются только по отпусканию пальца: касание ещё не считается жестом
    const b: Button = { id, x, y, w, h, label, visible: () => this.sim.phase === phase, accent, ...(onRelease ? { onUp: onDown } : { onDown }) };
    this.buttons = this.buttons.filter((o) => o.id !== id);
    this.buttons.push(b);
    const text = this.txt(x + w / 2, y + Math.floor(h / 2) - 5, label, accent ? 'yellow' : 'white').setOrigin(0.5, 0);
    text.x = Math.round(text.x - (text.width % 2) / 2);
    this.ov(text, 2100);
    this.btnObjs.set(id, { text });
  }

  private drawPanel(x: number, y: number, w: number, h: number, fill: string, pressed = false, accent?: string, top: boolean | Phaser.GameObjects.Graphics = false): void {
    const g = top instanceof Phaser.GameObjects.Graphics ? top : top ? this.ui2 : this.ui;
    g.fillStyle(hexToInt(PAL.ink)).fillRect(x, y, w, h);
    g.fillStyle(hexToInt(pressed ? PAL.night : fill)).fillRect(x + 1, y + 1, w - 2, h - 2);
    if (!pressed) {
      g.fillStyle(hexToInt(accent ?? PAL.steel)).fillRect(x + 1, y + 1, w - 2, 1);
      g.fillStyle(hexToInt(PAL.ink)).fillRect(x + 1, y + h - 2, w - 2, 1);
    }
  }

  private drawUi(): void {
    const g = this.ui;
    g.clear();
    this.ui2.clear();
    const cr = this.sim.world.crowd;
    const answered = !!cr && this.me()?.crowdAnswered === cr.warnAt;
    // шапка и панель
    g.fillStyle(hexToInt(PAL.night)).fillRect(0, 0, 180, AY);
    g.fillStyle(hexToInt(PAL.ink)).fillRect(0, AY - 1, 180, 1);
    g.fillStyle(hexToInt(PAL.dusk)).fillRect(0, 0, 180, 1);
    g.fillStyle(hexToInt(PAL.night)).fillRect(0, PANEL_Y, 180, 36);
    g.fillStyle(hexToInt(PAL.ink)).fillRect(0, PANEL_Y, 180, 1);
    g.fillStyle(hexToInt(PAL.dusk)).fillRect(0, PANEL_Y + 1, 180, 1);
    for (const b of this.buttons) {
      const vis = b.visible();
      const o = this.btnObjs.get(b.id);
      o?.icon?.setVisible(vis);
      o?.text?.setVisible(vis);
      // шестерёнка без рамки: при нажатии чуть проседает, как кнопки
      if (b.id === 'sound' && o?.icon) o.icon.y = b.y + b.h / 2 + (b.pressed ? 1 : 0);
      if (!vis || b.id === 'sound' || b.id.startsWith('slot-')) continue;
      if (b.id.startsWith('clap-')) {
        const ready = this.clapReady();
        this.drawPanel(b.x, b.y, b.w, b.h, PAL.dusk, b.pressed, ready ? b.accent : PAL.steel, this.crowdG);
        o?.icon?.setAlpha(ready ? 1 : 0.35);
        if (o?.icon) o.icon.y = b.y + b.h / 2 + (b.pressed ? 1 : 0);
        continue;
      }
      if (b.id.startsWith('crowd-')) {
        const chosen = answered && b.id === 'crowd-' + this.crowdChoice;
        // названный жест: не тот или с опозданием — рамка красная, как подпись (у «Толпа решает» ответ виден только после паузы)
        const press = cr && this.crowdPress?.warnAt === cr.warnAt ? this.crowdPress : null;
        const bad = chosen && !!cr && !cr.vote && !!press && (press.late || this.crowdChoice !== cr.kind);
        this.drawPanel(b.x, b.y, b.w, b.h, chosen && !bad ? PAL.forest : PAL.dusk, b.pressed, bad ? PAL.red : chosen ? PAL.green : b.accent, this.crowdG);
        o?.icon?.setAlpha(answered && !chosen ? 0.35 : 1);
        if (o?.icon) o.icon.y = b.y + b.h / 2 + (b.pressed ? 1 : 0);
        continue;
      }
      if (b.kind) {
        this.drawRowButton(b);
        const dy = b.pressed && b.kind !== 'plate' ? 1 : 0;
        if (o?.icon) o.icon.y = b.y + Math.floor(b.h / 2) - 1 + dy;
        if (o?.text) o.text.y = b.y + Math.floor(b.h / 2) - 6 + dy;
        continue;
      }
      const ap = b.id === 'autopilot' && this.me()?.autopilot;
      this.drawPanel(b.x, b.y, b.w, b.h, b.label ? PAL.grape : PAL.dusk, b.pressed || !!ap, b.accent, !!b.label);
      if (o?.icon) o.icon.y = b.y + b.h / 2 + (b.pressed || ap ? 1 : 0);
    }
  }

  // ───────────── ввод ─────────────

  private me() {
    return this.sim.me();
  }

  private hitButton(x: number, y: number): Button | undefined {
    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const b = this.buttons[i];
      const [bx, by, bw, bh] = b.hit ?? [b.x, b.y, b.w, b.h];
      if (b.visible() && x >= bx && x < bx + bw && y >= by && y < by + bh) return b;
    }
    return undefined;
  }

  private pressedBy = new Map<number, Button>();

  private onDown(p: Phaser.Input.Pointer): void {
    // первый тап разблокирует звук; нужная музыка включится сама (по фазе), без перезапуска при каждом касании
    this.audio.unlock();
    requestWakeLock();
    // «Крутка»: пока автомат на экране, касания — его (рычаг, «Крутить»), не поля и не кнопок под ним
    if (this.slotScreen?.down(p.id, p.x, p.y)) return;
    const b = this.hitButton(p.x, p.y);
    if (this.init0.spectator && !b) return;
    // обучение ждёт «дальше»: любой тап (кроме крестика «пропустить») листает шаг
    if (this.tut?.waitTap && b?.id !== 'tut-skip') {
      this.tut.tap();
      return;
    }
    if (b) {
      b.pressed = true;
      this.pressedBy.set(p.id, b);
      this.audio.play('click');
      haptic('select');
      b.onDown?.();
      return;
    }
    if (p.y < AY || p.y >= PANEL_Y) return;
    this.tapArena(p.x, p.y - AY, true);
  }

  private onUp(p: Phaser.Input.Pointer): void {
    this.slotScreen?.up(p.id);
    const b = this.pressedBy.get(p.id);
    if (b) {
      b.pressed = false;
      this.pressedBy.delete(p.id);
      b.onUp?.();
      return;
    }
    if (this.holdTarget) {
      const h = this.holdTarget;
      this.holdTarget = null;
      if (performance.now() - h.at >= this.cfg.holdMs) this.doAttack(h.eid);
    }
  }

  private candidates(x: number, y: number): Entity[] {
    const w = this.sim.world;
    const myEid = this.me()?.eid;
    return w.entities
      .filter((e) => e.alive && e.eid !== myEid && Math.hypot(e.x - x, e.y - 8 - y) <= this.cfg.tapTolerance)
      .sort((a, b) => Math.hypot(a.x - x, a.y - 8 - y) - Math.hypot(b.x - x, b.y - 8 - y));
  }

  private tapArena(x: number, y: number, _down: boolean): void {
    const sim = this.sim;
    const me = this.me();
    if (!me) return;
    if (sim.phase !== 'play' && sim.phase !== 'accuse') return;
    const w = sim.world;
    const mine = w.get(me.eid)!;
    // метка «?»: вырезанный ставит по ходу дубля, все — в стоп-кадре «Кто ещё живой?» в конце
    if (!me.alive || sim.phase === 'accuse') {
      const c = this.candidates(x, y)[0];
      if (c) {
        // метка «?» вырезанного — его обвинение: одна, тап по другому переносит, по тому же — снимает
        if (me.accused === c.eid) sim.intent({ k: 'accuse', eid: -1 });
        else {
          sim.intent({ k: 'accuse', eid: c.eid });
          this.tut?.noteMark();
        }
        this.audio.play('tick');
      }
      return;
    }
    // тап по своей кикиморе — отбиваться (удары не тратятся; бьёшь по пустоте — со стороны это видно)
    const kk = me.kiki.find((k) => !k.warn && Math.abs(k.x - x) <= 9 && y >= k.y - KIKI_H + 4 && y <= k.y + 3);
    if (kk) {
      if (Math.hypot(kk.x - mine.x, kk.y - mine.y) <= this.cfg.attackRange + 4 && w.time >= me.stunUntil) {
        const d = Math.hypot(kk.x - mine.x, kk.y - mine.y) || 1;
        this.lunge = { dx: ((kk.x - mine.x) / d) * 3, dy: ((kk.y - mine.y) / d) * 2, start: performance.now() };
        this.swingFx.push({ eid: kk.id, x: kk.x, y: kk.y, t: 0 });
        haptic('medium');
        sim.intent({ k: 'attack', eid: kk.id });
        return;
      }
      sim.intent({ k: 'move', x: Math.round(kk.x), y: Math.round(kk.y) });
      return;
    }
    // тап по звезде — идти за ней (даже если она прямо над своим персонажем или рядом с кем-то)
    for (const st of w.stars.values()) {
      if (Math.hypot(st.x - x, st.y - 3 - y) <= 6) {
        sim.intent({ k: 'move', x: Math.round(st.x), y: Math.round(st.y) });
        return;
      }
    }
    if (Math.hypot(mine.x - x, mine.y - 8 - y) <= 7) {
      sim.intent({ k: 'stop' });
      return;
    }
    const inRange = this.candidates(x, y).filter((e) => Math.hypot(e.x - mine.x, e.y - mine.y) <= this.cfg.attackRange);
    if (inRange.length) {
      // стоп-кадр: бить нельзя (сервер тоже откажет) — не замахиваемся и не идём
      if (w.isFrozen()) {
        this.audio.play('denied');
        this.showToast(this.t.game.denied.not_now, 900);
        return;
      }
      if (this.cfg.attackConfirm === 'hold') this.holdTarget = { eid: inRange[0].eid, at: performance.now() };
      else this.doAttack(inRange[0].eid);
      return;
    }
    sim.intent({ k: 'move', x: Math.round(x), y: Math.round(y) });
  }

  private doAttack(eid: number): void {
    // офис: до подвала не дерутся — даже не замахиваемся (сервер всё равно откажет)
    if (!canFight(this.sim.theme, this.sim.world.twist)) {
      this.audio.play('denied');
      haptic('error');
      this.showToast(this.t.game.noFight, 1000);
      return;
    }
    this.lastAttackAt = this.sim.world.time;
    this.lastAttackEid = eid;
    // мгновенный отклик: замах, свист и искры у цели. Итог (поф или оглушение) — от хоста
    const me = this.me();
    const w = this.sim.world;
    const mine = me ? w.get(me.eid) : undefined;
    const te = w.get(eid);
    if (me && mine && te && me.attacksLeft > 0 && w.time >= me.stunUntil) {
      const d = Math.hypot(te.x - mine.x, te.y - mine.y) || 1;
      this.lunge = { dx: ((te.x - mine.x) / d) * 3, dy: ((te.y - mine.y) / d) * 2, start: performance.now() };
      this.swingFx.push({ eid, x: te.x, y: te.y, t: 0 });
      // замах — только вибрацией: свист из своего телефона выдал бы соседям по комнате, кто бьёт
      haptic('medium');
    }
    this.sim.intent({ k: 'attack', eid });
  }

  // ───────────── события ─────────────

  private onWorldEvent(ev: WorldEvent): void {
    const myEid = this.me()?.eid;
    if (ev.t === 'act' && ev.kind === 'jump' && hasSanity(this.sim.theme)) {
      // «Факел!» вовремя — факел в руке; опоздавшему не достаётся (та же улика, что и сейчас)
      const c = this.sim.world.crowd;
      if (c && !c.vote && c.kind === 'jump' && ev.at >= c.showAt && ev.at <= c.windowEnd) this.torches.set(ev.eid, c.windowEnd + this.cfg.torchMs);
    }
    switch (ev.t) {
      case 'hit':
        // ночью Майами — удар оружием: звук, тряска и стоп-кадр — в момент удара (weaponImpact)
        // бьющий известен (ночь Майами, удар по статисту); без него («Жёсткий дубль») — «поф»
        if (this.weaponKills() && ev.attacker !== undefined) this.weaponHit(ev.target, ev.x, ev.y, ev.attacker);
        else {
          // вырезали меня — «вырезан»; мой удар по живому — награда; чужой — событие на поле
          // Леший забрал меня — у себя ни звука: музыка обрывается, дальше мёртвая тишина до скримера
          // (любой звук перед ударом гасит вздрагивание); соседи по комнате слышат «забрал» у себя
          const screamer = this.byLeshy(ev) && ev.target === myEid && !this.cfg.kidsMode;
          if (this.byLeshy(ev)) {
            this.giantStrike = { x: ev.x, y: ev.y, at: ev.at };
            if (!screamer) this.audio.play('leshyTake');
            this.cameras.main.shake(500, 0.016);
          }
          if (screamer) {
            this.screamerAt = this.time.now;
            this.audio.cutMusic();
          } else {
            if (ev.target === myEid) this.audio.play('cut');
            else if (ev.result === 'player') this.audio.play(this.myHit(ev.target) ? 'hitPlayer' : 'hitOther');
            else this.audio.play('hitBot');
            this.audio.play('poof');
          }
          this.cameras.main.shake(120, 0.008);
          this.hitStop = 60;
        }
        // вибрация (в Telegram — родная): вырезали меня — сильно; мой удар — успех по живому, ошибка по боту
        if (ev.target === myEid) haptic('heavy');
        else if (this.myHit(ev.target)) haptic(ev.result === 'player' ? 'success' : 'error');
        if (ev.target === myEid) {
          // «Жёсткий дубль»: вырезал режиссёр — сразу после окна команды, без удара
          const c = this.sim.world.crowd;
          const byDirector = !this.byLeshy(ev) && !hasSanity(this.sim.theme) && (roundMod(this.sim.mod) === 'hard' || this.cfg.strictCrowd) && !!c && !c.vote && ev.at > c.windowEnd && ev.at < c.windowEnd + 2000;
          // «Купальская ночь»: рассудок кончился — сгинул в тумане (удар без нападавшего, как у режиссёра)
          const leshy = this.byLeshy(ev);
          const byMadness = !byDirector && !leshy && hasSanity(this.sim.theme) && ev.attacker === undefined && this.lastSanity <= 2;
          const sub = leshy ? this.themeText()?.leshyTook : byDirector ? this.t.game.cutByCrowd : byMadness ? this.themeText()?.sanityLost : undefined;
          this.outBy = byDirector ? 'director' : 'player';
          // оружием — баннер в момент удара, с кровью на экране и сотрясением (weaponImpact)
          const lk = this.kills.find((k) => k.k.eid === ev.target && !k.hit);
          if (lk) lk.mine = { sub };
          // Леший: сперва видно, как он бросается и бьёт тебя, потом — его морда во весь экран
          // (скример; в детском режиме — без него), потом «вырезан»
          else if (leshy && !this.cfg.kidsMode) this.leshyScreamer(() => this.showDeath(sub));
          else if (leshy) this.time.delayedCall(900, () => this.showDeath(sub));
          else this.showDeath(sub);
          if (ev.result === 'player' && myEid !== undefined) this.offerDeathClip(myEid, ev.at, ev.attacker);
        }
        break;
      case 'star_taken':
        if (ev.eid === myEid) this.myStarsTaken = Math.min(3, this.myStarsTaken + 1);
        this.audio.play('starTake', ev.eid === myEid ? this.myStarsTaken : 0);
        if (ev.eid === myEid) haptic('success');
        // новичку «звезду взял кто-то» — только после «актёр — кто не как все»: сначала роль, ходьба и стоп-кадр
        if (ev.eid !== myEid && this.sim.phase === 'play' && !hasSanity(this.sim.theme) && !(this.newbie && !this.tipSeen('hunt'))) this.tip('star');
        if (themePack(this.sim.theme).starSiren && this.sim.phase === 'play') {
          this.audio.play('siren');
          this.siren = performance.now();
        }
        {
          // вспышка на месте звезды, а не собравшего: в толпе это не подсказка
          const pos = this.starPos.get(ev.id);
          if (pos) this.flashes.push({ x: pos.x, y: pos.y, t: 0 });
          this.starPos.delete(ev.id);
        }
        break;
      case 'star_spawn':
        this.starPos.set(ev.id, { x: ev.x, y: ev.y });
        if (this.sim.phase === 'play') this.audio.play('starSpawn');
        break;
      case 'spot': {
        this.spots.push({ x: ev.x, y: ev.y, r: ev.r, at: ev.at, until: ev.until });
        // «Казино»: прожектор выпал на автомате (и статистам тоже) — не «кто-то сбился», подсказки не к месту
        if (hasSlots(this.sim.theme)) {
          if (this.sim.phase === 'play' && this.spots.filter((p) => p.at === ev.at).length === 1) this.audio.play('flicker');
          break;
        }
        if (this.sim.phase === 'play') this.tip('spot');
        // один звук и одна подсказка на команду, даже если ошиблись несколько
        if (this.sim.phase === 'play' && this.spots.filter((p) => p.at === ev.at).length === 1) {
          this.audio.play('flicker');
          const mine = myEid !== undefined ? this.sim.world.get(myEid) : undefined;
          const inSpot = (m: { x: number; y: number }) => this.spots.some((p) => p.at === ev.at && Math.hypot(p.x - m.x, p.y - m.y) <= p.r);
          this.time.delayedCall(0, () => {
            const me = mine && this.sim.world.get(mine.eid);
            // «Ты в прожекторе!» — только если сбился сам: круг со смещённым центром задевает и соседей сбившегося бота
            const c = this.sim.world.crowd;
            const press = c && this.crowdPress?.warnAt === c.warnAt ? this.crowdPress : null;
            const slipped = !c || !press || press.late || this.crowdChoice !== c.kind;
            this.showToast(me && me.alive && inSpot(me) && slipped ? this.t.game.spottedMe : this.t.game.spotted, 1500);
          });
        }
        break;
      }
      case 'crowd':
        // «Крутка» «Казино»: звонок и лампы — у автомата (slot-ui), музыка обрывается, когда мир замрёт
        if (ev.slot) {
          this.slotCutAt = ev.showAt;
          this.musicResumeAt = ev.resumeAt + 600;
          break;
        }
        this.settleCrowd();
        if (!ev.ghost) this.crowdSeen = { warnAt: ev.at, kind: ev.kind, vote: !!ev.vote, alive: !!this.me()?.alive };
        if (ev.vote) this.tip('vote');
        else if (this.newbie) this.tip('crowd');
        this.audio.cutMusic();
        this.audio.play('crowd');
        // в стоп-кадре не абсолютная тишина: тихо стрекочет стоящий проектор
        this.audio.projector((ev.resumeAt - ev.at) / 1000 / (this.init0.timeScale ?? 1) - 0.35, 0.05, 0.35);
        haptic('warning'); // стоп-кадр: «замри» чувствуется рукой, даже без звука
        this.musicResumeAt = ev.windowEnd + 900;
        break;
      case 'zone':
        this.audio.play('hedge');
        // «Досъёмка» сужает кадр сразу — подпись про неё, а не про сужение
        this.showToast(this.sim.wrapUp ? this.t.game.wrapUp : this.t.game.hedge, this.sim.wrapUp ? 3000 : 1800);
        break;
      case 'boss':
        this.onBossEvent(ev, myEid);
        break;
      case 'twist': {
        // изнанка темы: свет мигает, офис → подвал (и обратно); песня темы — громче.
        // Плавная тема (закат): без мигания, музыка — со следующего такта, облик — на пике сумерек
        const smooth = themePack(this.sim.theme).transition === 'dusk';
        this.audio.setTwist(ev.on, smooth);
        if (this.sim.phase !== 'play') break;
        if (smooth) this.audio.play('dusk');
        else {
          this.flicker = performance.now();
          this.audio.play('flicker');
          this.cameras.main.shake(90, 0.004);
        }
        const tt = this.themeText();
        const msg = ev.on ? tt?.twistOn : tt?.twistOff;
        if (msg) this.showToast(msg, 1800);
        break;
      }
      default:
        break;
    }
  }

  /** Я режиссёр (хост): только мои «Дальше» и «Ещё дубль» что-то делают. В песочнице — всегда я. */
  private amHost(): boolean {
    return this.sim.selfPid === this.sim.hostPid;
  }

  /** Событие аналитики; в обучении не пишем — там свои события (TutorialStage). */
  private track(name: string, props?: Record<string, string | number | boolean | null>): void {
    if (this.init0.tutorial) return;
    try {
      this.init0.onEvent?.(name, props);
    } catch {
      /* аналитика не ломает игру */
    }
  }

  /** Итог дубля для аналитики: что было со мной и откуда очки. */
  /**
   * Итог прошлой команды толпы для аналитики: успел ли новичок понять стоп-кадр (вовремя тот жест / опоздал /
   * не тот / не нажал). Считаем только пока игрок в кадре и только названные жесты.
   */
  private settleCrowd(): void {
    const c = this.crowdSeen;
    this.crowdSeen = null;
    if (!c || !c.alive || c.vote) return;
    const press = this.crowdPress?.warnAt === c.warnAt ? this.crowdPress : null;
    const t = this.crowdTally;
    t.n++;
    if (!press) t.miss++;
    else if (this.crowdChoice !== c.kind) t.wrong++;
    else if (press.late) t.late++;
    else t.ok++;
  }

  private trackRound(): void {
    const s = this.sim.summary;
    if (!s) return;
    this.settleCrowd();
    {
      const totals = Object.values(s.points).map((x) => x.total);
      const mine = s.points[this.sim.selfPid]?.total ?? 0;
      if (mine > 0 && mine >= Math.max(...totals)) this.bestTakes++;
    }
    const ct = this.crowdTally;
    this.crowdTally = { n: 0, ok: 0, late: 0, wrong: 0, miss: 0 };
    const self = this.sim.selfPid;
    const me = s.reveal.find((r) => r.pid === self);
    const pts = s.points[self];
    const acc = s.accusations.find((a) => a.pid === self);
    this.track('round_end', {
      round: s.round,
      theme: this.sim.theme,
      mod: this.sim.mod,
      reason: s.endReason,
      alive: !!me?.alive,
      // кто вырезал: режиссёр за пропущенную команду («Жёсткий дубль») — сигнал не услышали
      out: me?.alive ? 'none' : (this.outBy ?? 'player'),
      // угадывают все (живые — в стоп-кадре в конце); в «Купальской ночи» живому — na
      accused: acc ? (acc.correct ? 'right' : 'wrong') : me?.alive && hasSanity(this.sim.theme) ? 'na' : 'none',
      caught: !!me && s.accusations.some((a) => a.eid === me.eid),
      kill: pts?.kill ?? 0,
      survive: pts?.survive ?? 0,
      stars: pts?.stars ?? 0,
      accuse: pts?.accuse ?? 0,
      // очки за кадром и «Месть» (казуальность, 02.12.2026); в луче — сколько раз за дубль
      ...(pts?.clap ? { clap: pts.clap } : {}),
      ...(pts?.revenge ? { revenge: pts.revenge } : {}),
      ...(s.slips?.[self] ? { slips: s.slips[self] } : {}),
      stolen: pts?.stolen ?? 0,
      awards: s.awards.length,
      // команды толпы в этом дубле (пока игрок в кадре): сколько было, вовремя, опоздал, не тот жест, не нажал
      crowdN: ct.n,
      crowdOk: ct.ok,
      crowdLate: ct.late,
      crowdWrong: ct.wrong,
      crowdMiss: ct.miss,
      // первый матч новичка (GameConfig.newbie) — отдельная воронка
      ...(this.cfg.newbie ? { newbie: true } : {}),
    });
  }

  private handleNotices(): void {
    const list = this.sim.drainNotices();
    for (const n of list) {
      // сбой на одном уведомлении не должен терять остальные (экран застревал на старой фазе);
      // ошибку — в журнал отдельно, как и прежде
      try {
        this.onNotice(n);
      } catch (e) {
        setTimeout(() => {
          throw e;
        });
      }
    }
  }

  private onNotice(n: Notice): void {
    if (n.t === 'round_start') {
      if (n.round <= 1) this.bestTakes = 0;
      this.clearDeath();
      this.clearGore();
      this.audio.setTwist(false);
      this.next25 = 0;
      void loadTheme(n.theme);
      setErrorScene({ theme: THEME_RULES[n.theme]?.id ?? n.theme, round: n.round, mod: n.mod || null });
      this.applyTheme();
        this.replay = null;
      // клип выбывшего, который уже монтируется или готов, не теряем: кнопка вернётся на итогах следующего дубля
      const dc = this.deathClip;
      if (!dc || dc.status === 'offer' || dc.round < n.round - 1) this.deathClip = null;
      if (n.round === 1) {
        // реванш: новый матч — новые дубли для фильма и карточка
        this.takes = [];
        this.cardFile = null;
        this.track('match_start', { players: this.sim.players.length, ai: this.sim.players.filter((p) => p.ai).length, level: this.cfg.strictCrowd ? 'hard' : this.cfg.kidsMode ? 'easy' : 'normal', kids: this.cfg.kidsMode, strict: this.cfg.strictCrowd, rounds: this.cfg.maxRounds, roundSec: this.cfg.roundSec, ...(this.cfg.newbie ? { newbie: true } : {}) });
      }
    } else if (n.t === 'phase') {
      setErrorScene({ phase: n.phase });
      // начало матча — звуковой логотип игры, дальше — обычный отсчёт
      if (n.phase === 'countdown') this.audio.play(this.sim.round === 1 ? 'logo' : 'count');
      if (n.phase !== 'match_end') this.triumphShown = this.endShown = false;
      // Telegram: посреди матча — переспросить, если закрывают приложение
      if (!this.init0.tutorial && !this.init0.spectator) setClosingConfirmation(n.phase !== 'match_end');
      if (n.phase === 'play') {
        this.myStarsTaken = 0;
        this.outBy = null;
        this.audio.play('ready');
        this.flashWord(this.t.game.action);
        // присказка темы — только когда нет условия съёмки: его уже прочитали на отсчёте
        const intro = roundMod(this.sim.mod) === 'none' ? this.themeText()?.intro : undefined;
        if (intro) this.time.delayedCall(900, () => this.sim.phase === 'play' && this.showToast(intro, 2400));
        const hint = roundMod(this.sim.mod) === 'none' ? this.themeText()?.hint : undefined;
        if (hint) this.time.delayedCall(3500, () => this.sim.phase === 'play' && this.showToast(hint, 2400));
        // новичок без «Пробного дубля»: как ходить — сразу, как искать живого — когда осмотрелся
        // порядок подсказок (казуальность, 02.12.2026): ты массовка → ходи → стоп-кадр → актёр не как все → звёзды
        if (this.newbie && !this.init0.spectator) {
          const ts = this.init0.timeScale ?? 1;
          this.time.delayedCall(700, () => this.sim.phase === 'play' && !this.sim.world.isFrozen() && this.tip('role'));
          this.time.delayedCall(4900, () => this.sim.phase === 'play' && !this.sim.world.isFrozen() && this.tip('move'));
          this.huntTipAt = performance.now() + 18000 / ts;
        }
      }
      if (n.phase === 'accuse') this.audio.play('tick');
      this.syncMusic(n.phase === 'countdown');
      if (n.phase === 'reveal') {
        this.revealStartNow = this.sim.now;
        this.finalSoundsPlayed = false;
        const s = this.sim.summary;
        // итогов нет (вернулись посреди разоблачения к старому серверу) — без повтора, экран всё равно сменится
        if (s) {
          this.replay = makeReplay(this.sim.world, s.replayFrom, this.sim.world.time);
          this.setReplayKills();
          this.buildReplayWarp(s);
          this.trails.clear();
          this.noteMoment();
          this.upgradeDeathClip();
          // «смотрим отснятое»: проектор нарастает (drum), потом тихо стрекочет под повтором
          this.audio.play('drum');
          {
            const c = this.cfg;
            const ts = this.init0.timeScale ?? 1;
            this.audio.projector((s.replayTo - s.replayFrom) / c.revealSpeed / 1000 / ts, 0.06, c.revealDrumSec / ts);
          }
        } else this.replay = null;
      }
      if (n.phase === 'results' && !this.init0.spectator) this.trackRound();
      if (n.phase === 'match_end') {
        // первый матч сыгран — в «Гардеробе» открывается бесплатный стикерпак (app/wardrobe)
        if (!this.init0.tutorial && !this.init0.spectator) {
          try {
            localStorage.setItem('kto:played', '1');
          } catch {
            /* приватный режим */
          }
        }
        // «Снято!»: хлопушка и логотип (общая фанфара была безлика); «Слишком живые!» — тромбон
        this.audio.play(this.sim.match?.tooAlive ? 'sad' : 'wrap');
        this.spawnConfetti();
        const m = this.sim.match;
        if (m) {
          const scores = Object.values(m.scores).sort((a, b) => b - a);
          this.track('match_end', {
            players: this.sim.players.length,
            rounds: this.sim.roundsPlayed,
            won: m.winners.includes(this.sim.selfPid),
            tooAlive: m.tooAlive,
            score: m.scores[this.sim.selfPid] ?? 0,
            top: scores[0] ?? 0,
            margin: (scores[0] ?? 0) - (scores[1] ?? 0),
            kills: this.sim.myMatchKills,
            // дублей, где был лучшим по очкам (похвала новичку: выиграл ли хоть один)
            bestTakes: this.bestTakes,
            ...(this.cfg.newbie ? { newbie: true } : {}),
          });
        }
      }
      this.buildOverlay();
    } else if (n.t === 'denied' && n.pid === this.sim.selfPid) {
      this.audio.play('denied');
      haptic('error');
      const msg = this.t.game.denied[n.reason];
      this.showToast(msg, 1000);
    }
  }

  /**
   * Ночь Майами и т. п.: выбивают оружием, а не «пофом». С личной настройкой «Без насилия» замах
   * тот же (его видят все — правило темы), но пустыми руками и с «пуфом» вместо крови и тела.
   */
  private weaponKills(): boolean {
    if (this.sim.phase !== 'play') return false;
    const [t, l] = this.lookKey.split('_').map(Number);
    return this.lookKey !== '0_0' && isThemeLoaded(t) && themeLook(t, l).kill === 'weapon';
  }

  /** Облик темы дубля (обычный или изнанка) выбивает оружием. */
  private weaponLook(twist: boolean): boolean {
    const th = this.sim.theme;
    return isThemeLoaded(th) && themeLook(th, twist ? 1 : 0).kill === 'weapon';
  }

  /**
   * Удар битой, трубой или ножом над целью (нападавший не раскрыт: оружие — по жертве).
   * Замах (0,11 с) → удар (0,06 с) → в момент удара: звук оружия, стоп-кадр, тряска, красная
   * вспышка, искры, брызги, тело падает, оружие остаётся лежать рядом (рисует gore.ts).
   */
  private weaponHit(eid: number, x: number, y: number, by: number): void {
    this.audio.play('swing');
    const w = this.sim.world;
    const i = w.entities.findIndex((e) => e.eid === eid);
    const tex = i >= 0 ? 'ch' + this.charKey(this.lookKey, i) : '';
    const k = makeKill(eid, x, y, w.time);
    k.mild = mildOn();
    // замахивается сам бьющий: ночью в Майами его видят все (themes.ts › exposeKiller)
    const att = w.get(by);
    if (att) aim(k, att.x);
    k.by = by;
    // до удара жертва ещё стоит
    const standIn = tex ? this.add.image(k.x, AY + k.y - 8, tex, F.D).setDepth(AY + k.y) : null;
    this.kills.push({ k, t: 0, hit: false, tex, standIn });
    this.noPoof.add(eid);
  }

  /** Свой ли это удар: по этой цели я только что бил. */
  private myHit(target: number): boolean {
    return target === this.lastAttackEid && this.sim.world.time - this.lastAttackAt < 400;
  }

  /** Звук удара оружием: вырезали меня, я выбил живого или удар на поле. */
  private impactSfx(lk: LiveKill): Sfx {
    if (lk.mine) return 'cut';
    return lk.k.by !== undefined && lk.k.by === this.me()?.eid ? 'hitPlayer' : 'hitOther';
  }

  /** Момент удара: всё, что должно случиться разом. */
  private weaponImpact(lk: LiveKill): void {
    if (lk.k.mild) {
      // «Без насилия»: без крови, вспышки и тела — жертва исчезает обычным «пуфом»
      if (lk.mine) this.time.delayedCall(0, () => this.showDeath(lk.mine!.sub, false));
      this.audio.play('poof');
      this.audio.play(this.impactSfx(lk));
      this.cameras.main.shake(120, 0.008);
      lk.standIn?.destroy();
      lk.standIn = null;
      const pf = this.add.image(lk.k.x, AY + lk.k.y - 8, 'poof', 0).setDepth(AY + lk.k.y + 1);
      this.time.addEvent({ delay: 60, repeat: 5, callback: () => (pf.frame.name === '5' ? pf.destroy() : pf.setFrame(Number(pf.frame.name) + 1)) });
      this.time.delayedCall(420, () => pf.destroy());
      return;
    }
    if (lk.mine) this.time.delayedCall(0, () => this.showDeath(lk.mine!.sub, true));
    this.audio.play(weaponSfx(lk.k));
    // вырезали меня — дальше звон в ушах (bloodyScreen › knockedOut)
    if (!lk.mine) this.audio.play(this.impactSfx(lk));
    this.hitStop = 70;
    this.cameras.main.shake(180, 0.016);
    navigator.vibrate?.(30);
    const flash = this.add.rectangle(0, AY, 180, 260, hexToInt(PAL.red), 0.22).setOrigin(0, 0).setDepth(970);
    this.tweens.add({ targets: flash, alpha: 0, duration: 160, onComplete: () => flash.destroy() });
    lk.standIn?.destroy();
    lk.standIn = null;
    const b = bodyPose(lk.k);
    if (lk.tex) this.bodies.push(this.add.image(b.x, AY + b.y, lk.tex, F.D).setAngle(b.angle).setDepth(AY + lk.k.y - 6));
  }

  /** Повтор разоблачения: удары оружием из журнала дубля (кто бил — в самом событии). */
  private setReplayKills(): void {
    this.replayBy.clear();
    const kills = killsFromLog(this.sim.world.log, (tw) => this.weaponLook(tw));
    const mild = mildOn();
    for (const k of kills) k.mild = mild;
    this.replayKills = new Map(kills.map((k) => [k.eid, k]));
    for (const k of kills) this.replayBy.set(k.by!, [...(this.replayBy.get(k.by!) ?? []), k]);
  }

  /** Руки бьющего в повторе — по костюму облика на экране. */
  private lookArms(): ArmColors {
    const [t, l] = this.lookKey.split('_').map(Number);
    return armsOf(isThemeLoaded(t) ? themeLook(t, l).chars.map : {});
  }

  /** Рисовалка gore.ts поверх Graphics (координаты поля). */
  private pxOf(g: Phaser.GameObjects.Graphics): Px {
    return (x, y, w, h, c, a = 1) => {
      let n = this.pxCache.get(c);
      if (n === undefined) this.pxCache.set(c, (n = hexToInt(c)));
      g.fillStyle(n, a).fillRect(x, AY + y, w, h);
    };
  }

  /**
   * Прожектор как на съёмке: поле притухает (кроме пятен света), из-за верхнего края кадра
   * к каждому пятну тянется конус (шахматкой — полупрозрачно), пятно на полу — эллипс
   * (вид сверху под углом). Первые 0,3 с свет набирает силу, последние 0,5 с — гаснет.
   */
  private renderSpots(wt: number): void {
    const g = this.spotG;
    g.clear();
    if (!this.spots.length) return;
    const ell = this.spots.map((p) => {
      const age = wt - p.at;
      const k = Math.min(1, age / 300, (p.until - wt) / 500);
      // площадка темнеет только на первые 2,5 с, луч светит до конца
      const dk = Math.min(1, age / 300, (p.at + 2500 - wt) / 500);
      return { cx: p.x, cy: p.y, rx: p.r, ry: Math.round(p.r * 0.5), k, dk };
    });
    const k = Math.max(0, ...ell.map((e) => e.dk));
    const ink = hexToInt(PAL.ink);
    // темнота вокруг: по строкам поля, с дырами-эллипсами
    g.fillStyle(ink, 0.42 * k);
    for (let y = 0; k > 0 && y < 260; y++) {
      const holes: [number, number][] = [];
      for (const e of ell) {
        const dy = (y - e.cy) / e.ry;
        if (Math.abs(dy) >= 1) continue;
        const w = Math.round(e.rx * Math.sqrt(1 - dy * dy));
        holes.push([e.cx - w, e.cx + w]);
      }
      holes.sort((a, b) => a[0] - b[0]);
      let x = 0;
      for (const [a, b] of holes) {
        if (a > x) g.fillRect(x, AY + y, a - x, 1);
        x = Math.max(x, b + 1);
      }
      if (x < 180) g.fillRect(x, AY + y, 180 - x, 1);
    }
    // лучи: от узкого у верхнего края до ширины пятна, мерцающая шахматка
    const ph = Math.floor(performance.now() / 120) % 2;
    for (const e of ell) {
      const sx = e.cx + (e.cx < 90 ? 14 : -14); // источник чуть в стороне — луч наклонный
      const top = 0;
      const bot = e.cy;
      g.fillStyle(hexToInt(PAL.white), 0.3 * e.k);
      for (let y = top; y <= bot; y++) {
        const u = (y - top) / Math.max(1, bot - top);
        const cx = Math.round(sx + (e.cx - sx) * u);
        const w = Math.round(3 + (e.rx - 3) * u);
        for (let x = cx - w; x <= cx + w; x++) if ((x + y + ph) % 2 === 0) g.fillRect(x, AY + y, 1, 1);
      }
      // пятно на полу: светлый эллипс и тёплый край
      g.fillStyle(hexToInt(PAL.white), 0.22 * e.k);
      for (let y = -e.ry; y <= e.ry; y++) {
        const w = Math.round(e.rx * Math.sqrt(1 - (y * y) / (e.ry * e.ry)));
        g.fillRect(e.cx - w, AY + e.cy + y, w * 2 + 1, 1);
      }
      g.fillStyle(hexToInt(PAL.yellow), 0.7 * e.k);
      for (let a = 0; a < 64; a++) {
        const t = (a / 64) * Math.PI * 2;
        g.fillRect(Math.round(e.cx + Math.cos(t) * e.rx), Math.round(AY + e.cy + Math.sin(t) * e.ry), 1, 1);
      }
    }
  }

  private clearGore(): void {
    for (const b of this.bodies) b.destroy();
    this.bodies = [];
    for (const lk of this.kills) lk.standIn?.destroy();
    this.kills = [];
    this.replayKills.clear();
    this.replayBy.clear();
    this.noPoof.clear();
    this.goreG?.clear();
  }

  /** Крупно и сразу понятно: тебя выбили, теперь ты призрак. */
  /**
   * Скример «Тебя забрал Леший» — по отметкам звука `scream` (sfx.ts). Вздрагивают от скачка из тишины:
   * после удара Лешего у себя ни звука (музыка оборвана, лес молчит), мир медленно гаснет (три варианта
   * ожидания — ниже); потом удар картинки и звука в один кадр — морда с перелётом (×3 → ×2), пасть ходит рывками, морда дрожит и
   * рвётся полосами; бросок вплотную и обрыв в темноту, где ещё тлеют глаза; сердце и «вырезан».
   * Без мигания: свет только гаснет. Звук громкий — игрок уже вырезан, ничего не выдаёт.
   */
  private leshyScreamer(then: () => void): void {
    const W = 180;
    const H = 320;
    // Каждый раз по-разному, чтобы не привыкнуть: в лоб — мёртвая тишина 0,7–1,1 с, мир гаснет, удар;
    // ложное облегчение — погасло, тьма начинает отступать (обошлось?) — и тогда удар; из-за края — в тишине
    // слева медленно заглядывает пол-морды с одним глазом, замирает — и бросается.
    const r = Math.random();
    const kind = r < 0.4 ? 'direct' : r < 0.7 ? 'relief' : 'peek';
    const HIT = kind === 'direct' ? 700 + Math.round(Math.random() * 400) : kind === 'relief' ? 1700 + Math.round(Math.random() * 500) : 1500 + Math.round(Math.random() * 300);
    const LUNGE = HIT + 690;
    const CUT = HIT + 800;
    const dark = this.add.rectangle(0, 0, W, H, hexToInt(PAL.ink), 1).setOrigin(0, 0).setDepth(1800).setAlpha(0);
    const fadeMs = kind === 'relief' ? 750 : HIT - 250;
    this.tweens.add({ targets: dark, alpha: 0.88, delay: 150, duration: fadeMs, ease: 'Sine.easeIn' });
    // ложное облегчение: тьма отступает, будто пронесло
    if (kind === 'relief') this.tweens.add({ targets: dark, alpha: 0.45, delay: 1100, duration: HIT - 1100, ease: 'Sine.easeOut' });
    const cx = W / 2;
    const cy = Math.round(H * 0.46);
    if (kind === 'peek') {
      // из-за левого края: видно пол-морды и правый глаз; ползёт по пикселю, на миг замирает
      const peek = this.add.sprite(-110, cy - 20, 'leshyFace', 0).setScale(2).setDepth(1801);
      this.tweens.add({
        targets: peek,
        x: -22,
        delay: 300,
        duration: HIT - 650,
        ease: 'Sine.easeOut',
        onUpdate: () => peek.setX(Math.round(peek.x)),
      });
      this.time.delayedCall(HIT, () => peek.destroy());
    }
    // где глаза морды на экране при масштабе sc (в кадре морды — FACE_EYES)
    const eyesAt = (sc: number) => FACE_EYES.map(([x, y]) => [cx + (x - FACE_W / 2) * sc, cy + (y - FACE_H / 2) * sc] as const);
    // морда — тремя полосами (глаза, пасть, челюсть): дрожат каждая по-своему, будто картинку рвёт
    const bands = [[0, 44], [44, 76], [76, FACE_H]].map(([y0, y1]) =>
      this.add.sprite(cx, cy, 'leshyFace', 1).setCrop(0, y0, FACE_W, y1 - y0).setDepth(1802).setVisible(false),
    );
    let frame = 1;
    let scale = 3;
    let shake = 0;
    const place = () => {
      for (const b of bands) {
        b.setFrame(frame).setScale(scale);
        b.setPosition(cx + Math.round((Math.random() - 0.5) * 2 * shake), cy + Math.round((Math.random() - 0.5) * shake));
      }
    };
    // удар: звук и картинка в один кадр; перелёт ×3, через кадр — ×2 с распахнутой пастью
    this.time.delayedCall(HIT, () => {
      this.audio.play('scream');
      bands.forEach((b) => b.setVisible(true));
      shake = 6;
      place();
      haptic('heavy');
      navigator.vibrate?.([200, 40, 120, 40, 300]);
      this.cameras.main.shake(650, 0.035);
    });
    this.time.delayedCall(HIT + 60, () => {
      frame = 2;
      scale = 2;
      place();
    });
    // пасть ходит рывками, дрожь стихает к броску
    const chatter = this.time.addEvent({
      delay: 70,
      loop: true,
      paused: true,
      callback: () => {
        frame = Math.random() < 0.55 ? 3 : 2;
        shake = Math.max(2, shake - 0.4);
        place();
      },
    });
    this.time.delayedCall(HIT + 140, () => (chatter.paused = false));
    // бросок вплотную
    this.time.delayedCall(LUNGE, () => {
      chatter.remove();
      frame = 3;
      scale = 3;
      shake = 4;
      place();
      this.cameras.main.shake(220, 0.05);
      haptic('heavy');
      navigator.vibrate?.(260);
    });
    // обрыв: темнота, в ней ещё тлеют глаза
    this.time.delayedCall(CUT, () => {
      bands.forEach((b) => b.destroy());
      dark.setAlpha(1).setDepth(1680);
      const glow = eyesAt(3).map(([x, y]) => this.add.rectangle(Math.round(x), Math.round(y), 4, 3, hexToInt(PAL.amber)).setDepth(1681));
      this.tweens.add({ targets: glow, alpha: 0, duration: 700, ease: 'Quad.easeIn', onComplete: () => glow.forEach((g) => g.destroy()) });
    });
    this.time.delayedCall(CUT + 330, () => {
      then();
      this.tweens.add({ targets: dark, alpha: 0, delay: 600, duration: 900, onComplete: () => dark.destroy() });
    });
  }

  private showDeath(subText?: string, bloody = false): void {
    this.clearDeath();
    if (bloody) this.bloodyScreen();
    const flash = this.add.rectangle(0, 0, 180, 320, hexToInt(PAL.red), 0.55).setOrigin(0, 0).setDepth(1690);
    this.tweens.add({ targets: flash, alpha: 0, duration: 500, onComplete: () => flash.destroy() });
    const y = AY + 92;
    const g = this.add.graphics().setDepth(1700);
    // у вырезанного во время игры есть «Хлопушка» — четвёртая строка о ней
    const clap = this.sim.phase === 'play' && this.sim.cfg.ghostClaps > 0;
    const hgt = clap ? 74 : 62;
    g.fillStyle(hexToInt(PAL.ink), 0.88).fillRect(0, y, 180, hgt);
    g.fillStyle(hexToInt(PAL.red)).fillRect(0, y, 180, 2).fillRect(0, y + hgt - 2, 180, 2);
    const title = this.txt(0, y + 9, this.t.game.outTitle, 'red').setScale(2).setDepth(1701);
    this.centerScaled(title);
    const sub = this.txt(0, y + 33, subText ?? this.t.game.outSub, subText ? 'yellow' : 'white').setDepth(1701);
    sub.x = Math.round(90 - sub.width / 2);
    const hint = this.txt(0, y + 45, this.t.game.outHint, 'mist').setDepth(1701);
    hint.x = Math.round(90 - hint.width / 2);
    this.deathObjs = [g, title, sub, hint];
    if (clap) {
      const ch = this.txt(0, y + 57, this.t.game.clapHint, 'yellow').setDepth(1701);
      ch.x = Math.round(90 - ch.width / 2);
      this.deathObjs.push(ch);
    }
    if (bloody) {
      // в глазах плывёт: надпись дрожит, пока не придёшь в себя
      const texts = [title, sub, hint];
      const base = texts.map((o) => o.x);
      this.tweens.addCounter({
        from: 1,
        to: 0,
        duration: 800,
        onUpdate: (tw) => {
          const dx = Math.round((Math.random() - 0.5) * 5 * tw.getValue()!);
          texts.forEach((o, i) => o.setX(base[i] + dx));
        },
        onComplete: () => texts.forEach((o, i) => o.active && o.setX(base[i])),
      });
    } else {
      this.cameras.main.shake(260, 0.012);
      navigator.vibrate?.([80, 60, 160]);
    }
    const objs = this.deathObjs;
    this.time.delayedCall(2800, () => {
      if (this.deathObjs !== objs) return;
      this.tweens.add({ targets: objs, alpha: 0, duration: 450, onComplete: () => this.clearDeath() });
    });
  }

  /**
   * Тебя вырезали оружием: кровь брызнула на «объектив» и стекает, в глазах темнеет и веки
   * моргают, по краям экрана пульсирует красное в такт сердцу, звон в ушах, музыка глохнет.
   */
  private bloodyScreen(): void {
    const W = 180;
    const H = 320;
    this.audio.play('knockedOut');
    this.cameras.main.shake(450, 0.03);
    navigator.vibrate?.([140, 50, 60, 260, 90, 260]);
    const objs: Phaser.GameObjects.GameObject[] = [];
    const key = `blood-${++this.bloodN}`;
    const tex = this.textures.createCanvas(key, W, H)!;
    const c = tex.getContext();
    const put = (x: number, y: number, w: number, h: number, col: string) => {
      c.fillStyle = col;
      c.fillRect(Math.round(x), Math.round(y), w, h);
    };
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    const drips: { x: number; y: number; w: number; v: number; max: number }[] = [];
    const n = 11;
    for (let i = 0; i < n; i++) {
      const big = i < 2;
      const r = big ? rnd(12, 18) : i < 5 ? rnd(6, 10) : rnd(2, 6);
      // крупные — не под баннером «вырезан»: одна сверху, одна снизу
      const cx = big ? (i === 0 ? rnd(20, 80) : rnd(100, 160)) : rnd(8, W - 8);
      const cy = big ? (i === 0 ? rnd(AY + 14, AY + 72) : rnd(AY + 185, PANEL_Y - 24)) : rnd(AY + 4, PANEL_Y - 10);
      const jag = Array.from({ length: 16 }, () => rnd(0.72, 1.25));
      const R = Math.ceil(r * 1.3);
      for (let y = -R; y <= R; y++) {
        for (let x = -R; x <= R; x++) {
          const d = Math.hypot(x, y);
          const a = Math.round(((Math.atan2(y, x) + Math.PI) / (Math.PI * 2)) * 16) % 16;
          const rr = r * jag[a];
          if (d <= rr) put(cx + x, cy + y, 1, 1, d > rr - 1.3 ? PAL.wine : PAL.red);
        }
      }
      // блик на капле
      put(cx - r * 0.45, cy - r * 0.45, 2, 1, PAL.coral);
      put(cx - r * 0.45, cy - r * 0.45 + 1, 1, 1, PAL.coral);
      if (r > 6) put(cx - r * 0.45 + 1, cy - r * 0.45 - 1, 1, 1, PAL.white);
      // мелкие брызги вокруг
      for (let k = 0, m = Math.round(big ? rnd(14, 22) : rnd(5, 11)); k < m; k++) {
        const a = rnd(0, Math.PI * 2);
        const d = r + rnd(2, big ? 18 : 10);
        const sz = Math.random() < 0.35 ? 2 : 1;
        put(cx + Math.cos(a) * d, cy + Math.sin(a) * d, sz, sz, Math.random() < 0.3 ? PAL.wine : PAL.red);
      }
      // потёки вниз
      if (r >= 5) {
        for (let k = 0, m = big ? 3 : 1; k < m; k++) {
          drips.push({ x: Math.round(cx + rnd(-r * 0.5, r * 0.5)), y: Math.round(cy + r * 0.6), w: Math.random() < 0.5 ? 2 : 1, v: rnd(6, 18) / 1000, max: rnd(12, big ? 60 : 30) });
        }
      }
    }
    tex.refresh();
    const splat = this.add.image(0, 0, key).setOrigin(0, 0).setDepth(1695);
    const dripG = this.add.graphics().setDepth(1695);
    objs.push(splat, dripG);
    // красное по краям экрана — пульсирует в такт сердцу (звук knockedOut)
    const vig = this.add.image(0, 0, this.vignetteKey()).setOrigin(0, 0).setDepth(1696).setAlpha(0);
    // веки: темнеет в глазах, моргнул и пришёл в себя
    const lids = this.add.graphics().setDepth(2600);
    objs.push(vig, lids);
    const lid = (t: number) => {
      const keys: [number, number][] = [[0, 160], [140, 160], [420, 18], [640, 95], [860, 0]];
      for (let i = 0; i < keys.length - 1; i++) {
        const [t0, h0] = keys[i];
        const [t1, h1] = keys[i + 1];
        if (t <= t1) return Math.round(h0 + (h1 - h0) * ((t - t0) / (t1 - t0)));
      }
      return 0;
    };
    const beats = [550, 780, 1450, 1680];
    const LIFE = 4800;
    this.tweens.addCounter({
      from: 0,
      to: LIFE,
      duration: LIFE,
      onUpdate: (tw) => {
        const t = tw.getValue()!;
        const h = lid(t);
        lids.clear();
        if (h > 0) lids.fillStyle(hexToInt(PAL.ink), 1).fillRect(0, 0, W, h).fillRect(0, H - h, W, h);
        let v = 0.35;
        for (const b of beats) if (t >= b) v = Math.max(v, 0.95 - (t - b) / 380);
        if (t > 2400) v *= Math.max(0, 1 - (t - 2400) / 1200);
        vig.setAlpha(v);
        const fade = t < LIFE - 1100 ? 1 : (LIFE - t) / 1100;
        splat.setAlpha(fade);
        dripG.clear();
        for (const d of drips) {
          const len = Math.min(d.max, Math.max(0, t - 380) * d.v);
          if (len < 1) continue;
          dripG.fillStyle(hexToInt(PAL.red), fade).fillRect(d.x, d.y, d.w, Math.round(len));
          dripG.fillStyle(hexToInt(PAL.wine), fade).fillRect(d.x, d.y + Math.round(len), d.w + 1, 2);
        }
      },
      onComplete: () => {
        for (const o of objs) o.destroy();
        this.textures.remove(key);
      },
    });
  }

  /** Красная виньетка с дизерингом (раз на сцену). */
  private vignetteKey(): string {
    const key = 'vignette-red';
    if (this.textures.exists(key)) return key;
    const W = 180;
    const H = 320;
    const tex = this.textures.createCanvas(key, W, H)!;
    const c = tex.getContext();
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    const band = 26;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const e = Math.min(x, y, W - 1 - x, H - 1 - y);
        if (e >= band) continue;
        const p = (1 - e / band) ** 1.6;
        if (p * 16 <= bayer[(y % 4) * 4 + (x % 4)]) continue;
        c.fillStyle = e < band * 0.35 ? PAL.wine : PAL.red;
        c.fillRect(x, y, 1, 1);
      }
    }
    tex.refresh();
    return key;
  }

  // ───────────── клип выбывшего ─────────────

  /**
   * Кнопка клипа выбывшего: появляется после баннера выбывания (анимацию не трогаем). В дубле — в шапке
   * на месте своих ударов и звёзд (вырезанному они уже ни к чему), чтобы не закрывать поле: за кадром
   * по нему тапают, ставя «?» (раньше кнопка стояла в правом нижнем углу поля и мешала).
   */
  private buildDeathClipButton(): void {
    const [x, y, w, h] = CLIP_HUD;
    const b: Button = {
      id: 'deathclip',
      x,
      y,
      w,
      h,
      label: this.t.clip.deathBtn,
      accent: PAL.amber,
      keep: true,
      // в игре — в шапке, на итогах — во всю ширину нижней панели (кнопки итогов выше)
      visible: () => {
        const ph = this.sim.phase;
        const dc = this.deathClip;
        // клип прошлого дубля посреди нового не мешает: кнопка ждёт итогов этого дубля (монтаж идёт фоном)
        const ok = !!dc && (dc.round === this.sim.round ? ph === 'play' || ph === 'accuse' || ph === 'reveal' || ph === 'results' : ph === 'results');
        if (ok) this.placeDeathClipButton(b, ph === 'results');
        return ok;
      },
      // отпускание пальца: «Отправить» открывает системное меню, а ему нужен свежий жест
      onUp: () => this.onDeathClipTap(),
    };
    this.buttons.push(b);
    const text = this.txt(b.x + b.w / 2, b.y + 6, b.label!, 'yellow').setOrigin(0.5, 0).setDepth(2100).setVisible(false);
    this.btnObjs.set(b.id, { text });
  }

  private offerDeathClip(eid: number, at: number, killer?: number): void {
    if (!clipSupported()) return;
    const round = this.sim.round;
    // после баннера «Ты выбит!» (он гаснет через ~3,3 с)
    this.time.delayedCall(3400, () => {
      if (this.sim.round !== round || this.me()?.alive) return;
      // прошлый клип ещё монтируется — не сбиваем его
      if (this.deathClip?.status === 'rendering') return;
      // кто выбил, известно сразу только ночью в Майами (его замах видели все)
      this.deathClip = { eid, at, round, status: 'offer', progress: 0, file: null, killer };
      this.updateDeathClipLabel();
      this.audio.play('ready');
    });
  }

  /** Раунд закончился: теперь известно, кто выбил, — клип выбывшего можно снять заново, с ним в кадре. */
  private upgradeDeathClip(): void {
    const dc = this.deathClip;
    const k = this.sim.summary?.kills?.find((x) => dc && x.victim === dc.eid);
    if (!dc || !k || dc.round !== this.sim.round) return;
    // игрок уже нажал «Клип» — монтаж идёт или готов: не начинаем заново (иначе прогресс сбрасывался
    // на конце дубля), только узнаём, кто выбил, — для подписи при отправке
    if (dc.status !== 'offer') {
      dc.killer ??= k.by;
      return;
    }
    // полную версию — с выбившим и всеми живыми в их цветах — монтируем сразу, без нажатия
    const next: DeathClip = { eid: dc.eid, at: dc.at, round: dc.round, status: 'offer', progress: 0, file: null, killer: k.by };
    this.deathClip = next;
    this.updateDeathClipLabel();
    this.renderDeathClip(next);
  }

  private placeDeathClipButton(b: Button, wide: boolean): void {
    const [x, y, w, h] = wide ? [3, PANEL_Y + 3, 174, 30] : CLIP_HUD;
    if (b.x === x && b.y === y) return;
    // маленькая кнопка в шапке: рисунок 18 px высотой, палец ловим на всю высоту шапки (в поле не заходит)
    Object.assign(b, { x, y, w, h, hit: wide ? undefined : [x - 2, 0, w + 4, AY - 1] });
    const text = this.btnObjs.get('deathclip')?.text;
    if (text) text.y = y + Math.floor(h / 2) - 5;
    this.updateDeathClipLabel();
  }

  private updateDeathClipLabel(): void {
    const dc = this.deathClip;
    const text = this.btnObjs.get('deathclip')?.text;
    const b = this.buttons.find((x) => x.id === 'deathclip');
    // уничтоженная надпись (сцена закрыта) падала в setText: fontData = null
    if (!dc || !text?.scene || !b) return;
    const wide = b.w > 100;
    const c = this.t.clip;
    const label =
      dc.status === 'offer'
        ? wide ? c.deathBtnLong : c.deathBtn
        : dc.status === 'rendering'
          ? wide ? fmt(c.making, { n: Math.round(dc.progress * 100) }) : `${Math.round(dc.progress * 100)}%`
          : dc.sharing
            ? wide ? c.preparingLong : c.preparing
            : wide ? c.send : c.sendShort;
    // origin 0.5: центр по кнопке, целый пиксель для нечётной ширины
    text.setText(label);
    text.x = b.x + b.w / 2 - (text.width % 2) / 2;
  }

  private onDeathClipTap(): void {
    const dc = this.deathClip;
    if (!dc) return;
    if (dc.status === 'ready' && dc.file) {
      const k = dc.killer === undefined ? undefined : this.sim.summary?.reveal.find((r) => r.eid === dc.killer);
      const kName = k ? this.sim.info(k.pid)?.name : undefined;
      const file = dc.file;
      const text = kName ? fmt(this.t.clip.deathTextBy, { name: kName }) : this.t.clip.deathText;
      const type = file.type.split(';')[0];
      // не Telegram — сразу системное меню (ему нужен свежий жест)
      if (!clipViaTelegram(file)) {
        this.track('clip_send', { kind: 'death', type });
        void this.init0.onShare?.(text, [file]);
        return;
      }
      // Telegram: видео-карточкой в чат. Пока клип догружается — «Готовлю…», нажатия не копятся
      if (dc.sharing) return;
      dc.sharing = true;
      this.updateDeathClipLabel();
      void (async () => {
        const tg = await shareClipInTelegram(file, text);
        dc.sharing = false;
        this.updateDeathClipLabel();
        this.track('clip_send', { kind: 'death', type, via: tg ? 'tg_card' : 'tg_fallback' });
        if (!tg) await this.init0.onShare?.(text, [file]);
      })();
      return;
    }
    if (dc.status !== 'offer') return;
    dc.asked = true;
    this.track('clip_open', { kind: 'death' });
    this.renderDeathClip(dc);
  }

  private renderDeathClip(dc: DeathClip): void {
    const w = this.sim.world;
    const start = w.keyframes[0]?.time ?? 0;
    const to = Math.min(w.time, dc.at + 1500);
    const me = this.sim.info(this.sim.selfPid);
    const s = this.sim.summary;
    const known = dc.killer !== undefined && !!s;
    // «Казино»: вырезали черепа — в кадре вся «Крутка» со своим автоматом (своё вращение телефон знает)
    const ms = this.me()?.slot;
    const mine: SlotRecord[] = s?.slots?.filter((r) => r.eid === dc.eid) ?? (ms ? ms.spins.map((sp, n) => ({ eid: dc.eid, at: ms.at, n, outcome: sp.outcome, reels: sp.reels })) : []);
    const skull = dc.killer === undefined ? skullSpin(mine, dc.eid, dc.at, this.cfg) : undefined;
    // с известным нападавшим показываем его подход целиком (до 4,5 с), иначе — 6 с до развязки
    const from = Math.max(start, skull ? skullClipFrom(skull, this.cfg) : known ? dc.at - 4500 : to - 6000);
    if (!me || to - from < 1500) return;
    dc.status = 'rendering';
    this.updateDeathClipLabel();
    const c = this.t.clip;
    // посреди раунда других живых не раскрываем (гость их и не знает): подсвечен только ты, подпись — «Кто меня выбил?».
    // После разоблачения — все живые с именами и итог «Енот / выбил меня».
    const players = known
      ? s!.reveal.map((r) => {
          const info = this.sim.info(r.pid)!;
          return { eid: r.eid, name: info.name, color: info.color, ...(info.skin ? { skin: info.skin } : {}), ...(info.fx ? { fx: info.fx } : {}) };
        })
      : [{ eid: dc.eid, name: me.name, color: me.color, ...(me.skin ? { skin: me.skin } : {}), ...(me.fx ? { fx: me.fx } : {}) }];
    const rec = recordRound(w, { round: this.sim.round, theme: this.sim.theme, players: known ? s!.reveal : [], playEnd: to, kills: s?.kills, slots: known ? s!.slots : mine });
    // «Купальская ночь»: забрал Леший или туман — подпись про них, а не «кто вырезал»
    const by = skull ? 'slot' : hasSanity(this.sim.theme) && dc.killer === undefined ? nightCause(this.cfg, w.log, dc.eid, dc.at, s?.kills) : undefined;
    const moment: Moment = { from, to, score: 0, kind: 'knockout', at: dc.at, victim: dc.eid, attacker: dc.killer, selfRole: 'victim', ...(by ? { by } : {}) };
    const local = () => recordClipInBackground(
      {
        rec,
        moment,
        arena: this.sim.arena,
        players,
        t: this.t,
        font: this.init0.fontFamily,
        site: location.host,
        captions: known ? { find: c.whoGotMe, reveal: c.reveal, kind: c.gotMe } : { find: c.findMe, reveal: c.thatWasMe, kind: c.whoGotMe },
        noGore: mildOn(),
        hero: dc.eid,
        link: inviteLink(`${location.origin}/?src=clip&l=${this.lang}`),
      },
      (p) => {
        if (this.deathClip !== dc) return;
        dc.progress = p;
        this.updateDeathClipLabel();
      },
    );
    // сначала — сервер (Rust, ~3–6 с вместо записи в реальном времени); не вышло — пишет телефон, как раньше
    const server = this.init0.deathClip;
    const job = server
      ? this.serverDeathClip(dc, server).then((f) => {
          this.track('clip_made', { kind: 'death', via: f ? 'server' : 'phone' });
          return f ?? (this.deathClip === dc && !videoOff() ? local() : null);
        })
      : local();
    void job.then((file) => {
      if (this.deathClip !== dc) return;
      if (!file) {
        this.deathClip = null;
        this.showToast(c.failed, 2000);
        return;
      }
      dc.file = file;
      dc.status = 'ready';
      // сам просил клип — в Telegram начинаем грузить сразу (автоматический монтаж — только по нажатию)
      if (dc.asked) void preloadClipForTelegram(file);
      // подсказка-тост легла бы прямо на кнопку — хватает новой надписи и звука
      this.updateDeathClipLabel();
      this.audio.play('starTake');
    });
  }

  /** Клип выбывшего с сервера: прогресс на кнопке — по обещанному сервером времени. */
  private async serverDeathClip(dc: DeathClip, ask: NonNullable<SceneInit['deathClip']>): Promise<File | null> {
    let t0 = 0;
    let eta = 0;
    const timer = this.time.addEvent({
      delay: 200,
      loop: true,
      callback: () => {
        if (!eta || this.deathClip !== dc) return;
        dc.progress = Math.min(0.95, (performance.now() - t0) / eta);
        this.updateDeathClipLabel();
      },
    });
    try {
      return await ask(dc.round, mildOn(), (ms) => {
        t0 = performance.now();
        // плюс скачивание готового файла
        eta = ms + 1500;
      });
    } catch {
      return null;
    } finally {
      timer.remove();
    }
  }

  /** Иконка команды толпы: своя у облика темы или общая (рука, прыжок, танец). */
  private crowdIconOf(kind: CrowdKind): [string, number] {
    if (this.lookIcons?.[kind]) return ['icons' + this.lookKey, CROWD_KINDS.indexOf(kind)];
    return ['icons', this.icon(kind === 'freeze' ? 'hand' : kind)];
  }

  /** Название команды толпы: своё у темы (в изнанке — своё у изнанки) или общее. */
  private crowdLabel(kind: CrowdKind): string {
    const tt = this.themeText();
    const own = this.lookKey.endsWith('_1') ? tt?.twistCrowd : tt?.crowd;
    return own?.[kind] ?? this.t.game.crowd[kind];
  }

  /** Свои текстовки темы раунда (словарь › themeText), если есть. */
  private themeText(): ThemeText | undefined {
    const id = THEME_RULES[this.sim.theme]?.id;
    return id ? this.t.themeText[id] : undefined;
  }

  /**
   * Вуали поверх поля: закат/рассвет (золото → лиловый → облик меняется → лиловый тает;
   * рассвет — наоборот), пульсация облика в такт (ночной клуб), мигалка «звёзд розыска».
   */
  /** Текстура «звезды» на поле: своя у темы (цветок «Купальской ночи») или общая. */
  private starKey(): string {
    const th = this.sim.theme;
    const pack = themePack(th);
    if (!pack.star || !isThemeLoaded(th)) return 'star';
    const key = 'star_t' + th;
    // кадр — четверть холста: у темы он может быть крупнее общей звезды (цветок «Купальской ночи» 14×12)
    const sheet = pack.star();
    this.addSheet(key, sheet, sheet.width / 4, sheet.height);
    return key;
  }

  private hudStarKey(): string | null {
    const th = this.sim.theme;
    const pack = themePack(th);
    if (!pack.hudStar || !isThemeLoaded(th)) return null;
    const key = 'hudstar_t' + th;
    this.addSheet(key, pack.hudStar(), 10, 10);
    return key;
  }

  /** Сколько секунд идёт игра дубля (0 — отсчёт и между дублями). */
  private playSec(): number {
    if (this.sim.phase !== 'play') return 0;
    return Math.max(0, playLenSec(this.cfg, this.sim.theme) - this.sim.timeLeft() / 1000);
  }

  /**
   * Ночь темы с `night`: вуаль плавно темнеет от сумерек к ночи, у костра — просвет, пока он горит
   * (game-core › sanity.ts › nightLevel/fireLevel — те же числа, что у рассудка). В повторе разоблачения
   * ночи нет: там важно разглядеть, кто что делал.
   */
  private renderNight(): void {
    const ph = this.sim.phase;
    const after = this.dreadAfter();
    const on = themePack(this.sim.theme).night && isThemeLoaded(this.sim.theme) && (ph === 'play' || ph === 'countdown' || after);
    this.torchG.clear();
    this.renderLeshy();
    if (!on) {
      this.nightVeil.setVisible(false);
      this.giant?.setVisible(false);
      this.giantShadow?.setVisible(false);
      return;
    }
    if (after) {
      // после дубля ночь не уходит: в повторе — светлее (надо разглядеть, кто что делал), в итогах — темно,
      // а из-за деревьев смотрят глаза
      // «Купальская ночь» с наступившей ночью: повтор — плёнка с той ночи, Леший приходит и в нём
      const film = ph === 'reveal' && this.replayOn && !!this.replay && this.replayWarp.length > 2;
      const rt = this.nightVeil.setVisible(true);
      rt.clear();
      rt.draw('nightveil', 0, 0, film && this.nightFell ? 0.6 : ph === 'reveal' ? 0.3 : 0.55);
      this.forestEyes(1);
      if (film) {
        this.renderGiant(this.replay!, true);
        if (this.nightFell) this.renderFilm();
      } else {
        this.giant?.setVisible(false);
        this.giantShadow?.setVisible(false);
      }
      return;
    }
    const sec = this.playSec();
    const n = 0.18 + 0.5 * nightLevel(this.cfg, sec);
    const fire = fireLevel(this.cfg, sec);
    // костёр мерцает: просвет чуть дышит
    const flick = fire > 0 ? 0.04 * Math.sin(performance.now() / 90) : 0;
    const rt = this.nightVeil.setVisible(true);
    rt.clear();
    rt.draw('nightveil', 0, 0, Math.max(0, Math.min(1, n + flick)));
    if (fire < 1) rt.fill(hexToInt(PAL.night), n * (1 - fire) * 0.85);
    // угли прогоревшего костра: маленький круг света (у них рассудок держится — sanityEmberRadius)
    if (fire < 1) {
      const r = this.cfg.torchRadius;
      rt.erase('torchhole', 90 - r, 132 - r);
    }
    const dark = 1 - (performance.now() - this.stepDarkAt) / 260;
    if (dark > 0) rt.fill(hexToInt(PAL.ink), 0.28 * dark);
    // факелы: вокруг носителя ночь отступает (у всех одинаково — факел достают и боты)
    const w = this.sim.world;
    const now = performance.now();
    const g = this.torchG;
    for (const [eid, until] of this.torches) {
      const e = w.get(eid);
      if (!e?.alive || w.time >= until) {
        this.torches.delete(eid);
        continue;
      }
      const left = until - w.time;
      // догорает: свет мигает последние 2 с
      if (left < 2000 && Math.floor(now / 120) % 3 === 0) continue;
      const r = this.cfg.torchRadius;
      const x = Math.round(e.x);
      const y = Math.round(e.y) - 10;
      rt.erase('torchhole', x - r, y - r);
      // сам факел в руке — пока не идёт поза «Факел!» (там он над головой)
      if (e.act === 'jump' && w.time < e.actEnd) continue;
      const tx = x + 4;
      const ty = AY + Math.round(e.y) - 9;
      g.fillStyle(hexToInt(PAL.ink)).fillRect(tx - 1, ty - 1, 3, 6);
      g.fillStyle(hexToInt(PAL.umber)).fillRect(tx, ty, 1, 4);
      const fl = Math.floor(now / 110 + eid) % 3;
      g.fillStyle(hexToInt(PAL.orange)).fillRect(tx - (fl === 1 ? 1 : 0), ty - 3, 2, 3);
      g.fillStyle(hexToInt(PAL.yellow)).fillRect(tx, ty - 2 - (fl === 2 ? 1 : 0), 1, 2);
    }
    this.renderGiant();
  }

  /**
   * Леший (как великан в хорроре: громкость шага — это расстояние). Несколько раз за ночь: «Ау» из леса,
   * песня замолкает, шаги всё ближе, перед его секундой — тишина. Настоящий приход — его «Тсс!»: выходит на
   * поляну и забирает тех, кто не замер; ложный — шаги уходят. Звук общий: время дубля у всех одно.
   */
  private renderLeshy(): void {
    const L = this.leshy;
    const sim = this.sim;
    if (!hasSanity(sim.theme) || sim.phase !== 'play') {
      if (L.stage !== 'wait' && L.stage !== 'done') this.audio.setHush(false);
      if (sim.phase !== 'play') L.round = -1;
      return;
    }
    if (L.round !== sim.round) Object.assign(L, { round: sim.round, idx: 0, stage: 'wait', nextAt: 0, steps: 0, warn: -1 });
    const v = leshyVisits(sim.round)[L.idx];
    if (!v) {
      if (L.stage !== 'done') this.audio.setHush(false);
      L.stage = 'done';
      return;
    }
    L.sec = v.sec;
    const now = performance.now();
    const clock = this.playSec();
    const lead = this.cfg.leshyLeadSec;
    const c = sim.world.crowd;
    const next = () => {
      L.idx++;
      L.stage = 'wait';
      this.audio.setHush(false);
    };
    if (L.stage === 'wait' && clock >= v.sec - lead - 3) {
      if (clock > v.sec + 6) {
        next(); // пропустили (вкладка спала) — ждём следующего
        return;
      }
      // сначала из леса зовут «Ау-у…», музыка смолкает; шаги — следом
      L.stage = 'near';
      this.audio.setHush(true);
      this.audio.play('leshyCall');
      L.nextAt = now + 3000;
    }
    if (L.stage === 'near') {
      if (v.real && c && c.kind === 'freeze' && !c.vote && sim.world.time >= c.showAt && sim.world.time < c.resumeAt) {
        L.stage = 'over';
        L.warn = c.warnAt;
        this.audio.play('leshyStinger');
        this.time.delayedCall(700, () => this.audio.play('leshyStep', 10));
        this.time.delayedCall(1500, () => this.audio.play('leshyBreath'));
        this.cameras.main.shake(400, 0.012);
        haptic('heavy');
      } else if (now >= L.nextAt) {
        if (clock < v.sec - lead) return;
        // за полторы секунды до его секунды шаги смолкают: он уже здесь — самая страшная тишина.
        // Ложный приход: тишина… и шаги уходят. Не знаешь заранее, выйдет ли.
        if (clock >= v.sec - 1.6) {
          L.nextAt = now + 200;
          if ((!v.real && clock >= v.sec + 2.4) || clock > v.sec + 8) {
            L.stage = 'leave';
            L.steps = 0;
            L.nextAt = now;
          }
          return;
        }
        const k = Math.max(0, Math.min(9, Math.round(((clock - (v.sec - lead)) / lead) * 9)));
        this.audio.play('leshyStep', k);
        if (k >= 5) this.cameras.main.shake(120, 0.002 + k * 0.0006);
        // шаг — толчок в руку и на миг темнеет (у всех разом: время дубля общее)
        if (k >= 3) haptic(k >= 7 ? 'heavy' : 'light');
        this.stepDarkAt = now;
        L.nextAt = now + 1150 - k * 40;
      }
    } else if (L.stage === 'over' && c && sim.world.time >= (c.watchUntil ?? c.windowEnd + LAG_GRACE_MS) + 1600) {
      L.stage = 'leave';
      L.steps = 0;
      L.nextAt = now;
    } else if (L.stage === 'leave' && now >= L.nextAt) {
      this.audio.play('leshyStep', 6 - L.steps * 2);
      L.steps++;
      L.nextAt = now + 1200;
      if (L.steps >= 3) next();
    }
  }

  /** Глаза Лешего за деревьями (k 0–1 — насколько он близко: ниже и ярче), иногда моргают. */
  private forestEyes(k: number): void {
    const now = performance.now();
    if (Math.floor(now / 140) % 17 === 0) return;
    const ex = 30 + ((this.sim.round * 53 + this.leshy.idx * 47) % 120) + Math.round(Math.sin(now / 1700) * 6);
    const ey = AY + 4 + Math.round(k * 10);
    const g = this.torchG;
    g.fillStyle(hexToInt(PAL.amber)).fillRect(ex - 3, ey, 2, 1).fillRect(ex + 2, ey, 2, 1);
    if (k > 0.5) g.fillStyle(hexToInt(PAL.yellow)).fillRect(ex - 2, ey, 1, 1).fillRect(ex + 2, ey, 1, 1);
  }

  /**
   * Звуки ночного леса «Купальской ночи»: треск ветки, шёпот, далёкое «Ау-у…». Редко и в случайный миг, у каждого
   * телефона свой — с рассудком игрока не связаны, ничего о нём не выдают. Пока идёт Леший — тихо.
   */
  private renderDread(): void {
    const ph = this.sim.phase;
    const on = hasSanity(this.sim.theme) && isThemeLoaded(this.sim.theme) && (ph === 'play' || this.dreadAfter());
    const now = performance.now();
    if (!on) {
      this.dreadAt = 0;
      return;
    }
    if (!this.dreadAt) this.dreadAt = now + 5000 + Math.random() * 6000;
    if (now < this.dreadAt) return;
    const night = ph === 'play' ? nightLevel(this.cfg, this.playSec()) : 1;
    // к ночи лес шумит чаще: в сумерках раз в 8–16 с, в глухую ночь — раз в 4–9 с
    this.dreadAt = now + (8000 - 4000 * night) + Math.random() * (8000 - 3000 * night);
    const L = this.leshy.stage;
    if (ph === 'play' && (L === 'near' || L === 'over' || L === 'leave')) return;
    if (this.time.now - this.screamerAt < 6000) return;
    const r = Math.random();
    if (r < 0.2 * night) this.audio.play('leshyCall');
    else if (r < 0.2 * night + 0.25 + 0.35 * night) {
      // шёпот; в глухую ночь — иногда второй голос отвечает
      this.audio.play('whisper');
      if (night > 0.6 && Math.random() < 0.4) this.time.delayedCall(700 + Math.random() * 600, () => this.audio.play('whisper'));
    } else this.audio.play('snap');
  }

  /** Удар без нападавшего сразу после стоп-кадра Лешего — это он забрал того, кто шевельнулся. */
  private byLeshy(ev: WorldEvent): boolean {
    if (ev.t !== 'hit' || ev.attacker !== undefined || !hasSanity(this.sim.theme)) return false;
    const c = this.sim.world.crowd;
    // Леший смотрит до watchUntil (leshyWatchMs) — его удар позже прежних «windowEnd + 2 с» (как в sanity.ts › nightDeaths)
    return !!c && c.warnAt === this.leshy.warn && ev.at > c.windowEnd && ev.at <= (c.watchUntil ?? c.windowEnd + LAG_GRACE_MS) + 1000;
  }

  /**
   * Леший на поляне: в его долгом стоп-кадре «Тсс!» он выходит из леса сбоку, встаёт посреди поляны,
   * озирается (голова влево, вправо) и уходит. До этого, пока слышны шаги, из-за деревьев смотрят его
   * глаза — всё ниже и ближе. Видят все одно и то же: время общее.
   */
  private renderGiant(w: World = this.sim.world, replay = false): void {
    const c = w.crowd;
    const L = this.leshy;
    // глаза в лесу, пока он идёт: всё ниже и ярче
    if (L.stage === 'near' && this.sim.phase === 'play') {
      const lead = this.cfg.leshyLeadSec;
      this.forestEyes(Math.max(0, Math.min(1, (this.playSec() - (L.sec - lead)) / lead)));
    }
    const end = c ? giantEnd(c) : 0;
    const on = replay
      ? this.sim.phase === 'reveal' && !!c && hasSanity(this.sim.theme) && isLeshyCrowd(this.cfg, c) && w.time >= c.showAt && w.time < end
      : hasSanity(this.sim.theme) && this.sim.phase === 'play' && !!c && c.warnAt === L.warn && w.time >= c.showAt && w.time < end;
    if (!on || !c) {
      this.giant?.setVisible(false);
      this.giantShadow?.setVisible(false);
      return;
    }
    if (!this.giant) {
      // стоит на земле: тень под ногами, глубина как у толпы (кто ниже — тот перед ним), ночь ложится и на него
      this.giantShadow = this.add.graphics().setDepth(2);
      this.giant = this.add.image(0, 0, 'leshy', 0).setOrigin(0.5, 1);
    }
    if (this.giantFor !== c.warnAt) {
      this.giantFor = c.warnAt;
      this.giantFrame = -1;
      this.giantStrike = null;
    }
    const now = performance.now();
    // поза — общая с клипом и фильмом (night-art.ts › giantPose); в повторе удар — из журнала дубля
    const st = replay ? (this.replayLeshy.get(c.warnAt) ?? null) : this.giantStrike;
    const { x, feet, frame, flipX, walking, dir } = giantPose(c, w.time, st, now);
    // шаг: нога встала (кадры 0 и 2) — пыль, глухой удар, земля вздрагивает
    if (walking && frame !== this.giantFrame && (frame === 0 || frame === 2)) {
      const fx = x + (frame === 0 ? -5 : 5) * (dir < 0 ? -1 : 1);
      for (let i = 0; i < 6; i++) this.giantDust.push({ x: fx, y: feet, dx: (i - 2.5) * 0.9, t0: now });
      if (this.time.now - this.screamerAt > 4000) this.audio.play('leshyStep', 7);
      this.cameras.main.shake(90, 0.004);
    }
    this.giantFrame = frame;
    this.giant
      .setVisible(true)
      .setFlipX(flipX)
      .setPosition(x, AY + feet + 1)
      .setDepth(AY + feet)
      .setFrame(frame);
    const sg = this.giantShadow!.setVisible(true).clear();
    sg.fillStyle(hexToInt(PAL.ink), 0.55).fillEllipse(x, AY + feet, 30, 6);
    sg.fillStyle(hexToInt(PAL.ink), 0.35).fillEllipse(x + (dir > 0 ? 8 : -8), AY + feet + 1, 40, 8);
    // пыль от шагов: клочья оседают за полсекунды
    this.giantDust = this.giantDust.filter((d) => now - d.t0 < 500);
    for (const d of this.giantDust) {
      const q = (now - d.t0) / 500;
      sg.fillStyle(hexToInt(q < 0.5 ? PAL.steel : PAL.dusk), 0.8 * (1 - q)).fillRect(Math.round(d.x + d.dx * q * 8), Math.round(AY + d.y - 1 - q * 4 * Math.abs(d.dx)), 2, 1);
    }
    // глаза горят и сквозь ночь (над вуалью), там, где они на кадре
    const look = frame === 4 ? -1 : frame === 5 || frame === 7 ? 1 : 0;
    const flip = flipX ? -1 : 1;
    const ey = AY + feet + 1 - LESHY_H + 8 + 12 + 6 + (walking && frame % 2 === 1 ? 1 : 0);
    const g = this.torchG;
    for (const ox of [-3, 2]) {
      const exx = x + flip * (ox + look) + (flip < 0 ? -1 : 0);
      g.fillStyle(hexToInt(PAL.amber), 0.45).fillRect(exx - 1, ey - 1, 3, 3);
      g.fillStyle(hexToInt(PAL.yellow)).fillRect(exx, ey, 1, 1);
      g.fillStyle(hexToInt(PAL.white)).fillRect(exx, ey - 1, 1, 1);
    }
  }

  /**
   * Свой рассудок: свеча на панели (чем ниже — тем короче и тусклее, в «Кошмаре» пламя дрожит и синеет),
   * тьма по краям своего экрана, подпись стадии и «сердце» вибрацией. Только у себя и без звука: звук из
   * своего телефона выдал бы соседям по комнате, что ты живой и сходишь с ума.
   */
  private renderSanity(): void {
    const me = this.me();
    const on = hasSanity(this.sim.theme) && !this.init0.spectator && !this.tut && this.sim.phase === 'play' && !!me?.alive;
    this.candleG.clear();
    if (!on || !me) {
      this.madVeil.setVisible(false);
      if (this.sim.phase !== 'play') {
        this.sanityStageShown = -1;
        this.sinsShown = -1;
      }
      return;
    }
    const v = me.sanity;
    this.lastSanity = v;
    const stage = sanityStage(this.cfg, v);
    const now = performance.now();
    // мозг: тает сверху вниз и меняет цвет по стадиям, в «Кошмаре» дрожит; рядом — стрелка, куда идёт
    if (now >= this.sanTrendAt) {
      this.sanTrend = v - this.sanPrev;
      this.sanPrev = v;
      this.sanTrendAt = now + 1000;
    }
    const g = this.candleG;
    const shake = stage >= 3 ? (Math.floor(now / 90) % 3) - 1 : 0;
    // вверху, на месте таймера: таймера в этой теме нет, а мозг — главное, на что смотреть
    const bx = 3 + shake;
    const by = 3;
    this.hud.timer.setVisible(false);
    // уровень: от верха полушарий (строка 1) до низа (строка 11); выше уровня — серое, «опустевшее»
    const level = 1 + Math.round(11 * (1 - v / 100));
    const full = BRAIN_FULL[Math.min(2, stage)];
    BRAIN_ROWS.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        const ch = row[x];
        if (ch === '.') continue;
        const c = ch === 'o' ? PAL.ink : y >= level ? full[ch] : BRAIN_EMPTY[ch];
        g.fillStyle(hexToInt(c)).fillRect(bx + x, by + y, 1, 1);
      }
    });
    // стрелка: растёт (костёр, цветок) — вверх, падает быстро — вниз
    const ax = 19;
    const ay = by + 6;
    if (this.sanTrend > 0) {
      g.fillStyle(hexToInt(PAL.green));
      g.fillRect(ax + 1, ay, 1, 1).fillRect(ax, ay + 1, 3, 1).fillRect(ax + 1, ay + 2, 1, 2);
    } else if (this.sanTrend <= -2) {
      g.fillStyle(hexToInt(PAL.coral));
      g.fillRect(ax + 1, ay, 1, 2).fillRect(ax, ay + 2, 3, 1).fillRect(ax + 1, ay + 3, 1, 1);
    }
    // провинности: глаза Лешего рядом с мозгом — пара за каждую; с роковым числом — красные и не моргают.
    // Только у себя: звука нет, новая провинность — толчок в руку и подпись на своём экране
    const sins = me.sins;
    const doom = sins >= this.cfg.leshyDoomSins;
    for (let i = 0; i < Math.min(3, sins); i++) {
      const ex = 23;
      const ey2 = by + 3 + i * 5;
      if (!doom && Math.floor(now / 150 + i * 7) % 23 === 0) continue; // моргнул
      const c = doom ? (Math.floor(now / 400) % 2 ? PAL.red : PAL.magenta) : PAL.amber;
      g.fillStyle(hexToInt(c)).fillRect(ex, ey2, 2, 1).fillRect(ex + 3, ey2, 2, 1);
      g.fillStyle(hexToInt(doom ? PAL.coral : PAL.yellow)).fillRect(ex + 1, ey2, 1, 1).fillRect(ex + 3, ey2, 1, 1);
    }
    if (sins !== this.sinsShown) {
      const tt = this.themeText();
      if (sins > this.sinsShown && this.sinsShown >= 0) {
        haptic(doom ? 'heavy' : 'warning');
        const line = doom ? tt?.doomed : tt?.sinned;
        if (line) this.showToast(line, 1800);
      }
      this.sinsShown = sins;
    }
    // тьма по краям: сильнее с каждой стадией, в «Кошмаре» пульсирует сердцем
    const beat = stage >= 3 ? 0.12 * Math.max(0, Math.sin(now / 130)) : 0;
    const a = [0, 0.35, 0.65, 0.9][stage] + beat;
    this.madVeil.setVisible(a > 0).setAlpha(Math.min(1, a));
    // смена стадии — подпись; сердце — вибрацией, чаще с каждой стадией
    if (stage !== this.sanityStageShown) {
      const lines = this.themeText()?.sanity;
      if (this.sanityStageShown >= 0 && lines) this.showToast(lines[stage], 1600);
      if (stage > this.sanityStageShown && this.sanityStageShown >= 0) haptic('warning');
      this.sanityStageShown = stage;
    }
    if (stage >= 2 && now >= this.heartAt) {
      haptic(stage >= 3 ? 'heavy' : 'light');
      this.heartAt = now + (stage >= 3 ? 650 : 1200);
    }
  }

  /**
   * Свои кикиморы. Пока `warn` — только рябь на воде там, где вылезет; потом — высокая полупрозрачная
   * фигура, идёт к тебе. Другим их не видно (приходят личным сообщением): со стороны ты просто шарахаешься
   * и машешь по пустоте.
   */
  private renderKiki(delta: number): void {
    const me = this.me();
    const g = this.kikiG;
    g.clear();
    const on = hasSanity(this.sim.theme) && this.sim.phase === 'play' && !!me?.alive && !this.init0.spectator;
    const list = on && me ? me.kiki : [];
    const now = performance.now();
    const seen = new Set<number>();
    for (const k of list) {
      seen.add(k.id);
      if (k.warn) {
        // рябь: два расходящихся кольца
        for (let i = 0; i < 2; i++) {
          const ph = ((now / 700 + i / 2) % 1);
          const r = 2 + ph * 7;
          g.fillStyle(hexToInt(i ? PAL.mist : PAL.cyan), 0.9 * (1 - ph));
          for (let a = 0; a < 16; a++) {
            const ang = (a / 16) * Math.PI * 2;
            g.fillRect(Math.round(k.x + Math.cos(ang) * r), Math.round(AY + k.y + Math.sin(ang) * r * 0.45), 1, 1);
          }
        }
        continue;
      }
      let v = this.kikiViews.get(k.id);
      if (!v) {
        v = { spr: this.add.image(k.x, AY + k.y, 'kikimora', 0).setOrigin(0.5, 1).setDepth(946), x: k.x, y: k.y, seen: now };
        this.kikiViews.set(k.id, v);
      }
      // плавно к присланной позиции (по сети она приходит пачками)
      const f = Math.min(1, delta / 120);
      v.x += (k.x - v.x) * f;
      v.y += (k.y - v.y) * f;
      const born = Math.min(1, (now - v.seen) / 600);
      const flick = 0.94 + 0.06 * Math.sin(now / 60 + k.id);
      v.spr
        .setPosition(Math.round(v.x), Math.round(AY + v.y))
        .setFrame(Math.floor(now / 200) % 4)
        .setAlpha(born * flick)
        .setVisible(true);
    }
    // краем глаза: тень у края экрана на долю секунды (только у себя, только картинкой)
    const stage = on && me ? sanityStage(this.cfg, me.sanity) : 0;
    if (stage >= 2 && now >= this.glimpseAt) {
      const left = Math.random() < 0.5;
      this.glimpse
        .setPosition(left ? 4 + Math.random() * 6 : 170 - Math.random() * 6, AY + 60 + Math.random() * 180)
        .setFlipX(!left)
        .setAlpha(stage >= 3 ? 0.75 : 0.5)
        .setVisible(true);
      this.glimpseAt = now + (stage >= 3 ? 2500 : 5000) + Math.random() * 3000;
      this.glimpseOff = now + 160;
    } else if (this.glimpse.visible && (now > this.glimpseOff || stage < 2)) this.glimpse.setVisible(false);
    // галлюцинации: у случайной фигуры рядом на миг вместо лица — тьма и белые глаза (только у себя)
    if (stage >= 2 && now >= this.hallucAt) {
      const w = this.sim.world;
      const mine = me ? w.get(me.eid) : undefined;
      const near = w.entities
        .map((e, i) => ({ e, i }))
        .filter(({ e }) => e.alive && mine && e.eid !== mine.eid && Math.hypot(e.x - mine.x, e.y - mine.y) < 70);
      if (near.length) this.halluc = { idx: near[Math.floor(Math.random() * near.length)].i, until: now + 260 };
      this.hallucAt = now + (stage >= 3 ? 1800 : 4000) + Math.random() * 2500;
    }
    if (this.halluc && (now > this.halluc.until || stage < 2)) this.halluc = null;
    if (this.halluc) {
      const v = this.views[this.halluc.idx];
      if (v?.spr.visible) {
        v.spr.setTintFill(hexToInt(PAL.ink));
        g.fillStyle(hexToInt(PAL.white));
        g.fillRect(Math.round(v.spr.x) - 3, Math.round(v.spr.y) - 11, 1, 2).fillRect(Math.round(v.spr.x) + 2, Math.round(v.spr.y) - 11, 1, 2);
      }
    }
    for (const [id, v] of this.kikiViews) {
      if (!seen.has(id) || !on) {
        // изгнана или растворилась — тает клочьями тумана
        if (v.spr.visible) this.swingFx.push({ eid: id, x: v.x, y: v.y, t: 0 });
        v.spr.destroy();
        this.kikiViews.delete(id);
      }
    }
  }

  private renderVeils(): void {
    this.renderNight();
    const now = performance.now();
    const d = this.dusk;
    if (d) {
      const k = (now - d.t0) / DUSK_HALF_MS;
      const toNight = d.to === 1;
      const ramp = k < 1 ? k : Math.max(0, 2 - k);
      const steps = toNight ? [PAL.amber, PAL.orange, PAL.orchid, PAL.grape] : [PAL.grape, PAL.orchid, PAL.orange, PAL.amber];
      const col = k < 1 ? steps[Math.min(3, Math.floor(k * 4))] : steps[3];
      this.duskVeil.setVisible(true).setFillStyle(hexToInt(col), 0.62 * ramp);
    } else this.duskVeil.setVisible(false);
    const [kt, kl] = this.lookKey.split('_').map(Number);
    const pulse = this.lookKey && this.lookKey !== '0_0' && isThemeLoaded(kt) ? themeLook(kt, kl).pulse : undefined;
    const ph = this.sim.phase;
    if (pulse && (ph === 'play' || ph === 'countdown' || ph === 'reveal') && !d) {
      const beat = Math.floor(now / pulse.ms);
      const decay = 1 - (now % pulse.ms) / pulse.ms;
      this.pulseVeil.setVisible(true).setFillStyle(hexToInt(pulse.colors[beat % pulse.colors.length]), pulse.alpha * decay);
    } else this.pulseVeil.setVisible(false);
    const s = now - this.siren;
    if (this.siren && s < 800) this.sirenVeil.setVisible(true).setFillStyle(hexToInt(Math.floor(s / 100) % 2 ? PAL.blue : PAL.red), 0.22);
    else this.sirenVeil.setVisible(false);
  }

  /** Свет мигает при смене изнанки: тьма — свет — тьма — новый облик (мс от начала). */
  private renderFlicker(): void {
    const k = performance.now() - this.flicker;
    const dark = this.flicker > 0 && ((k >= 0 && k < 70) || (k >= 130 && k < 260));
    // пакет темы ещё грузится (медленная сеть) — поле тёмное, а не парк, который потом переоденется
    const waiting = !isThemeLoaded(this.sim.theme);
    this.blackout.setVisible(dark || waiting).setAlpha(waiting ? 1 : 0.92);
    if (k > 300) this.flicker = 0;
  }

  /** Текстура фигуры в облике key («тема_облик»): свой костюм из `Look.variants` по порядковому номеру. */
  /** Текстуры скина (лента тела и белого контура) — один раз на сцену. Ключи: sk<id>, sko<id>. */
  private skinTex(id: string): SkinArt | null {
    const a = skinArt(id);
    if (!a) return null;
    this.addSheet('sk' + id, a.body, a.fw, a.fh);
    this.addSheet('sko' + id, a.outline, a.ow, a.oh);
    return a;
  }

  /**
   * Чей скин у сущности на этом кадре. Свой — всегда (на своём телефоне). Чужой — только когда связь
   * «игрок ↔ сущность» уже открыта всем (`open`: повтор и финал разоблачения, итоги): иначе банан в
   * одинаковой массовке выдал бы актёра. Скины приходят по игроку (PlayerInfo.skin), сущность — из итогов.
   */
  private skinAt(eid: number, myEid: number, open: boolean): { id: string; art: SkinArt } | null {
    const pid = this.lookPid(eid, myEid, open);
    const id = pid ? this.sim.info(pid)?.skin : undefined;
    const art = id ? this.skinTex(id) : null;
    return id && art ? { id, art } : null;
  }

  /**
   * Чей облик из гардероба (скин, эффект) можно показать на сущности: только когда связь «игрок ↔ сущность»
   * открыта всем (`open`: повтор, финал разоблачения, итоги). Во время дубля его нет и на своём персонаже —
   * игрок не путается, где он (решение владельца 28.11.2026); myEid оставлен для вызовов.
   */
  private lookPid(eid: number, myEid: number, open: boolean): string | undefined {
    void myEid;
    return open ? this.sim.summary?.reveal.find((r) => r.eid === eid)?.pid : undefined;
  }

  /** Эффект на персонаже у сущности — там же, где скин (skinAt). */
  private fxAt(eid: number, myEid: number, open: boolean): EffectId | null {
    const pid = this.lookPid(eid, myEid, open);
    return pid ? auraFx(this.sim.info(pid)?.fx) : null;
  }

  /** Пиксели кадров для эффекта: исходник (по текстуре и кадру) и готовые шаги эффекта. */
  private auraSrc = new Map<string, Uint8ClampedArray>();
  private auraDone = new Map<string, ImageData>();
  private auras = new Map<string, { img: Phaser.GameObjects.Image; tex: Phaser.Textures.CanvasTexture; tkey: string; last: string }>();
  /** Картинки оверлеев (триумф) с эффектом: копия поверх них живёт, пока жива картинка. */
  private auraExtra: { src: Phaser.GameObjects.Image; fx: EffectId; slot: string }[] = [];

  private framePixels(fr: Phaser.Textures.Frame): Uint8ClampedArray {
    const key = `${fr.texture.key}:${fr.name}`;
    let d = this.auraSrc.get(key);
    if (!d) {
      const { c, g } = canvas(fr.cutWidth, fr.cutHeight);
      g.drawImage(fr.source.image as CanvasImageSource, fr.cutX, fr.cutY, fr.cutWidth, fr.cutHeight, 0, 0, fr.cutWidth, fr.cutHeight);
      d = g.getImageData(0, 0, fr.cutWidth, fr.cutHeight).data;
      void c;
      this.auraSrc.set(key, d);
    }
    return d;
  }

  /**
   * Эффект на персонаже (skins/aura.ts): копия картинки `src` в эффекте — то же место, кадр, поворот, прозрачность
   * и подсветка, — а сама картинка прячется до следующего кадра. fx null — копия спрятана.
   */
  private auraFollow(slot: string, src: Phaser.GameObjects.Image, fx: EffectId | null, visible = src.visible): void {
    let a = this.auras.get(slot);
    if (!fx || !visible || !src.active) {
      a?.img.setVisible(false);
      return;
    }
    const fr = src.frame;
    const fw = fr.cutWidth;
    const fh = fr.cutHeight;
    const W = fw + 2 * AURA_X;
    const H = AURA_TOP + fh + AURA_BOTTOM;
    const tkey = `aura_${slot}_${W}x${H}`;
    if (!a || a.tkey !== tkey || !a.img.active) {
      a?.img.destroy();
      const tex = (this.textures.exists(tkey) ? this.textures.get(tkey) : this.textures.createCanvas(tkey, W, H)) as Phaser.Textures.CanvasTexture;
      a = { img: this.add.image(0, 0, tkey), tex, tkey, last: '' };
      this.auras.set(slot, a);
    }
    const t = auraStep(performance.now());
    const id = `${fr.texture.key}:${fr.name}:${fx}:${t}`;
    if (a.last !== id) {
      a.last = id;
      let done = this.auraDone.get(id);
      if (!done) {
        const p = auraPixels(this.framePixels(fr), fw, fh, fx, t);
        done = new ImageData(new Uint8ClampedArray(p.data), p.w, p.h);
        if (this.auraDone.size > 3000) this.auraDone.clear();
        this.auraDone.set(id, done);
      }
      a.tex.context.clearRect(0, 0, W, H);
      a.tex.context.putImageData(done, 0, 0);
      a.tex.refresh();
    }
    a.img
      .setVisible(true)
      .setPosition(src.x, src.y)
      .setOrigin((src.originX * fw + AURA_X) / W, (src.originY * fh + AURA_TOP) / H)
      .setFlipX(src.flipX)
      .setAngle(src.angle)
      .setAlpha(src.alpha)
      .setScale(src.scaleX, src.scaleY)
      .setDepth(src.depth);
    if (!src.isTinted) a.img.clearTint();
    else if (src.tintFill) a.img.setTintFill(src.tintTopLeft);
    else a.img.setTint(src.tintTopLeft);
    src.setVisible(false);
  }

  /** Эффекты на картинках оверлеев: каждый кадр (картинку прячет сам эффект — видимость помним за неё). */
  private tickAuraExtra(): void {
    this.auraExtra = this.auraExtra.filter((x) => {
      if (x.src.active) {
        this.auraFollow(x.slot, x.src, x.fx, true);
        return true;
      }
      this.auras.get(x.slot)?.img.destroy();
      this.auras.delete(x.slot);
      return false;
    });
  }

  /** Надеть на спрайт сущности её облик: человечка `fig` или скин (свои ленты и точка опоры). */
  private dressSprite(v: EntityView, fig: string, frame: number, sk: { id: string; art: SkinArt } | null): number {
    const body = sk ? 'sk' + sk.id : 'ch' + fig;
    const ol = sk ? 'sko' + sk.id : 'ol' + fig;
    const fr = sk ? skinFrame(frame) : frame;
    if (v.spr.texture.key !== body) {
      v.spr.setTexture(body, fr);
      if (sk) v.spr.setOrigin(sk.art.ax / sk.art.fw, sk.art.ay / sk.art.fh);
      else v.spr.setOrigin(6 / CH_W, 1);
    }
    if (v.ol.texture.key !== ol) {
      v.ol.setTexture(ol, fr);
      if (sk) v.ol.setOrigin(sk.art.oax / sk.art.ow, sk.art.oay / sk.art.oh);
      else v.ol.setOrigin(7 / OL_W, 17 / OL_H);
    }
    return fr;
  }

  private charKey(key: string, index: number): string {
    const [t, l] = key.split('_').map(Number);
    if (key === '0_0' || !isThemeLoaded(t)) return key;
    const i = variantOf(index, themeLook(t, l));
    return i ? `${key}v${i}` : key;
  }

  /** «25-й кадр»: в обычном облике темы на миг (кадр-два) мелькает кто-то из изнанки. */
  private subliminalKey(eid: number): string | null {
    const f = this.flash25;
    if (!f || f.eid !== eid || performance.now() > f.until) return null;
    return this.ensureLook(this.sim.theme, 1);
  }

  private tickSubliminal(): void {
    const th = this.sim.theme;
    const now = performance.now();
    const can = this.sim.phase === 'play' && !this.sim.world.twist && isThemeLoaded(th) && lookCount(th) > 1 && !!themePack(th).subliminal;
    if (!can) {
      this.flash25 = null;
      return;
    }
    if (!this.next25) this.next25 = now + 4000 + Math.random() * 4000;
    if (now < this.next25) return;
    this.next25 = now + 6000 + Math.random() * 6000;
    // иногда «вклеенный кадр» целиком: на миг весь подвал — и обратно в офис
    if (Math.random() < 0.3) {
      this.cut25Until = now + 80;
      return;
    }
    const alive = this.sim.world.alive().filter((e) => !(e.act && this.sim.world.time < e.actEnd));
    if (!alive.length) return;
    // любая сущность, чаще бот: ничего не выдаёт; ~8 кадров — успеваешь заметить, но не разглядеть
    this.flash25 = { eid: alive[Math.floor(Math.random() * alive.length)].eid, until: now + 140 };
  }

  /** Крупное слово по центру поля на миг («Мотор!» на старте дубля). */
  private flashWord(s: string): void {
    const t = this.txt(90, AY + 96, s, 'yellow').setScale(2).setDepth(2200);
    this.centerScaled(t);
    this.tweens.add({ targets: t, alpha: 0, delay: 500, duration: 400, onComplete: () => t.destroy() });
  }

  private clearDeath(): void {
    for (const o of this.deathObjs) o.destroy();
    this.deathObjs = [];
  }

  private showToast(s: string, ms: number): void {
    // в обучении говорит только подсказка сверху — без лишних надписей
    if (this.tut) return;
    this.toast.setText(s).setVisible(true);
    this.toastUntil = performance.now() + ms;
  }

  /**
   * Облик поля по теме раунда и изнанке того мира, что сейчас на экране (в разоблачении — повтора):
   * толпа, земля, предметы, стенка зоны, зверёк. Пакет темы грузится по требованию — пока его нет,
   * поле остаётся в парке, а как загрузится, облик сменится сам.
   */
  private applyTheme(): void {
    const th = this.sim.theme;
    if (!isThemeLoaded(th)) void loadTheme(th).then(() => (this.lookKey = ''));
    const cut = this.sim.phase === 'play' && performance.now() < this.cut25Until;
    const world = this.phaseWorld();
    let lk = world.twist || cut ? 1 : 0;
    // плавная тема (закат): облик меняется на пике сумерек, а не в момент события
    if (themePack(th).transition === 'dusk' && isThemeLoaded(th)) {
      if (th !== this.duskTheme || world !== this.duskWorld) {
        // новый дубль или повтор на разоблачении — сразу как есть
        this.duskTheme = th;
        this.duskWorld = world;
        this.duskShown = lk;
        this.dusk = null;
      }
      const now = performance.now();
      // страховка: на команде «Море волнуется» облик не меняется посреди — переход сразу доводим
      const c = world.crowd;
      const crowdOn = this.sim.phase === 'play' && !!c && world.time >= c.showAt && world.time <= c.windowEnd;
      if (crowdOn && this.dusk) {
        this.duskShown = this.dusk.to;
        this.dusk = null;
      }
      if (!this.dusk && !crowdOn && lk !== this.duskShown) this.dusk = { from: this.duskShown, to: lk, t0: now };
      if (this.dusk) {
        const k = now - this.dusk.t0;
        if (k >= DUSK_HALF_MS) this.duskShown = this.dusk.to;
        if (k >= DUSK_HALF_MS * 2) this.dusk = null;
      }
      lk = this.duskShown;
    }
    // переодевание (маски на закате): заметить смену облика в живой игре
    const du = isThemeLoaded(th) ? themePack(th).dressUp : undefined;
    if (th !== this.dressTheme || world !== this.sim.world || this.sim.phase !== 'play') {
      if (th !== this.dressTheme || this.sim.phase !== 'play') this.dress = null;
      this.dressTheme = th;
      this.dressLk = lk;
    } else if (lk !== this.dressLk) {
      if (du) {
        this.ensureDress(th);
        this.dress = { at: performance.now(), on: lk === du.to };
      }
      this.dressLk = lk;
    }
    const key = this.ensureLook(th, lk);
    if (key === this.lookKey) return;
    this.lookKey = key;
    const [kt, kl] = key.split('_').map(Number);
    const look = themeLook(kt, kl);
    this.lookActs = key === '0_0' ? undefined : look.acts;
    this.lookIcons = key === '0_0' ? undefined : look.icons;
    for (const k of CROWD_KINDS) {
      const [tex, fr] = this.crowdIconOf(k);
      this.btnObjs.get('crowd-' + k)?.icon?.setTexture(tex, fr);
      this.btnObjs.get('clap-' + k)?.icon?.setTexture(tex, fr);
    }
    for (const v of this.views) {
      v.spr.setTexture('ch' + key, 0).setOrigin(6 / CH_W, 1);
      v.ol.setTexture('ol' + key, 0).setOrigin(7 / OL_W, 17 / OL_H);
    }
    this.ground.setTexture('arena' + key);
    for (const p of this.props) p.spr.setTexture(`prop-${p.kind}-${key}`, 0);
    for (const h of this.hedges) h.setTexture('hedge' + key);
    for (const p of this.pigeons) p.spr.setTexture('pigeon' + key, 0);
  }

  // ───────────── кадр ─────────────

  update(_time: number, rawDelta: number): void {
    const delta = rawDelta * (this.init0.timeScale ?? 1);
    if (this.tut?.paused) {
      // обучение остановило мир: подсказка, рамка, «тапни — дальше»
      this.acc = 0;
    } else if (this.hitStop > 0) {
      this.hitStop -= delta;
    } else {
      this.acc += Math.min(delta, 250 * (this.init0.timeScale ?? 1));
      let n = 0;
      while (this.acc >= TICK_MS && n++ < 6 * (this.init0.timeScale ?? 1)) {
        this.sim.tick();
        this.handleNotices();
        this.acc -= TICK_MS;
      }
    }
    const alpha = Math.min(1, this.acc / TICK_MS);
    const phase = this.sim.phase;
    if (this.musicResumeAt && this.sim.world.time >= this.musicResumeAt && phase === 'play' && this.time.now - this.screamerAt > 6500) {
      this.musicResumeAt = 0;
      this.audio.resumeMusic();
    }
    if (this.slotCutAt && this.sim.world.time >= this.slotCutAt) {
      this.slotCutAt = 0;
      if (phase === 'play') this.audio.cutMusic();
    }
    if (phase === 'play') {
      // напряжение: изгородь сжимается — 1, последние 10 секунд — 2
      const w = this.sim.world;
      const level = this.sim.timeLeft() <= 10_000 ? 2 : w.zone && w.time >= w.zone.startAt ? 1 : 0;
      this.audio.setIntensity(level);
      // ночь у всех одна (по времени дубля) — песня темнеет; свой рассудок в музыку не попадает, его услышали бы соседи
      this.audio.setDread(hasSanity(this.sim.theme) ? nightLevel(this.cfg, this.playSec()) : 0);
    } else if (this.dreadAfter()) this.audio.setDread(1);
    this.renderDread();

    this.applyTheme();
    this.tickSubliminal();
    this.renderFlicker();
    this.renderVeils();
    this.replayT = null;
    if (phase === 'reveal') this.renderReveal(alpha);
    else this.renderWorld(this.sim.world, phase === 'countdown' || phase === 'play' ? alpha : 1, 'live');

    this.tut?.update();
    this.renderCoach();
    this.dim.setVisible(false);
    // в обучении подсказку «за кадром» даёт сам шаг сверху, а внизу слева — «Пропустить»
    const ghost = phase === 'play' && !!this.me() && !this.me()!.alive && !this.tut;
    for (const o of this.ghostUi) (o as Phaser.GameObjects.Image).setVisible(ghost);
    if (ghost) {
      // справа «Хлопушка» — подписи короче, чтобы не налезали на кнопки
      // в «Казино» «Хлопушки» нет (команд толпы нет) — подписи полные
      const clap = this.me()!.clapsLeft > 0 && !hasSlots(this.sim.theme);
      const [l1, l2] = this.ghostUi.slice(1) as Phaser.GameObjects.BitmapText[];
      const a = clap ? this.t.game.ghostShort : this.t.game.ghost;
      const b = clap ? this.t.game.ghostHintShort : this.t.game.ghostHint;
      if (l1.text !== a) l1.setText(a);
      if (l2.text !== b) l2.setText(b);
    }
    // «Досъёмка»: людей в кадре не осталось — дубль доснимается коротко (match.ts › WRAP_MS)
    const wrap = phase === 'play' && !!this.sim.wrapUp;
    if (wrap && !this.wasWrap) {
      this.showToast(this.t.game.wrapUp, 3000);
      this.track('wrap_up', { round: this.sim.round });
    }
    this.wasWrap = wrap;
    this.renderProps();
    this.renderSlotFx(phase === 'reveal' && this.replay ? this.replay : this.sim.world, phase === 'reveal' ? 1 : alpha);
    this.slotScreen?.update(this.sim);
    this.renderHedge(phase === 'reveal' && this.replay ? this.replay : this.sim.world);
    this.renderPigeons(delta);
    this.renderFx(delta);
    this.renderHud();
    this.renderKiki(delta);
    this.drawUi();
    this.updateOverlay(delta);
    this.syncUiCamera();
    if (this.toast.visible && performance.now() > this.toastUntil) this.toast.setVisible(false);
    // подсказка внизу поля (в обучении — выше «дальше»); под ней тёмная подложка
    const ty = this.tut?.waitTap ? PANEL_Y - 40 : PANEL_Y - 14;
    if (this.toast.y !== ty) this.toast.y = ty;
    const pg = this.plateG;
    pg.clear();
    if (this.toast.visible && this.toast.text) {
      const w = Math.min(180, this.toast.width + 8);
      pg.fillStyle(hexToInt(PAL.ink), 0.62).fillRect(Math.round(90 - w / 2), ty - 2, w, 13);
    }
  }

  /**
   * Шеф в офисе: фигура в тёмном костюме, дверь в верхней стене, конус взгляда на полу — пока он
   * поворачивается, конус бледный и мигает («Кхм!» — успей замереть), потом горит. Над пойманными
   * — «Выговор!». Рисуется из состояния мира, поэтому шеф есть и в повторе разоблачения.
   */
  private renderBoss(w: World, alpha: number, mode: 'live' | 'replay' | 'final'): void {
    const g = this.bossG;
    const spr = this.bossSpr;
    const sh = this.bossShadow;
    if (!g || !spr || !sh) return;
    g.clear();
    const th = this.sim.theme;
    const style = isThemeLoaded(th) ? themePack(th).boss : undefined;
    const b = w.boss;
    if (!b || !style) {
      spr.setVisible(false);
      sh.setVisible(false);
      for (const n of this.bossNotes) n.txt.destroy();
      this.bossNotes = [];
      return;
    }
    const tex = 'boss' + th;
    if (!this.textures.exists(tex)) this.addSheet(tex, makeCharacterSheets(style).body, CH_W, CH_H);
    const t = w.time - TICK_MS + alpha * TICK_MS;
    // дверь: середина верхней стены; пока шеф за ней — приоткрыта (темно внутри)
    const door = bossDoor(this.sim.arena.width);
    // дверь под рост шефа (он вдвое выше толпы): во всю стену, до пола
    const dx = door.x - 10;
    const dy = AY;
    const dh = WALK_TOP - 1;
    g.fillStyle(hexToInt(PAL.ink)).fillRect(dx, dy, 20, dh);
    g.fillStyle(hexToInt(b.out ? PAL.night : PAL.umber)).fillRect(dx + 1, dy + 1, 18, dh - 1);
    if (b.out) g.fillStyle(hexToInt(PAL.umber)).fillRect(dx + 1, dy + 1, 5, dh - 1);
    else {
      g.fillStyle(hexToInt(PAL.brick)).fillRect(dx + 4, dy + 3, 12, 8).fillRect(dx + 4, dy + 14, 12, 8);
      g.fillStyle(hexToInt(PAL.yellow)).fillRect(dx + 15, dy + 12, 2, 1);
    }
    if (b.out) {
      spr.setVisible(false);
      sh.setVisible(false);
    } else {
      const x = Math.round(b.px + (b.x - b.px) * alpha);
      const y = Math.round(b.py + (b.y - b.py) * alpha);
      const sy = AY + y;
      // конус взгляда: на полу, под толпой; бледный и мигает, пока шеф поворачивается
      if (bossLooking(b, t)) {
        const hot = bossWatching(b, t);
        if (hot || Math.floor(t / 150) % 2 === 0) {
          const col = hexToInt(hot ? PAL.yellow : PAL.sand);
          g.fillStyle(col, hot ? 0.22 : 0.12);
          const d = b.look.dir;
          for (let a = 2; a <= BOSS_RANGE; a++) {
            const half = Math.round(5 + a * BOSS_SPREAD);
            if (d === 0 || d === 1) g.fillRect(x - half, sy + (d === 0 ? a : -a) - 2, half * 2 + 1, 1);
            else g.fillRect(x + (d === 3 ? a : -a), sy - 2 - half, 1, half * 2 + 1);
          }
          // кромка — пунктиром, чтобы край читался на любом полу
          g.fillStyle(col, hot ? 0.8 : 0.5);
          for (let a = 4; a <= BOSS_RANGE; a += 3) {
            const half = Math.round(5 + a * BOSS_SPREAD);
            if (d === 0 || d === 1) {
              const yy = sy + (d === 0 ? a : -a) - 2;
              g.fillRect(x - half, yy, 1, 1).fillRect(x + half, yy, 1, 1);
            } else {
              const xx = x + (d === 3 ? a : -a);
              g.fillRect(xx, sy - 2 - half, 1, 1).fillRect(xx, sy - 2 + half, 1, 1);
            }
          }
        }
      }
      const pseudo = { ...b, eid: -7, act: null, actStart: 0, actEnd: 0 } as unknown as Entity;
      const f = frameFor(pseudo, t);
      // шеф крупнее толпы вдвое (целый масштаб — пиксели те же): видно издалека, что это не клерк
      spr.setTexture(tex, f.frame).setScale(2).setVisible(true).setFlipX(f.flip).setPosition(x, sy + f.yoff).setDepth(sy).setAlpha(1);
      sh.setScale(2).setVisible(true).setPosition(x, sy).setDepth(sy - 0.5);
    }
    // «Выговор!» над пойманными — 1,5 с, над головой, чуть всплывает
    this.bossNotes = this.bossNotes.filter((n) => {
      const age = w.time - n.at;
      const e = w.get(n.eid);
      if (age > 1500 || age < -100 || !e || mode === 'final') {
        n.txt.destroy();
        return false;
      }
      const x = Math.round(e.px + (e.x - e.px) * alpha);
      const y = Math.round(e.py + (e.y - e.py) * alpha);
      n.txt.setPosition(x, AY + y - CH_H - 14 - Math.min(4, Math.floor(age / 120))).setVisible(true);
      return true;
    });
  }

  /** Событие шефа: «Кхм» на поворот (и подсказка один раз за матч), «Выговор!» над пойманным, свой — тостом. */
  private onBossEvent(ev: Extract<WorldEvent, { t: 'boss' }>, myEid: number | undefined): void {
    if (ev.act === 'catch') {
      const txt = this.txt(0, 0, this.t.game.bossCatch, 'coral').setOrigin(0.5, 0).setDepth(1450).setVisible(false);
      this.bossNotes.push({ eid: ev.eid, at: ev.at, txt });
      if (this.sim.phase !== 'play') return;
      this.audio.play('bossStamp');
      if (ev.eid === myEid) {
        haptic('error');
        this.showToast(tp(this.lang, this.t.game.bossCaughtMe, this.cfg.bossPenalty), 1800);
      }
      return;
    }
    if (ev.act === 'look' && this.sim.phase === 'play' && this.bossAhemFor !== ev.from) {
      this.bossAhemFor = ev.from;
      this.audio.play('bossAhem');
      const me = myEid !== undefined ? this.sim.world.get(myEid) : undefined;
      const b = this.sim.world.boss;
      // свой персонаж в конусе — вибрация: «замри»
      if (me?.alive && b && inBossCone(b, ev.dir, me.x, me.y)) haptic('warning');
      if (!this.bossTipShown) {
        this.bossTipShown = true;
        this.showToast(this.t.game.bossLook, 1800);
      }
    }
  }

  private frameFor(e: Entity, t: number): CharFrame {
    return frameFor(e, t, this.lookActs);
  }

  private renderWorld(
    w: World,
    alpha: number,
    mode: 'live' | 'replay' | 'final',
    highlight?: Map<number, number>,
  ): void {
    const t = w.time - TICK_MS + alpha * TICK_MS;
    const me = this.me();
    const myEid = me?.eid ?? -1;
    const phase = this.sim.phase;
    const mine = w.get(myEid);
    const showTargets = mode === 'live' && phase === 'play' && me?.alive && !me.autopilot && w.time >= (me?.stunUntil ?? 0);
    const pulse = 0.55 + 0.45 * Math.sin(performance.now() / 110);
    // чужие скины — только когда игроки уже раскрыты: повтор, финал разоблачения (не дробь до него), итоги
    const open = mode === 'replay' || (mode === 'final' && !!highlight) || (mode === 'live' && (phase === 'results' || phase === 'match_end') && this.sim.summary?.round === this.sim.round);
    let crownShown = false;
    w.entities.forEach((e, i) => {
      const v = this.views[i];
      if (!v) return;
      const x = Math.round(e.px + (e.x - e.px) * alpha);
      const y = Math.round(e.py + (e.y - e.py) * alpha);
      const sy = AY + y;
      // «поф» при выбивании
      const since = w.time - e.removedAt;
      // повтор: выбитый оружием лежит на месте удара
      const body = mode === 'replay' && since >= 0 ? this.replayKills.get(e.eid) : undefined;
      if (!e.alive && body) {
        const b = bodyPose(body);
        this.dressSprite(v, this.charKey(this.lookKey, i), F.D, this.skinAt(e.eid, myEid, open));
        v.spr.setVisible(true).setFrame(F.D).setFlipX(false).setAngle(b.angle).setPosition(b.x, AY + b.y).setDepth(AY + body.y - 6).setAlpha(highlight && !highlight.has(e.eid) ? 0.45 : 1).clearTint();
        for (const o of [v.ol, v.shadow, v.stun, v.mark, v.q, v.poof]) o.setVisible(false);
        return;
      }
      if (!e.alive) {
        v.spr.setVisible(false);
        v.ol.setVisible(false);
        v.shadow.setVisible(false);
        v.stun.setVisible(false);
        v.mark.setVisible(false);
        v.q.setVisible(false);
        if (since >= 0 && since < 360 && !this.noPoof.has(e.eid)) v.poof.setVisible(true).setFrame(Math.min(5, Math.floor(since / 60))).setPosition(x, sy - 8).setDepth(sy + 1);
        else v.poof.setVisible(false);
        return;
      }
      v.poof.setVisible(false);
      const acting = !!e.act && t < e.actEnd;
      // скин: свои позы площадки (≥ F.COUNT) у него не нарисованы — то же действие он играет обычными позами
      const sk = this.skinAt(e.eid, myEid, open);
      const dz = mode === 'live' && !sk ? this.dressFrame(i, acting) : null;
      const base = sk ? frameFor(e, t) : this.frameFor(e, t);
      let frame = dz?.frame ?? base.frame;
      let flip = dz?.frame != null ? false : base.flip;
      let yoff = dz?.frame != null ? 0 : base.yoff;
      // бьющий оружием (известный: повтор или удар по статисту) стоит боком к жертве, пока замахивается
      const rt = this.replayT;
      const swing =
        mode === 'replay' && rt !== null
          ? this.replayBy.get(e.eid)?.find((k) => armed(rt - k.at))
          : mode === 'live'
            ? this.kills.find((lk) => lk.k.by === e.eid && armed(lk.t - SWING_HIT))?.k
            : undefined;
      if (swing) {
        frame = F.S;
        flip = e.x > swing.x;
        yoff = 0;
      }
      let jumpOff = yoff;
      if (mode === 'final' && highlight?.has(e.eid)) jumpOff = -Math.abs(Math.round(Math.sin(performance.now() / 140) * 5));
      // лучший в дубле — с короной над головой (момент триумфа на финальном кадре разоблачения)
      if (mode === 'final' && e.eid === this.crownEid) {
        crownShown = true;
        this.crown.setVisible(true).setFrame(this.icon('crown')).setPosition(x, sy + jumpOff - (sk ? sk.art.ay - 3 : CH_H) - 1).setDepth(sy + 0.5);
      }
      // замах своего персонажа (только на своём экране)
      let lx = 0;
      let ly = 0;
      if (mode === 'live' && e.eid === myEid && this.lunge) {
        const k = (performance.now() - this.lunge.start) / 160;
        if (k >= 1) this.lunge = null;
        else {
          lx = Math.round(this.lunge.dx * Math.sin(k * Math.PI));
          ly = Math.round(this.lunge.dy * Math.sin(k * Math.PI));
        }
      }
      const flashKey = mode === 'live' && !(e.act && t < e.actEnd) ? this.subliminalKey(e.eid) : null;
      const fig = dz?.fig ?? this.charKey(flashKey ?? this.lookKey, i);
      frame = this.dressSprite(v, fig, frame, sk);
      // над головой (оглушение, метка, «?»): у скина голова выше
      const top = sk ? sk.art.ay - 3 : CH_H;
      v.spr.setVisible(true).setFrame(frame).setFlipX(flip).setAngle(0).setPosition(x + lx, sy + jumpOff + ly).setDepth(sy);
      // цель замаха на миг вспыхивает белым
      if (mode === 'live' && this.swingFx.some((s) => s.eid === e.eid && s.t < 90)) v.spr.setTintFill(0xffffff);
      else v.spr.clearTint();
      v.shadow.setVisible(true).setPosition(x, sy).setDepth(sy - 0.5);
      // контур: цели в радиусе удара (только у себя) или подсветка живых в разоблачении
      let olVis = false;
      if (highlight?.has(e.eid)) {
        v.ol.setTint(highlight.get(e.eid)!).setAlpha(1);
        olVis = true;
      } else if (showTargets && mine && e.eid !== myEid && Math.hypot(e.x - mine.x, e.y - mine.y) <= this.cfg.attackRange) {
        v.ol.clearTint().setAlpha(pulse);
        olVis = true;
      } else if (mode === 'live' && phase === 'accuse' && me?.accused === e.eid) {
        v.ol.setTint(hexToInt(PLAYER_COLORS[0])).setAlpha(1);
        olVis = true;
      } else if (mode === 'live' && e.eid === myEid && (phase === 'countdown' || phase === 'play' || phase === 'accuse')) {
        // свой персонаж всегда в контуре своего цвета — видно только на своём экране
        v.ol.setTint(this.myColor).setAlpha(1);
        olVis = true;
      }
      v.ol.setVisible(olVis);
      if (olVis) v.ol.setFrame(frame).setFlipX(flip).setPosition(x, sy + jumpOff).setDepth(sy - 0.2);
      const dim = mode === 'replay' && highlight && !highlight.has(e.eid);
      v.spr.setAlpha(dim ? 0.45 : 1);
      v.shadow.setAlpha(dim ? 0.4 : 1);
      const stunned = e.act === 'stun' && t < e.actEnd;
      v.stun.setVisible(stunned);
      if (stunned) v.stun.setFrame(Math.floor(t / 120) % 3).setPosition(x, sy - top - 1).setDepth(sy + 0.3);
      const marked = e.markUntil > t;
      v.mark.setVisible(marked);
      if (marked) v.mark.setPosition(x, sy - top - 4 - (Math.floor(t / 150) % 2)).setDepth(sy + 0.4);
      const q = mode === 'live' && (phase === 'play' || phase === 'accuse') && me?.accused === e.eid;
      v.q.setVisible(q);
      if (q) v.q.setPosition(x + 5, sy - top - 2).setDepth(sy + 0.4);
    });
    if (!crownShown) this.crown.setVisible(false);
    // эффект на персонаже — там же, где скин: свой всегда, чужие — когда раскрыты
    w.entities.forEach((e, i) => {
      const v = this.views[i];
      if (v) this.auraFollow(`e${i}`, v.spr, this.fxAt(e.eid, myEid, open));
    });
    for (let i = w.entities.length; i < this.views.length; i++) this.auras.get(`e${i}`)?.img.setVisible(false);
    this.renderBoss(w, alpha, mode);
    for (let i = w.entities.length; i < this.views.length; i++) {
      const v = this.views[i];
      v.spr.setVisible(false);
      v.ol.setVisible(false);
      v.shadow.setVisible(false);
    }

    // свой маркер
    const showMine = mode === 'live' && mine && mine.alive && (phase === 'countdown' || phase === 'play' || phase === 'accuse');
    if (showMine && mine) {
      const x = Math.round(mine.px + (mine.x - mine.px) * alpha);
      const y = Math.round(mine.py + (mine.y - mine.py) * alpha) + AY;
      const { yoff } = this.frameFor(mine, t);
      const bounce = Math.floor(performance.now() / 180) % 2;
      // во время дубля скина на своём нет — стрелка над обычным человечком
      this.arrow.setVisible(true).setPosition(x, y + yoff - CH_H - 3 - bounce);
      this.ring.setVisible(true).setPosition(x, y).setDepth(y - 0.6);
      // начало дубля: два расходящихся круга вокруг себя — глаз сразу находит своего
      if (phase === 'countdown' && this.findMeAt < 0) this.findMeAt = performance.now();
      const fk = (performance.now() - this.findMeAt) / 700;
      this.findMe.clear();
      if (this.findMeAt > 0 && fk < 2.4) {
        for (const k of [fk % 1.2, (fk + 0.6) % 1.2]) {
          if (fk < 0.6 && k > fk) continue;
          this.findMe.lineStyle(2, this.myColor, Math.max(0, 1 - k / 1.2));
          this.findMe.strokeCircle(x, y - 8, 6 + k * 26);
        }
      }
      if (phase === 'countdown') {
        const blinkOn = Math.floor(performance.now() / 160) % 2 === 0;
        const idx = w.entities.indexOf(mine);
        this.views[idx]?.spr.setAlpha(blinkOn ? 1 : 0.25);
      }
    } else {
      this.arrow.setVisible(false);
      this.ring.setVisible(false);
      this.findMe.clear();
      if (phase !== 'countdown' && phase !== 'play') this.findMeAt = -1e9;
    }

    // звёзды
    const seen = new Set<number>();
    for (const s of w.stars.values()) {
      seen.add(s.id);
      let spr = this.starSprites.get(s.id);
      if (!spr) {
        spr = this.add.image(s.x, AY + s.y, this.starKey(), 0).setOrigin(0.5, 0.8);
        this.starSprites.set(s.id, spr);
      }
      const pack = themePack(this.sim.theme);
      // цветок на земле (starStill) не подпрыгивает и мерцает медленнее; сдвиг по id — мерцают вразнобой
      const bob = pack.starStill ? 0 : Math.floor((performance.now() + s.id * 300) / 300) % 2;
      const fr = Math.floor((performance.now() + (pack.starStill ? s.id * 170 : 0)) / (pack.starStill ?? 140)) % 4;
      // ночью цветы светятся: поверх вуали ночи, их видно издалека
      const glow = pack.night ? 942 : AY + s.y - 1;
      spr.setPosition(s.x, AY + s.y - bob).setFrame(fr).setDepth(glow).setVisible(true);
    }
    for (const [id, spr] of this.starSprites) {
      if (!seen.has(id)) {
        spr.destroy();
        this.starSprites.delete(id);
      }
    }

    // свои шаги
    if (mode === 'live' && mine?.moving && performance.now() > this.stepSoundAt) {
      this.audio.play('step');
      this.stepSoundAt = performance.now() + 330;
    }
  }

  /**
   * «Купальская ночь»: повтор как найденная плёнка. Из журнала — смерти (и чьи — Лешего), из них — время
   * повтора: перед каждой смертью замедление, в момент удара — стоп-кадр, между ними — быстрее; общая длина
   * та же, что у обычного повтора (её задаёт ядро).
   */
  private buildReplayWarp(s: RoundSummary): void {
    const cfg = this.cfg;
    const from = s.replayFrom;
    const to = s.replayTo;
    const dur = (to - from) / cfg.revealSpeed;
    this.replayWarp = [];
    this.replayLeshy.clear();
    this.replayDeaths = [];
    this.replayDeathIdx = 0;
    this.replaySkulls = [];
    this.slotLinger = null;
    if (hasSlots(this.sim.theme)) return this.buildSlotWarp(s, from, to, dur);
    if (!hasSanity(this.sim.theme)) return;
    // смерти без нападавшего (Леший, туман) — из журнала; от рук игроков — тоже замедляем
    const night = new Map(nightDeaths(cfg, this.sim.world.log, s.kills).map((d) => [d.at * 100000 + d.target, d]));
    for (const ev of this.sim.world.log) {
      if (ev.t !== 'hit' || ev.result !== 'player') continue;
      const d = night.get(ev.at * 100000 + ev.target);
      if (d?.leshy !== undefined) this.replayLeshy.set(d.leshy, { x: ev.x, y: ev.y, at: ev.at });
      if (ev.at >= from && ev.at <= to) this.replayDeaths.push({ at: ev.at, leshy: d?.leshy !== undefined });
    }
    // у каждой смерти — повтор в живую скорость (обычный повтор вдвое с лишним быстрее); близкие — одним куском
    const slows: { a: number; b: number; hold: number }[] = [];
    for (const d of this.replayDeaths) {
      const a = Math.max(from, d.at - 800);
      const b = Math.min(to, d.at + 300);
      const last = slows[slows.length - 1];
      if (last && a <= last.b + 600) last.b = Math.max(last.b, b);
      else slows.push({ a, b, hold: Math.min(to, d.at + 100) });
    }
    const SLOW = 1; // мировых мс на мс экрана
    const len = () => slows.reduce((n, x) => n + (x.b - x.a), 0);
    // не влезает — замедляем только последние смерти
    while (slows.length && len() / SLOW > dur * 0.6) slows.shift();
    if (!slows.length) return;
    const slowLen = len();
    let holdMs = Math.min(500, (dur * 0.75 - slowLen / SLOW) / slows.length);
    if (holdMs < 250) holdMs = 0;
    const wallSlow = slowLen / SLOW + holdMs * slows.length;
    const v = (to - from - slowLen) / (dur - wallSlow);
    const k: [number, number][] = [[0, from]];
    let wall = 0;
    let world = from;
    const go = (w2: number, speed: number) => {
      wall += (w2 - world) / speed;
      world = w2;
      k.push([wall, world]);
    };
    for (const x of slows) {
      if (x.a > world) go(x.a, v);
      go(x.hold, SLOW);
      if (holdMs) {
        wall += holdMs;
        k.push([wall, world]);
      }
      go(x.b, SLOW);
    }
    if (to > world) go(to, v);
    this.replayWarp = k;
  }

  /**
   * «Казино»: кого вырезали черепа — повтор у третьего черепа замедляется втрое, череп встаёт в стоп-кадре
   * с красной вспышкой, потом в живую скорость до «вырезан»; остальное быстрее, общая длина та же.
   */
  private buildSlotWarp(s: RoundSummary, from: number, to: number, dur: number): void {
    const cfg = this.cfg;
    const SLOW = 0.3; // мировых мс на мс экрана
    const HOLD = 700;
    const segs: { a: number; land: number; b: number }[] = [];
    for (const ev of this.sim.world.log) {
      if (ev.t !== 'hit' || ev.result !== 'player' || ev.at < from || ev.at > to) continue;
      const r = skullSpin(s.slots, ev.target, ev.at, cfg);
      if (!r) continue;
      this.replayDeaths.push({ at: ev.at, leshy: false });
      const win = slotWindow(r.at + cfg.slotWarnMs, r.n ?? 0);
      // три черепа — первые два одинаковые, третий тормозит с интригой
      const brake = win.auto + slotStops(true)[2];
      const land = win.auto + reelLandMs(slotStops(true)[2]);
      if (this.replaySkulls.some((x) => x.land === land)) continue; // двое на одной «Крутке» — один стоп-кадр
      this.replaySkulls.push({ land, done: false });
      const a = Math.max(from, brake - 300);
      const b = Math.min(to, ev.at + 300);
      if (land < a || b < land) continue;
      const last = segs[segs.length - 1];
      if (last && a < last.b) continue;
      segs.push({ a, land, b });
    }
    const wallOf = (x: (typeof segs)[number]) => (x.land - x.a) / SLOW + HOLD + (x.b - x.land);
    const wallSlow = () => segs.reduce((n, x) => n + wallOf(x), 0);
    // не влезает — замедляем только последние
    while (segs.length && wallSlow() > dur * 0.6) segs.shift();
    if (!segs.length) return;
    const slowWorld = segs.reduce((n, x) => n + (x.b - x.a), 0);
    const v = (to - from - slowWorld) / (dur - wallSlow());
    if (!(v > 0)) return;
    const k: [number, number][] = [[0, from]];
    let wall = 0;
    let world = from;
    const go = (w2: number, speed: number) => {
      wall += (w2 - world) / speed;
      world = w2;
      k.push([wall, world]);
    };
    for (const x of segs) {
      if (x.a > world) go(x.a, v);
      go(x.land, SLOW);
      wall += HOLD;
      k.push([wall, world]);
      go(x.b, 1);
    }
    if (to > world) go(to, v);
    this.replayWarp = k;
  }

  /** Мировое время повтора через wall мс от его начала (replayWarp); попутно — идёт ли стоп-кадр. */
  private replayAt(wall: number): number {
    const k = this.replayWarp;
    this.replayHold = false;
    for (let i = 1; i < k.length; i++) {
      const [w0, t0] = k[i - 1];
      const [w1, t1] = k[i];
      if (wall <= w1) {
        if (t1 === t0) this.replayHold = true;
        return w1 > w0 ? t0 + ((t1 - t0) * (wall - w0)) / (w1 - w0) : t1;
      }
    }
    return k[k.length - 1][1];
  }

  /** Найденная плёнка: зерно, царапины, тёмные края, мигающая точка записи; в стоп-кадре смерти края темнее. */
  private renderFilm(): void {
    const g = this.torchG;
    const now = performance.now();
    for (let i = 0; i < 80; i++) {
      const x = Math.floor(Math.random() * 180);
      const y = AY + Math.floor(Math.random() * 260);
      g.fillStyle(hexToInt(i % 3 ? PAL.ink : PAL.steel), 0.4).fillRect(x, y, 1, 1);
    }
    // царапина держится несколько кадров и чуть ползёт
    const slot = Math.floor(now / 350);
    if ((slot * 7919) % 5 < 2) {
      const x = ((slot * 2654435761) >>> 0) % 176 + 2 + (Math.floor(now / 90) % 2);
      g.fillStyle(hexToInt(PAL.sand), 0.25).fillRect(x, AY, 1, 260);
    }
    const edge = this.replayHold ? 0.6 : 0.35;
    g.fillStyle(hexToInt(PAL.ink), edge);
    g.fillRect(0, AY, 180, 10).fillRect(0, AY + 250, 180, 10).fillRect(0, AY + 10, 8, 240).fillRect(172, AY + 10, 8, 240);
    if (this.replayHold) {
      g.fillStyle(hexToInt(PAL.ink), 0.3);
      g.fillRect(0, AY + 10, 180, 18).fillRect(0, AY + 232, 180, 18).fillRect(8, AY + 28, 16, 204).fillRect(156, AY + 28, 16, 204);
    }
    if (Math.floor(now / 600) % 2 === 0) g.fillStyle(hexToInt(PAL.red)).fillRect(168, AY + 14, 3, 3);
  }

  private renderReveal(alpha: number): void {
    const s = this.sim.summary;
    if (!s) return;
    const cfg = this.cfg;
    const e = this.sim.now - this.revealStartNow + this.acc;
    const drum = cfg.revealDrumSec * 1000;
    const replayDur = ((s.replayTo - s.replayFrom) / cfg.revealSpeed);
    const colors = new Map<number, number>();
    for (const r of s.reveal) colors.set(r.eid, hexToInt(PLAYER_COLORS[this.sim.info(r.pid)!.color]));
    if (e < drum || !this.replay) {
      this.renderWorld(this.sim.world, 1, 'final');
      if (Math.floor(e / 60) % 2 === 0) this.cameras.main.setScroll(Math.random() < 0.5 ? -1 : 1, 0);
      else this.cameras.main.setScroll(0, 0);
      return;
    }
    this.cameras.main.setScroll(0, 0);
    this.replayOn = false;
    if (e < drum + replayDur) {
      const warp = this.replayWarp.length > 2;
      const target = warp ? this.replayAt(e - drum) : s.replayFrom + (e - drum) * cfg.revealSpeed;
      this.replayOn = true;
      // плёнка: кадр изредка дёргается на пиксель
      if (warp && this.nightFell && Math.random() < 0.05) this.cameras.main.setScroll(0, Math.random() < 0.5 ? -1 : 1);
      while (this.replay.time < target && this.replay.time < this.sim.world.time) {
        this.replay.step();
        for (const r of s.reveal) {
          const en = this.replay.get(r.eid);
          if (!en || !en.alive) continue;
          let tr = this.trails.get(r.eid);
          if (!tr) this.trails.set(r.eid, (tr = []));
          const last = tr[tr.length - 1];
          if (!last || Math.hypot(last.x - en.x, last.y - en.y) >= 2) tr.push({ x: Math.round(en.x), y: Math.round(en.y) });
        }
      }
      if (warp) {
        // «Казино»: третий череп встал — звук автомата и толчок
        for (const sk of this.replaySkulls) {
          if (sk.done || this.replay.time < sk.land) continue;
          sk.done = true;
          this.audio.play('slotSkull');
          haptic('heavy');
        }
        // смерть в повторе — снова слышно: Леший забрал / вырезан
        const d = this.replayDeaths[this.replayDeathIdx];
        if (d && this.replay.time >= d.at) {
          this.replayDeathIdx++;
          this.audio.play(d.leshy ? 'leshyTake' : 'cut');
          this.cameras.main.shake(d.leshy ? 450 : 250, d.leshy ? 0.014 : 0.008);
          haptic('heavy');
        }
        const rt = Math.min(this.replay.time, Math.max(this.replay.time - TICK_MS, target));
        const a = (rt - (this.replay.time - TICK_MS)) / TICK_MS;
        this.replayT = rt;
        this.renderWorld(this.replay, a, 'replay', colors);
        return;
      }
      this.replayT = this.replay.time - TICK_MS + alpha * TICK_MS;
      this.renderWorld(this.replay, alpha, 'replay', colors);
      return;
    }
    const alive = new Map<number, number>();
    for (const r of s.reveal) if (r.alive) alive.set(r.eid, colors.get(r.eid)!);
    this.crownEid = this.roundStar(s);
    this.renderWorld(this.sim.world, 1, 'final', alive);
    if (!this.finalSoundsPlayed) {
      this.finalSoundsPlayed = true;
      s.accusations.forEach((a, i) => this.time.delayedCall(250 + i * 350, () => this.audio.play(a.correct ? 'accuseRight' : 'accuseWrong')));
      // без звука разоблачение тоже чувствуется рукой: короткий толчок на каждого живого
      // каждый живой — удар (всё выше) и толчок вибрации: разоблачение слышно и чувствуется рукой
      [...alive.keys()].forEach((_, i) =>
        this.time.delayedCall(i * 180, () => {
          this.audio.play('unmask', i + 1);
          haptic('heavy');
        }),
      );
      this.ovDyn.final?.setVisible(true);
    }
  }

  /**
   * Кострище «Купальской ночи» гаснет постепенно (кадры по 4 на силу огня, kupala.ts › hearth): во всю силу,
   * слабее, еле теплится, угли и дым. Последнюю минуту перед прогоранием пламя мигает между силами.
   */
  private fireBase(): number {
    const ph = this.sim.phase;
    if (!hasSanity(this.sim.theme) || (ph !== 'play' && ph !== 'countdown' && !this.dreadAfter())) return 0;
    const out = this.cfg.sanityFireOutSec;
    // после дубля — каким был под конец, в повторе — каким был в ту секунду
    const s = this.sim.summary;
    const sec = this.dreadAfter() ? this.endPlaySec - (ph === 'reveal' && this.replayOn && this.replayT !== null && s ? (s.replayTo - this.replayT) / 1000 : 0) : this.playSec();
    let lvl = sec < out * 0.36 ? 3 : sec < out * 0.68 ? 2 : sec < out ? 1 : 0;
    // на стыке сил огонь то вспыхивает, то никнет
    const edge = [out * 0.36, out * 0.68, out].find((e) => sec > e - 3 && sec < e);
    if (edge !== undefined && Math.floor(performance.now() / 230) % 3 === 0) lvl--;
    return (3 - Math.max(0, lvl)) * 4;
  }

  private renderProps(): void {
    const t = performance.now();
    for (const p of this.props) {
      if (p.kind === 'fountain') p.spr.setFrame(this.fireBase() + (Math.floor(t / 180) % 4));
      if (p.kind === 'lamp') p.spr.setFrame(Math.floor(t / 900) % 2);
    }
  }

  /**
   * «Казино» на поле: у ускоренного молнией — искры у ног, у замедленного — гиря на цепи (видно всем, бывает и
   * у статистов); камера — свой подсвеченный живой соперник: рамка и «АКТЁР» над ним (только у себя).
   */
  private renderSlotFx(w: World, alpha: number): void {
    const g = this.slotFxG;
    g.clear();
    this.peekT.setVisible(false);
    this.renderSlotTables(w);
    if (!hasSlots(this.sim.theme)) return;
    const now = performance.now();
    const pos = (e: Entity) => [Math.round(e.px + (e.x - e.px) * alpha), AY + Math.round(e.py + (e.y - e.py) * alpha)] as const;
    for (const e of w.entities) {
      if (!e.alive) continue;
      const m = w.speedMul(e);
      if (m === 1) continue;
      const [x, y] = pos(e);
      if (m > 1) {
        // искры мигают вразнобой: у каждого свой такт
        const f = Math.floor(now / 90 + e.eid) % 3;
        g.fillStyle(hexToInt(PAL.yellow)).fillRect(x - 5, y - 4 - f, 1, 2).fillRect(x + 5, y - 7 + f, 1, 2);
        g.fillStyle(hexToInt(PAL.white)).fillRect(x - 4 + f, y - 1, 1, 1);
      } else {
        g.fillStyle(hexToInt(PAL.slate)).fillRect(x + 1, y - 1, 3, 1);
        g.fillStyle(hexToInt(PAL.ink)).fillRect(x + 3, y - 3, 5, 4);
        g.fillStyle(hexToInt(PAL.steel)).fillRect(x + 4, y - 2, 3, 2);
        g.fillStyle(hexToInt(PAL.mist)).fillRect(x + 4, y - 2, 1, 1);
      }
    }
    const pk = w === this.sim.world && this.sim.phase === 'play' ? this.me()?.peek : null;
    const e = pk && w.time < pk.until ? w.get(pk.eid) : undefined;
    if (!e?.alive) return;
    const [x, y] = pos(e);
    if (Math.floor(now / 160) % 4 === 3) return; // мигает
    const c = hexToInt(PAL.yellow);
    const x0 = x - 8;
    const y0 = y - 20;
    const x1 = x + 7;
    const y1 = y + 2;
    g.fillStyle(c);
    for (const [cx, cy, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]] as const) {
      g.fillRect(dx > 0 ? cx : cx - 3, cy, 4, 1);
      g.fillRect(cx, dy > 0 ? cy : cy - 3, 1, 4);
    }
    this.peekT.setVisible(true).setPosition(x, y0 - 1);
  }

  /**
   * «Казино» в повторе: над каждым актёром — табло из трёх символов, его вращения на той «Крутке» (барабаны
   * идут, как у автомата, с рывком в своё время). Рамка — цвет игрока; 777 и звезда — золотом, череп — красным.
   * В стоп-кадре третьего черепа поле вспыхивает красным.
   */
  private renderSlotTables(w: World): void {
    const g = this.slotFxG;
    let used = 0;
    const done = () => {
      for (let i = used; i < this.miniSyms.length; i++) this.miniSyms[i].setVisible(false);
    };
    const s = this.sim.summary;
    if (!hasSlots(this.sim.theme) || this.sim.phase !== 'reveal' || !this.replayOn || w !== this.replay || !s?.slots?.length) return done();
    const now = performance.now();
    if (this.replayHold) g.fillStyle(hexToInt(PAL.red), Math.floor(now / 120) % 2 ? 0.22 : 0.32).fillRect(0, AY, 180, 260);
    const c = w.crowd;
    if (c?.slot) this.slotLinger = { warnAt: c.warnAt, showAt: c.showAt, resumeAt: c.resumeAt };
    const L = this.slotLinger;
    if (!L || w.time < L.showAt || w.time >= L.resumeAt + 1500) return done();
    if (!this.textures.exists('slotsyms')) this.textures.addSpriteSheet('slotsyms', makeSlotSymbols() as unknown as HTMLImageElement, { frameWidth: SYM_W, frameHeight: SYM_W });
    const BW = SYM_W * 3 + 2 * 1 + 4;
    const BH = SYM_W + 4;
    const placed: { x: number; y: number }[] = [];
    for (const r of s.reveal) {
      const spins = s.slots.filter((x) => x.eid === r.eid && x.at === L.warnAt).sort((p, q) => (p.n ?? 0) - (q.n ?? 0));
      const e = w.get(r.eid);
      if (!spins.length || !e) continue;
      const last = spins[spins.length - 1];
      // вырезанный черепами — табло ещё секунду над местом, где он стоял
      if (!e.alive && (last.outcome !== 'skull' || w.time > slotWindow(L.showAt, last.n ?? 0).to + 1200)) continue;
      const st = slotSpinAt(L.showAt, spins, w.time);
      const ex = Math.round(e.x);
      const ey = AY + Math.round(e.y);
      const x = Math.max(1, Math.min(179 - BW, ex - Math.floor(BW / 2)));
      let y = ey - 22 - BH;
      // табло соседей не налезают друг на друга: следующее — выше
      while (placed.some((p) => Math.abs(p.x - x) < BW + 1 && Math.abs(p.y - y) < BH + 1)) y -= BH + 1;
      if (y < AY + 1) y = ey + 4;
      placed.push({ x, y });
      const col = hexToInt(PLAYER_COLORS[this.sim.info(r.pid)!.color]);
      const out = st.done ? st.spin.outcome : null;
      const blink = Math.floor(now / 140) % 2 === 0;
      const frame = out === 'skull' && blink ? hexToInt(PAL.red) : (out === 'seven' || out === 'star') && blink ? hexToInt(PAL.yellow) : col;
      g.fillStyle(frame).fillRect(x, y, BW, BH).fillRect(ex - 1, y + BH, 3, 1).fillRect(ex, y + BH + 1, 1, 1);
      g.fillStyle(hexToInt(PAL.ink)).fillRect(x + 1, y + 1, BW - 2, BH - 2);
      for (let i = 0; i < 3; i++) {
        const cx = x + 2 + i * (SYM_W + 1);
        g.fillStyle(hexToInt(PAL.white)).fillRect(cx, y + 2, SYM_W, SYM_W);
        const landed = st.pe >= st.reels[i].landedAt;
        const idx = landed ? SLOT_SYMBOLS.indexOf(st.spin.reels[i]) : stripSymbol(i, st.pe < 0 ? 0 : Math.floor(st.reels[i].p / 40));
        let img = this.miniSyms[used];
        if (!img) this.miniSyms.push((img = this.add.image(0, 0, 'slotsyms', 0).setOrigin(0).setDepth(959)));
        used++;
        img.setFrame(idx).setPosition(cx, y + 2).setVisible(true).setAlpha(st.pe < 0 ? 0.35 : 1);
      }
    }
    done();
  }

  private renderHedge(w: World): void {
    const z = w.zoneRect();
    const full = this.sim.arena.walk;
    if (!z || this.sim.phase === 'results' || this.sim.phase === 'match_end') {
      for (const h of this.hedges) h.setVisible(false);
      return;
    }
    const x0 = Math.round(z.x) - 4;
    const y0 = Math.round(z.y) - 6;
    const x1 = Math.round(z.x + z.w) + 4;
    const y1 = Math.round(z.y + z.h) + 2;
    const W = this.sim.arena.width;
    const H = this.sim.arena.height;
    const rects = [
      [0, 0, W, Math.max(0, y0)],
      [0, y1, W, Math.max(0, H - y1)],
      [0, y0, Math.max(0, x0), y1 - y0],
      [x1, y0, Math.max(0, W - x1), y1 - y0],
    ];
    const grow = z.w < full.w - 1;
    rects.forEach(([x, y, rw, rh], i) => {
      const h = this.hedges[i];
      const vis = grow && rw > 0 && rh > 0;
      h.setVisible(vis);
      if (vis) {
        h.setPosition(x, AY + y).setSize(rw, rh);
        h.setTilePosition(x, y);
        // верхняя полоса — по глубине, как предмет с основанием на своей нижней кромке: кто стоит
        // у неё внутри зоны, виден перед стеной целиком, а не «за стеной» с отрезанной головой
        h.setDepth(i === 0 ? AY + y0 : 900);
      }
    });
  }

  private renderPigeons(delta: number): void {
    const w = this.phaseWorld();
    for (const p of this.pigeons) {
      p.t += delta;
      if (p.state === 'idle') {
        const near = w.entities.some((e) => e.alive && Math.hypot(e.x - p.x, e.y - p.y) < 12);
        if (near) {
          p.state = 'fly';
          p.t = 0;
          if (this.sim.phase === 'play') this.audio.play('pigeon');
        }
        p.spr.setFrame(Math.floor(p.t / 400) % 3 === 0 ? 1 : 0);
      } else if (p.state === 'fly') {
        p.x += delta * 0.05;
        p.y -= delta * 0.06;
        p.spr.setFrame(2 + (Math.floor(p.t / 90) % 4));
        if (p.y < -30) {
          p.state = 'gone';
          p.t = 0;
        }
      } else if (p.t > 9000 && !w.entities.some((e) => e.alive && Math.hypot(e.x - p.hx, e.y - p.hy) < 20)) {
        p.state = 'idle';
        p.x = p.hx;
        p.y = p.hy;
        p.t = 0;
      }
      p.spr.setVisible(p.state !== 'gone').setPosition(Math.round(p.x), Math.round(AY + p.y)).setDepth(AY + p.y);
    }
  }

  private phaseWorld(): World {
    return this.sim.phase === 'reveal' && this.replay ? this.replay : this.sim.world;
  }

  private renderFx(delta: number): void {
    const g = this.fxG;
    g.clear();
    this.crowdG.clear();
    // следы маршрутов в разоблачении
    if (this.sim.phase === 'reveal' && this.sim.summary) {
      for (const r of this.sim.summary.reveal) {
        const tr = this.trails.get(r.eid);
        if (!tr) continue;
        g.fillStyle(hexToInt(PLAYER_COLORS[this.sim.info(r.pid)!.color]), 0.8);
        tr.forEach((pt, i) => {
          if (i % 2 === 0) g.fillRect(pt.x, AY + pt.y, 1, 1);
        });
      }
    }
    // искры замаха у цели
    this.swingFx = this.swingFx.filter((s) => {
      s.t += delta;
      const fr = Math.floor(s.t / 60);
      if (fr > 2) return false;
      const r = 3 + fr * 2;
      g.fillStyle(hexToInt(fr === 0 ? PAL.white : PAL.sand), 1);
      for (const [ax, ay] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.fillRect(Math.round(s.x + ax * r), Math.round(AY + s.y - 8 + ay * r), 1, 1);
      return true;
    });
    // оружие: замах над целью, брызги; пятна — на полу под всеми
    const gg = this.goreG;
    gg.clear();
    for (const lk of this.kills) {
      lk.t += delta;
      if (!lk.hit && lk.t >= SWING_HIT) {
        lk.hit = true;
        this.weaponImpact(lk);
      }
    }
    const floor = this.pxOf(gg);
    const air = this.pxOf(g);
    // на повторе разоблачения — удары повтора по его времени, живые тела и пятна спрятаны
    const rt = this.replayT;
    const gore = this.sim.phase === 'play' || this.sim.phase === 'accuse' || this.sim.phase === 'reveal';
    for (const b of this.bodies) b.setVisible(gore && rt === null);
    const arms = this.lookArms();
    const at = (w: World, eid: number | undefined) => {
      const e = eid !== undefined ? w.get(eid) : undefined;
      return e ? { x: Math.round(e.x), y: Math.round(e.y) } : null;
    };
    if (rt !== null && this.replay) {
      for (const k of this.replayKills.values()) {
        const dt = rt - k.at;
        const h = at(this.replay, k.by);
        if (h && dt <= 0) aim(k, h.x);
        drawFloor(floor, k, dt);
        drawAir(air, k, dt, h, arms);
      }
    } else if (gore) {
      for (const lk of this.kills) {
        drawFloor(floor, lk.k, lk.t - SWING_HIT);
        drawAir(air, lk.k, lk.t - SWING_HIT, at(this.sim.world, lk.k.by), arms);
      }
    }
    // прожекторы режиссёра: свет на площадке гаснет, сверху падает луч, на полу — светлое пятно
    const wt0 = this.sim.world.time;
    this.spots = this.sim.phase === 'play' ? this.spots.filter((p) => wt0 < p.until) : [];
    this.renderSpots(wt0);
    // вспышки звёзд
    this.flashes = this.flashes.filter((f) => {
      f.t += delta;
      const fr = Math.floor(f.t / 70);
      if (fr > 3) return false;
      const r = 2 + fr * 2;
      g.fillStyle(hexToInt(fr < 2 ? PAL.white : PAL.yellow), 1);
      for (let a = 0; a < 8; a++) {
        const ang = (a / 8) * Math.PI * 2;
        g.fillRect(Math.round(f.x + Math.cos(ang) * r), Math.round(AY + f.y - 4 + Math.sin(ang) * r), 1, 1);
      }
      return true;
    });
    // конфетти
    for (const c of this.confetti) {
      c.vy += 0.02 * delta;
      c.x += (c.vx * delta) / 16;
      c.y += (c.vy * delta) / 16;
      if (c.y > 330) {
        c.y = -4;
        c.vy = 0.2 + Math.random();
      }
      g.fillStyle(c.c, 1).fillRect(Math.round(c.x), Math.round(c.y), 1 + (Math.round(c.x) % 2), 1);
    }
    // «Море волнуется»
    const cr = this.sim.world.crowd;
    const wt = this.sim.world.time;
    const playing = this.sim.phase === 'play';
    // «Крутка» — не серый стоп-кадр: поверх поля яркий автомат
    const frozen = playing && this.sim.world.isFrozen() && !cr?.slot;
    if (frozen !== this.wasFrozen) {
      this.wasFrozen = frozen;
      // стоп-кадр Лешего (он один такой длины): мир не серый, а тёмный и выцветший — его глаза горят в нём
      const leshyFreeze = frozen && hasSanity(this.sim.theme) && !!cr && cr.resumeAt - cr.showAt >= this.cfg.leshyPauseMs - TICK_MS;
      if (this.grayFx) {
        if (leshyFreeze) {
          this.grayFx.grayscale(0.55);
          this.grayFx.brightness(0.72, true);
        } else if (frozen) this.grayFx.grayscale(1);
        else this.grayFx.reset();
      } else this.freezeVeil.setVisible(frozen);
    }
    // «Купальская ночь»: итоги и конец матча — чёрно-белые, как старая фотография с той ночи,
    // но только если ночь успела наступить: перебили друг друга ещё в сумерках — экран обычный
    if (playing && this.nightRound !== this.sim.round) {
      this.nightRound = this.sim.round;
      this.nightFell = false;
    }
    if (playing && hasSanity(this.sim.theme)) {
      this.endPlaySec = this.playSec();
      if (nightLevel(this.cfg, this.endPlaySec) >= 1) this.nightFell = true;
    }
    // повтор той ночи — выцветшая плёнка (цвета игроков ещё различимы), итоги — уже чёрно-белые
    const ph = this.sim.phase;
    const bw = hasSanity(this.sim.theme) && this.nightFell && !this.fernOn ? (ph === 'results' || ph === 'match_end' ? 1 : ph === 'reveal' ? 0.6 : 0) : 0;
    if (bw !== this.wasBw) {
      this.wasBw = bw;
      if (this.grayFx) {
        if (bw) this.grayFx.grayscale(bw);
        else this.grayFx.reset();
      }
    }
    const showCrowd = playing && cr && !cr.slot && wt >= cr.showAt && wt <= cr.windowEnd;
    this.crowdIcon.setVisible(!!showCrowd);
    this.crowdText.setVisible(!!showCrowd);
    if (showCrowd && cr) {
      // «Толпа решает»: в стоп-кадре жест не показывается — только «?»
      const [tex, fr] = cr.vote && frozen ? ['icons', this.icon('question')] : this.crowdIconOf(cr.kind);
      if (this.crowdIcon.texture.key !== tex || this.crowdIcon.frame.name !== String(fr)) this.crowdIcon.setTexture(tex, fr);
      const answered = this.me()?.crowdAnswered === cr.warnAt;
      if (frozen) {
        this.crowdText.setText(cr.vote ? (cr.ghost ? this.t.game.crowdGhost : this.t.game.crowdVote) : this.crowdLabel(cr.kind)).setFont('px-yellow');
        // полоска оставшегося времени стоп-кадра
        const k = Math.max(0, (cr.resumeAt - wt - this.acc) / (cr.resumeAt - cr.showAt));
        const bw = 64;
        const bx = 90 - bw / 2;
        const by = AY + 80;
        this.crowdG.fillStyle(hexToInt(PAL.ink)).fillRect(bx - 1, by - 1, bw + 2, 5);
        this.crowdG.fillStyle(hexToInt(PAL.night)).fillRect(bx, by, bw, 3);
        this.crowdG.fillStyle(hexToInt(k < 0.34 ? PAL.red : PAL.amber)).fillRect(bx, by, Math.round(bw * k), 3);
      } else {
        // призраку нечего нажимать: вместо «Опаздываешь» — подсказка, за кем следить
        if (!this.me()?.alive) this.crowdText.setText(this.t.game.watchLate).setFont('px-mist');
        else if (cr.vote && answered) {
          const ok = this.crowdChoice === cr.kind;
          this.crowdText.setText(ok ? this.t.game.voteMajority : this.t.game.voteMinority).setFont(ok ? 'px-green' : 'px-red');
        } else if (answered) {
          // честно, как судит сервер: «Как все!» — только вовремя и тот жест; опоздал — луч всё равно будет
          const press = this.crowdPress?.warnAt === cr.warnAt ? this.crowdPress : null;
          const wrong = !!press && this.crowdChoice !== cr.kind;
          const ok = !wrong && !press?.late;
          this.crowdText.setText(wrong ? this.t.game.wrongMove : ok ? this.t.game.withCrowd : this.t.game.lateSpot).setFont(ok ? 'px-green' : 'px-red');
        } else this.crowdText.setText(this.t.game.late).setFont('px-red');
      }
      this.crowdText.x = Math.round(90 - this.crowdText.width / 2);
      this.crowdText.setOrigin(0, 0);
      const pw = this.crowdText.width + 8;
      this.crowdG.fillStyle(hexToInt(PAL.ink), 0.62).fillRect(Math.round(90 - pw / 2), this.crowdText.y - 2, pw, 13);
    }
  }

  /** Подсказка сверху поля: шаг пробного дубля или «впервые видишь». */
  private renderCoach(): void {
    const g = this.coachG;
    g.clear();
    this.renderFocus();
    let lines: readonly string[] = ['', ''];
    if (this.huntTipAt && performance.now() > this.huntTipAt && this.sim.phase === 'play' && !this.sim.world.isFrozen() && !this.coachTip) {
      this.huntTipAt = 0;
      this.tip('hunt');
    }
    // «Крутка» на экране — подсказка ждёт и не налезает на автомат; после неё — ещё пара секунд
    const sc = this.sim.world.crowd;
    const slotOn = !this.tut && !!this.coachTip && !!sc?.slot && this.sim.world.time < sc.resumeAt;
    if (slotOn) this.coachTip!.until = Math.max(this.coachTip!.until, performance.now() + 2500);
    if (this.tut) lines = this.tut.lines;
    else if (slotOn) lines = ['', ''];
    else if (this.coachTip && performance.now() < this.coachTip.until && this.sim.phase === 'play') lines = this.coachTip.lines;
    else this.coachTip = null;
    // «Тапни — дальше» внизу поля, мигает
    const nx = !!this.tut?.waitTap;
    this.coachNext.setVisible(nx && Math.floor(performance.now() / 450) % 3 !== 2);
    if (nx) {
      if (this.coachNext.text !== this.t.tutorial.tapNext) this.coachNext.setText(this.t.tutorial.tapNext);
      this.coachNext.x = Math.round(90 - this.coachNext.width / 2);
      const w = this.coachNext.width + 8;
      g.fillStyle(hexToInt(PAL.ink), 0.75).fillRect(Math.round(90 - w / 2), PANEL_Y - 16, w, 13);
    }
    const on = !!(lines[0] || lines[1]);
    this.coachL1.setVisible(on);
    this.coachL2.setVisible(on);
    if (!on) return;
    if (this.coachL1.text !== lines[0]) this.coachL1.setText(lines[0]);
    if (this.coachL2.text !== lines[1]) this.coachL2.setText(lines[1]);
    this.coachL1.x = Math.round(90 - this.coachL1.width / 2);
    this.coachL2.x = Math.round(90 - this.coachL2.width / 2);
    const h = lines[1] ? 24 : 14;
    // на обвинении сверху свой заголовок игры — подсказка ниже него
    const by = this.sim.phase === 'accuse' ? AY + 32 : AY + 2;
    this.coachL1.y = by + 3;
    this.coachL2.y = by + 13;
    g.fillStyle(hexToInt(PAL.ink), 0.88).fillRect(0, by, 180, h);
    g.fillStyle(hexToInt(PAL.yellow)).fillRect(0, by + h, 180, 1);
    // стрелка над целью шага (звезда, «актёр»)
    const a = this.tut?.arrow;
    if (a) {
      const bob = Math.round(Math.sin(performance.now() / 140) * 2);
      const x = Math.round(a.x);
      const y = Math.round(AY + a.y - 24 + bob);
      g.fillStyle(hexToInt(PAL.ink));
      g.fillRect(x - 3, y - 1, 7, 4).fillRect(x - 2, y + 3, 5, 2).fillRect(x - 1, y + 5, 3, 2);
      g.fillStyle(hexToInt(PAL.yellow));
      g.fillRect(x - 2, y, 5, 3).fillRect(x - 1, y + 3, 3, 2).fillRect(x, y + 5, 1, 1);
      // за кадром — «круги от касания» по человечку: сюда тапать метку
      if (this.me() && !this.me()!.alive) {
        const k = (performance.now() % 900) / 900;
        const r = 3 + k * 10;
        const cy = AY + a.y - 7;
        g.fillStyle(hexToInt(PAL.yellow), 1 - k);
        for (let i = 0; i < 20; i++) {
          const an = (i / 20) * Math.PI * 2;
          g.fillRect(Math.round(x + Math.cos(an) * r), Math.round(cy + Math.sin(an) * r * 0.8), 1, 1);
        }
      }
    }
  }

  /**
   * Обучение выделяет важное: поле вокруг цели притушено, вокруг цели пульсирует рамка
   * (свой персонаж, кнопки жестов, круг прожектора, звезда).
   */
  private renderFocus(): void {
    const fg = this.focusG;
    fg.clear();
    const f = this.tut?.focus;
    if (!f || (this.sim.phase !== 'play' && this.sim.phase !== 'accuse')) return;
    let r: { x: number; y: number; w: number; h: number };
    if (f === 'buttons') r = { x: 43, y: PANEL_Y + 1, w: 95, h: 34 };
    else if (f === 'claps') r = { x: 97, y: PANEL_Y + 1, w: 82, h: 34 };
    else if (f === 'fists') r = { x: 38, y: 4, w: 35, h: 16 };
    else if (f === 'stars') r = { x: 72, y: 4, w: 32, h: 16 };
    else if (f === 'me') {
      const e = this.sim.world.get(this.me()?.eid ?? -1);
      if (!e) return;
      r = { x: Math.round(e.x) - 11, y: AY + Math.round(e.y) - 22, w: 22, h: 26 };
    } else r = { x: Math.round(f.x - f.r), y: AY + Math.round(f.y - f.r), w: Math.round(f.r * 2), h: Math.round(f.r * 2) };
    // притушить поле вне рамки (панель снизу — только когда выделены кнопки: там и так тёмное)
    const top = AY;
    const bot = PANEL_Y;
    const ink = hexToInt(PAL.ink);
    fg.fillStyle(ink, 0.55);
    if (f === 'buttons' || f === 'claps' || f === 'fists' || f === 'stars') fg.fillRect(0, top, 180, bot - top);
    else {
      const y0 = Math.max(top, r.y);
      const y1 = Math.min(bot, r.y + r.h);
      fg.fillRect(0, top, 180, Math.max(0, y0 - top));
      fg.fillRect(0, y1, 180, Math.max(0, bot - y1));
      fg.fillRect(0, y0, Math.max(0, r.x), y1 - y0);
      fg.fillRect(r.x + r.w, y0, Math.max(0, 180 - r.x - r.w), y1 - y0);
    }
    // рамка — поверх всего (на камере интерфейса), мигает
    const on = Math.floor(performance.now() / 260) % 2 === 0;
    const g = this.coachG;
    g.fillStyle(ink, 1);
    g.fillRect(r.x - 2, r.y - 2, r.w + 4, 1).fillRect(r.x - 2, r.y + r.h + 1, r.w + 4, 1).fillRect(r.x - 2, r.y - 2, 1, r.h + 4).fillRect(r.x + r.w + 1, r.y - 2, 1, r.h + 4);
    g.fillStyle(hexToInt(on ? PAL.yellow : PAL.amber), 1);
    g.fillRect(r.x - 1, r.y - 1, r.w + 2, 1).fillRect(r.x - 1, r.y + r.h, r.w + 2, 1).fillRect(r.x - 1, r.y - 1, 1, r.h + 2).fillRect(r.x + r.w, r.y - 1, 1, r.h + 2);
  }

  /** «Впервые видишь»: подсказка из двух строк, один раз на устройство для каждого случая. */
  /** Игрок не проходил «Пробный дубль» — в первом матче подсказки «ходи», «стоп-кадр», «ищи живого». */
  private get newbie(): boolean {
    return !this.tut && !tutorialDone();
  }

  /** Этот дубль — последний в матче (лимит дублей или очков): на итогах — «Итоги матча», а не «Дубль N+1». */
  private lastTake(): boolean {
    const top = Math.max(0, ...Object.values(this.sim.scores));
    return this.sim.round >= this.cfg.maxRounds || top >= this.cfg.scoreToWin;
  }

  /** Подсказку уже показывали на этом устройстве. */
  private tipSeen(key: string): boolean {
    try {
      return (JSON.parse(localStorage.getItem('kto:tips') ?? '[]') as string[]).includes(key);
    } catch {
      return false;
    }
  }

  private tip(key: 'vote' | 'spot' | 'star' | 'move' | 'crowd' | 'hunt' | 'role'): void {
    if (this.tut) return;
    let seen: string[] = [];
    try {
      seen = JSON.parse(localStorage.getItem('kto:tips') ?? '[]') as string[];
    } catch {
      seen = [];
    }
    if (seen.includes(key)) return;
    seen.push(key);
    try {
      localStorage.setItem('kto:tips', JSON.stringify(seen));
    } catch {
      /* приватный режим */
    }
    this.coachTip = { lines: this.t.tutorial.tips[key], until: performance.now() + 4000 };
  }

  private renderHud(): void {
    const sim = this.sim;
    const left = sim.timeLeft();
    const sec = Math.ceil(left / 1000);
    // с рассудком таймера нет: ночь идёт до последнего живого
    const showTimer = !this.tut && !(hasSanity(sim.theme) && sim.phase === 'play') && (sim.phase === 'play' || sim.phase === 'accuse' || sim.phase === 'countdown');
    this.hud.timer.setText(this.tut ? '' : showTimer ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : tp(this.lang, this.t.game.roundShort, sim.round));
    // последние 10 с — coral и мигание в такт секунде
    const hurry = sim.phase === 'play' && sec <= 10 && !this.tut;
    this.hud.timer.setFont(hurry ? 'px-coral' : 'px-sand').setVisible(!hurry || left % 1000 > 350);
    // «Дубль N» вместо таймера — между дублями; разделитель после времени тогда не нужен
    const me = this.me();
    // кнопка клипа выбывшего стоит в шапке на месте ударов и звёзд — их тогда прячем
    const clip = this.buttons.find((b) => b.id === 'deathclip');
    const mine = !(clip && clip.visible() && clip.y < AY);
    // тема-драка (офис → подвал): ударов до 10 — один кулак и число; в офисе кулак погашен
    const fight = fightAttacks(sim.theme) > 0;
    if (fight) {
      const n = me?.attacksLeft ?? 0;
      const lit = n > 0 && sim.world.twist;
      this.hudIcons.forEach((ic, i) => ic.setFrame(lit ? 0 : 1).setVisible(mine && i === 0));
      this.hud.atkNum?.setText(String(n)).setFont(lit ? 'px-sand' : 'px-mist').setVisible(mine);
    } else {
      this.hudIcons.forEach((ic, i) => ic.setFrame(me && i < me.attacksLeft ? 0 : 1).setVisible(mine));
      this.hud.atkNum?.setVisible(false);
    }
    const hk = this.hudStarKey();
    this.hudStars.forEach((ic, i) => (hk ? ic.setTexture(hk, me && i < me.stars ? 0 : 1) : ic.setTexture('hud', me && i < me.stars ? 2 : 3)).setVisible(mine));
    this.renderSanity();
    const spec = this.init0.spectator;
    if (spec && this.specL2) {
      const s = spec.watching() ? fmt(this.t.game.spectatorDelay, { n: spec.delaySec }) : this.t.game.spectatorWait;
      if (this.specL2.text !== s) this.specL2.setText(s);
    }
    const others = sim.otherStars();
    others.forEach((n, i) => this.hud['starsOther' + (i + 1)]?.setText(String(n)).setFont(n >= this.cfg.starsToWin - 1 ? 'px-amber' : 'px-mist'));
    // угроза: у кого-то из чужих звёзд на одну меньше цели — звёздочка группы мигает
    const threat = sim.phase === 'play' && others.some((n) => n >= this.cfg.starsToWin - 1);
    this.hudThreat?.setAlpha(threat ? (Math.floor(performance.now() / 300) % 2 ? 1 : 0.3) : 0.45);
  }

  // ───────────── оверлеи фаз ─────────────

  private ov<T extends Phaser.GameObjects.GameObject>(obj: T, depth = 2100): T {
    (obj as unknown as { setDepth?: (d: number) => void }).setDepth?.(depth);
    this.ovObjs.push(obj);
    return obj;
  }

  private clearOverlay(): void {
    for (const o of this.ovObjs) o.destroy();
    this.ovObjs = [];
    this.ovDyn = {};
    this.autoBar = null;
    const keep = new Set(this.buttons.filter((b) => b.keep).map((b) => b.id));
    this.buttons = this.buttons.filter((b) => (!b.label && !b.kind) || b.keep);
    for (const [id, o] of this.btnObjs) if (o.text && !keep.has(id)) this.btnObjs.delete(id);
  }

  /** Тёмная подложка под текстом поверх поля: читается на любом фоне (снег, пляж, неон). */
  private ovPlate(y: number, h: number): void {
    this.ov(this.add.rectangle(0, y, 180, h, hexToInt(PAL.ink), 0.62).setOrigin(0, 0), 2099);
  }

  private ovText(x: number, y: number, s: string, color: FontColor = 'white', center = true): Phaser.GameObjects.BitmapText {
    const t = this.txt(x, y, s, color);
    if (center) {
      t.setOrigin(0, 0);
      t.x = Math.round(x - t.width / 2);
    }
    this.ov(t, 2100);
    return t;
  }

  private ovPanel(x: number, y: number, w: number, h: number): void {
    const g = this.add.graphics();
    g.fillStyle(hexToInt(PAL.ink)).fillRect(x, y, w, h);
    g.fillStyle(hexToInt(PAL.night)).fillRect(x + 1, y + 1, w - 2, h - 2);
    g.fillStyle(hexToInt(PAL.dusk)).fillRect(x + 1, y + 1, w - 2, 1);
    g.fillStyle(hexToInt(PAL.amber)).fillRect(x + 2, y + 2, 2, 2);
    g.fillRect(x + w - 4, y + 2, 2, 2);
    g.fillRect(x + 2, y + h - 4, 2, 2);
    g.fillRect(x + w - 4, y + h - 4, 2, 2);
    this.ov(g, 2000);
  }

  private buildOverlay(): void {
    // зритель до начала следующего дубля: мира ещё нет — только «Матч уже идёт»
    const spec = this.init0.spectator;
    if (spec && !spec.watching()) {
      if (this.overlayPhase === 'spec-wait') return;
      this.overlayPhase = 'spec-wait';
      this.clearOverlay();
      this.ovPlate(AY + 112, 30);
      this.ovText(90, AY + 116, this.t.game.spectatorLive, 'yellow');
      this.ovText(90, AY + 128, this.t.game.spectatorWait, 'sand');
      return;
    }
    const phase = this.sim.phase;
    if (phase === this.overlayPhase && phase !== 'countdown') return;
    this.overlayPhase = phase;
    this.clearOverlay();
    const sim = this.sim;
    switch (phase) {
      case 'countdown': {
        this.ovDyn.count = this.ovText(90, AY + 92, String(Math.max(1, Math.ceil(sim.timeLeft() / 1000))), 'yellow');
        this.ovDyn.count.setScale(3);
        this.centerScaled(this.ovDyn.count);
        // минимум текста (плейтесты: «много текста в начале дубля»): номер дубля с темой и, если есть,
        // условие съёмки двумя строками; «где ты» показывают круги вокруг своего персонажа
        const mod = roundMod(sim.mod);
        // «Награда за голову»: имя лидера матча знают все (какой он человечек — нет)
        // в первом матче новичка награды нет (match.ts › startRound)
        const lead = sim.cfg.newbie ? null : bountyLeader(sim.scores);
        const leadInfo = lead ? sim.info(lead) : undefined;
        const by = AY + 126 + (mod !== 'none' ? 38 : 14);
        this.ovPlate(AY + 122, (mod !== 'none' ? 42 : 18) + (leadInfo ? 24 : 0));
        this.ovText(90, AY + 126, tp(this.lang, this.t.game.roundTheme, sim.round, { theme: this.t.themes[sim.theme] }), 'mist');
        if (mod !== 'none') {
          this.ovText(90, AY + 140, this.t.mods[mod].name, 'yellow');
          this.ovText(90, AY + 152, this.t.mods[mod].desc, 'white');
        }
        if (leadInfo) {
          if (lead === sim.selfPid) this.ovText(90, by + 5, this.t.game.bountyYou, 'red');
          else {
            this.ovText(90, by, this.t.game.bounty, 'sand');
            this.ovText(90, by + 10, leadInfo.name.slice(0, 14), COLOR_FONT[leadInfo.color]);
          }
        }
        break;
      }
      case 'accuse': {
        // «Кто ещё живой?»: мир стоит, все ставят метку «?» — угадал живого, украл у него очко
        this.ovPlate(AY + 2, 28);
        this.ovText(90, AY + 6, this.t.game.accuseTitle, 'yellow');
        this.ovText(90, AY + 18, this.t.game.accuseHint, 'white');
        break;
      }
      case 'reveal': {
        this.ovPlate(AY + 2, 16);
        this.ovDyn.title = this.ovText(90, AY + 6, this.t.game.reveal, 'yellow');
        // слева внизу поля
        this.ovDyn.speed = this.ovText(4, AY + 248, '×2.5', 'mist', false).setVisible(false);
        const s = sim.summary;
        if (!s) break;
        this.ovDyn.final = this.ovText(90, PANEL_Y + 13, '', 'sand').setVisible(false);
        this.ovDyn.caught = this.ovText(90, PANEL_Y + 20, this.t.game.caught, 'red').setVisible(false);
        // кто выбил тебя — после разоблачения уже не секрет
        const myEid = s.reveal.find((r) => r.pid === this.sim.selfPid)?.eid;
        const by = s.kills?.find((k) => k.victim === myEid)?.by;
        const killer = s.reveal.find((r) => r.eid === by);
        const kInfo = killer ? sim.info(killer.pid) : undefined;
        if (kInfo) {
          // имя — отдельной строкой: целиком (до 14 знаков), без обрезки
          this.ovDyn.killedBy = this.ovText(90, PANEL_Y + 13, this.t.game.killedBy, 'mist').setVisible(false);
          this.ovDyn.killerName = this.ovText(90, PANEL_Y + 23, kInfo.name, COLOR_FONT[kInfo.color]).setVisible(false);
        }
        s.reveal.forEach((r, i) => {
          const info = sim.info(r.pid);
          if (!info) return;
          this.ovDyn['name' + i] = this.txt(0, 0, info.name, COLOR_FONT[info.color]).setVisible(false);
          this.ov(this.ovDyn['name' + i], 2100);
          // чем актёр выдал себя: сколько раз был в луче прожектора — учимся, на что смотреть
          const n = s.slips?.[r.pid] ?? 0;
          if (n > 0) {
            this.ovDyn['tell' + i] = this.txt(0, 0, fmt(this.t.game.slipTell, { n }), 'mist').setVisible(false);
            this.ov(this.ovDyn['tell' + i], 2100);
          }
        });
        break;
      }
      case 'results':
        this.buildResults();
        break;
      case 'match_end':
        this.buildMatchEnd();
        break;
      default:
        break;
    }
  }

  private buildResults(): void {
    const sim = this.sim;
    const s = sim.summary;
    if (!s) return;
    this.ovPanel(8, AY + 8, 164, 244);
    const night = hasSanity(sim.theme) ? this.themeText()?.ends : undefined;
    // с рассудком: остался один / рассвет / туман забрал всех
    const left = s.reveal.filter((r) => r.alive).length;
    const reason = night ? (left === 1 ? night.last : left ? night.dawn : night.none) : this.t.game.endReason[s.endReason];
    this.ovText(90, AY + 14, tp(this.lang, this.t.game.resultsTitle, s.round), 'yellow');
    this.ovText(90, AY + 25, reason, 'mist');
    const order = [...sim.players].sort((a, b) => sim.scores[b.pid] - sim.scores[a.pid]);
    // цель матча над столбцом счёта (своя строка, не налезает на подзаголовок): дублей будет несколько
    // (в «Купальской ночи» матч — одна ночь, цели нет)
    if (!night) {
      const goal = this.ovText(0, AY + 36, fmt(this.t.game.toWin, { n: this.cfg.scoreToWin }), 'mist', false);
      goal.x = 171 - goal.width;
    }
    order.forEach((p, i) => {
      const y = AY + 46 + i * 16;
      const pts = s.points[p.pid];
      const g = this.add.graphics();
      // имя целиком (до 14 знаков = 112 пикс.): квадрат цвета, имя, очки за дубль, счёт у правого края
      g.fillStyle(hexToInt(PAL.ink)).fillRect(9, y + 1, 7, 7);
      g.fillStyle(hexToInt(PLAYER_COLORS[p.color])).fillRect(10, y + 2, 5, 5);
      this.ov(g, 2010);
      this.ovText(18, y, p.name.slice(0, 14), p.pid === this.sim.selfPid ? 'yellow' : 'white', false);
      // у вычисленного могли украсть больше, чем он набрал за дубль — тогда минус
      this.ovText(136, y, pts.total > 0 ? `+${pts.total}` : String(pts.total), pts.total > 0 ? 'green' : pts.total < 0 ? 'red' : 'mist', false);
      const total = this.ovText(0, y, String(sim.scores[p.pid]), 'sand', false);
      total.x = 171 - total.width;
    });
    s.awards.forEach((a, i) => this.awardCard(AY + 112 + i * 42, a.id, a.pids, a.value));
    if (!s.awards.length) this.ovText(90, AY + 130, this.t.game.noAwards, 'mist');
    // Одна главная кнопка: следующий дубль. Он начнётся сам — отсчёт идёт заливкой кнопки (у всех);
    // ускорить может только режиссёр (хост), у остальных та же кнопка — неактивной плашкой с секундами.
    // «Поделиться» — квадратной второй кнопкой с иконкой слева.
    this.autoTotal = Math.max(1, sim.timeLeft());
    const fill = () => Math.max(0, Math.min(1, sim.timeLeft() / this.autoTotal));
    const n = sim.round + 1;
    if (!this.init0.spectator) {
      const share: RowButton = { id: 'share', kind: 'secondary', icon: 'share', onTap: () => this.share(), release: true };
      this.addRow(AY + 214, this.amHost()
        ? [share, { id: 'next', kind: 'primary', flex: true, label: night ? this.t.game.toFinal : this.lastTake() ? this.t.game.toEnd : fmt(this.t.game.next, { n }), fill, onTap: () => {
          this.track('next_tap', { round: sim.round });
          sim.intent({ k: 'next' });
        } }]
        : [share, { id: 'next', kind: 'plate', flex: true, label: night ? fmt(this.t.game.toFinalIn, { s: Math.ceil(sim.timeLeft() / 1000) }) : this.lastTake() ? fmt(this.t.game.toEndIn, { s: Math.ceil(sim.timeLeft() / 1000) }) : fmt(this.t.game.nextTake, { n, s: Math.ceil(sim.timeLeft() / 1000) }) }]);
    }
  }

  /** Ряд кнопок итогов от x = 9 до 171 с зазором 2: ширина по тексту, остаток — кнопке с flex. */
  private addRow(y: number, row: RowButton[], L = 9, R = 171): void {
    const H = 30;
    const need = (r: RowButton) => (r.label ? r.label.length * 8 + 12 : 0) + (r.icon ? (r.label ? 20 : 30) : 0);
    const fixed = row.reduce((s, r) => s + (r.flex ? 0 : need(r)), 0) + (row.length - 1) * 2;
    let x = L;
    for (const r of row) {
      const w = r.flex ? R - L - fixed : need(r);
      const b: Button = {
        id: r.id, x, y, w, h: H, label: r.label ?? '', kind: r.kind, fill: r.fill,
        visible: ((ph) => () => this.sim.phase === ph)(this.sim.phase),
        ...(r.kind === 'plate' || !r.onTap ? {} : r.release ? { onUp: r.onTap } : { onDown: r.onTap }),
      };
      this.buttons = this.buttons.filter((o) => o.id !== r.id);
      this.buttons.push(b);
      const font: FontColor = r.kind === 'primary' ? 'ink' : r.kind === 'plate' ? 'mist' : 'sand';
      const iconW = r.icon ? 16 : 0;
      const text = r.label ? this.ov(this.txt(0, y + 9, r.label, font).setOrigin(0, 0), 2100) : undefined;
      // ширина надписи без контура по краям (у тёмного шрифта контура нет)
      const textW = text ? text.width - (font === 'ink' ? 2 : 0) : 0;
      const gap = r.icon && r.label ? 4 : 0;
      const x0 = Math.round(x + (w - iconW - gap - textW) / 2);
      const icon = r.icon ? this.ov(this.add.image(x0 + 8, y + 14, 'icons', this.icon(r.icon)).setScale(2), 2100) : undefined;
      if (text) text.x = x0 + iconW + gap - (font === 'ink' ? 1 : 0);
      this.btnObjs.set(r.id, { text, icon });
      x += w + 2;
    }
  }

  /** Кнопки итогов: главная — янтарь с тенью rust (как в HTML), вторая — night с рамкой amber, плашка — тихая. */
  private drawRowButton(b: Button): void {
    const g = this.ui2;
    const { x, y, w, h } = b;
    const down = b.pressed && b.kind !== 'plate' ? 1 : 0;
    g.fillStyle(hexToInt(PAL.ink)).fillRect(x, y, w, h);
    if (b.kind === 'primary') {
      g.fillStyle(hexToInt(PAL.rust)).fillRect(x + 1, y + 1 + down, w - 2, h - 2 - down);
      g.fillStyle(hexToInt(PAL.clay)).fillRect(x + 1, y + 1 + down, w - 2, h - 4);
      const f = b.fill ? b.fill() : 1;
      g.fillStyle(hexToInt(PAL.amber)).fillRect(x + 1, y + 1 + down, Math.round((w - 2) * f), h - 4);
    } else if (b.kind === 'secondary') {
      g.fillStyle(hexToInt(PAL.amber)).fillRect(x + 1, y + 1 + down, w - 2, h - 2 - down);
      g.fillStyle(hexToInt(down ? PAL.ink : PAL.night)).fillRect(x + 2, y + 2 + down, w - 4, h - 4 - down);
    } else {
      g.fillStyle(hexToInt(PAL.dusk)).fillRect(x + 1, y + 1, w - 2, h - 2);
      g.fillStyle(hexToInt(PAL.night)).fillRect(x + 2, y + 2, w - 4, h - 4);
    }
  }

  /**
   * Плашка награды во всю ширину ряда кнопок (x = 9…171): главное — крупная иконка ×2 в тёмном окошке
   * в янтарной рамке слева, текст справа — спокойный: название песочным, имя белым, пояснение приглушённым (по 16 знаков).
   */
  private awardCard(y: number, id: AwardId, pids: string[], value: number): void {
    const x = 9;
    const W = 162;
    const def = this.t.awards[id];
    const fit = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + '…' : t);
    const names = pids.map((pid) => this.sim.info(pid)?.name ?? '?');
    const g = this.add.graphics();
    g.fillStyle(hexToInt(PAL.ink)).fillRect(x, y, W, 40);
    g.fillStyle(hexToInt(PAL.grape)).fillRect(x + 1, y + 1, W - 2, 38);
    g.fillStyle(hexToInt(PAL.orchid)).fillRect(x + 1, y + 1, W - 2, 1);
    // окошко иконки как медаль: тёмное, в янтарной рамке — иконка не сливается с фиолетовым
    g.fillStyle(hexToInt(PAL.ink)).fillRect(x + 2, y + 6, 28, 28);
    g.fillStyle(hexToInt(PAL.amber)).fillRect(x + 3, y + 7, 26, 26);
    g.fillStyle(hexToInt(PAL.night)).fillRect(x + 4, y + 8, 24, 24);
    this.ov(g, 2010);
    const frame = Math.max(0, AWARD_ICON_IDS.indexOf(id));
    this.ov(this.add.image(x + 4, y + 8, 'awards', frame).setOrigin(0).setScale(2), 2100);
    const tx = x + 31;
    this.ovText(tx, y + 4, fit(def.title, 16), 'sand', false);
    const who = names.length > 1 ? names.map((n) => n.split(' ')[0]).join(this.t.game.and) : names[0];
    this.ovText(tx, y + 15, fit(who, 16), 'white', false);
    this.ovText(tx, y + 26, fit(tp(this.lang, def.text, value), 16), 'mist', false);
  }

  private buildMatchEnd(): void {
    const sim = this.sim;
    const m = sim.match!;
    if (!m.tooAlive && !this.triumphShown && !this.init0.spectator) {
      this.triumphShown = true;
      this.showTriumph(() => {
        this.clearOverlay();
        this.buildMatchEnd();
      });
      return;
    }
    if (!this.endShown && !this.init0.spectator) {
      this.endShown = true;
      this.init0.onMatchEndShown?.();
    }
    this.ovPanel(8, AY + 8, 164, 244);
    // в «Купальской ночи» вместо короны — цвет папоротника
    if (hasSanity(sim.theme) && this.themeText()?.triumph) this.ov(this.add.image(90, AY + 22, 'fern', 3).setScale(2), 2100);
    else this.ov(this.add.image(90, AY + 22, 'icons', this.icon('crown')).setScale(2), 2100);
    if (m.tooAlive) this.ovText(90, AY + 36, this.t.game.tooAlive, 'yellow');
    else {
      const w = sim.info(m.winners[0])!;
      const tr = hasSanity(sim.theme) ? this.themeText()?.triumph : undefined;
      this.ovText(90, AY + 36, w.pid === this.sim.selfPid ? (tr?.you ?? this.t.game.youWon) : (tr?.other ?? this.t.game.winner), 'yellow');
      if (w.pid !== this.sim.selfPid) this.ovText(90, AY + 48, w.name, COLOR_FONT[w.color]);
    }
    const order = [...sim.players].sort((a, b) => m.scores[b.pid] - m.scores[a.pid]);
    order.forEach((p, i) => {
      const y = AY + 66 + i * 14;
      this.ovText(16, y, p.name.slice(0, 14), COLOR_FONT[p.color], false);
      const total = this.ovText(0, y, String(m.scores[p.pid]), 'sand', false);
      total.x = 166 - total.width;
    });
    m.awards.forEach((a, i) => this.awardCard(AY + 124 + i * 42, a.id, a.pids, a.value));
    // Одна главная: «Ещё раз» у режиссёра. Матч с ИИ — вторая «С друзьями» (настоящая комната),
    // в комнате — «Поделиться» иконкой; у остальных — «Поделиться» второй кнопкой во всю ширину.
    if (this.init0.spectator) {
      /* зритель после матча сам войдёт в комнату (net/room.ts) */
    } else if (this.amHost()) {
      const rematch: RowButton = { id: 'rematch', kind: 'primary', label: this.t.game.rematch, onTap: () => {
        this.confetti = [];
        this.track('rematch', { rounds: sim.roundsPlayed });
        // пришли новые игроки (зрители после матча) — комната начинает новый матч с ними
        if (this.init0.onRematch?.()) return;
        sim.intent({ k: 'rematch' });
      } };
      const invite = this.init0.onInvite;
      this.addRow(AY + 214, invite
        ? [{ ...rematch, flex: true }, { id: 'invite', kind: 'secondary', label: this.t.game.withFriends, release: true, onTap: () => {
          this.track('invite_tap', { from: 'match_end' });
          invite();
        } }]
        : [{ id: 'share2', kind: 'secondary', icon: 'share', release: true, onTap: () => this.share() }, { ...rematch, flex: true }]);
    } else this.addRow(AY + 214, [{ id: 'share2', kind: 'secondary', icon: 'share', label: this.t.game.share, flex: true, release: true, onTap: () => this.share() }]);
    // нижняя панель (x = 3…177): «В меню» домиком слева и клип — тихой кнопкой с кадром плёнки.
    // Клип открывается касанием: отпускание у нижнего края экрана браузер может забрать себе (Chrome на iPhone);
    // отправка — кнопкой в окне клипа. Без клипа «В меню» — во всю ширину с надписью.
    if (!this.init0.spectator) {
      const exit = this.init0.onExit;
      const film = (this.takes.length || this.init0.film?.current()) && !videoOff();
      const row: RowButton[] = [];
      if (exit) {
        row.push({ id: 'menu', kind: 'secondary', icon: 'home', label: film ? undefined : this.t.game.toMenu, flex: !film, release: true, onTap: () => {
          this.track('menu_tap', { from: 'match_end' });
          // выход уничтожает игру — не изнутри обработчика ввода Phaser
          setTimeout(exit, 0);
        } });
      }
      if (film) row.push({ id: 'clip', kind: 'secondary', icon: 'film', label: this.t.clip.film, flex: true, onTap: () => this.openFilm() });
      if (row.length) this.addRow(PANEL_Y + 3, row, 3, 177);
    }
    // карточку рисуем заранее: к нажатию «Поделиться» файл уже готов, и меню откроется без задержки
    void resultCardFile({
      players: sim.players,
      scores: m.scores,
      winners: m.winners,
      tooAlive: m.tooAlive,
      awards: m.awards,
      theme: sim.theme,
      arena: sim.arena,
      t: this.t,
      lang: this.lang,
      font: this.init0.fontFamily,
      site: location.host,
    }).then((f) => {
      if (this.sim.phase === 'match_end') this.cardFile = f;
    });
  }

  private centerScaled(t: Phaser.GameObjects.BitmapText): void {
    const w = t.getTextBounds(true).local.width * t.scaleX;
    t.x = Math.round(90 - w / 2);
  }

  private updateOverlay(_delta: number): void {
    const sim = this.sim;
    const phase = sim.phase;
    if (phase !== this.overlayPhase) this.buildOverlay();
    if (phase === 'countdown' && this.ovDyn.count) {
      const n = Math.max(1, Math.ceil(sim.timeLeft() / 1000));
      if (this.ovDyn.count.text !== String(n)) {
        this.ovDyn.count.setText(String(n));
        this.centerScaled(this.ovDyn.count);
        if (n < 3) this.audio.play('count');
      }
    }
    if (phase === 'reveal' && sim.summary && this.ovDyn.final) {
      const s = sim.summary;
      const e = sim.now - this.revealStartNow + this.acc;
      const drum = this.cfg.revealDrumSec * 1000;
      const replayDur = (s.replayTo - s.replayFrom) / this.cfg.revealSpeed;
      const inReplay = e >= drum && e < drum + replayDur;
      const final = e >= drum + replayDur;
      // у плёнки той ночи скорость плавает (замедление у смертей) — «×2.5» не пишем
      this.ovDyn.speed?.setVisible(inReplay && this.replayWarp.length <= 2);
      if (inReplay) this.ovDyn.title?.setText(this.t.game.revealReplay);
      if (final) {
        this.ovDyn.title?.setText(this.t.game.revealFinal);
        // очки за кадром и «Месть» — один раз за дубль, подписью внизу поля
        if (this.bonusFor !== s) {
          this.bonusFor = s;
          const my = s.points[this.sim.selfPid];
          const b = my?.clap && my?.revenge ? this.t.game.bothBonus : my?.clap ? this.t.game.clapCatch : my?.revenge ? this.t.game.revenge : '';
          if (b) this.showToast(b, 3500);
        }
        // имена над живыми; если подписи налезают друг на друга — верхнюю поднимаем
        const placed: { x: number; y: number; w: number; h: number }[] = [];
        const order = s.reveal.map((r, i) => ({ r, i })).sort((a, b) => b.r.y - a.r.y);
        for (const { r, i } of order) {
          const t = this.ovDyn['name' + i];
          if (!t) continue;
          const tell = this.ovDyn['tell' + i];
          t.setVisible(r.alive);
          tell?.setVisible(r.alive);
          if (!r.alive) continue;
          // под именем — «в луче ×N» (между именем и головой как раз строка)
          const w = Math.max(t.width, tell?.width ?? 0);
          const x = Math.round(Math.min(178 - w, Math.max(2, r.x - w / 2)));
          let y = AY + r.y - CH_H - 16;
          const h = tell ? 18 : 10;
          for (let k = 0; k < 4; k++) {
            const hit = placed.find((q) => x < q.x + q.w && q.x < x + w && y < q.y + q.h && q.y < y + h);
            if (!hit) break;
            y = hit.y - h;
          }
          y = Math.max(AY + 18, y);
          placed.push({ x, y, w, h });
          t.setPosition(Math.round(x + (w - t.width) / 2), y);
          tell?.setPosition(Math.round(x + (w - tell.width) / 2), y + 8);
        }
        const mine = s.accusations.find((a) => a.pid === this.sim.selfPid);
        const meR = s.reveal.find((r) => r.pid === this.sim.selfPid);
        // угадывают все: вырезанные — по ходу дубля, живые — в конце (в «Купальской ночи» живые — нет)
        const verdict = mine ? (mine.correct ? ((s.points[this.sim.selfPid]?.bounty ?? 0) > 0 ? this.t.game.headHunted : this.t.game.guessed) : this.t.game.missed) : meR && (!meR.alive || !hasSanity(this.sim.theme)) ? this.t.game.noAccuse : '';
        this.ovDyn.final?.setText(verdict).setVisible(true);
        this.ovDyn.final.x = Math.round(90 - this.ovDyn.final.width / 2);
        // тебя вычислили: вторая строка, первая поднимается
        // «Тебя вычислили! -N»: N — сколько очков украли (за голову лидера — по 2); в ночи погибает и вычисленный
        const caughtBy = meR ? s.accusations.filter((a) => a.correct && a.eid === meR.eid).length : 0;
        const lost = -(s.points[this.sim.selfPid]?.stolen ?? 0);
        const caught = caughtBy > 0 && (!!meR?.alive || !this.ovDyn.killedBy);
        if (caught) this.ovDyn.caught?.setText(fmt(this.t.game.caught, { n: lost || caughtBy })).setX(Math.round(90 - this.ovDyn.caught.width / 2));
        this.ovDyn.caught?.setVisible(caught);
        this.ovDyn.killedBy?.setVisible(!caught);
        this.ovDyn.killerName?.setVisible(!caught);
        this.ovDyn.final.y = this.ovDyn.killedBy ? PANEL_Y + 3 : caught ? PANEL_Y + 6 : PANEL_Y + 13;
        this.drawAccusations();
      }
    }
    // у гостя на плашке — секунды до следующего дубля (у режиссёра отсчёт идёт заливкой кнопки)
    const plate = phase === 'results' ? this.buttons.find((b) => b.id === 'next' && b.kind === 'plate') : undefined;
    const pt = plate && this.btnObjs.get('next')?.text;
    if (pt) {
      const sec = Math.max(0, Math.ceil(sim.timeLeft() / 1000));
      const s = hasSanity(sim.theme) ? fmt(this.t.game.toFinalIn, { s: sec }) : this.lastTake() ? fmt(this.t.game.toEndIn, { s: sec }) : fmt(this.t.game.nextTake, { n: sim.round + 1, s: sec });
      if (pt.text !== s) {
        pt.setText(s);
        pt.x = Math.round(plate.x + (plate.w - pt.width) / 2);
      }
    }
  }

  private drawAccusations(): void {
    const s = this.sim.summary!;
    const g = this.fxG;
    s.accusations.forEach((a, i) => {
      const info = this.sim.info(a.pid)!;
      const from = s.reveal.find((r) => r.pid === a.pid)!;
      const target = this.sim.world.get(a.eid);
      if (!target) return;
      const fx = from.alive ? from.x : 20 + i * 46;
      const fy = from.alive ? from.y - 8 : -6;
      const tx = target.x;
      const ty = target.y - 8;
      const color = hexToInt(PLAYER_COLORS[info.color]);
      g.fillStyle(hexToInt(PAL.ink), 1);
      const steps = Math.ceil(Math.hypot(tx - fx, ty - fy));
      for (let k = 0; k <= steps; k++) {
        const x = Math.round(fx + ((tx - fx) * k) / steps);
        const y = Math.round(AY + fy + ((ty - fy) * k) / steps);
        g.fillStyle(hexToInt(PAL.ink), 1).fillRect(x - 1, y, 3, 1);
        g.fillStyle(color, 1).fillRect(x, y, 1, 1);
      }
      g.fillStyle(color, 1).fillRect(Math.round(tx) - 1, Math.round(AY + ty) - 1, 3, 3);
      const iconName = a.correct ? 'check' : 'cross';
      const key = 'acc' + i;
      if (!this.ovDyn[key]) {
        const img = this.ov(this.add.image(Math.round(tx) + 6, Math.round(AY + ty) - 6, 'icons', this.icon(iconName)), 2100);
        this.ovDyn[key] = img as unknown as Phaser.GameObjects.BitmapText;
      }
    });
  }

  /** Лучший в дубле (больше всех очков, без ничьей) — если он в кадре; иначе -1. */
  private roundStar(s: RoundSummary): number {
    let best: { pid: string; total: number } | null = null;
    let tie = false;
    for (const [pid, line] of Object.entries(s.points)) {
      if (!best || line.total > best.total) {
        best = { pid, total: line.total };
        tie = false;
      } else if (line.total === best.total) tie = true;
    }
    if (!best || tie || best.total <= 0) return -1;
    const r = s.reveal.find((x) => x.pid === best.pid);
    return r && r.alive ? r.eid : -1;
  }

  /**
   * Момент триумфа победителя матча: поле темнеет, его персонаж — крупно в луче света, с короной,
   * пляшет; имя его цветом, фанфары и конфетти. Через 5 с — итоги матча; касанием можно пропустить,
   * но не раньше чем через 1,5 с (случайный тап, доигрывавший дубль, не съедает момент).
   */
  private showTriumph(done: () => void): void {
    if (hasSanity(this.sim.theme) && this.themeText()?.triumph) {
      this.showFernTriumph(done);
      return;
    }
    const sim = this.sim;
    const m = sim.match!;
    const pid = m.winners[0];
    const info = sim.info(pid)!;
    const color = hexToInt(PLAYER_COLORS[info.color]);
    const eid = sim.summary?.reveal.find((r) => r.pid === pid)?.eid ?? -1;
    const idx = Math.max(0, sim.world.entities.findIndex((e) => e.eid === eid));
    const fig = this.charKey(this.lookKey, idx);
    const cy = AY + 156;
    const bg = this.add.graphics();
    bg.fillStyle(hexToInt(PAL.ink), 0.82).fillRect(0, AY, 180, PANEL_Y - AY);
    // луч прожектора: светлый конус сверху и пятно на полу
    bg.fillStyle(hexToInt(PAL.sand), 0.12).fillTriangle(90, AY, 52, cy + 4, 128, cy + 4);
    bg.fillStyle(hexToInt(PAL.sand), 0.25).fillEllipse(90, cy + 2, 64, 14);
    this.ov(bg, 2050);
    // скин победителя на триумфе видят все: он уже раскрыт
    const sk = info.skin ? this.skinTex(info.skin) : null;
    const ol = this.ov(
      sk
        ? this.add.image(90, cy, 'sko' + info.skin, F.DANCE).setOrigin(sk.oax / sk.ow, sk.oay / sk.oh)
        : this.add.image(90, cy, 'ol' + fig, F.DANCE).setOrigin(7 / OL_W, 17 / OL_H),
      2051,
    ).setScale(3).setTint(color);
    const body = this.ov(
      sk ? this.add.image(90, cy, 'sk' + info.skin, F.DANCE).setOrigin(sk.ax / sk.fw, sk.ay / sk.fh) : this.add.image(90, cy, 'ch' + fig, F.DANCE).setOrigin(6 / CH_W, 1),
      2052,
    ).setScale(3);
    // эффект на персонаже победителя — как скин, его видят все
    const fx = auraFx(info.fx);
    if (fx) this.auraExtra.push({ src: body, fx, slot: 'triumph' });
    const head = (sk ? sk.ay - 3 : CH_H) * 3;
    // поза из «Карьеры» (game-core/career.ts): «Статуэтка» — золотая статуэтка над головой вместо короны
    const pose = info.pose === 'bravo' || info.pose === 'kiss' || info.pose === 'oscar' ? info.pose : null;
    const crown = this.ov(
      pose === 'oscar' ? this.add.image(90, cy - head - 2, 'poses', 'statuette' satisfies PoseProp) : this.add.image(90, cy - head - 2, 'icons', this.icon('crown')),
      2053,
    ).setOrigin(0.5, 1).setScale(3);
    if (pose === 'oscar') {
      body.setFrame(F.JUMP);
      ol.setFrame(F.JUMP);
    }
    const me = pid === sim.selfPid;
    const title = this.ovText(90, AY + 40, (me ? this.t.game.youWon : this.t.game.winner).replace(/:$/, ''), 'yellow');
    // крупно, если влезает в ширину поля
    if (title.width * 2 <= 170) {
      title.setScale(2);
      this.centerScaled(title);
    }
    this.ovText(90, cy + 14, info.name, COLOR_FONT[info.color]);
    this.audio.play('fanfare');
    haptic('success');
    this.spawnConfetti();
    let k = 0;
    const dance = this.time.addEvent({
      delay: 160,
      loop: true,
      callback: () => {
        k++;
        // со статуэткой — руки вверх и подпрыгивает, иначе пляшет
        const fr = pose === 'oscar' ? F.JUMP : F.DANCE + (k % 4);
        const hop = k % 2 === 0 ? 0 : -3;
        body.setFrame(fr).setY(cy + hop);
        ol.setFrame(fr).setY(cy + hop);
        crown.setY(cy - head - 2 + hop);
        if (pose === 'kiss' && k % 3 === 1) this.poseHeart(90 + (k % 6 < 3 ? -14 : 14), cy - head + 6);
        if (pose === 'bravo' && k % 2 === 1 && k < 40) this.poseRose(cy);
      },
    });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      dance.remove();
      if (this.sim.phase === 'match_end') done();
    };
    this.time.delayedCall(TRIUMPH_MS, finish);
    this.time.delayedCall(TRIUMPH_SKIP_MS, () => {
      if (!finished) this.input.once('pointerup', finish);
    });
  }

  /** «Воздушный поцелуй»: сердечко поднимается от победителя и тает. */
  private poseHeart(x: number, y: number): void {
    const h = this.ov(this.add.image(x, y, 'poses', 'heart' satisfies PoseProp).setScale(3), 2054);
    this.tweens.add({ targets: h, y: y - 36, alpha: 0, duration: 1100, ease: 'Sine.easeOut', onComplete: () => h.destroy() });
  }

  /** «Браво!»: из зала на сцену летит роза и остаётся лежать у ног победителя. */
  private poseRose(floor: number): void {
    const side = Math.random() < 0.5 ? -1 : 1;
    const x = 90 + side * (24 + Math.floor(Math.random() * 30));
    const r = this.ov(this.add.image(x, AY + 20, 'poses', 'rose' satisfies PoseProp).setScale(2).setOrigin(0.5, 1), 2050);
    // без поворота: пиксели только целые
    this.tweens.add({ targets: r, y: floor + 4 - Math.floor(Math.random() * 6), duration: 520, ease: 'Quad.easeIn' });
  }

  /**
   * Триумф «Купальской ночи» — не прожектор с короной, а цвет папоротника: по легенде он цветёт в эту ночь
   * один миг, и найти его может только тот, кто не побоится леса. Мир ещё чёрно-белый (итоги), цветной
   * только сам цветок и обводка победителя; победитель (притушенный, серо-синий) поднимает над головой распускающийся цветок,
   * вокруг поднимаются светлячки, вместо фанфар — музыкальная шкатулка.
   */
  private showFernTriumph(done: () => void): void {
    const sim = this.sim;
    const m = sim.match!;
    const pid = m.winners[0];
    const info = sim.info(pid)!;
    const tr = this.themeText()!.triumph!;
    const color = hexToInt(PLAYER_COLORS[info.color]);
    const eid = sim.summary?.reveal.find((r) => r.pid === pid)?.eid ?? -1;
    const idx = Math.max(0, sim.world.entities.findIndex((e) => e.eid === eid));
    const fig = this.charKey(this.lookKey, idx);
    const cy = AY + 168;
    // цвет только у цветка: чёрно-белый фильтр итогов на время триумфа снят, вокруг — одни серые
    this.fernOn = true;
    const bg = this.add.graphics();
    bg.fillStyle(hexToInt(PAL.ink), 0.94).fillRect(0, AY, 180, PANEL_Y - AY);
    // папоротник у ног: тёмные листья-вайи веером
    for (const [side, len] of [[-1, 30], [1, 28], [-1, 20], [1, 22]] as const) {
      for (let i = 0; i < len; i++) {
        const x = 90 + side * (6 + i);
        const y = cy - Math.round(Math.sin((i / len) * Math.PI) * (len * 0.45));
        bg.fillStyle(hexToInt(i % 3 === 0 ? PAL.slate : PAL.dusk)).fillRect(x, y, 1, 1);
        if (i % 3 === 1) bg.fillRect(x, y + 1, 1, 2).fillRect(x - side, y - 2, 1, 2);
      }
    }
    this.ov(bg, 2050);
    const glow = this.ov(this.add.graphics(), 2051);
    const sk = info.skin ? this.skinTex(info.skin) : null;
    const ol = this.ov(
      sk
        ? this.add.image(90, cy, 'sko' + info.skin, F.JUMP).setOrigin(sk.oax / sk.ow, sk.oay / sk.oh)
        : this.add.image(90, cy, 'ol' + fig, F.JUMP).setOrigin(7 / OL_W, 17 / OL_H),
      2052,
    ).setScale(3).setTint(color);
    this.ov(
      sk ? this.add.image(90, cy, 'sk' + info.skin, F.JUMP).setOrigin(sk.ax / sk.fw, sk.ay / sk.fh) : this.add.image(90, cy, 'ch' + fig, F.JUMP).setOrigin(6 / CH_W, 1),
      2053,
    ).setScale(3).setTint(hexToInt(PAL.slate));
    const fy = cy - (sk ? sk.ay - 3 : CH_H) * 3 - 24;
    const flower = this.ov(this.add.image(90, fy, 'fern', 0).setScale(3), 2054);
    const me = pid === sim.selfPid;
    this.ovText(90, AY + 30, me ? tr.you : tr.other, 'yellow');
    this.ovText(90, AY + 42, tr.sub, 'mist');
    this.ovText(90, cy + 14, info.name, COLOR_FONT[info.color]);
    this.audio.play('fern');
    haptic('success');
    // распускается по кадрам, потом мерцает
    [0, 1, 2, 3].forEach((f, i) => this.time.delayedCall(250 + i * 320, () => flower.active && flower.setFrame(f)));
    const flies = Array.from({ length: 22 }, () => ({ x: 10 + Math.random() * 160, y: AY + 60 + Math.random() * 180, v: 0.1 + Math.random() * 0.25, ph: Math.random() * 6 }));
    let k = 0;
    const tick = this.time.addEvent({
      delay: 50,
      loop: true,
      callback: () => {
        k++;
        glow.clear();
        const open = k > 26;
        // свет от цветка: решётка янтаря, дышит
        const r = open ? 13 + (Math.floor(k / 6) % 2) : Math.min(13, Math.floor(k / 2));
        for (let y = -r; y <= r; y += 2)
          for (let x = -r; x <= r; x += 2) {
            const d = Math.hypot(x, y);
            if (d <= r && d > 4 && (x + y + k) % 4 !== 2) glow.fillStyle(hexToInt(d < r * 0.6 ? PAL.amber : PAL.brick)).fillRect(90 + x, fy + y, 1, 1);
          }
        // светлячки поднимаются, мигают
        for (const f of flies) {
          f.y -= f.v;
          if (f.y < AY + 50) f.y = AY + 250;
          const on = Math.sin(k * 0.15 + f.ph) > -0.2;
          if (on) glow.fillStyle(hexToInt(Math.sin(k * 0.15 + f.ph) > 0.6 ? PAL.yellow : PAL.amber)).fillRect(Math.round(f.x + Math.sin(k * 0.05 + f.ph) * 3), Math.round(f.y), 1, 1);
        }
        ol.setAlpha(0.75 + 0.25 * Math.sin(k * 0.2));
      },
    });
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      tick.remove();
      this.fernOn = false;
      if (this.sim.phase === 'match_end') done();
    };
    this.time.delayedCall(TRIUMPH_MS, finish);
    this.time.delayedCall(TRIUMPH_SKIP_MS, () => {
      if (!finished) this.input.once('pointerup', finish);
    });
  }

  private spawnConfetti(): void {
    const cols = [PAL.red, PAL.yellow, PAL.green, PAL.cyan, PAL.orchid, PAL.white].map(hexToInt);
    this.confetti = Array.from({ length: 90 }, (_, i) => ({
      x: Math.random() * 180,
      y: -Math.random() * 320,
      vx: (Math.random() - 0.5) * 0.6,
      vy: 0.3 + Math.random(),
      c: cols[i % cols.length],
    }));
  }

  private share(): void {
    const sim = this.sim;
    const me = sim.info(this.sim.selfPid)!;
    const score = sim.scores[this.sim.selfPid];
    const kills = sim.myMatchKills;
    const squares = sim.roundAwards.map((_, i) => (i < sim.round ? '🟩' : '⬛')).join('');
    const sh = this.t.share;
    const text = tp(this.lang, sh.text, 0, {
      title: this.t.meta.title,
      name: me.name,
      points: tp(this.lang, sh.points, score),
      kills: kills ? tp(this.lang, sh.kills, kills) : sh.noKills,
      squares,
    });
    const files = sim.phase === 'match_end' && this.cardFile ? [this.cardFile] : undefined;
    this.track('share_tap', { from: sim.phase, card: !!files });
    void this.init0.onShare?.(text, files);
  }

  /** Запомнить дубль для «Фильма матча» (запись мира снимается на разоблачении: потом её не собрать). */
  private noteMoment(): void {
    const s = this.sim.summary;
    if (!s) return;
    try {
      const rec = recordRound(this.sim.world, { round: s.round, theme: this.sim.theme, players: s.reveal, playEnd: s.replayTo, kills: s.kills, slots: s.slots });
      this.takes.push({ rec, summary: s, arena: this.sim.arena });
    } catch {
      /* фильм — не главное: при сбое просто будет без этого дубля */
    }
  }

  /**
   * «Фильм матча»: готовый с сервера (монтируется с разоблачения последнего дубля) — сразу видео;
   * сервер не монтирует (песочница, старый сервер) или не смог — монтируем на телефоне из дублей матча.
   */
  /** Подпись фильма: звезда матча (или ничья), до двух наград и приглашение сыграть. */
  private filmCaption(): string {
    const m = this.sim.match;
    if (!m) return this.t.clip.filmText;
    const name = (pid: string) => this.sim.players.find((p) => p.pid === pid)?.name ?? '';
    const winners = m.winners.map(name).filter(Boolean);
    const head = !winners.length ? '' : winners.length > 1 ? fmt(this.t.clip.filmDraw, { names: winners.join(', ') }) : fmt(this.t.clip.filmStar, { name: winners[0] });
    const awards = m.awards
      .map((a) => ({ title: this.t.awards[a.id]?.title, names: a.pids.map(name).filter(Boolean) }))
      .filter((a) => a.title && a.names.length)
      .slice(0, 2)
      .map((a) => fmt(this.t.clip.filmAward, { title: a.title, names: a.names.join(', ') }));
    return [head, ...awards, this.t.clip.filmText].filter(Boolean).join('\n');
  }

  private openFilm(): void {
    this.closeClip?.();
    const feed = this.init0.film;
    const puzzle = feed?.puzzle?.() ?? null;
    // загадка из фильма — ссылкой под роликом: кто посмотрел, идёт искать актёра
    const text = [this.filmCaption(), puzzle ? `${location.origin}/${puzzle}` : ''].filter(Boolean).join('\n');
    const share = async (file: File, via: string) => {
      this.track('clip_send', { kind: 'film', type: file.type.split(';')[0], via });
      await this.init0.onShare?.(text, [file]);
    };
    const save = (file: File, via: string) => {
      this.track('clip_save', { kind: 'film', via });
      this.init0.onSave?.(file);
    };
    const onTelegram = (what: 'story' | 'chat' | 'save', ok: boolean) =>
      this.track(ok ? (what === 'story' ? 'clip_story' : what === 'chat' ? 'clip_send' : 'clip_save') : 'clip_tg_fail', { kind: 'film', via: 'tg', what });
    try {
      if (feed?.current()) {
        this.track('clip_open', { kind: 'film', via: 'server' });
        this.closeClip = openFilmOverlay(document.body, feed, this.t, (f) => share(f, 'server'), (f) => save(f, 'server'), {
          text,
          onTelegram,
          fallback: () => this.openLocalFilm(share, save, onTelegram, text, puzzle),
        });
      } else this.openLocalFilm(share, save, onTelegram, text, puzzle);
      this.events.once('shutdown', () => this.closeClip?.());
    } catch {
      this.showToast(this.t.clip.failed, 2500);
    }
  }

  /** Фильм на телефоне: та же сцена, что на сервере, запись MediaRecorder в реальном времени (~20 с). */
  private openLocalFilm(
    share: (f: File, via: string) => Promise<void>,
    save: (f: File, via: string) => void,
    onTelegram: (what: 'story' | 'chat' | 'save', ok: boolean) => void,
    text: string,
    puzzle: string | null,
  ): void {
    const m = this.sim.match;
    const inp = m
      ? filmInput(this.takes, this.sim.players, m, {
          t: this.t,
          lang: this.lang,
          font: this.init0.fontFamily,
          site: location.host,
          link: puzzle ? `${location.origin}/${puzzle}?src=film_qr&l=${this.lang}` : inviteLink(`${location.origin}/?src=film&l=${this.lang}`),
          puzzle: puzzle ?? undefined,
          noGore: mildOn(),
          self: this.sim.selfPid,
        })
      : null;
    // видео выключено аварийно — и на телефоне не монтируем
    if (!inp || videoOff()) {
      this.showToast(this.t.clip.failed, 2500);
      return;
    }
    this.track('clip_open', { kind: 'film', via: 'local' });
    // модуль клипа в основной сборке (не ленивый чанк): после обновления сайта открытая вкладка
    // не сможет подгрузить чанк, которого уже нет на сервере, и кнопка молча не срабатывала бы
    this.closeClip = openClipOverlay(document.body, () => new FilmScene(inp), this.t, (f) => share(f, 'local'), (f) => save(f, 'local'), {
      text,
      onTelegram,
      making: this.t.clip.filmMaking,
    });
  }
}

let wakeLock: { release(): Promise<void> } | null = null;
function requestWakeLock(): void {
  if (wakeLock) return;
  const nav = navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } };
  nav.wakeLock
    ?.request('screen')
    .then((l) => {
      wakeLock = l;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') wakeLock = null;
      }, { once: true });
    })
    .catch(() => undefined);
}


/** Удар оружием в живой игре: часы замаха и жертва, которая стоит до удара. */
interface LiveKill {
  k: Kill;
  t: number;
  hit: boolean;
  tex: string;
  standIn: Phaser.GameObjects.Image | null;
  /** Это меня: баннер «вырезан» — в момент удара. */
  mine?: { sub?: string };
}



/** Тьма по краям своего экрана при потере рассудка: широкая кромка шахматкой, к центру реже. */
/** Иконка рассудка: мозг сбоку. o — контур, L — блик, M — мякоть, D — тень, F — борозда. */
const BRAIN_ROWS = [
  '.....oooooo.......',
  '...ooLLLLLLoo.....',
  '..oLLMMFMMLLLoo...',
  '.oLMMMFMMMFFLMMo..',
  '.oLMFFMMLMFMMMMDo.',
  'oLMMLMFMMFMLMFFMDo',
  'oLMMMMFMMFMMLFMMDo',
  'oMFFMMLFFMMMMFMMDo',
  'oMLMFMMLMMFFMMMDDo',
  '.oMMLFFFMMMLFMDDo.',
  '.oDMMMMMMoooDDDDo.',
  '..oDDDDDo.oDFFDo..',
  '...ooooo..oDDDo...',
  '...........oDo....',
  '...........oo.....',
];
type BrainPx = 'L' | 'M' | 'D' | 'F';
/** Цвета мозга по стадиям: ясно/шёпот — розовый, морок — воспалённый, кошмар — тёмный. */
const BRAIN_FULL: Record<BrainPx | string, string>[] = [
  { L: PAL.peach, M: PAL.coral, D: PAL.orchid, F: PAL.grape },
  { L: PAL.coral, M: PAL.orchid, D: PAL.grape, F: PAL.plum },
  { L: PAL.orchid, M: PAL.grape, D: PAL.plum, F: PAL.ink },
];
const BRAIN_EMPTY: Record<BrainPx | string, string> = { L: PAL.slate, M: PAL.steel, D: PAL.dusk, F: PAL.night };

const KIKI_W = 24;
const KIKI_H = 39;

/**
 * Кикимора, 4 кадра шага: длинное бледное лицо в проборе мокрых волос с ряской, чёрные глазницы с белыми
 * точками, отвисшая челюсть, костлявые плечи, руки до земли с когтями, рваное платье, птичьи ступни.
 * В кадрах 1 и 3 одна рука тянется к тебе, рот раскрыт шире, с волос капает.
 */
const KIKI_FRAMES = [
  [
    '........oooooooo........',
    '.......oHHhhHHhgo.......',
    '......ohHHhhHHhgHo......',
    '.....ohhHHhhHHhgHHo.....',
    '....oHhhHHhSSHHgHHho....',
    '...oHHhhHHhKKSHgHHhho...',
    '....oHhgHShKKKhhHHho....',
    '....oHhgHShKKKHhHHho....',
    '....oHhgHmmKKmHhHHho....',
    '....oHhhHemKKhmhHHho....',
    '....oHGhHSKKKHShHHho....',
    '....oHhhHosKKHohHHho....',
    '....oKhhHostmhohHHhKo...',
    '...oSHShHommtHohHHSoSo..',
    '...oSohSSommmHohSSooSo..',
    '...oSoHHhSmmmmRShhooSo..',
    '..oSooHHhRrtmrRHhGo.oSo.',
    '..oSooHHhRrSSrRHhho.oSo.',
    '..oSooHHhhRRrRHHhho.oSo.',
    '.oSo.oHHhhRRrRHHhho..oSo',
    '.oSo.oHHhhRRrRHHhho..oSo',
    '.oKo.oHHhhRrRRHHhho..oKo',
    '.oSo.oHHhhRrRRHHhho..oSo',
    '.oSo.oHGhhRrRRHHhho..oSo',
    '.oSo.oHHhhrRRrHHhho..oSo',
    '.oSo.oHHhhrRRrHHhho..oSo',
    '..oSooHHhhrRRrHRoho.oSo.',
    '..oSooHHhrRRrRRroho.oSo.',
    '..oSo.dHhrRRrRRroho.oSo.',
    '..oSo.oHRrRRrRRroho.oSo.',
    '..oso.oHrRRrRRrRod..oso.',
    '..oso..odRRoRRoRo...oso.',
    '.ossso.orRsrRorRo..ossso',
    '.ossso.oRorRorRo...ossso',
    '.ossso..ooso.oso...ossso',
    'ocosoco..oso.oso..ocosoc',
    '.oocoo..oosooosoo..oocoo',
    '...o...ocssscsssco...o..',
    '........ooooooooo.......',
  ],
  [
    '........oooooooo........',
    '.......oHHhhHHhgo.......',
    '......ohHHhhHHhgHo......',
    '.....ohhHHhhHHhgHHo.....',
    '....oHhhHHhSSHHgHHho....',
    '...oHHhhHHhKKSHgHHhho...',
    '....oHhgHShKKKhhHHho....',
    '....oHhgHShKKKHhHHho....',
    '....oHhgHmmKKmHhHHho....',
    '....oHhhHmeKKhehHHho....',
    '....oHGhHSKKKHShHHho....',
    '....oHhhHosKKHohHHho....',
    '....oKhhHostmhohHHhKo...',
    '...oSHShHommtHohHHSoSo..',
    '...oSohSSommmHohSSooSo..',
    '..oSooHHhSmmmmRShhooSo..',
    '.oSo.oHHhRmmmmRHhGo.oSo.',
    '.oSo.oHHhRrtmrRHhho.oSo.',
    '.oSo.oHHhhRRrRHHhho.oSo.',
    'oKo...oHHhhRrRRHHhho.oSo',
    'oSo...oHHhhRrRRHHhho.oSo',
    'oSo...oHHhhrRRrHHhho.oKo',
    'oSo...oHHhhrRRrHHhho.oSo',
    'oSo...oGHhhrRRrHHhho.oSo',
    'oSo...oHHhhRRrRHHhho.oSo',
    'oSo...oHHhhRRrRHHhho.oSo',
    'oso...oHHhhRRrRHoohooSo.',
    'ssso..oHHhrRRrRRrohooSo.',
    'ssso...oHhrRRrRRrohooSo.',
    'ssso...dHRrRRrRRrohooSo.',
    'ososo..oHrRRrRRrRohooso.',
    'osooco..orRorRorRod.oso.',
    'oco.o....dsRroRro..ossso',
    '.o.......oRroRrsRo.ossso',
    '.........oso.ooso..ossso',
    '.........oso.oosooocosoc',
    '........oosoocssscooocoo',
    '.......ocssscooooo...o..',
    '........ooooo...........',
  ],
  [
    '........oooooooo........',
    '.......oHHhhHHhgo.......',
    '......ohHHhhHHhgHo......',
    '.....ohhHHhhHHhgHHo.....',
    '....oHhhHHhSSHHgHHho....',
    '...oHHhhHHhKKSHgHHhho...',
    '....oHhgHShKKKhhHHho....',
    '....oHhgHShKKKHhHHho....',
    '....oHhgHmmKKmHhHHho....',
    '....oHhhHemKKhmhHHho....',
    '....oHGhHSKKKHShHHho....',
    '....oHhhHosKKHohHHho....',
    '....oKhhHostmhohHHhKo...',
    '...oSHShHommtHohHHSoSo..',
    '...oSohSSommmHohSSooSo..',
    '...oSoHHhSmmmmRShhooSo..',
    '..oSooHHhRrtmrRHhGo.oSo.',
    '..oSooHHhRrSSrRHhho.oSo.',
    '..oSooHHhhRRrRHHhho.oSo.',
    '.oSo.oHHhhRRrRHHhho..oSo',
    '.oSo.oHHhhRRrRHHhho..oSo',
    '.oKo.oHHhhRrRRHHhho..oKo',
    '.oSo.oHHhhRrRRHHhho..oSo',
    '.oSo.oHGhhRrRRHHhho..oSo',
    '.oSo.oHHhhrRRrHHhho..oSo',
    '.oSo.oHHhhrRRrHHhho..oSo',
    '..oSooHHhhrRRrHRoho.oSo.',
    '..oSooHHhrRRrRRroho.oSo.',
    '..oSo.dHhrRRrRRroho.oSo.',
    '..oSo.oHRrRRrRRroho.oSo.',
    '..oso.oHrRRrRRrRod..oso.',
    '..oso..odoRroRro....oso.',
    '.ossso..oRRoRRsRo..ossso',
    '.ossso.oRRsRRoRRo..ossso',
    '.ossso..oosoooso...ossso',
    'ocosoco..oso.oso..ocosoc',
    '.oocoo..oosooosoo..oocoo',
    '...o...ocssscsssco...o..',
    '........ooooooooo.......',
  ],
  [
    '........oooooooo........',
    '.......oHHhhHHhgo.......',
    '......ohHHhhHHhgHo......',
    '.....ohhHHhhHHhgHHo.....',
    '....oHhhHHhSSHHgHHho....',
    '...oHHhhHHhKKSHgHHhho...',
    '....oHhgHShKKKhhHHho....',
    '....oHhgHShKKKHhHHho....',
    '....oHhgHmmKKmHhHHho....',
    '....oHhhHmeKKhehHHho....',
    '....oHGhHSKKKHShHHho....',
    '....oHhhHosKKHohHHho....',
    '....oKhhHostmhohHHhKo...',
    '...oSHShHommtHohHHSoSo..',
    '...oSohSSommmHohSSooSo..',
    '...oSoHHhSmmmmRShho.oSo.',
    '..oSooHHhRmmmmRHhGo..oSo',
    '..oSooHHhRrtmrRHhho..oSo',
    '..oSooHHhhRRrRHHhho..oSo',
    '.oSooHHhhrRRrHHhho....oK',
    '.oSooHHhhrRRrHHhho....oS',
    '.oKooHHhhRRrRHHhho....oS',
    '.oSooHHhhRRrRHHhho....oS',
    '.oSooHHGhRRrRHHhho....oS',
    '.oSooHHhhRrRRHHhho....oS',
    '.oSooHHhhRrRRHHhho....oS',
    '..oSoHHhhRrRRHRRho....os',
    '..oSoHHhrRRrRRroho...oss',
    '..oSooHhrRRrRRroho...oss',
    '..oSodHRrRRrRRroho...oss',
    '..osooHrRRrRRrRoho..osos',
    '..oso.ooRRoRRoRod..ocoos',
    '.ossso.dRsrRorRo....o.oc',
    '.osssooRorRorRso.......o',
    '.ossso.ooso.ooso........',
    'ocosocooosoo.oso........',
    '.oocooocssscoosoo.......',
    '...o...ooooocsssco......',
    '............ooooo.......',
  ],
];
function makeKikimora(): HTMLCanvasElement {
  const col: Record<string, string> = {
    o: PAL.ink, H: PAL.night, h: PAL.dusk, g: PAL.deep, G: PAL.forest, S: PAL.slate, s: PAL.steel, K: PAL.mist,
    e: PAL.white, m: PAL.ink, t: PAL.mist, R: PAL.plum, r: PAL.umber, c: PAL.sand, d: PAL.cyan,
  };
  const { c, g } = canvas(KIKI_W * KIKI_FRAMES.length, KIKI_H);
  KIKI_FRAMES.forEach((rows, f) =>
    rows.forEach((r, y) => {
      for (let x = 0; x < r.length; x++) if (r[x] !== '.') ppx(g, f * KIKI_W + x, y, col[r[x]]);
    }),
  );
  return c;
}


/** Цвет папоротника (триумф «Купальской ночи»): 0 — бутон, 1–2 — распускается, 3 — раскрыт и сияет. */
function makeFern(): HTMLCanvasElement {
  const { c, g } = canvas(15 * 4, 15);
  for (let f = 0; f < 4; f++) {
    const ox = f * 15;
    const px = (x: number, y: number, col: string) => x >= 0 && y >= 0 && x < 15 && y < 15 && ppx(g, ox + x, y, col);
    // стебель
    for (let y = 9; y < 15; y++) px(7, y, PAL.pine);
    px(6, 12, PAL.forest);
    px(8, 11, PAL.forest);
    if (f === 0) {
      px(7, 7, PAL.red);
      px(7, 8, PAL.wine);
      px(6, 8, PAL.forest);
      px(8, 8, PAL.forest);
      continue;
    }
    const R = [0, 3, 5, 6][f];
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
      for (let r = 1; r <= R; r++) {
        const x = Math.round(7 + Math.cos(a) * r);
        const y = Math.round(7 + Math.sin(a) * r);
        px(x, y, r === R ? PAL.coral : PAL.red);
        if (r > 1 && r < R) {
          px(Math.round(x - Math.sin(a)), Math.round(y + Math.cos(a)), PAL.red);
          px(Math.round(x + Math.sin(a)), Math.round(y - Math.cos(a)), r > R / 2 ? PAL.wine : PAL.red);
        }
      }
    }
    px(7, 7, f === 3 ? PAL.white : PAL.yellow);
    px(6, 7, PAL.yellow);
    px(8, 7, PAL.yellow);
    px(7, 6, PAL.yellow);
    px(7, 8, PAL.amber);
  }
  return c;
}

/** Морда Лешего для скримера — кадры из leshy-art.ts › leshyFace. */
function makeLeshyFace(): HTMLCanvasElement {
  const col: Record<LeshyKey, string> = {
    o: PAL.ink, n: PAL.night, u: PAL.umber, p: PAL.plum, b: PAL.brick, d: PAL.deep, P: PAL.pine, f: PAL.forest,
    k: PAL.dusk, s: PAL.slate, m: PAL.mist, y: PAL.yellow, w: PAL.white, a: PAL.amber,
  };
  const frames = leshyFace();
  const { c, g } = canvas(FACE_W * frames.length, FACE_H);
  frames.forEach((rows, f) =>
    rows.forEach((r, y) => {
      for (let x = 0; x < r.length; x++) if (r[x] !== '.') ppx(g, f * FACE_W + x, y, col[r[x] as LeshyKey]);
    }),
  );
  return c;
}


function makeMadVeil(): HTMLCanvasElement {
  const { c, g } = canvas(180, 260);
  for (let y = 0; y < 260; y++) {
    for (let x = 0; x < 180; x++) {
      const d = Math.min(x, y, 179 - x, 259 - y);
      if (d < 10 || (d < 22 && (x + y) % 2 === 0) || (d < 36 && x % 2 === 0 && y % 2 === 0)) ppx(g, x, y, PAL.ink);
    }
  }
  return c;
}
