// Пример: «Блиц-клуб» — локальные сервер и сайт (вход dev без Telegram), снимки меню и партии с клубными ботами,
// запись партии со звуком и вертикальный ролик с подписями и карточкой бота.
// Прогон: pnpm media tools/media/examples/blitz-match.mjs [--lang ru]
// Серверы поднимутся сами (если :8290 и :3140 ещё не отвечают) и погаснут в конце.
const app = 'window.__blitz';

export default {
  name: 'blitz-match',
  langs: ['ru', 'en'],
  serve: [
    { cmd: ['pnpm', '--filter', '@kto/blitz-server', 'dev'], url: 'http://localhost:8290/health' },
    { cmd: ['pnpm', '--filter', '@kto/blitz-web', 'dev'], url: 'http://localhost:3140/' },
  ],
  base: 'http://localhost:3140/',
  device: 'store',
  scenes: [
    {
      name: 'match',
      url: '?dev&name=Аня&id=7001&lang={lang}',
      steps: [
        { waitFor: `${app}?.screen === 'menu'`, timeout: 30_000 },
        { wait: 800 },
        { shot: 'menu' },
        { unlock: true }, // звук клуба включается первым касанием
        { eval: `${app}.send({ t: 'play' })` }, // «Играть»: стол с клубными ботами
        { waitFor: `${app}.screen === 'match'`, timeout: 30_000 },
        { record: 'game' },
        { wait: 6000 },
        { shot: 'board' },
        { wait: 14_000 },
        { stop: 'game' },
      ],
    },
  ],
  edit: [
    {
      make: 'vertical',
      name: 'short',
      safe: 'both',
      // игра 360×640 на весь кадр (×3) уходит под кнопки TikTok/Shorts справа и подпись снизу — а там край доски.
      // Берём игроков и доску без подсказки (crop) и растягиваем на всю коробку box: слева можно до края
      // (там у площадок ничего нет), справа — до кнопок (x 890), по высоте — от надписи до подписи (440…1500).
      // scale: 'fill' — ×2.45 с чёткими пикселями вместо ×2. Проверка — красные поля на short.sheet.png
      parts: [
        { clip: 'game', from: 0, to: 8, crop: [0, 60, 360, 432], box: [0, 440, 890, 1060], scale: 'fill', top: { ru: 'Мат в 1. Успеешь?', en: 'Mate in 1. Fast?' }, cover: 3 },
        { clip: 'game', from: 8, to: 18, speed: 1.25, crop: [0, 60, 360, 432], box: [0, 440, 890, 1060], scale: 'fill', top: { ru: 'Кто первый — тот забрал', en: 'First one takes it' } },
        { card: { image: 'menu', title: { ru: 'Ищи в Telegram', en: 'Find in Telegram' }, sub: '@blitzclubchess_bot' }, dur: 3.5 },
      ],
    },
    { make: 'poster', name: 'preview-1', image: 'board', caption: { ru: 'Задачи наперегонки', en: 'Puzzle race' }, sub: { ru: 'с друзьями в Telegram', en: 'with friends in Telegram' } },
  ],
};
