import { PAL } from '@kto/assets';
import type { Dict } from './locale';
import { apiUrl } from './net';
import { backButton, canDownload, canStory, downloadFile, shareStory } from './tg';

/**
 * Окно «Видео партии» поверх холста: ролик (смонтировал сервер, `/replay/<id>.mp4`) и кнопки — «Отправить» (готовое
 * сообщение бота с видео, выбор чата поверх игры), «В сторис», «Сохранить» (там, где Telegram это умеет), «Закрыть».
 * Видео — обычный <video> (холст не умеет), звук включается нажатием, которое окно открыло.
 */
let open: HTMLDivElement | null = null;

export interface ReplayViewOpts {
  id: string;
  t: Dict;
  onSend: () => void;
  onClose?: () => void;
}

/** Полный адрес файла ролика: сторис и сохранение Telegram берёт по https-ссылке. */
export function replayUrl(id: string, ext: 'mp4' | 'jpg'): string {
  return new URL(apiUrl(`/replay/${id}.${ext}`), location.href).href;
}

export function closeReplay(): void {
  if (!open) return;
  const v = open.querySelector('video');
  v?.pause();
  open.remove();
  open = null;
  backButton(null);
}

export function openReplay(o: ReplayViewOpts): void {
  closeReplay();
  const r = o.t.replay;
  const root = document.createElement('div');
  root.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:50',
    `background:${PAL.ink}`,
    'display:flex',
    'flex-direction:column',
    'align-items:center',
    'gap:10px',
    'padding:calc(var(--tg-top, 0px) + env(safe-area-inset-top) + 8px) 12px calc(var(--tg-bottom, 0px) + env(safe-area-inset-bottom) + 12px)',
    'box-sizing:border-box',
    'touch-action:manipulation',
  ].join(';');
  const video = document.createElement('video');
  video.src = replayUrl(o.id, 'mp4');
  video.poster = replayUrl(o.id, 'jpg');
  video.playsInline = true;
  video.loop = true;
  video.preload = 'auto';
  video.setAttribute('playsinline', '');
  video.style.cssText = 'flex:1 1 auto;min-height:0;max-width:100%;aspect-ratio:9/16;object-fit:contain;image-rendering:pixelated;border:2px solid ' + PAL.amber;
  // нажатие — пауза и снова
  video.addEventListener('click', () => (video.paused ? void video.play().catch(() => undefined) : video.pause()));
  root.appendChild(video);

  const row = document.createElement('div');
  row.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:8px;width:100%;max-width:360px;flex:0 0 auto';
  const btn = (label: string, main: boolean, on: () => void, wide = false) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = [
      "font:12px/1 'Press Start 2P', monospace",
      `color:${main ? PAL.ink : PAL.white}`,
      `background:${main ? PAL.amber : PAL.night}`,
      `border:2px solid ${main ? PAL.umber : PAL.dusk}`,
      `box-shadow:0 3px 0 ${PAL.ink}`,
      'padding:14px 6px',
      'cursor:pointer',
      'touch-action:manipulation',
      wide ? 'grid-column:1 / -1' : '',
    ].join(';');
    b.addEventListener('click', on);
    row.appendChild(b);
  };
  btn(r.send, true, o.onSend, true);
  if (canStory()) btn(r.story, false, () => shareStory(replayUrl(o.id, 'mp4'), r.storyText));
  if (canDownload()) btn(r.save, false, () => downloadFile(replayUrl(o.id, 'mp4'), 'blitz-club.mp4'));
  else if (!canStory()) btn(r.save, false, () => void window.open(replayUrl(o.id, 'mp4'), '_blank'));
  const close = () => {
    closeReplay();
    o.onClose?.();
  };
  btn(r.close, false, close, row.children.length % 2 === 1);
  root.appendChild(row);
  document.body.appendChild(root);
  open = root;
  backButton(close);
  void video.play().catch(() => undefined);
}
