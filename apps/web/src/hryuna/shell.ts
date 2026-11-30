import * as Phaser from 'phaser';
import { PAL } from '@kto/assets';
import { getAudio } from '../game/audio';
import { HryScene, H, W } from './scene';
import type { HryInit } from './scene';

/** Только целый масштаб в физических пикселях (как integerZoom в game/boot.ts, без зависимостей Массовки). */
function integerZoom(el: HTMLElement): number {
  const dpr = window.devicePixelRatio || 1;
  const k = Math.max(1, Math.floor(Math.min((el.clientWidth * dpr) / W, (el.clientHeight * dpr) / H)));
  return k / dpr;
}

async function loadPixelFont(family: string): Promise<void> {
  try {
    await Promise.race([document.fonts.load(`8px ${family}`, 'Хрюна ABC'), new Promise((r) => setTimeout(r, 2500))]);
  } catch {
    /* без веб-шрифта будет системный моноширинный */
  }
}

/**
 * Запуск «Хрюны»: тот же холст, что у Массовки (180×320, только целый масштаб, без сглаживания).
 * Используется страницей /hryuna и автономным HTML-билдом.
 */
export async function mountHryuna(el: HTMLElement, init: HryInit): Promise<() => void> {
  el.style.cssText = `position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:${PAL.ink};touch-action:none;overscroll-behavior:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)`;
  const stage = document.createElement('div');
  stage.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center';
  el.appendChild(stage);
  await loadPixelFont(init.fontFamily);
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: stage,
    width: W,
    height: H,
    pixelArt: true,
    roundPixels: true,
    antialias: false,
    backgroundColor: PAL.ink,
    banner: false,
    audio: { noAudio: true },
    disableContextMenu: true,
    scale: { mode: Phaser.Scale.NONE, zoom: integerZoom(stage) },
    input: { touch: { capture: true } },
  });
  game.scene.add('hryuna', HryScene, true, init);
  const fit = () => game.scale.setZoom(integerZoom(stage));
  const ro = new ResizeObserver(fit);
  ro.observe(stage);
  // двойной тап и щипок не зумят страницу
  const stop = (e: Event) => e.preventDefault();
  document.addEventListener('gesturestart', stop);
  document.addEventListener('dblclick', stop);
  return () => {
    ro.disconnect();
    document.removeEventListener('gesturestart', stop);
    document.removeEventListener('dblclick', stop);
    game.destroy(true);
    // уходим со страницы Хрюны — её песня не должна звучать в Массовке
    const a = getAudio();
    a.setMusic('off');
    a.setCustomMusic(null);
  };
}

export function hryInitFromUrl(fontFamily: string): HryInit {
  const q = new URLSearchParams(location.search);
  const lang = q.get('lang') === 'en' || (!q.get('lang') && !/^(ru|uk|be|kk)/i.test(navigator.language)) ? 'en' : 'ru';
  const speed = Number(q.get('speed')) || 1;
  const dev = q.has('dev');
  return { fontFamily, lang, speed: dev ? speed : 1, reveal: dev && q.has('reveal') };
}
