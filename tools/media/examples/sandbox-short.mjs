/* global window */
// Пример: «Массовка» — песочница с ИИ без сети и сервера (один HTML-файл), снимки и вертикальный ролик ru/en.
// Подготовка: pnpm --filter web standalone   (apps/web/dist/sandbox.html)
// Прогон:     pnpm media tools/media/examples/sandbox-short.mjs [--lang ru]
export default {
  name: 'sandbox-short',
  langs: ['ru', 'en'],
  base: 'apps/web/dist/sandbox.html',
  device: 'store', // 360×640 ×3 = снимки ровно 1080×1920
  storage: { 'kto:tutorial': '1', 'kto:name': 'Важный Тостер' },
  scenes: [
    {
      name: 'play',
      url: '?dev&lang={lang}',
      steps: [
        { wait: 1200 },
        { hide: '.kto-dev-toggle' }, // кнопка dev не нужна на снимках
        { shot: 'menu' },
        { tap: '.kto-play' },
        { waitFor: () => window.__kto?.game?.scene.getScene('game')?.sim?.phase === 'play', timeout: 30_000 },
        { record: 'match' }, // холст + звук игры
        { wait: 4000 },
        { shot: 'crowd' },
        { wait: 10_000 },
        { stop: 'match' },
      ],
    },
  ],
  edit: [
    {
      make: 'vertical',
      name: 'short',
      safe: 'both', // надписи не залезут под кнопки TikTok и Shorts
      bg: 'night',
      parts: [
        { clip: 'match', from: 0, to: 6, top: { ru: '32 человечка.\nЧетверо — актёры', en: '32 extras.\n4 are actors' }, cover: 2 },
        { clip: 'match', from: 6, to: 13, speed: 1.5, bottom: { ru: 'Спрячься в массовке', en: 'Hide in the crowd' } },
        { card: { image: 'crowd', title: 'BE NOBODY', sub: 'benobody.app', foot: { ru: 'Играй с друзьями', en: 'Play with friends' } }, dur: 3 },
      ],
    },
    { make: 'poster', name: 'store-1', image: 'crowd', caption: { ru: 'Спрячься в толпе', en: 'Hide in the crowd' }, sub: { ru: 'и вычисли актёров', en: 'and spot the actors' } },
    { make: 'card', name: 'og', format: 'og', image: 'crowd', imageHeight: 0.6, title: 'BE NOBODY', size: 40, gap: 16 },
    {
      make: 'text',
      name: 'short-captions',
      fields: {
        'YouTube Shorts: название': { ru: 'Спрячься в массовке — тебя вычисляют друзья', en: 'Hide in the crowd — your friends are hunting you' },
        'TikTok: подпись': { ru: 'Кто из 32 человечков — твой друг? 🎬 benobody.app', en: 'Which of the 32 extras is your friend? 🎬 benobody.app' },
      },
    },
  ],
};
