import { arch, platform, release } from 'node:os';
import { eseguiVerificheAmbiente } from './ambiente.js';

const esiti = await eseguiVerificheAmbiente();

console.log(`Verifica d'ambiente IoT-Blockchain Tracker — ${new Date().toISOString()}`);
console.log(`Sistema: ${platform()} ${release()} (${arch()}), Node ${process.versions.node}`);
for (const e of esiti) {
  console.log(`${e.superata ? 'SUPERATA' : 'FALLITA '}  ${e.nome}: ${e.dettaglio}`);
}

const fallite = esiti.filter((e) => !e.superata).length;
console.log(fallite === 0 ? `Esito: ${esiti.length}/${esiti.length} verifiche superate.` : `Esito: ${fallite} verifiche fallite.`);
process.exitCode = fallite === 0 ? 0 : 1;
