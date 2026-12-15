// Проверка импорта закрытой копии. В журнал выводятся только агрегаты.
import { readFileSync } from 'node:fs';
import { verifyImport } from '../../apps/blitz-server/src/verify-import.ts';

console.log(verifyImport(readFileSync(process.argv[2])));
