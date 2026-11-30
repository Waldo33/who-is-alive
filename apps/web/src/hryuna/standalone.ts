import { hryInitFromUrl, mountHryuna } from './shell';

/** Точка входа автономного HTML-билда «Хрюны» (превью на телефоне без деплоя). */
void mountHryuna(document.getElementById('app')!, hryInitFromUrl('"Press Start 2P", monospace'));
