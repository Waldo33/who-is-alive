// Тот же мастеринг и замер готового AAC, что в pnpm media.
import { normalize, loudness } from '../lib/ff.mjs';
const [, , source, target] = process.argv;
if (target) normalize(source, target);
console.log(JSON.stringify(loudness(target ?? source)));
