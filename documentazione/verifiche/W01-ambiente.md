# W01 — Registro dell'ambiente eseguibile

**Issue:** W01, sezione 1 (Ambiente eseguibile). **Referente:** Giovanni.
**Revisore:** Orazio. **Aggiornamento:** 26 novembre 2026.

Regola del registro: un controllo è indicato come superato solo se è stato
eseguito e se ne conserva il log; gli ambienti non ancora provati sono indicati
come tali. I log completi sono nella stessa cartella.

## 1. Stato dei criteri

| Criterio W01 | Stato | Evidenza |
| --- | --- | --- |
| Riordino di documentazione e cartelle integrato | Integrato in `main` con la PR #10 (`2358b60`) prima di questo incremento | Cronologia Git |
| Versioni disponibili e compatibili; workspaces, TypeScript strict, lockfile | Fatto | Sezione 2, `verifica_versioni.txt`, `package.json`, `tsconfig.base.json`, `package-lock.json` |
| `npm.cmd ci` e controlli sul PC di Orazio (Windows) | **Da eseguire** | Comandi in [GUIDA_AVVIO](../GUIDA_AVVIO.md#registrare-i-controlli-sul-proprio-pc) |
| Stessi controlli sull'ambiente del secondo membro, con OS | VM Linux sul PC di Giovanni: eseguiti. Windows di Giovanni: **da eseguire** | Sezione 3, `log_W01_linux_vm_giovanni.txt` |
| Comando di verifica d'ambiente (SQLite, HTTP in-process, crittografia su dati pubblici) | Fatto ed eseguito su VM Linux | `npm run verifica:ambiente`, sezione 4 |
| Build minima React/Vite senza dati fittizi né credenziali | Fatto ed eseguito su VM Linux | `npm run build`, `npm run verifica:bundle` |
| Docker/Compose verificati, problemi del daemon registrati | Configurazione preparata; **nessuna esecuzione**: la VM usata non ha Docker | Sezione 5 |
| Guida di avvio e risultati aggiornati | Fatto; da completare con gli esiti Windows e Docker | [GUIDA_AVVIO](../GUIDA_AVVIO.md), questo file |

## 2. Versioni scelte

Metadati letti dal registry npm il 26 novembre 2026 (`verifica_versioni.txt`).
La disponibilità nel registry non dimostra la compatibilità: questa è stata
verificata con installazione pulita, typecheck, build e test solo negli
ambienti della sezione 3.

| Ambito | Candidato P03 | Scelta | Motivazione |
| --- | --- | --- | --- |
| Node.js | 24.22.3 | **24.22.3** (`.nvmrc`), `engines` `>=24.22.0 <25` | Patch più recente della linea 24 LTS al 26/11; il candidato è confermato |
| npm | 12.2.2 | **npm incluso in Node 24.22.x (11.19.1)**, `engines` `>=11.19.0` | npm 12.2.2 esiste ed è compatibile con Node `^24.15.0`, ma richiede un'installazione globale separata su ogni PC e nell'immagine. Il lockfile v3 è lo stesso; si evita un passaggio manuale. Da confermare con Orazio |
| TypeScript | 5.9.3 | **6.0.3** | La linea corrente è 7.0.2, compilatore nativo distribuito con binari per piattaforma: un ulteriore rischio di installazione multi-OS non necessario ora. 6.0 è l'ultima linea in JavaScript e anticipa le deprecazioni della 7, quindi la migrazione resta semplice. Nessuno strumento del progetto richiede una versione specifica |
| Fastify | 5.12.8 | **5.12.8** | Confermato, ultima versione |
| better-sqlite3 | 13.1.1 | **13.2.0** | Ultima patch della stessa linea; include binari precompilati win32/linux/darwin x64/arm64. Vedere sezione 4.1 |
| @noble/curves, @noble/hashes | 2.4.0 | **2.4.0** | Confermati |
| Vitest | 5.1.0 | **5.1.2** | Ultima patch; peer `vite ^8` e `@types/node >=24` soddisfatti |
| tsx | 4.23.15 | **4.23.15** | Confermato |
| React / React DOM | 19.3.1 | **19.3.1** | Confermato |
| Vite / plugin React | da selezionare | **Vite 8.3.8**, **@vitejs/plugin-react 6.3.0** | Plugin richiede `vite ^8`; entrambi richiedono Node `>=22.12` |
| Tipi | — | `@types/node` 24.19.4, `@types/react` 19.3.3, `@types/react-dom` 19.3.0, `@types/better-sqlite3` 9.6.0 | `@types/node` allineato alla linea Node 24 |
| Zod | 4.6.7 | Non installato | Servirà ai confini d'ingresso con il codice P04/P05; versione disponibile e senza vincoli di engine |
| serialport | 13.0.0 | Non installato | Decisione rinviata dopo P06, come da P03 |

Workspaces dichiarati esplicitamente: `packages/node` e `packages/dashboard`.
`shared`, `gateway` e `simulator` diventeranno workspace quando conterranno codice.

## 3. Esecuzioni

| Ambiente | Chi | Data | `npm ci` | typecheck | build | test | verifica:ambiente | verifica:bundle |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| VM Linux Ubuntu 22.04.5, x86_64, sul PC di Giovanni; Node 24.22.3, npm 11.19.1 | Giovanni (con assistente) | 26/11/2026 | superato | superato | superato | 4/4 superati | 4/4 superate | superato |
| Windows, PC di Giovanni | Giovanni | — | non eseguito | non eseguito | non eseguito | non eseguito | non eseguito | non eseguito |
| Windows, PC di Orazio | Orazio | — | non eseguito | non eseguito | non eseguito | non eseguito | non eseguito | non eseguito |
| Docker (`node:24.22.3-bookworm-slim`) | — | — | non eseguito | non eseguito | non eseguito | non eseguito | non eseguito | non eseguito |

Nota sulla VM: Node 24.22.3 e npm 11.19.1 sono stati ottenuti dai pacchetti npm
`node-linux-x64@24.22.3` e `npm@11.19.1`, perché la VM aveva Node 22.23.5 e non
raggiungeva nodejs.org. L'esecuzione dimostra il comportamento su Linux, non su Windows.

## 4. Riscontri dalle esecuzioni

### 4.1 `npm ci` e better-sqlite3

Con la configurazione iniziale, `npm install` completava, ma `npm ci` su lockfile
falliva: per `better-sqlite3` 13.2.0 npm avviava `node-gyp rebuild` (il pacchetto
contiene `binding.gyp`), che scarica gli header Node da nodejs.org e richiede un
compilatore C++. Su Windows significherebbe installare Visual Studio Build Tools.
Il pacchetto contiene già `prebuilds/win32-x64.node` e gli altri binari, e li usa
a runtime.

Decisione proposta: `ignore-scripts=true` in `.npmrc`. Con questa impostazione
`npm ci` completa e la verifica SQLite passa sul binario precompilato. Effetti:
nessuno script d'installazione delle dipendenze viene eseguito, anche per i
pacchetti futuri, che quindi vanno controllati quando li si aggiunge; lo script
`postinstall` di esbuild (dipendenza di tsx) non è necessario perché il binario
arriva come dipendenza opzionale per piattaforma.

Alternativa da valutare se i binari precompilati non funzionassero su un PC:
il modulo integrato `node:sqlite` di Node 24, già disponibile nella VM
(SQLite 3.54.1). Cambierebbe la scelta P03 e richiede un accordo esplicito.

### 4.2 Vincoli di versione

Con `engine-strict=true`, `npm ci` eseguito con Node 22.23.5 termina con
`EBADENGINE`: il controllo delle versioni è effettivo.

### 4.3 Contenuto della verifica d'ambiente

`npm run verifica:ambiente` (sorgente `packages/node/verifiche/ambiente.ts`) esegue:

1. **Runtime:** linea Node 24.
2. **SQLite:** file in una cartella temporanea del sistema, WAL, transazione
   confermata, transazione interrotta con rollback, riapertura e conteggio;
   la cartella viene eliminata.
3. **HTTP in-process:** Fastify con `inject` e con ascolto reale su
   `127.0.0.1` porta effimera, richiesta `fetch` (200) e percorso assente (404).
4. **Crittografia:** RFC 8032 TEST 1 (chiave e firma attese), `event_id` del
   vettore evento P04 come SHA-256 dei byte pubblicati, firme Ed25519 di evento
   e voto P04 verificate con `@noble/curves` e con `node:crypto`, rifiuto dopo
   l'alterazione di un byte.

Non implementa canonicalizzazione o regole P04: confronta i byte già pubblicati
in `vettori_p04.json`. Uscita diversa da 0 se una verifica fallisce; è stato
provato alterando `event_id` in una copia del vettore (esito: verifica fallita,
uscita 1). Le stesse verifiche girano come test Vitest.

### 4.4 Dashboard

La build Vite produce una pagina che dichiara l'assenza di dati; non contiene
spedizioni, eventi o stati. `npm run verifica:bundle` cerca in `dist/` chiavi PEM,
header `Bearer`, nomi di token/segreti e variabili `VITE_*` con segreti: nessun
riscontro. È un controllo a pattern, non una prova d'assenza di ogni segreto.

## 5. Docker

Preparati `deploy/verifica-ambiente/Dockerfile`, `compose.yaml` e `.dockerignore`.
L'immagine esegue `npm ci` e `npm run verifica` senza rete. **Non ancora eseguiti:**
la VM usata non ha Docker. Da registrare dopo l'esecuzione su Windows:

- versione di Docker e Compose;
- esito di build e run;
- eventuali errori del daemon (non avviato, WSL2, virtualizzazione, permessi).

Il percorso locale della sezione 3 non dipende da Docker. Il `docker-compose.yml`
della demo integrata non fa parte di W01.

## 6. Punti da rivedere con Orazio

- npm incluso in Node 24 invece di npm 12.2.2.
- TypeScript 6.0.3 invece di 5.9.3 o 7.0.2.
- `ignore-scripts=true` e l'eventuale alternativa `node:sqlite`.
- Posizione della verifica d'ambiente in `packages/node/verifiche/`.
