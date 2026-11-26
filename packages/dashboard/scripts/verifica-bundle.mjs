// Controlla che il bundle prodotto da `vite build` non contenga credenziali
// o materiale di chiave. È un controllo a pattern: riduce il rischio di errori
// evidenti, non dimostra l'assenza di ogni segreto.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));

const regole = [
  { nome: 'chiave privata PEM', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { nome: 'header Authorization Bearer', re: /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/ },
  { nome: 'variabile di token/segreto', re: /(READER|ADMIN|API|ACCESS)_?TOKEN|SECRET_?KEY|PRIVATE_?KEY/i },
  { nome: 'variabile VITE_ con segreto', re: /VITE_[A-Z0-9_]*(TOKEN|SECRET|KEY|PASSWORD)/ },
  { nome: 'riferimento a file .env', re: /\.env(\.|\b)/ },
];

function fileIn(cartella) {
  return readdirSync(cartella).flatMap((nome) => {
    const percorso = join(cartella, nome);
    return statSync(percorso).isDirectory() ? fileIn(percorso) : [percorso];
  });
}

let file;
try {
  file = fileIn(dist);
} catch {
  console.error('Cartella dist assente: eseguire prima `npm run build`.');
  process.exit(1);
}

const problemi = [];
for (const percorso of file) {
  const testo = readFileSync(percorso, 'utf8');
  for (const { nome, re } of regole) {
    if (re.test(testo)) problemi.push(`${relative(dist, percorso)}: ${nome}`);
  }
}

console.log(`Controllo bundle: ${file.length} file in dist/.`);
if (problemi.length > 0) {
  for (const p of problemi) console.error(`TROVATO  ${p}`);
  process.exit(1);
}
console.log('Nessun pattern di credenziale trovato nel bundle.');
