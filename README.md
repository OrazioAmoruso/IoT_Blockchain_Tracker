# IoT-Blockchain Tracker

Progetto universitario SAPD — Gruppo 42.

**Autori:** Orazio Amoruso e Giovanni Natilla.

Prototipo per la tracciabilità degli eventi di una spedizione, con acquisizione
IoT e un registro permissioned condiviso da quattro organizzazioni.

## Stato del progetto

Il progetto è nella fase di organizzazione e specifica: il prototipo non è
ancora implementato e non sono disponibili risultati sperimentali.

Le specifiche P02–P06 sono integrate in `main` come riferimento documentale.
Il prossimo traguardo è il PDF di progettazione architettonica da consegnare
entro il **22 novembre 2026, ore 23:59**. La proposta tecnica è approvata dai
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

- [Stato dell'arte e proposta, sorgenti inglesi](documentazione/overleaf/)
- [Versione italiana di supporto](documentazione/overleaf_ITA/)
- [Modalità di collaborazione](CONTRIBUTING.md)
- [Indice delle specifiche correnti e punti aperti](documentazione/specifiche/README.md)
- [Organizzazione del lavoro](documentazione/PIANO_COLLABORAZIONE.md)

Le specifiche definiscono caso d'uso, stack, messaggi firmati, API e piano hardware.
Restano da completare formato canonico dei blocchi, hash e autenticazione delle
proposte; versioni esatte e compatibilità delle dipendenze richiedono verifica.
Le istruzioni di avvio saranno aggiunte con il primo incremento eseguibile.

I documenti Overleaf dello stato dell'arte conservano la proposta della prima
consegna: gli eventuali riferimenti a Next.js sono storici. Per le scelte correnti
fanno riferimento le specifiche; il nuovo PDF architetturale le consoliderà.
