/**
 * Тексты бота «Блиц-клуба» — тон шахматного клуба: «партия», «стол», «разряд», «задачник».
 * Разметка — только <b>. Лимиты Telegram проверяет test/bot.test.ts.
 */
export type BotLang = 'ru' | 'en';

interface BotText {
  name: string;
  short: string;
  description: string;
  commands: { command: string; description: string }[];
  menu: string;
  start: string;
  play: string;
  friends: string;
  invite: (code: string) => string;
  join: string;
  challenge: (nick: string, ms: string) => string;
  accept: string;
  challengeDone: (nick: string, ms: string, mine: string, won: boolean) => string;
  /** Подпись к картинке: результат принявшего вызов (owner — автор вызова). */
  challengeCard: (nick: string, ms: string, owner: string, ownerMs: string) => string;
  /** Подпись к картинке Задачника дня. */
  dailyCard: (nick: string, ms: string, place: number, of: number) => string;
  solve: string;
  /** Подпись к «Видео партии»: место за столом, счёт, самый быстрый ход. */
  replayCard: (nick: string, place: number, score: string, ms: string) => string;
  remind: (days: number) => string;
  stickers: (n: number) => string;
  addPack: string;
  noPack: string;
  inlineTitle: string;
  inlineDesc: string;
  inlineText: string;
  help: string;
}

export const BOT_TEXT: Record<BotLang, BotText> = {
  ru: {
    name: 'Блиц-клуб',
    short: 'Шахматные задачи на скорость: кто первым решил — забрал раунд. До 4 игроков, партия — 5 минут.',
    description:
      'Блиц-клуб — шахматные задачи наперегонки.\n\nВсе видят одну позицию. Кто первым нашёл ход — забирает раунд, и сразу следующая задача. До 7 очков, партия — около 5 минут.\n\nЗадачник дня, разряды от новичка до гроссмейстера, серия дней, мемные стикеры и статусы. Играйте с друзьями за одним столом или против клубных ботов.',
    commands: [
      { command: 'play', description: 'Сыграть партию' },
      { command: 'friends', description: 'Стол для друзей' },
      { command: 'daily', description: 'Задачник дня' },
      { command: 'stickers', description: 'Мой стикерпак' },
      { command: 'help', description: 'Правила клуба' },
    ],
    menu: 'Играть',
    start: '<b>Добро пожаловать в Блиц-клуб!</b>\n\nВсе за столом видят одну задачу. Нашёл ход первым — раунд твой. Ошибся — доска замерзает на 3 секунды, тапай по льду, чтобы разбить его быстрее.\n\nПервая партия — разминка с клубными ботами.',
    play: 'Сыграть',
    friends: 'Позвать друзей',
    invite: (code) => `<b>Стол ${code}</b> ждёт игроков. Партия до 7 очков, задачи наперегонки.`,
    join: 'Сесть за стол',
    challenge: (nick, ms) => `Вызов от <b>${nick}</b>: 5 задач за ${ms}. Сможешь быстрее?`,
    accept: 'Принять вызов',
    challengeCard: (nick, ms, owner, ownerMs) => `Вызов от <b>${owner}</b>: ${ownerMs}. Ответ — <b>${nick}</b>: ${ms}. Сможешь быстрее обоих?`,
    dailyCard: (nick, ms, place, of) => `Задачник дня. <b>${nick}</b>: ${ms}, место ${place} из ${of}. Побьёшь?`,
    solve: 'Решить задачник',
    replayCard: (nick, place, score, ms) => `${place === 1 ? 'Победа' : `${place} место`} в Блиц-клубе — <b>${nick}</b>, ${score}. Самый быстрый ход — ${ms}. Обгонишь?`,
    challengeDone: (nick, ms, mine, won) => (won ? `Вызов принят — <b>${nick}</b>: ${ms} против твоих ${mine}. Твоё время устояло!` : `Вызов принят — <b>${nick}</b>: ${ms} против твоих ${mine}. Быстрее тебя! Реванш?`),
    remind: (days) => `Серия — <b>${days} дн.</b> подряд. Сегодня ещё ни одной партии: Задачник дня займёт пару минут.`,
    stickers: (n) => (n === 1 ? 'В твоём стикерпаке новый стикер.' : `В твоём стикерпаке новые стикеры: ${n}.`),
    addPack: 'Открыть стикерпак',
    noPack: 'Стикерпак появится после первой партии.',
    inlineTitle: 'Позвать в Блиц-клуб',
    inlineDesc: 'Шахматные задачи наперегонки',
    inlineText: '<b>Блиц-клуб</b>: шахматные задачи наперегонки. Кто первым найдёт ход?',
    help: '<b>Правила клуба</b>\n\n• Все видят одну задачу, у каждого — своя доска.\n• Первый верный ход до мата или выигрыша — раунд твой, +1 очко. Решил быстрее 3 секунд — ещё +1.\n• Ошибся — доска замерзает на 3 секунды (тапы по льду разбивают его быстрее), вторая ошибка — до конца раунда ждёшь.\n• Особые раунды: «Молния», «Туман», «Найди фигуру», «Матчбол».\n• Сильному игроку — фора: доска открывается ему чуть позже.\n• Задачник дня — 5 задач, одни на всех, одна попытка в сутки.',
  },
  en: {
    name: 'Blitz Club',
    short: 'Speed chess puzzles: first to solve takes the round. Up to 4 players, 5-minute games.',
    description:
      'Blitz Club is a chess puzzle race.\n\nEveryone sees the same position. Find the move first to take the round, and the next puzzle starts right away. First to 7 points, about 5 minutes a game.\n\nDaily puzzle set, ranks from novice to grandmaster, day streaks, meme stickers and statuses. Play friends at one table or the club bots.',
    commands: [
      { command: 'play', description: 'Play a game' },
      { command: 'friends', description: 'Table for friends' },
      { command: 'daily', description: 'Daily puzzles' },
      { command: 'stickers', description: 'My sticker pack' },
      { command: 'help', description: 'Club rules' },
    ],
    menu: 'Play',
    start: '<b>Welcome to Blitz Club!</b>\n\nEveryone at the table sees the same puzzle. Find the move first and the round is yours. A wrong move freezes your board for 3 seconds — tap the ice to break it faster.\n\nYour first game is a warm-up with the club bots.',
    play: 'Play',
    friends: 'Invite friends',
    invite: (code) => `<b>Table ${code}</b> is waiting for players. First to 7, puzzles at speed.`,
    join: 'Join the table',
    challenge: (nick, ms) => `<b>${nick}</b> solved 5 puzzles in ${ms}. Can you beat it?`,
    accept: 'Accept challenge',
    challengeCard: (nick, ms, owner, ownerMs) => `Challenge from <b>${owner}</b>: ${ownerMs}. Answer from <b>${nick}</b>: ${ms}. Can you beat them both?`,
    dailyCard: (nick, ms, place, of) => `Daily puzzles. <b>${nick}</b>: ${ms}, place ${place} of ${of}. Can you beat it?`,
    solve: 'Solve today',
    replayCard: (nick, place, score, ms) => `${place === 1 ? 'Victory' : `Place ${place}`} in Blitz Club for <b>${nick}</b>, ${score}. Fastest move: ${ms}. Can you beat it?`,
    challengeDone: (nick, ms, mine, won) => (won ? `<b>${nick}</b> took your challenge: ${ms} vs your ${mine}. Your time stands!` : `<b>${nick}</b> took your challenge and was faster: ${ms} vs your ${mine}. Rematch?`),
    remind: (days) => `Your streak is <b>${days} days</b>. No games today yet: the daily puzzles take a couple of minutes.`,
    stickers: (n) => (n === 1 ? 'A new sticker is in your pack.' : `New stickers in your pack: ${n}.`),
    addPack: 'Open sticker pack',
    noPack: 'Your sticker pack appears after your first game.',
    inlineTitle: 'Invite to Blitz Club',
    inlineDesc: 'Chess puzzles at speed',
    inlineText: '<b>Blitz Club</b>: a chess puzzle race. Who finds the move first?',
    help: '<b>Club rules</b>\n\n• Everyone sees the same puzzle on their own board.\n• First correct line takes the round, +1 point. Under 3 seconds: +1 more.\n• A wrong move freezes your board for 3 seconds (tap the ice to break it faster), a second one sits you out for the round.\n• Special rounds: Lightning, Fog, Find the piece, Match point.\n• Stronger players get a handicap: their board opens a bit later.\n• Daily puzzles: 5 puzzles, the same for everyone, one try a day.',
  },
};

/** Время для сообщений: 12.4 с, 1:05. */
export function fmtMs(ms: number, lang: BotLang): string {
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)} ${lang === 'ru' ? 'с' : 's'}`;
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
}
