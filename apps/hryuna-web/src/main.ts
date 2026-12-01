import { mountMenu, pickLang } from './menu';
import { hryInitFromUrl, mountHryuna } from './shell';

/**
 * Точка входа клиента «Хрюны»: и сайт (dunesty.benobody.app), и однофайловое превью.
 * Главное меню → «Играть» → выбор клана и матч → «Меню» в итогах — обратно.
 */
const el = document.getElementById('app')!;
const FONT = '"Press Start 2P", monospace';

function menu(lang: 'ru' | 'en'): void {
  const close = mountMenu(el, {
    lang,
    onPlay: (l) => {
      close();
      let stop: (() => void) | null = null;
      void mountHryuna(el, {
        ...hryInitFromUrl(FONT, l),
        onExit: () => {
          // выход из обработчика Phaser: уничтожать игру — после текущего кадра
          setTimeout(() => {
            stop?.();
            menu(l);
          }, 0);
        },
      }).then((s) => (stop = s));
    },
  });
}

menu(pickLang());
