import { spawn } from 'node:child_process';
import { renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initFont } from '../../blitz-web/src/font';
import { setCanvasFactory } from '../../blitz-web/src/gfx';
import { REPLAY_FPS, Replay, wavBytes } from '../../blitz-web/src/replay';
import type { ReplayIn } from '../../blitz-web/src/replay';

/**
 * Монтаж «Видео партии» на сервере: кадры рисует тот же код, что на телефоне (apps/blitz-web/src/replay.ts),
 * холсты — @napi-rs/canvas, звук — тот же синтез в OfflineAudioContext (node-web-audio-api), склейка — ffmpeg:
 * 360×640 → целое увеличение ×2 без сглаживания (720×1280), H.264 + AAC, faststart. Обложка — JPEG крючка.
 * Работает в отдельном процессе (replay-worker.ts), чтобы монтаж не отнимал процессор у столов.
 */
export const OUT_ZOOM = 2;

export interface RenderOpts {
  /** Папка со шрифтом Press Start 2P (woff, кириллица и латиница). */
  fonts: string;
  /** Куда класть временные файлы (звук). */
  tmp: string;
  ffmpeg?: string;
}

export interface Rendered {
  ms: number;
  bytes: number;
  duration: number;
}

type Napi = typeof import('@napi-rs/canvas');
let napi: Napi | null = null;

async function init(fonts: string): Promise<Napi> {
  if (napi) return napi;
  const n = await import('@napi-rs/canvas');
  n.GlobalFonts.registerFromPath(join(fonts, 'press-start-2p-cyrillic-400-normal.woff'), 'Press Start 2P');
  n.GlobalFonts.registerFromPath(join(fonts, 'press-start-2p-latin-400-normal.woff'), 'Press Start 2P Latin');
  setCanvasFactory((w, h) => n.createCanvas(w, h) as unknown as HTMLCanvasElement);
  // Skia берёт недостающие буквы из второго шрифта (кириллица — первый, латиница — второй)
  initFont("'Press Start 2P', 'Press Start 2P Latin'");
  napi = n;
  return n;
}

/** Запустить программу без shell и дождаться выхода; stdin — поток кадров (если нужен). */
function run(cmd: string, args: string[], feed?: (w: NodeJS.WritableStream) => Promise<void>): Promise<void> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { stdio: [feed ? 'pipe' : 'ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr!.on('data', (d: Buffer) => (err = (err + String(d)).slice(-2000)));
    p.on('error', fail);
    p.on('close', (c) => (c === 0 ? ok() : fail(new Error(`${cmd}: код ${c}: ${err.trim().split('\n').pop() ?? ''}`))));
    if (feed)
      feed(p.stdin!).then(
        () => p.stdin!.end(),
        (e: unknown) => {
          p.kill('SIGKILL');
          fail(e);
        },
      );
  });
}

/** Смонтировать ролик в `<base>.mp4` и обложку `<base>.jpg` (сначала во временные — потом разом переименовать). */
export async function renderReplay(inp: ReplayIn, base: string, o: RenderOpts): Promise<Rendered> {
  const t0 = performance.now();
  const n = await init(o.fonts);
  const { OfflineAudioContext } = await import('node-web-audio-api');
  const tag = `${process.pid}-${Date.now()}`;
  const wav = join(o.tmp, `replay-${tag}.wav`);
  const mp4 = `${base}.tmp-${tag}.mp4`;
  const jpg = `${base}.tmp-${tag}.jpg`;
  try {
    // звук — по отдельному экземпляру сцены: кадры и звук не делят состояние
    const sound = await new Replay(null, inp).sound((c, l, r) => new OfflineAudioContext(c, l, r) as unknown as OfflineAudioContext);
    writeFileSync(wav, wavBytes(sound as unknown as AudioBuffer));
    const r = new Replay(null, inp);
    const w = r.gx.c.width;
    const h = r.gx.c.height;
    let cover: Buffer | null = null;
    await run(
      o.ffmpeg ?? 'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-framerate', String(REPLAY_FPS), '-i', '-',
        '-i', wav,
        '-vf', `scale=${w * OUT_ZOOM}:${h * OUT_ZOOM}:flags=neighbor,format=yuv420p`,
        // ultrafast: пиксельная картинка почти не теряет, а монтаж в разы быстрее; один поток — не мешать соседям
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23', '-threads', '1',
        // громкость роликов (около −15 LUFS, пики около −2 dBTP — замер на партиях против ботов): синтез «пиковый»,
        // поэтому сжать и поднять компрессором, сверху — ограничитель без автоуровня
        '-af', 'acompressor=threshold=-30dB:ratio=6:attack=2:release=80:makeup=14,alimiter=limit=0.8:level=disabled:attack=1:release=40',
        '-c:a', 'aac', '-b:a', '128k', '-ar', '48000',
        '-shortest', '-movflags', '+faststart', '-f', 'mp4', mp4,
      ],
      async (stdin) => {
        for (let i = 0; i < r.frames; i++) {
          r.frame(i);
          const px = r.gx.g.getImageData(0, 0, w, h).data;
          if (i === r.cover) {
            const big = n.createCanvas(w * OUT_ZOOM, h * OUT_ZOOM);
            const g = big.getContext('2d');
            g.imageSmoothingEnabled = false;
            g.drawImage(r.gx.c as unknown as import('@napi-rs/canvas').Canvas, 0, 0, w * OUT_ZOOM, h * OUT_ZOOM);
            cover = big.toBuffer('image/jpeg', 85);
          }
          if (!stdin.write(Buffer.from(px.buffer, px.byteOffset, px.byteLength))) await new Promise((ok) => stdin.once('drain', ok));
        }
      },
    );
    if (!cover) throw new Error('нет обложки');
    writeFileSync(jpg, cover);
    renameSync(jpg, `${base}.jpg`);
    renameSync(mp4, `${base}.mp4`);
    return { ms: Math.round(performance.now() - t0), bytes: statSync(`${base}.mp4`).size, duration: r.end };
  } finally {
    for (const f of [wav, mp4, jpg]) rmSync(f, { force: true });
  }
}
