# Stack e organizzazione dei componenti

**Issue:** P03 — Scegliere stack e organizzazione dei componenti. **Referente:** Giovanni. **Revisore:** Orazio. **Dipendenza:** P01.

**Stato:** stack di riferimento integrato in `main`. Versioni esatte selezionate in W01 e registrate in [verifiche/W01-ambiente.md](../verifiche/W01-ambiente.md); la compatibilità è verificata solo negli ambienti lì indicati.

**Riferimenti di versione:** i numeri della bozza di Giovanni del 12 novembre 2026 sono candidati, non una combinazione verificata. Questa revisione del 16 novembre non dispone del riscontro originale dei comandi npm: non riconferma le patch come release correnti. La sezione 10 indica fonti e procedura per verificarle prima dello scheletro.

Questo documento definisce lo stack e i confini architetturali del prototipo. Non crea lo scheletro: [P04](eventi_firme.md) specifica i messaggi firmati e [P05](api.md) i contratti HTTP. Il formato dei blocchi è proposto in [W01-B](blocchi_proposte.md), da revisionare e integrare prima del codice tra nodi.

## 1. Punto di partenza

Il README e il piano di collaborazione fissano il seguente perimetro:

- Quattro validatori identificati come Produttore, Trasportatore, Magazzino ed Ente Ispettore; ognuno mantiene un database SQLite separato.
- L'Ente Ispettore è il proponente fisso. Un blocco è finalizzato con almeno tre firme di identità distinte su quattro; il progetto non implementa un protocollo BFT completo.
- Il gateway conserva gli eventi in un buffer persistente e li invia via HTTP a tutti e quattro i nodi. I reinvii devono essere idempotenti.
- La dashboard consulta i nodi tramite polling. Next.js era la scelta iniziale; con l’accordo del team sulle osservazioni di revisione, P03 lo sostituisce con React, Vite e TypeScript. Non sono necessari rendering sul server o API applicative nella dashboard. Docker Compose serve alla dimostrazione integrata.
- L'hardware di riferimento è il kit ELEGOO UNO R3 e il sensore HC-SR04 disponibili. P06 pianifica la prova: firma, memoria e persistenza non sono ancora verificate e potrebbero richiedere una scheda alternativa.
- Il salvataggio di blocco, certificato e stato applicativo deve essere atomico. Il voto deve essere registrato durevolmente prima di essere rilasciato.
- Il sistema separa il dominio, la persistenza, il trasporto, l'acquisizione e la presentazione. Sono previsti Adapter per l'acquisizione, Strategy per il rilevamento delle anomalie e Repository per la persistenza.

I vincoli del protocollo restano quelli della proposta approvata dai tutor. Le scelte del team sono integrate come riferimento documentale; patch e compatibilità restano da verificare come ambiente eseguibile. L'integrazione Git non attesta ulteriore approvazione dei tutor delle singole specifiche.

## 2. Alternative confrontate

| Alternativa | Pro | Contro | Esito |
| --- | --- | --- | --- |
| TypeScript end-to-end: Node.js per nodo, gateway e simulatore; React/Vite per dashboard | Un solo linguaggio per i componenti software; tipi condivisibili dopo P04/P05; React mantiene il frontend nello stesso linguaggio; permette di concentrare l'apprendimento su un unico stack | Il firmware resta in C/C++; i tipi TypeScript non sostituiscono la validazione a runtime; dipendenze native SQLite da verificare sulle piattaforme del team | Proposta scelta |
| Python per nodo e gateway (per esempio FastAPI, `sqlite3`, `cryptography`) e React/Vite | Sintassi accessibile e prototipazione rapida; supporto maturo per database e crittografia | Introduce un secondo linguaggio software; richiede implementazioni o vettori condivisi tra Python e TypeScript e può creare divergenze nei dati firmati | Scartata per questo prototipo |
| Go per i nodi e React/Vite | Binari autonomi e buone primitive di concorrenza | Introduce un secondo linguaggio software e un ulteriore stack da apprendere; il vantaggio operativo non è necessario per l'ambito didattico previsto | Scartata per questo prototipo |
| Piattaforme esistenti (Hyperledger Fabric/Besu, CometBFT) | Forniscono infrastruttura distribuita e meccanismi di consenso già implementati | Aggiungono complessità di configurazione e nascondono proprio le regole che il progetto deve illustrare, come voto persistente e proponente fisso; non corrispondono all'ambito del protocollo semplificato | Scartate |

**Competenze del team:** Orazio ha confermato esperienza comune con JavaScript e minore familiarità di Giovanni con Python. Si mantiene TypeScript, prevedendo apprendimento dei tipi e della modalità strict. Non si presume esperienza TypeScript o SQL già verificata: entrambi dovranno saper spiegare contratti e operazioni essenziali.

## 3. Stack di riferimento e versioni candidate

I numeri seguenti provengono dalla bozza originale e sono candidati da verificare, non release correnti riconfermate né una matrice di compatibilità. Le versioni esatte saranno selezionate dopo il controllo di disponibilità, requisiti Node e peer dependencies. Non si creano ora configurazioni o lockfile.

| Ambito | Scelta proposta | Candidato originale / riferimento da verificare | Note |
| --- | --- | --- | --- |
| Runtime | Node.js LTS | Linea 24.x LTS; candidato originale 24.22.3 da verificare | Distinguere linea ammessa e patch riproducibile: selezionare la patch esatta e fissarla in `.nvmrc` e immagine Docker; `engines` dichiara il range supportato, da verificare anche in CI. Provare SQLite sulle piattaforme del team. |
| Linguaggio | TypeScript strict | 5.9.3 candidato originale | La versione precedente non garantisce maggiore compatibilità. Confrontarla con la linea corrente e con i requisiti di Vite, Vitest e degli altri strumenti, motivando la scelta prima del lockfile. |
| Gestione pacchetti | npm workspaces | Candidato originale npm 12.2.2 da verificare | Verificare requisiti Node, fissare la versione npm e documentare come attivarla. Versionare `package-lock.json`, che non fissa runtime o CLI npm. Nessun orchestratore aggiuntivo. |
| Server HTTP | Fastify per nodi e diagnostica gateway | 5.12.8 candidato originale | P05 definisce endpoint dei nodi e GET /v1/gateway/status, motivazione del piccolo server gateway. Gli invii del gateway usano un client HTTP. |
| Validazione a runtime | Zod | 4.6.7 | Da usare ai confini di ingresso dopo che P04/P05 avranno fissato i contratti. La libreria non decide qui la forma degli eventi o delle API. |
| Persistenza locale | SQLite tramite `better-sqlite3` | 13.1.1 | Ogni nodo usa un file distinto. Le transazioni devono comprendere insieme blocco finalizzato, certificato e stato risultante; il voto va persistito prima di restituire la firma. Verificare l'installazione del modulo nativo nei tre ambienti previsti. |
| Primitive crittografiche | `@noble/curves` e `@noble/hashes` | 2.4.0 per entrambe | Ed25519 puro per le firme e SHA-256 per hash e identificativi sono la scelta proposta, non una decisione definitiva. P04 definisce cosa viene firmato e la codifica; P06 verifica la fattibilità sul dispositivo. Valutare anche `node:crypto` come alternativa senza dipendenze esterne per le operazioni disponibili nel runtime. |
| Test | Vitest | 5.1.0 | Suite unitaria e d'integrazione; i vettori crittografici condivisi con il firmware dipendono dalla specifica P04. Non si dichiara alcun test già eseguito. |
| Esecuzione TypeScript in sviluppo | `tsx` | 4.23.15 | Avvio dei sorgenti durante lo sviluppo; comandi effettivi saranno introdotti con lo scheletro. |
| Dashboard | React, Vite e TypeScript | React 19.3.1 candidato originale; Vite e plugin React da selezionare insieme | Applicazione client in polling, senza SSR o API server proprie. Il proxy serve gli asset statici e inoltra le letture; Vite gestisce sviluppo e build. Verificare requisiti Node e peer dependencies. |
| Proxy di lettura | Reverse proxy locale secondo P05 | Implementazione/immagine da selezionare con Compose | Token reader lato server; sole GET a percorsi/destinazioni configurati, nessuna scrittura o destinazione arbitraria. Accesso demo limitato a loopback. |
| Collegamento seriale | `serialport` candidato | 13.0.0 | Decisione rinviata dopo P06. Il gateway dipenderà da un'interfaccia di acquisizione, non direttamente da questo pacchetto. |
| Demo integrata | Docker Compose v2 | Versione disponibile al momento della demo | Uso limitato all'avvio dimostrativo dell'insieme dei servizi. L'immagine Node e il modulo SQLite nativo andranno verificati quando si crea la configurazione. |
| Firmware | C/C++ e ambiente Arduino, se confermati da P06 | Da definire in P06 | Rimane separato dal monorepo TypeScript a livello di runtime; l'interoperabilità dipenderà da contratti e vettori di prova concordati. |

La versione di TypeScript, l'algoritmo Ed25519 e l'uso futuro di `serialport` sono proposte motivate, soggette a revisione. L'elenco non costituisce un lockfile e non implica compatibilità già verificata tra tutte le versioni.

## 4. Confini tra i componenti

Schema logico di riferimento (API e vincoli del proxy definiti in P05):

```text
Dispositivo ──► Adapter di acquisizione ──► Gateway
                 ▲                           │
                 │                           ├── buffer persistente e reinvii HTTP ──► Nodo 1
              Simulatore                     ├── buffer persistente e reinvii HTTP ──► Nodo 2
                                              ├── buffer persistente e reinvii HTTP ──► Nodo 3
                                              └── buffer persistente e reinvii HTTP ──► Nodo 4

Nodi validatori ◄──────────── HTTP tra nodi per proposta, voto e certificato ────────────►
Browser React ── GET same-origin ──► Proxy di lettura ── GET con token reader ──► nodi
                                   │                    └───────────────────► diagnostica gateway
                                   └── asset statici React

Ogni nodo: trasporto ──► applicazione/composizione ──► dominio
           persistenza ◄─────────────────────────────┘ (porte Repository del dominio)
```

| Componente | Responsabilità | Non deve fare |
| --- | --- | --- |
| Dominio (`packages/node/src/domain`) | Regole pure di validazione per eventi, blocchi, voti, certificati, sequenze e transizioni di stato; regole di rotazione delle chiavi quando specificate | Importare altri strati o dipendere da filesystem, database, rete, framework, protocollo HTTP o orologio di sistema; le dipendenze temporali vanno passate dall'esterno |
| Persistenza (`packages/node/src/persistence`) | Implementazioni SQLite e adattatori Repository; transazioni per lo stato finalizzato e registrazione durevole del voto prima del suo rilascio | Decidere la validità di eventi o blocchi; contenere regole di dominio |
| Trasporto (`packages/node/src/transport`) | Endpoint Fastify e client HTTP tra nodi; traduzione al confine tra messaggi ricevuti e chiamate applicative; gestione dei guasti di rete | Decidere la validità del contenuto o modificare lo stato senza passare dall'applicazione/dominio |
| Applicazione e composizione (`packages/node/src/app`) | Orchestrare ricezione/validazione, proposta, registrazione durevole del voto prima della risposta, certificati e finalizzazione atomica. Collegare adattatori e configurazione in un bootstrap distinto dai casi d’uso | Accumulare regole di validità del dominio o confondere risposta HTTP e finalizzazione |
| Crittografia (`packages/node/src/crypto`) | Adattatori delle librerie per le porte del dominio secondo P04; accesso controllato alle chiavi private per firma | Implementare primitive proprie o rendere chiavi private disponibili a dashboard e validazione pura |
| Acquisizione e gateway (`packages/gateway`) | Adapter `DeviceSource` per simulatore e futura sorgente hardware; buffer persistente; invio a tutti i nodi e reinvii idempotenti | Alterare o filtrare il contenuto firmato in base alla gravità; applicare le regole di validazione dei nodi |
| Simulatore (`packages/simulator`) | Produrre input di prova attraverso lo stesso contratto d'ingresso previsto per la sorgente dispositivo, quando P04 lo avrà definito | Introdurre una seconda interpretazione dei messaggi o dipendere dal codice interno del nodo |
| Dashboard (`packages/dashboard`) | Mostrare stati pubblicati dai nodi, eventi osservati come pendenti o finalizzati e segnalazioni di ritardo configurate | Scrivere nel registro o determinare validità, finalità o inclusione degli eventi |
| Proxy di lettura (configurazione deployment) | Servire gli asset statici e inoltrare le sole GET consentite, aggiungendo il token reader lato server | Esporre credenziali al browser, firmare eventi, inoltrare scritture o scegliere destinazioni arbitrarie |
| Shared (`packages/shared`) | Ospitare solo tipi e interfacce pubbliche effettivamente concordati in P04/P05, se la condivisione si dimostrerà utile | Anticipare schemi, campi, codifiche canoniche, API o funzioni crittografiche prima delle rispettive specifiche |

**Regole di dipendenza:**

1. Il dominio non importa nulla dagli altri strati né da framework o librerie infrastrutturali.
2. Persistenza e trasporto dipendono dal dominio per le interfacce necessarie; non dipendono l'uno dall'altro. Le dipendenze esterne richieste dai rispettivi adattatori non cambiano questa regola tra strati interni.
3. Il bootstrap in `packages/node/src/app` compone gli adattatori; i casi d’uso nello stesso strato orchestrano il protocollo. Il dominio definisce porte per crittografia e persistenza: non importa `node:crypto` o noble. Gli adattatori di `packages/node/src/crypto` implementano firma, verifica e hash con librerie consolidate; non inventano primitive o serializzazioni. L’applicazione coordina tali operazioni con persistenza e rete, lasciando le regole di validità nel dominio.
4. Gateway, simulatore e dashboard usano solo gli elementi pubblici di `shared` eventualmente approvati e i contratti HTTP definiti in P05; non importano moduli interni del nodo. Questa regola non anticipa il contenuto di `shared` né i contratti.
5. Le Strategy di rilevamento delle anomalie sono sostituibili e restano separate dalle regole deterministiche di validità e finalizzazione del dominio.
6. Il proxy è un adattatore di deployment senza autorità sugli eventi. Il gateway verifica le prove di finalizzazione mediante contratti pubblici e librerie condivisibili, senza importare moduli interni del nodo.

## 5. Struttura delle directory proposta

La struttura seguente è una destinazione per il monorepo, non un insieme di cartelle da creare nell'ambito di P03:

```text
IoT_Blockchain_Tracker/
├── package.json                 # npm workspaces, da creare in un incremento successivo
├── package-lock.json            # lockfile, da creare in un incremento successivo
├── tsconfig.base.json
├── .nvmrc                       # patch esatta Node 24 da selezionare
├── docker-compose.yml           # solo demo integrata
├── deploy/                      # configurazione proxy read-only da creare con Compose
├── packages/
│   ├── shared/                  # solo contratti approvati in P04/P05
│   ├── node/
│   │   └── src/{domain,persistence,transport,crypto,app}/
│   ├── gateway/
│   ├── simulator/
│   └── dashboard/               # React + Vite + TypeScript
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

Porte della demo: nodi `4001–4004`, diagnostica gateway `4100`, ingresso proxy/dashboard `3000`. Pubblicare le porte di accesso solo su loopback secondo P05. In sviluppo, configurare Vite su una porta distinta, per esempio `3001`, con `/api` inoltrato al proxy: non presumere il default o avviare due servizi sulla stessa porta. Controllare conflitti sul PC; il simulatore non richiede un server HTTP.

Comandi disponibili da W01: `npm ci`, `npm run typecheck`, `npm run build`, `npm test`, `npm run verifica:ambiente` (vedere la [guida di avvio](../GUIDA_AVVIO.md)). Ancora **non disponibili**: `npm run dev:node` e il `docker compose up` della demo integrata.

## 7. Motivazione delle esclusioni

**Nessun message broker.** Il caso dimostrativo tratta eventi discreti con frequenza controllata e richiede al gateway di inviarli direttamente a quattro nodi. Un broker come Kafka o MQTT introdurrebbe un servizio e ulteriore gestione operativa non necessari a dimostrare questo flusso. Il recupero dalle interruzioni di consegna resta responsabilità del buffer persistente e dei reinvii idempotenti del gateway: HTTP, da solo, non dà queste garanzie. La scelta è coerente con la motivazione dello stato dell'arte, sezione 1.5.

**Nessun protocollo BFT completo.** Il prototipo mantiene il proponente fisso e finalizza con tre firme su quattro, preservando in modo durevole il voto unico. Non aggiunge elezione del leader, cambio vista o sblocco dei voti tramite timeout. Il proponente indisponibile o non collaborativo può fermare l'avanzamento: è un limite dichiarato del modello didattico, coerente con le sezioni 2.5 e 2.6 dello stato dell'arte. La proposta non rivendica l'implementazione né la verifica formale di PBFT o di un altro protocollo BFT completo.

**Nessun database server.** SQLite separato per nodo rende esplicita la persistenza locale di ogni validatore e riduce i servizi necessari alla demo. I quattro database su un singolo host non rappresentano amministrazioni indipendenti e non offrono tale garanzia.

Queste esclusioni sono scelte di perimetro e semplicità didattica, non affermazioni di prestazioni superiori o di robustezza misurata.

## 8. Rischi e punti aperti

- **Firma sul dispositivo (P06):** la fattibilità sull'UNO R3 e la libreria utilizzabile sono da provare. L'esito può richiedere una scheda diversa o un diverso confine di fiducia; non è dichiarato qui alcun risultato.
- **Algoritmo e formati firmati (P04/P06):** P04 specifica Ed25519 puro, SHA-256, byte firmati, codifica, ID e vettori. P06 pianifica la verifica hardware; un eventuale cambio di algoritmo o confine di firma richiede revisione esplicita dei contratti.
- **Modulo SQLite nativo:** l'installazione di `better-sqlite3` può dipendere da Node, sistema operativo e toolchain. Verificare il build su Windows/macOS e nell'immagine Docker prima di adottarlo per lo scheletro; mantenere la decisione rivalutabile se l'installazione è impraticabile.
- **Competenze del team:** confermata esperienza comune JavaScript; approfondire TypeScript e SQL quanto necessario al prototipo. Entrambi devono saper spiegare i componenti essenziali.
- **API, schemi e dipendenze condivise:** implementare i contratti P04/P05 senza varianti. Revisionare e integrare la proposta W01-B su blocchi, genesis e autenticazione delle proposte prima del codice tra nodi.
- **Porte e frontend:** P05 definisce proxy locale read-only e accesso same-origin; selezionare implementazione/configurazione e controllare conflitti Compose/Vite. Nessuna chiave privata o credenziale amministrativa nel bundle frontend.
- **Versioni:** i numeri originali restano candidati senza riscontro originale allegato. Verificare disponibilità e compatibilità secondo la sezione 10. Non sono stati eseguiti benchmark o prove di installazione/build.

## 9. Corrispondenza con i criteri P03

| Criterio P03 | Sezione |
| --- | --- |
| Alternative confrontate in base alle competenze del team | 2 |
| Linguaggio, framework, librerie crittografiche, test e versioni | 3 |
| Confini di dominio, persistenza, trasporto, acquisizione e dashboard | 4 |
| Struttura delle directory e requisiti di esecuzione locale | 5 e 6 |
| Motivazione senza broker o protocollo BFT completo | 7 |

## 10. Fonti e verifica riproducibile delle versioni

- [Release Node.js](https://nodejs.org/en/about/previous-releases): stato delle linee e collegamenti alle patch. La linea 24 risulta LTS alla consultazione del 16 novembre; la patch candidata originale non è riconfermata qui.
- [npm view](https://docs.npmjs.com/cli/v11/commands/npm-view/): consultazione di versioni e metadati.
- [Guida Vite](https://vite.dev/guide/): template React/TypeScript e requisiti della toolchain.

Prima dello scheletro registrare data, `node --version`, `npm --version` e output dei controlli sulle versioni esatte, senza installare pacchetti per la sola consultazione. Per esempio:

```powershell
npm view npm@12.2.2 version engines --json
npm view typescript@5.9.3 version engines --json
npm view fastify@5.12.8 version engines --json
npm view zod@4.6.7 version engines --json
npm view better-sqlite3@13.1.1 version engines --json
npm view @noble/curves@2.4.0 version engines --json
npm view @noble/hashes@2.4.0 version engines --json
npm view vitest@5.1.0 version engines peerDependencies --json
npm view tsx@4.23.15 version engines --json
npm view react@19.3.1 version --json
npm view react-dom@19.3.1 version peerDependencies --json
npm view vite version engines --json
npm view @vitejs/plugin-react version engines peerDependencies --json
npm view serialport@13.0.0 version engines --json
```

Se una versione non esiste o ha requisiti incompatibili, correggere il candidato e ripetere il controllo. Per Vite e plugin i comandi senza versione mostrano solo il riferimento corrente al momento dell’esecuzione: registrare i numeri e ripetere con `pacchetto@versione` prima di fissarli. Conservare i risultati, per esempio in `documentazione/specifiche/verifica_versioni.txt`, solo dopo l’esecuzione effettiva. Non sono risultati già ottenuti da questa revisione.

La disponibilità nel registry non dimostra compatibilità: seguono installazione pulita, typecheck, build frontend e prova SQLite sulle piattaforme del team e in Docker. Solo dopo si fissano runtime/npm, manifest e lockfile. I riferimenti a Next.js nello stato dell'arte descrivono la proposta precedente; per la consegna corrente usare React/Vite e proxy secondo queste specifiche.
