/**
 * Сборка банка задач «Блиц-клуба» из базы Lichess (CC0, https://database.lichess.org/#puzzles).
 * CSV (распакованный) — на вход, JSON — на выход:
 *   curl -sL https://database.lichess.org/lichess_db_puzzle.csv.zst | zstd -dc | \
 *     pnpm --filter @kto/blitz-core bank -- data/bank.json
 * Без сети в среде агента — запускает workflow `blitz-bank.yml`, банк приезжает артефактом.
 *
 * Отбор: популярные и устоявшиеся задачи (Popularity ≥ 80, NbPlays ≥ 300, RatingDeviation ≤ 90), решение — не
 * длиннее трёх своих ходов, рейтинг 400–2300; по ведру в 50 пунктов рейтинга — не больше PER_BUCKET задач
 * (выборка резервуаром с зерном — один и тот же CSV даёт один и тот же банк).
 */
import { createInterface } from 'node:readline';
import { writeFileSync } from 'node:fs';
import { validPuzzle } from '../src/puzzle';
import type { Puzzle } from '../src/puzzle';
import { Rng } from '../src/rng';

const out = process.argv[2] ?? 'data/bank.json';
const PER_BUCKET = Number(process.env.PER_BUCKET) || 700;
const KEEP_THEMES = new Set(['mateIn1', 'mateIn2', 'mateIn3', 'fork', 'pin', 'skewer', 'discoveredAttack', 'doubleCheck', 'hangingPiece', 'trappedPiece', 'sacrifice', 'promotion', 'enPassant', 'backRankMate', 'smotheredMate', 'deflection', 'attraction', 'short', 'oneMove', 'crushing', 'advantage']);

const rng = new Rng(20261207);
const buckets = new Map<number, { seen: number; list: Puzzle[] }>();
let lines = 0;

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  if (!lines++) continue; // заголовок
  // PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags
  const f = line.split(',');
  if (f.length < 8) continue;
  const rating = Number(f[3]);
  const rd = Number(f[4]);
  const pop = Number(f[5]);
  const plays = Number(f[6]);
  const moves = f[2].split(' ');
  if (rating < 400 || rating > 2300 || rd > 90 || pop < 80 || plays < 300 || moves.length > 6) continue;
  const b = Math.floor(rating / 50);
  const bucket = buckets.get(b) ?? { seen: 0, list: [] };
  buckets.set(b, bucket);
  bucket.seen++;
  const p: Puzzle = { id: f[0], fen: f[1], moves, rating, themes: f[7].split(' ').filter((t) => KEEP_THEMES.has(t)) };
  if (bucket.list.length < PER_BUCKET) bucket.list.push(p);
  else {
    const j = Math.floor(rng.next() * bucket.seen);
    if (j < PER_BUCKET) bucket.list[j] = p;
  }
  if (lines % 1_000_000 === 0) console.error(`${lines} строк…`);
}

const all = [...buckets.values()].flatMap((b) => b.list).filter(validPuzzle).sort((a, b) => a.rating - b.rating);
// компактно: [id, fen, "m1 m2 …", rating, "theme theme"]
const rows = all.map((p) => [p.id, p.fen, p.moves.join(' '), p.rating, p.themes.join(' ')]);
writeFileSync(out, JSON.stringify(rows));
console.error(`строк ${lines}, задач в банке ${all.length} → ${out}`);
