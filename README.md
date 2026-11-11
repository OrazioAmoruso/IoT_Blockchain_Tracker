# IoT-Blockchain Tracker

Progetto universitario SAPD — Gruppo 42.

**Autori:** Orazio Amoruso e Giovanni Natilla.

Prototipo per la tracciabilità degli eventi di una spedizione, con acquisizione
IoT e un registro permissioned condiviso da quattro organizzazioni.

## Stato del progetto

La proposta progettuale, incluse le ultime integrazioni, è approvata dai tutor.
Il progetto è nella fase di organizzazione e specifica: il prototipo non è
ancora implementato e non sono disponibili risultati sperimentali.

## Architettura prevista

- Quattro validatori: Produttore, Trasportatore, Magazzino ed Ente Ispettore.
- Ente Ispettore come proponente fisso; finalizzazione con almeno tre firme
  di identità distinte su quattro.
- Validazione autonoma, voti persistenti e database SQLite separati.
- Acquisizione da dispositivo e gateway con buffer persistente e invio HTTP
  a tutti i nodi. La fattibilità della firma sul dispositivo è da verificare.
- Progressivi contigui per dispositivo/sessione e rotazione delle chiavi dei
  validatori efficace dall'altezza successiva alla sua finalizzazione.
- Dashboard Next.js in polling e deployment dimostrativo con Docker Compose.

Il protocollo è didattico: il proponente può ritardare o escludere eventi e
la sua indisponibilità impedisce nuove proposte. Le firme non dimostrano la
verità delle misure fisiche. I container su un host comune non rappresentano
organizzazioni amministrativamente indipendenti.

## Documentazione

- [Stato dell'arte e proposta, sorgenti inglesi](documentazione/overleaf/)
- [Versione italiana di supporto](documentazione/overleaf_ITA/)
- [Modalità di collaborazione](CONTRIBUTING.md)

Lo stack backend, i contratti dei messaggi e le regole applicative minime
devono ancora essere definiti. Le istruzioni di avvio saranno aggiunte con
il primo incremento eseguibile.
