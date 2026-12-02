# IoT-Blockchain Tracker

Progetto universitario SAPD — Gruppo 42.

**Autori:** Orazio Amoruso e Giovanni Natilla.

Prototipo per la tracciabilità degli eventi di una spedizione, con acquisizione
IoT e un registro permissioned condiviso da quattro organizzazioni.

## Stato del progetto

Il monorepo include lo scheletro W01-A e i moduli P04 per il parsing,
la canonicalizzazione e le firme. I servizi applicativi sono ancora da sviluppare.

Le specifiche P02–P06 sono integrate in `main` come riferimento documentale.
La relazione architetturale per la scadenza del **22 novembre 2026, ore 23:59**
è raccolta in [documentazione/consegna22](documentazione/consegna22/);
la consegna effettiva non è verificata nel repository. La proposta tecnica è approvata dai
tutor; le verifiche del software e della fattibilità hardware restano da eseguire.

## Architettura prevista

- Quattro validatori: Produttore, Trasportatore, Magazzino ed Ente Ispettore.
- Ente Ispettore come proponente fisso; finalizzazione con almeno tre firme
  di identità distinte su quattro.
- Validazione autonoma, voti persistenti e database SQLite separati.
- Acquisizione da dispositivo e gateway con buffer persistente e invio HTTP
  a tutti i nodi. La fattibilità della firma sul dispositivo è da verificare.
- Progressivi contigui per dispositivo/sessione e rotazione delle chiavi dei
  validatori efficace dall'altezza successiva alla sua finalizzazione.
- Nodo, gateway e simulatore TypeScript su Node.js; SQLite locali.
- Dashboard React/Vite/TypeScript in polling attraverso un proxy di sola lettura,
  che conserva le credenziali lato server.
- Kit ELEGOO UNO R3 con sensore HC-SR04; firma e persistenza sul dispositivo
  soggette alla prova hardware pianificata.
- Deployment dimostrativo con Docker Compose; diagnostica HTTP del gateway.

Il protocollo è didattico: il proponente può ritardare o escludere eventi e
la sua indisponibilità impedisce nuove proposte. Le firme non dimostrano la
verità delle misure fisiche. I container su un host comune non rappresentano
organizzazioni amministrativamente indipendenti.

## Documentazione

- [Indice della documentazione](documentazione/README.md)
- [Relazione architetturale inglese e italiana](documentazione/consegna22/)
- [Stato dell'arte e proposta, sorgenti inglesi](documentazione/overleaf/)
- [Versione italiana di supporto](documentazione/overleaf_ITA/)
- [Modalità di collaborazione](CONTRIBUTING.md)
- [Indice delle specifiche correnti e punti aperti](documentazione/specifiche/README.md)
- [Organizzazione del lavoro](documentazione/PIANO_COLLABORAZIONE.md)
- [Piano di sviluppo: obiettivo 20 dicembre](documentazione/PIANO_SVILUPPO.md)

Le specifiche definiscono caso d'uso, stack, messaggi firmati, API e piano hardware.
La [proposta W01-B](documentazione/specifiche/blocchi_proposte.md) completa
genesis, formato dei blocchi, hash e firma delle proposte e attende revisione.


## Avvio locale

Usare Node.js 24.20.0 (indicato in `.nvmrc`) e npm 12.0.2.
Se serve allineare la versione di npm, eseguire `npm.cmd install --global npm@12.0.2`
e controllare con `npm.cmd --version`.

Dalla radice del repository, in PowerShell:

```powershell
npm.cmd ci
npm.cmd run smoke
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run dev --workspace @iotbt/dashboard
```

`test` esegue i vettori P04 con il runner di Node. `smoke` controlla commit e
rollback SQLite, una richiesta HTTP in-process con Fastify e firma e verifica
Ed25519. La dashboard si apre su `http://127.0.0.1:3001` e la build statica
finisce in `packages/dashboard/dist/`. Docker è facoltativo per questi controlli.
Per la verifica sul secondo PC, Giovanni esegue lo smoke subito dopo
`npm.cmd ci` e registra sistema operativo, architettura, esito ed eventuale
compilazione di `better-sqlite3`. Se lo smoke passa con lo script di
compilazione bloccato, il binario precompilato funziona anche su quella macchina.
Le versioni installate e gli output dei controlli sono nel
[resoconto della verifica W01-A](documentazione/specifiche/verifica_w01_a.txt).

## Struttura per lo sviluppo

```text
packages/
  shared/src/                  Contratti pubblici condivisi P04/P05
  node/src/
    domain/                    Regole deterministiche e porte
    app/                       Casi d'uso, orchestrazione e bootstrap
    transport/                 Endpoint e client HTTP
    persistence/               Adattatori SQLite
    crypto/                    Adattatori crittografici
  gateway/src/                 Acquisizione, buffer e reinvii
  simulator/src/               Sorgente simulata
  dashboard/src/               Interfaccia React/Vite
firmware/                      Firmware Arduino
deploy/                        Configurazioni di deployment e proxy
test/e2e/                      Scenari integrati multi-nodo
documentazione/                Specifiche, relazioni e materiali
```


Le cartelle contengono soltanto file `.gitkeep` per conservarle in Git.
Manifest npm, configurazioni TypeScript, dipendenze e comandi di avvio saranno
introdotti nel prossimo incremento. In PowerShell usare `npm.cmd` se `npm`
è bloccato dalla policy degli script, senza modificare la policy di sistema.

I documenti Overleaf dello stato dell'arte conservano la proposta della prima
consegna: gli eventuali riferimenti a Next.js sono storici. Per le scelte correnti
fanno riferimento le specifiche e la relazione architetturale in `consegna22`.
