# Specifiche correnti e preparazione della consegna architetturale

**Allineamento:** 16 novembre 2026. P02–P06 risultano integrate in `main`.
**Proposta successiva:** W01-B del 23 novembre aggiunge genesis, blocchi e
proposte firmate; da revisionare prima di considerarla contratto concordato.
La progettazione descrive il comportamento da realizzare; non esistono ancora
componenti applicativi o risultati di prove hardware. Le revisioni si tracciano
nelle pull request e nella cronologia, senza duplicare firme di approvazione nei file.

## Documenti di riferimento

| Attività | Documento | Contenuto |
| --- | --- | --- |
| P01 / organizzazione | [Piano di collaborazione](../PIANO_COLLABORAZIONE.md) | Responsabilità e criteri delle attività; disponibilità e calendario da completare |
| P02 | [Caso d'uso](caso_uso.md) | Attori, quattro eventi, stati, transizioni ed esempi |
| P03 | [Stack e architettura](stack_architettura.md) | TypeScript, Node, React/Vite, strati, proxy e dipendenze |
| P04 | [Eventi firmati](eventi_firme.md) | Schemi, byte canonici, ID, firme, voti, sessioni e governance |
| P04 / fixture | [Vettori di prova](vettori_p04.json) | Dati pubblici per confronto crittografico, non identità operative |
| W01-B / proposta | [Genesis, blocchi e proposte](blocchi_proposte.md) | Schemi, hash, firma del proponente e confini transazionali; da revisionare |
| W01-B / fixture | [Vettori blocchi](vettori_blocchi.json) e [verifica Node](verifica_blocchi.mjs) | Quattro blocchi con rotazione di V4, controlli documentali senza dipendenze |
| P05 | [Contratti HTTP](api.md) | Ricezione, finalizzazione, attese, retry, consultazione e consenso |
| P06 | [Piano hardware](piano_hardware.md) | UNO R3, HC-SR04, firma e persistenza da provare |

Le specifiche sono complementari: P02 governa il significato applicativo,
P04 i contenuti firmati, P05 il loro trasporto, P03 i confini dei componenti,
P06 la preparazione delle prove fisiche. Una modifica che attraversa questi
confini deve aggiornarne tutti i riferimenti.

## Decisioni consolidate nella base documentale

- Quattro identità validatrici, proponente fisso Ente Ispettore e certificati
  con almeno tre firme distinte; voto unico persistente, nessun cambio automatico.
- SQLite separati per i nodi, trasporto HTTP e gateway con buffer persistente.
  Ricezione durevole e finalizzazione verificata sono condizioni differenti.
- Quattro eventi logistici/IoT, tre stati logistici, una sessione di dispositivo;
  chiusura con progressivo finale dichiarato secondo P02/P04.
- Ed25519 puro per firme, SHA-256 per hash/ID e JSON canonico ristretto P04.
- Stack TypeScript, dashboard React/Vite e proxy locale GET con token lato server.
  Il proxy serve gli asset e le letture; non partecipa alla finalizzazione.
- HC-SR04 disponibile: profilo hardware `hc_echo_us`, durata intera 0–30000 µs,
  con 0 come timeout/assenza di eco completo, non apertura certa.
- Il profilo `door_raw` nei vettori P04 è una fixture; non è il sensore della demo.

## Punti aperti da non trasformare in risultati

| Punto | Quando risolverlo / evidenza attesa |
| --- | --- |
| Body canonico del blocco, genesis, hash, transazioni e autenticazione della proposta | Proposta W01-B disponibile; revisione con Giovanni e integrazione prima del protocollo tra nodi |
| Patch esatte e compatibilità delle dipendenze | Con lo scheletro: metadati, installazione, build e lockfile verificati |
| Implementazione concreta del proxy | Con deployment/Compose; nel PDF rappresentare ruolo e confini già definiti |
| Dimensioni buffer, snapshot/journal e parametri prestazionali | Da implementare e misurare; valori P05 sono configurazioni iniziali |
| Firma, memoria, tempi e recupero sul dispositivo | Issue sperimentale dopo P06, con log e misure; eventuale scheda alternativa |
| Inventario completo, montaggio e calibrazione HC-SR04 | Nella preparazione/esecuzione delle prove H0/H1 |
| Disponibilità team, calendario finale, portavoce | Accordo del team da registrare per Gantt e consegna |

## Documento da consegnare il 22 novembre

**Scadenza comunicata dai tutor: 22 novembre 2026, ore 23:59.**
La consegna è un PDF nell'attività del macro-tema del gruppo. Il portavoce
carica il file, preme Invia/Consegna e verifica l'avvenuta consegna.

Le specifiche costituiscono le fonti per il PDF, non sostituiscono il documento
architetturale unitario. I contenuti da sviluppare sono:

| Richiesta | Base disponibile | Lavoro di consolidamento |
| --- | --- | --- |
| Project management e Gantt | Piano di collaborazione e incrementi | Date, disponibilità, dipendenze, responsabilità e calendario; distinguere piano e consuntivo |
| Dominio e principali sfide | P02, rischi P03/P06 | Sintesi di attori, confini, caso d'uso e sfide tecniche |
| Attributi di qualità / non funzionali | Invarianti e limiti di P02–P06 | Scenari verificabili con stimolo, condizioni e risposta attesa; misure ancora pianificate |
| Stili e approcci motivati | P03 e confronto della letteratura | Spiegare distribuzione, organizzazione interna a livelli/porte e HTTP con compromessi |
| Modelli architettonici rilevanti | Stato P02 e flussi P04/P05 | Viste coerenti di dominio, componenti, sequenze e deployment; pattern Adapter/Strategy/Repository motivati |
| Stack e diagramma di alto livello | P03/P05/P06 | Schema con dispositivo, gateway, quattro nodi/DB, proxy e dashboard; indicare rischi e scelte da verificare |

La selezione delle viste serve a coprire le richieste, non aggiunge un requisito
dei tutor sul numero dei diagrammi. Il nuovo documento deve mantenere coerenti
nomi e confini ed essere riletto da entrambi prima di generare il PDF.

## Documenti storici

[BOZZA_DEMO.md](../BOZZA_DEMO.md) conserva la preparazione iniziale ed è superata
dalle specifiche. I sorgenti dello stato dell'arte in `../overleaf/` e la relativa
traduzione in `../overleaf_ITA/` documentano la prima consegna: non si riscrivono
retroattivamente per cancellare la precedente scelta Next.js. Nel nuovo PDF
si descrivono le scelte correnti, motivandone l'evoluzione se utile.
