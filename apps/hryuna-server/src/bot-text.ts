/**
 * Тексты бота «Хрюны» (оформление — тред «бот: визуалы и тексты», 01.12.2026). Лимиты Telegram: имя ≤ 64,
 * short ≤ 120, description ≤ 512, сообщение ≤ 4096 (проверяет test/bot.test.ts). HTML: только <b>.
 */
export type BotLang = 'ru' | 'en';

export const BOT_TEXT = {
  ru: {
    name: 'Хрюна',
    short: 'Пиксельная стратегия на 2–4 телефона: поросята строят дом, копают трюфели и отбиваются от волков.',
    description:
      'Хрюна — пиксельная стратегия в реальном времени для компании на 2–4 телефона. Три поросёнка, одна ферма: строй дом из соломы, хвороста или кирпича, копай трюфели хрюкомбайнами, собирай вилочников, пращников и кабанов. Победит последний целый дом на ферме.\n\n🐷 Четыре клана со своими силами\n🐺 Матёрый Волк: свалишь его — получишь награду\n👥 Позови друзей ссылкой, пустые места займут боты\n\nЖми «Играть» — матч начнётся сразу, прямо в Telegram.',
    menu: 'Играть',
    commands: [
      { command: 'start', description: 'Играть в Хрюну' },
      { command: 'friends', description: 'Позвать друзей в комнату' },
      { command: 'help', description: 'Как играть' },
    ],
    start:
      '🐷 <b>Хрюна</b> — битва поросят за трюфели.\n\nСтрой дом, копай трюфели, собирай армию и отбивайся от волков и соседей. Победит последний целый дом на ферме.\n\nИграй против ботов или позови до трёх друзей: пустые места займут боты.',
    startButtons: ['▶️ Играть', '👥 С друзьями'],
    friends: '👥 Открой «С друзьями», создай комнату и нажми «Позвать друзей» — ссылка придёт в любой чат. Пустые места займут боты.',
    help: '<b>Как играть</b>\n\n• Тап по своим — выбрать, по земле — идти, по чужим — атаковать.\n• Хрюкомбайны копают трюфели: это деньги на стройку и армию.\n• Строй внизу экрана: заказ, ждёшь, тап по готовому — и ставишь у базы.\n• Улучшай дом: солома, хворост, кирпич открывают новые войска.\n• Победа — последний целый дом на ферме. Берегись Матёрого Волка.',
    invite: '🐷 Зову в Хрюну: битва поросят за трюфели. Заходи в мою комнату!',
    inviteButton: 'Войти в комнату',
    // inline-режим (@бот в любом чате): карточки
    openApp: 'Открыть Хрюну',
    lobbyTitle: 'Собрать комнату',
    lobbyDesc: 'Все, кто нажмёт «Войти», попадут в одну комнату',
    lobbyText: '🐷 <b>Хрюна</b>: собираю комнату на 2–4 телефона! Жми «Войти» — сыграем вместе, пустые места займут боты.',
    roomTitle: 'Комната {code}',
    roomDesc: 'Позвать в эту комнату',
    playTitle: 'Позвать в Хрюну',
    playDesc: 'Пиксельная стратегия прямо в Telegram',
    playText: '🐷 <b>Хрюна</b> — битва поросят за трюфели. Пиксельная стратегия на 2–4 телефона прямо в Telegram.',
    playButton: '▶️ Играть',
  },
  en: {
    name: 'Dunesty',
    short: 'Pixel real-time strategy for 2–4 phones: piglets build a house, dig truffles and fight off wolves.',
    description:
      'Dunesty is a pixel real-time strategy for 2–4 phones. Three little pigs, one farm: build a house of straw, sticks or bricks, dig truffles with Snoutvesters, raise pitchforks, slingers and boars. The last house standing wins.\n\n🐷 Four clans, each with its own perk\n🐺 The Alpha Wolf: take him down for a reward\n👥 Invite friends with a link, bots fill the empty seats\n\nTap Play and the match starts right away, right inside Telegram.',
    menu: 'Play',
    commands: [
      { command: 'start', description: 'Play Dunesty' },
      { command: 'friends', description: 'Invite friends to a room' },
      { command: 'help', description: 'How to play' },
    ],
    start:
      '🐷 <b>Dunesty</b>: piglets fight for truffles.\n\nBuild a house, dig truffles, raise an army and fight off wolves and neighbours. The last house standing wins.\n\nPlay against bots or invite up to three friends: bots fill the empty seats.',
    startButtons: ['▶️ Play', '👥 With friends'],
    friends: '👥 Open “With friends”, create a room and tap “Invite friends” to send the link to any chat. Bots fill the empty seats.',
    help: '<b>How to play</b>\n\n• Tap your pigs to select, ground to move, enemies to attack.\n• Harvesters dig truffles: money for buildings and troops.\n• Build from the bottom panel: order, wait, tap when ready and place near base.\n• Upgrade your house: straw, sticks, brick unlock new troops.\n• Win by having the last house standing. Beware the Alpha Wolf.',
    invite: '🐷 Join me in Dunesty: piglets fight for truffles. Come to my room!',
    inviteButton: 'Join the room',
    openApp: 'Open Dunesty',
    lobbyTitle: 'Gather a room',
    lobbyDesc: 'Everyone who taps “Join” lands in the same room',
    lobbyText: '🐷 <b>Dunesty</b>: gathering a room for 2–4 phones! Tap “Join” and let’s play, bots fill the empty seats.',
    roomTitle: 'Room {code}',
    roomDesc: 'Invite to this room',
    playTitle: 'Invite to Dunesty',
    playDesc: 'Pixel strategy right inside Telegram',
    playText: '🐷 <b>Dunesty</b>: piglets fight for truffles. Pixel real-time strategy for 2–4 phones, right inside Telegram.',
    playButton: '▶️ Play',
  },
} as const;
