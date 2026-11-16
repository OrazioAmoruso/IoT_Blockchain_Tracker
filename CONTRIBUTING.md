# Collaborazione

Il team ha organizzato il lavoro usando issue, branch e pull request con
revisione reciproca. Responsabili, decisioni e avanzamento sono tracciati nelle issue.

Il [piano di collaborazione](documentazione/PIANO_COLLABORAZIONE.md) raccoglie
responsabilità e criteri delle prime attività; l'[indice delle specifiche](documentazione/specifiche/README.md)
riporta i riferimenti correnti e i punti ancora aperti.

## Attività e integrazione

1. Aprire una issue con obiettivo, responsabile, dipendenze e criteri di
   completamento verificabili.
2. Creare un branch breve, per esempio `feat/event-schema`, `fix/vote-storage`
   oppure `docs/architecture`.
3. Lavorare per incrementi piccoli e aprire una pull request verso `main`.
4. Richiedere la revisione dell'altro membro e integrare dopo aver risolto
   le osservazioni e svolto le verifiche pertinenti.

`main` deve contenere incrementi coerenti; quando sarà disponibile il
prototipo, deve rimanere avviabile. La revisione è inizialmente una convenzione:
eventuali regole automatiche di GitHub saranno configurate separatamente.

## Decisioni condivise

Concordare prima delle implementazioni separate i formati firmati, le API,
le regole di validazione e i confini delle transazioni di persistenza.
Documentare motivazione e conseguenze delle decisioni tecniche nelle issue
o nei documenti di architettura.

## Completamento

Un'attività è completa quando soddisfa i criteri della issue, ha ricevuto
la revisione, include le verifiche appropriate e aggiorna la documentazione
necessaria. Entrambi devono poter spiegare le parti essenziali del sistema.

Non caricare credenziali, chiavi private o database runtime. Le note locali
di continuità, la corrispondenza con i tutor e i PDF degli articoli di terzi
sono esclusi dal versionamento iniziale.
