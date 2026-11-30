/**
 * Безголовые матчи ботов «Хрюны»: сколько длятся, кто побеждает, сколько стоит шаг.
 * Запуск: pnpm --filter @kto/hryuna-core sim -- --matches 4
 */
import { TPS, advance, newGame } from '../src/index';

const argi = process.argv.indexOf('--matches');
const target = argi > 0 ? Number(process.argv[argi + 1]) : 4;
const limit = 40 * 60 * TPS; // 40 игровых минут
let errors = 0;
const t0 = Date.now();
for (let m = 1; m <= target; m++) {
  const G = newGame(1000 + m, [0, 1, 2, 3].map((i) => ({ id: 'b' + i, nick: 'B' + i, clan: (m + i) % 4, bot: true })));
  let maxUnits = 0;
  let worst = 0;
  const s0 = Date.now();
  while (!G.over && G.tick < limit) {
    const a = performance.now();
    advance(G);
    worst = Math.max(worst, performance.now() - a);
    G.events.length = 0;
    if (G.tick % 200 === 0) maxUnits = Math.max(maxUnits, [...G.ents.values()].filter((e) => e.cat === 'u').length);
    for (const p of G.players) if (!(p.credits >= 0)) errors++;
  }
  const min = (G.tick / TPS / 60).toFixed(1);
  const ms = Date.now() - s0;
  console.log(`матч ${m}: ${G.over ? 'победа слота ' + G.winner : 'не кончился'} за ${min} мин игры, юнитов до ${maxUnits}, шаг в среднем ${(ms / G.tick).toFixed(2)} мс, худший ${worst.toFixed(1)} мс`);
}
console.log(`готово за ${((Date.now() - t0) / 1000).toFixed(1)} с, ошибок ${errors}`);
if (errors) process.exit(1);
