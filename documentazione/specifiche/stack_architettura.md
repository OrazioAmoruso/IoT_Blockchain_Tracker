# Stack e organizzazione dei componenti

**Issue:** P03 — Scegliere stack e organizzazione dei componenti. **Referente:** Giovanni. **Revisore:** Orazio. **Dipendenza:** P01.

**Stato:** proposta da approvare tramite pull request.

**Verifica delle versioni:** 12 novembre 2026, tramite `npm view <pacchetto> version` e calendario/release ufficiali Node.js. Le versioni sono riferimenti per lo scheletro futuro: andranno fissate nel lockfile quando saranno approvate.

Questo documento propone lo stack e i confini architetturali per il prototipo. Non crea lo scheletro applicativo e non definisce formati di eventi, API o serializzazione canonica: questi contratti sono rimandati a P04 e P05.

## 1. Punto di partenza

Il README e il piano di collaborazione fissano il seguente perimetro:

- Quattro validatori identificati come Produttore, Trasportatore, Magazzino ed Ente Ispettore; ognuno mantiene un database SQLite separato.
- L'Ente Ispettore è il proponente fisso. Un blocco è finalizzato con almeno tre firme di identità distinte su quattro; il progetto non implementa un protocollo BFT completo.
- Il gateway conserva gli eventi in un buffer persistente e li invia via HTTP a tutti e quattro i nodi. I reinvii devono essere idempotenti.
- La dashboard è realizzata con Next.js e aggiorna lo stato tramite polling. Docker Compose serve alla dimostrazione integrata.
- La fattibilità della firma sul microcontrollore è ancora da verificare con P06. L'architettura non presume né la scheda né l'esito della prova.
- Il salvataggio di blocco, certificato e stato applicativo deve essere atomico. Il voto deve essere registrato durevolmente prima di essere rilasciato.
- Il sistema separa il dominio, la persistenza, il trasporto, l'acquisizione e la presentazione. Sono previsti Adapter per l'acquisizione, Strategy per il rilevamento delle anomalie e Repository per la persistenza.

Queste sono decisioni e vincoli già presenti nel progetto. Le versioni e le scelte di implementazione nelle sezioni seguenti sono proposte P03.

## 2. Alternative confrontate

| Alternativa | Pro | Contro | Esito |
| --- | --- | --- | --- |
| TypeScript end-to-end: Node.js per nodo, gateway e simulatore; Next.js per dashboard | Un solo linguaggio per i componenti software; tipi condivisibili dopo P04/P05; Next.js è già previsto; permette di concentrare l'apprendimento su un unico stack | Il firmware resta in C/C++; i tipi TypeScript non sostituiscono la validazione a runtime; dipendenze native SQLite da verificare sulle piattaforme del team | Proposta scelta |
| Python per nodo e gateway (per esempio FastAPI, `sqlite3`, `cryptography`) e Next.js | Sintassi accessibile e prototipazione rapida; supporto maturo per database e crittografia | Introduce un secondo linguaggio software; richiede implementazioni o vettori condivisi tra Python e TypeScript e può creare divergenze nei dati firmati | Scartata per questo prototipo |
| Go per i nodi e Next.js | Binari autonomi e buone primitive di concorrenza | Introduce un secondo linguaggio software e un ulteriore stack da apprendere; il vantaggio operativo non è necessario per l'ambito didattico previsto | Scartata per questo prototipo |
| Piattaforme esistenti (Hyperledger Fabric/Besu, CometBFT) | Forniscono infrastruttura distribuita e meccanismi di consenso già implementati | Aggiungono complessità di configurazione e nascondono proprio le regole che il progetto deve illustrare, come voto persistente e proponente fisso; non corrispondono all'ambito del protocollo semplificato | Scartate |

**Assunzione sulle competenze da confermare con Orazio:** il team può usare e spiegare JavaScript/TypeScript e SQL. Questa assunzione è coerente con l'obiettivo di mantenere un solo stack applicativo, ma non risulta ancora confermata da P01. Se è falsa, occorre riaprire la scelta prima dello scheletro; Python è l'alternativa da rivalutare per prima.

## 3. Scelte proposte

Le versioni riportano la release corrente consultata o, dove indicato, la linea compatibile scelta con prudenza. Il lockfile futuro dovrà fissare versioni riproducibili; non è richiesto creare ora file di configurazione.

| Ambito | Scelta proposta | Versione verificata/riferimento al 12/11/2026 | Note |
| --- | --- | --- | --- |
| Runtime | Node.js LTS | Linea 24.x; patch corrente 24.22.3 | Node 24 è ancora LTS alla data di verifica. Si propone la linea 24 per stabilità e maturità dell'ecosistema; fissare `24` in `.nvmrc` e `engines` quando si crea lo scheletro. La compatibilità effettiva di `better-sqlite3` va provata su Windows, macOS e Docker. |
| Linguaggio | TypeScript in modalità `strict` | 5.9.3 (linea 5.9.x) | La release corrente è 7.0.2. Si propone 5.9.3 come scelta prudente per il primo scheletro e l'ecosistema delle dipendenze; l'aggiornamento alla 7.x va valutato prima di bloccare le versioni. |
| Gestione pacchetti | npm workspaces | npm 12.2.2 corrente; workspaces incluso in npm | Nessun orchestratore aggiuntivo. Il futuro `package-lock.json` dovrà essere versionato. |
| Server HTTP per nodo e gateway | Fastify | 5.12.8 | Framework HTTP condiviso; gli endpoint e i relativi contratti restano da definire in P05. |
| Validazione a runtime | Zod | 4.6.7 | Da usare ai confini di ingresso dopo che P04/P05 avranno fissato i contratti. La libreria non decide qui la forma degli eventi o delle API. |
| Persistenza locale | SQLite tramite `better-sqlite3` | 13.1.1 | Ogni nodo usa un file distinto. Le transazioni devono comprendere insieme blocco finalizzato, certificato e stato risultante; il voto va persistito prima di restituire la firma. Verificare l'installazione del modulo nativo nei tre ambienti previsti. |
| Primitive crittografiche | `@noble/curves` e `@noble/hashes` | 2.4.0 per entrambe | Ed25519 con SHA-256 è il default proposto, non una decisione definitiva. P04 definisce cosa viene firmato e la codifica; P06 verifica la fattibilità sul dispositivo. Valutare anche `node:crypto` come alternativa senza dipendenze esterne per le operazioni disponibili nel runtime. |
| Test | Vitest | 5.1.0 | Suite unitaria e d'integrazione; i vettori crittografici condivisi con il firmware dipendono dalla specifica P04. Non si dichiara alcun test già eseguito. |
| Esecuzione TypeScript in sviluppo | `tsx` | 4.23.15 | Avvio dei sorgenti durante lo sviluppo; comandi effettivi saranno introdotti con lo scheletro. |
| Dashboard | Next.js App Router e React | Next.js 16.4.6; React 19.3.1 | Polling HTTP dal client. Non è proposto WebSocket. |
| Collegamento seriale | `serialport` candidato | 13.0.0 | Decisione rinviata dopo P06. Il gateway dipenderà da un'interfaccia di acquisizione, non direttamente da questo pacchetto. |
| Demo integrata | Docker Compose v2 | Versione disponibile al momento della demo | Uso limitato all'avvio dimostrativo dell'insieme dei servizi. L'immagine Node e il modulo SQLite nativo andranno verificati quando si crea la configurazione. |
| Firmware | C/C++ e ambiente Arduino, se confermati da P06 | Da definire in P06 | Rimane separato dal monorepo TypeScript a livello di runtime; l'interoperabilità dipenderà da contratti e vettori di prova concordati. |

La versione di TypeScript, l'algoritmo Ed25519 e l'uso futuro di `serialport` sono proposte motivate, soggette a revisione. L'elenco non costituisce un lockfile e non implica compatibilità già verificata tra tutte le versioni.

## 4. Confini tra i componenti

Schema logico proposto (le API e i messaggi di rete saranno specificati in P05):

```text
Dispositivo ──► Adapter di acquisizione ──► Gateway
                 ▲                           │
                 │                           ├── buffer persistente e reinvii HTTP ──► Nodo 1
              Simulatore                     ├── buffer persistente e reinvii HTTP ──► Nodo 2
                                              ├── buffer persistente e reinvii HTTP ──► Nodo 3
                                              └── buffer persistente e reinvii HTTP ──► Nodo 4

Nodi validatori ◄──────────── HTTP tra nodi per proposta, voto e certificato ────────────►
Browser dashboard ── polling HTTP ──► route interne Next.js ── chiamate server-side ai nodi (token `reader` solo sul server)

Ogni nodo: trasporto ──► applicazione/composizione ──► dominio
           persistenza ◄─────────────────────────────┘ (porte Repository del dominio)
```

| Componente | Responsabilità | Non deve fare |
| --- | --- | --- |
| Dominio (`packages/node/src/domain`) | Regole pure di validazione per eventi, blocchi, voti, certificati, sequenze e transizioni di stato; regole di rotazione delle chiavi quando specificate | Importare altri strati o dipendere da filesystem, database, rete, framework, protocollo HTTP o orologio di sistema; le dipendenze temporali vanno passate dall'esterno |
| Persistenza (`packages/node/src/persistence`) | Implementazioni SQLite e adattatori Repository; transazioni per lo stato finalizzato e registrazione durevole del voto prima del suo rilascio | Decidere la validità di eventi o blocchi; contenere regole di dominio |
| Trasporto (`packages/node/src/transport`) | Endpoint Fastify e client HTTP tra nodi; traduzione al confine tra messaggi ricevuti e chiamate applicative; gestione dei guasti di rete | Decidere la validità del contenuto o modificare lo stato senza passare dall'applicazione/dominio |
| Applicazione e composizione (`packages/node/src/app`) | Creare e collegare dominio, Repository, trasporto, configurazione e processi di avvio in un punto esplicito | Accumulare regole specifiche del dominio che appartengono al dominio stesso |
| Acquisizione e gateway (`packages/gateway`) | Adapter `DeviceSource` per simulatore e futura sorgente hardware; buffer persistente; invio a tutti i nodi e reinvii idempotenti | Alterare o filtrare il contenuto firmato in base alla gravità; applicare le regole di validazione dei nodi |
| Simulatore (`packages/simulator`) | Produrre input di prova attraverso lo stesso contratto d'ingresso previsto per la sorgente dispositivo, quando P04 lo avrà definito | Introdurre una seconda interpretazione dei messaggi o dipendere dal codice interno del nodo |
| Dashboard (`packages/dashboard`) | Mostrare stati pubblicati dai nodi, eventi osservati come pendenti o finalizzati e segnalazioni di ritardo configurate | Scrivere nel registro o determinare validità, finalità o inclusione degli eventi |
| Shared (`packages/shared`) | Ospitare solo tipi e interfacce pubbliche effettivamente concordati in P04/P05, se la condivisione si dimostrerà utile | Anticipare schemi, campi, codifiche canoniche, API o funzioni crittografiche prima delle rispettive specifiche |

**Regole di dipendenza:**

1. Il dominio non importa nulla dagli altri strati né da framework o librerie infrastrutturali.
2. Persistenza e trasporto dipendono dal dominio per le interfacce necessarie; non dipendono l'uno dall'altro. Le dipendenze esterne richieste dai rispettivi adattatori non cambiano questa regola tra strati interni.
3. La composizione delle implementazioni avviene in un unico punto, `packages/node/src/app`.
4. Gateway, simulatore e dashboard usano solo gli elementi pubblici di `shared` eventualmente approvati e i contratti HTTP definiti in P05; non importano moduli interni del nodo. Questa regola non anticipa il contenuto di `shared` né i contratti.
5. Le Strategy di rilevamento delle anomalie sono sostituibili e restano separate dalle regole deterministiche di validità e finalizzazione del dominio.

## 5. Struttura delle directory proposta

La struttura seguente è una destinazione per il monorepo, non un insieme di cartelle da creare nell'ambito di P03:

```text
IoT_Blockchain_Tracker/
├── package.json                 # npm workspaces, da creare in un incremento successivo
├── package-lock.json            # lockfile, da creare in un incremento successivo
├── tsconfig.base.json
├── .nvmrc                       # linea Node 24
├── docker-compose.yml           # solo demo integrata
├── packages/
│   ├── shared/                  # solo contratti approvati in P04/P05
│   ├── node/
│   │   └── src/{domain,persistence,transport,app}/
│   ├── gateway/
│   ├── simulator/
│   └── dashboard/               # Next.js
├── firmware/                    # da valutare in P06
├── test/e2e/                    # scenari multi-nodo futuri
└── documentazione/
    └── specifiche/
```

Nel gateway e nel simulatore potranno essere introdotte sottocartelle quando emergeranno necessità concrete; P03 non ne impone una struttura prematura. I file `package.json`, Dockerfile, codice e altre cartelle non fanno parte di questo documento né dell'issue P03.

## 6. Requisiti di esecuzione locale

- Ambiente software: Node.js 24 LTS e npm con workspaces. La macchina di sviluppo deve poter installare le dipendenze native di `better-sqlite3`; la procedura esatta va validata su Windows, macOS e nell'immagine Docker futura.
- Hardware: non necessario per sviluppare il flusso applicativo, grazie al simulatore. L'uso del dispositivo reale dipende dalla prova P06.
- Dimostrazione completa: Docker con Compose v2; non è prerequisito per il lavoro locale sui singoli componenti.
- Esecuzione: ogni validatore è un processo logico distinto con il proprio file SQLite. Porte, indirizzi dei nodi e percorsi dei dati dovranno essere configurabili, senza includere database o chiavi nel repository.

Porte proposte, da confermare insieme: nodi `4001–4004`, gateway `4100`, dashboard `3000`. Il simulatore è previsto come processo locale; una porta dedicata sarà necessaria solo se P05 richiederà un servizio HTTP per esso.

Comandi obiettivo dello scheletro, **non ancora disponibili**: `npm ci`, `npm test`, `npm run dev:node`, `docker compose up`. Non sono comandi eseguibili finché non sarà creato il relativo scheletro.

## 7. Motivazione delle esclusioni

**Nessun message broker.** Il caso dimostrativo tratta eventi discreti con frequenza controllata e richiede al gateway di inviarli direttamente a quattro nodi. Un broker come Kafka o MQTT introdurrebbe un servizio e ulteriore gestione operativa non necessari a dimostrare questo flusso. Il recupero dalle interruzioni di consegna resta responsabilità del buffer persistente e dei reinvii idempotenti del gateway: HTTP, da solo, non dà queste garanzie. La scelta è coerente con la motivazione dello stato dell'arte, sezione 1.5.

**Nessun protocollo BFT completo.** Il prototipo mantiene il proponente fisso e finalizza con tre firme su quattro, preservando in modo durevole il voto unico. Non aggiunge elezione del leader, cambio vista o sblocco dei voti tramite timeout. Il proponente indisponibile o non collaborativo può fermare l'avanzamento: è un limite dichiarato del modello didattico, coerente con le sezioni 2.5 e 2.6 dello stato dell'arte. La proposta non rivendica l'implementazione né la verifica formale di PBFT o di un altro protocollo BFT completo.

**Nessun database server.** SQLite separato per nodo rende esplicita la persistenza locale di ogni validatore e riduce i servizi necessari alla demo. I quattro database su un singolo host non rappresentano amministrazioni indipendenti e non offrono tale garanzia.

Queste esclusioni sono scelte di perimetro e semplicità didattica, non affermazioni di prestazioni superiori o di robustezza misurata.

## 8. Rischi e punti aperti

- **Firma sul dispositivo (P06):** la fattibilità sull'UNO R3 e la libreria utilizzabile sono da provare. L'esito può richiedere una scheda diversa o un diverso confine di fiducia; non è dichiarato qui alcun risultato.
- **Algoritmo e formati firmati (P04/P06):** Ed25519 e SHA-256 sono il default proposto. La scelta dipende dai requisiti della specifica condivisa e dalla verifica hardware. Byte firmati, codifica canonica, ID e vettori di prova restano da definire in P04.
- **Modulo SQLite nativo:** l'installazione di `better-sqlite3` può dipendere da Node, sistema operativo e toolchain. Verificare il build su Windows/macOS e nell'immagine Docker prima di adottarlo per lo scheletro; mantenere la decisione rivalutabile se l'installazione è impraticabile.
- **Competenze del team:** Orazio deve confermare l'assunzione JavaScript/TypeScript e SQL. La scelta dello stack è valida se entrambi riescono a usare e spiegare i componenti essenziali.
- **API, schemi e dipendenze condivise:** P04 e P05 devono definire i contratti prima di introdurre modelli condivisi o collegamenti di implementazione tra i componenti.
- **Porte della demo:** `4001–4004`, `4100` e `3000` sono proposte e devono essere controllate rispetto a programmi già in uso e alla configurazione di Compose.
- **Versioni:** i numeri della sezione 3 sono stati consultati il 12/11/2026; verificare nuovamente compatibilità e versioni prima di creare il lockfile. Non sono stati eseguiti benchmark né prove di compatibilità in questo lavoro di specifica.

## 9. Corrispondenza con i criteri P03

| Criterio P03 | Sezione |
| --- | --- |
| Alternative confrontate in base alle competenze del team | 2 |
| Linguaggio, framework, librerie crittografiche, test e versioni | 3 |
| Confini di dominio, persistenza, trasporto, acquisizione e dashboard | 4 |
| Struttura delle directory e requisiti di esecuzione locale | 5 e 6 |
| Motivazione senza broker o protocollo BFT completo | 7 |
