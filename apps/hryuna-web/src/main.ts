import { hryInitFromUrl, mountHryuna } from './shell';

/** Точка входа клиента «Хрюны»: и сайт (hryuna.benobody.app), и однофайловое превью. */
void mountHryuna(document.getElementById('app')!, hryInitFromUrl('"Press Start 2P", monospace'));
