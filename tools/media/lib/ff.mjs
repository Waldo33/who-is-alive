// ffmpeg: ровные 30 к/с, части вертикали, склейка, громкость под площадки, обложка, лист кадров для проверки глазами.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fit } from './presets.mjs';

const FPS = 30;
const run = (args) => execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
const H264 = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', String(FPS)];
const AAC = ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'];

/** Размер, длительность, есть ли звук. */
export function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffprobe ${file}: ${r.stderr}`);
  const j = JSON.parse(r.stdout);
  const v = j.streams.find((s) => s.codec_type === 'video');
  return { w: v?.width ?? 0, h: v?.height ?? 0, dur: Number(j.format?.duration ?? 0), audio: j.streams.some((s) => s.codec_type === 'audio') };
}

export function parseLoudness(log) {
  const match = Array.from(log.matchAll(/\{[^{}]*"input_i"\s*:[^{}]*\}/g)).pop();
  if (!match) throw new Error('FFmpeg не вернул JSON loudnorm');
  return JSON.parse(match[0]);
}

/** Громкость по EBU R128: { i: LUFS, tp: пик dBTP } или null, если звука нет. */
export function loudness(file) {
  if (!probe(file).audio) return null;
  const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) throw new Error('Сбой замера громкости FFmpeg', { cause: r.error });
  // Сводка FFmpeg может идти после JSON. Для тишины сохраняем -Infinity.
  const j = parseLoudness(r.stderr);
  const level = (value) => value === '-inf' ? -Infinity : Number(value);
  return { i: level(j.input_i), tp: level(j.input_tp) };
}

/** Звук записи: { file, offset } → входы и фильтр для ffmpeg (задержка, если звук появился позже картинки). */
function audioIn(audio, idx) {
  if (!audio) return { ins: [], map: ['-an'] };
  const ms = Math.round((audio.offset ?? 0) * 1000);
  return {
    ins: ['-i', audio.file],
    map: ['-filter_complex', `[${idx}:a]${ms > 0 ? `adelay=${ms}:all=1,` : ''}aresample=48000[a]`, '-map', '0:v', '-map', '[a]', ...AAC],
  };
}

/** webm из MediaRecorder (картинка) + звук → mp4 30 к/с, размер как у холста. */
export function fromRecorder(webm, audio, out) {
  const a = audioIn(audio, 1);
  run(['-fflags', '+genpts', '-i', webm, ...a.ins, '-vf', `fps=${FPS}`, ...H264, ...a.map, '-movflags', '+faststart', out]);
}

/** Кадры CDP screencast (список concat с длительностями) + звук → mp4 30 к/с. */
export function fromFrames(list, audio, out) {
  const a = audioIn(audio, 1);
  run(['-f', 'concat', '-safe', '0', '-i', list, ...a.ins, '-vf', `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2`, ...H264, ...a.map, '-movflags', '+faststart', out]);
}

/**
 * Одна часть вертикали W×H: кусок ролика или картинка, вписанные в коробку (пиксели — целым увеличением),
 * фон, надписи (прозрачный PNG поверх), ускорение. Звук — свой или тишина: у всех частей одинаковые потоки для склейки.
 */
export function part({ src, image, from = 0, to, dur, crop, box, W, H, bg, overlay, speed = 1, scale = 'pixel', out }) {
  const info = probe(src);
  const sw = crop ? crop[2] : info.w;
  const sh = crop ? crop[3] : info.h;
  const [bx, by, bw, bh] = box ?? [0, 0, W, H];
  const f = fit(sw, sh, bw, bh, scale);
  const x = bx + Math.floor((bw - f.w) / 2);
  const y = by + Math.floor((bh - f.h) / 2);
  const len = image ? dur : ((to ?? info.dur) - from) / speed;
  if (!(len > 0)) throw new Error(`часть ${src}: длительность ${len}`);
  const ins = image ? ['-loop', '1', '-framerate', String(FPS), '-t', String(len), '-i', src] : ['-ss', String(from), ...(to != null ? ['-to', String(to)] : []), '-i', src];
  let n = 1;
  if (overlay) {
    ins.push('-loop', '1', '-framerate', String(FPS), '-t', String(len), '-i', overlay);
    n++;
  }
  const hasAudio = !image && info.audio;
  const aIdx = hasAudio ? '0:a' : `${n}:a`;
  if (!hasAudio) ins.push('-f', 'lavfi', '-t', String(len), '-i', 'anullsrc=r=48000:cl=stereo');
  const v = [
    `[0:v]${crop ? `crop=${crop[2]}:${crop[3]}:${crop[0]}:${crop[1]},` : ''}setpts=(PTS-STARTPTS)/${speed},fps=${FPS},${f.pre ? `scale=iw*${f.pre}:ih*${f.pre}:flags=neighbor,` : ''}scale=${f.w}:${f.h}:flags=${f.flags},setsar=1`,
    `pad=${W}:${H}:${x}:${y}:color=${bg}[base]`,
  ].join(',');
  const fc = [v];
  fc.push(overlay ? '[base][1:v]overlay=0:0:format=auto,format=yuv420p[v]' : '[base]format=yuv420p[v]');
  // atempo — от 0.5 до 2 за звено
  const tempo = [];
  for (let s = speed; Math.abs(s - 1) > 1e-6; ) {
    const k = Math.min(2, Math.max(0.5, s));
    tempo.push(`atempo=${k}`);
    s /= k;
  }
  fc.push(`[${aIdx}]${tempo.length ? tempo.join(',') + ',' : ''}aresample=48000,aformat=channel_layouts=stereo,apad[a]`);
  run([...ins, '-filter_complex', fc.join(';'), '-map', '[v]', '-map', '[a]', '-t', String(len), ...H264, ...AAC, out]);
  return { len, scale: f };
}

/** Склеить части (одинаковые потоки) в один ролик. */
export function concat(parts, out) {
  const ins = parts.flatMap((p) => ['-i', p]);
  const fc = parts.map((_, i) => `[${i}:v][${i}:a]`).join('') + `concat=n=${parts.length}:v=1:a=1[v][a]`;
  run([...ins, '-filter_complex', fc, '-map', '[v]', '-map', '[a]', ...H264, ...AAC, '-movflags', '+faststart', out]);
}

/**
 * Громкость под площадки: Shorts/TikTok/Reels ≈ −14 LUFS, пик ≤ −1 dBTP. Синтез игры «пиковый» (щелчки, удары,
 * разница пик/среднее ~20 дБ): мягко сжать, поднять громкость и срезать пики лимитером; сколько «съел» лимитер —
 * измерить и добавить (до 4 попыток, точность ±0.5 LU). loudnorm в один-два прохода тут недотягивает до цели.
 */
export function normalize(inp, out, target = -14) {
  const pre = `${out}.pre.wav`;
  run(['-i', inp, '-vn', '-af', 'acompressor=threshold=-24dB:ratio=4:attack=2:release=60:makeup=2,aresample=48000', pre]);
  const base = loudness(pre);
  if (!base || !Number.isFinite(base.i)) {
    // тишина: громкость не меряется — оставляем как есть
    run(['-i', inp, '-c', 'copy', out]);
    rmSync(pre, { force: true });
    return null;
  }
  let gain = target - base.i;
  let got = null;
  for (let k = 0; k < 4; k++) {
    run(['-i', inp, '-i', pre, '-map', '0:v?', '-map', '1:a', '-c:v', 'copy', '-af', `volume=${gain.toFixed(2)}dB,alimiter=limit=0.75:attack=5:release=50:level=false`, ...AAC, '-movflags', '+faststart', out]);
    got = loudness(out);
    if (Math.abs(got.i - target) <= 0.5) break;
    gain += target - got.i;
  }
  rmSync(pre, { force: true });
  return got;
}

/** Кадр в момент t → jpg (обложка). */
export function frameAt(file, t, out) {
  run(['-ss', String(t), '-i', file, '-frames:v', '1', '-q:v', '2', out]);
}

/**
 * Лист кадров: n кадров через равные промежутки, сеткой, с временем на каждом и полупрозрачными красными полями
 * безопасной зоны — чтобы проверить ролик одним взглядом (Read картинки), не открывая видео.
 */
export function sheet(file, out, { n = 12, cols = 6, safe = null, width = 270 } = {}) {
  const { w, h, dur } = probe(file);
  const boxes = [];
  if (safe) {
    const z = [
      [0, 0, w, safe.top],
      [0, h - safe.bottom, w, safe.bottom],
      [0, safe.top, safe.left, h - safe.top - safe.bottom],
      [w - safe.right, safe.top, safe.right, h - safe.top - safe.bottom],
    ].filter((b) => b[2] > 0 && b[3] > 0);
    for (const [x, y, bw, bh] of z) boxes.push(`drawbox=x=${x}:y=${y}:w=${bw}:h=${bh}:color=red@0.22:t=fill`);
  }
  const dir = mkdtempSync(join(tmpdir(), 'sheet-'));
  for (let i = 0; i < n; i++) {
    const t = (dur * (i + 0.5)) / n;
    const label = `${t.toFixed(1)} s`;
    const vf = [...boxes, `scale=${width}:-2:flags=area`, `drawtext=text='${label}':x=6:y=6:fontsize=18:fontcolor=white:box=1:boxcolor=black@0.6:boxborderw=4`];
    run(['-ss', t.toFixed(3), '-i', file, '-vf', vf.join(','), '-frames:v', '1', join(dir, `${String(i).padStart(3, '0')}.png`)]);
  }
  run(['-framerate', '1', '-i', join(dir, '%03d.png'), '-vf', `tile=${cols}x${Math.ceil(n / cols)}:padding=4:color=black`, '-frames:v', '1', out]);
  rmSync(dir, { recursive: true, force: true });
}

/** Картинка → картинка другого размера (обложка из PNG и т.п.). */
export function toJpg(png, out) {
  run(['-i', png, '-q:v', '2', out]);
}
