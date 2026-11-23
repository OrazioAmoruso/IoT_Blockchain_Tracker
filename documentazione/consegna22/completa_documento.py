from pathlib import Path
import re, html, base64

OUT = Path(__file__).resolve().parent
base = OUT / 'base_sezioni_1_3.txt'
if not base.exists():
    base.write_text((OUT / 'doc22').read_text(encoding='utf-8-sig'), encoding='utf-8')
source = base.read_text(encoding='utf-8')
source = source.split('\n4. RELEVANT ARCHITECTURAL PATTERNS')[0].rstrip()
source = source.replace('[Insert the Gantt chart here.]', '[FIGURE_1]')
source = source.replace('Light green: completed activities; dark green: planned activities. The diamond marks the architectural submission milestone. Final delivery date to be confirmed.', 'Completed, ongoing and planned activities are distinguished. The diamond marks the architectural submission milestone on 22 November. The report is ongoing at the date of this document; final delivery date remains to be confirmed. The schedule reproduces the supplied Gantt; remaining specification details are tracked separately.')
source = source.replace('This avoids requiring the device to wait for distributed finalization before continuing acquisition.', 'After a durable gateway acknowledgement, the device can continue acquisition without waiting for distributed finalization, under the stated trusted-gateway assumption.')
source = source.replace('The fixed proposer deliberately limits protocol complexity.', 'The fixed proposer deliberately limits protocol complexity. Under the assumption of at most one faulty validator identity and preserved single-vote state, any two three-of-four certificates share at least two identities, including an honest validator that cannot vote for conflicting hashes at the same height.')

EN_EXTRA = '''

4. RELEVANT ARCHITECTURAL PATTERNS

The layered structure and ports-and-adapters approach in section 3 define the overall organisation. The following patterns make specific boundaries concrete; they are planned design choices rather than implemented components.

4.1 Adapter: acquisition and infrastructure boundaries

A common DeviceSource interface separates gateway orchestration from its input source. A simulator adapter and a serial-device adapter provide the same agreed event contract. This allows software integration to progress before hardware feasibility is established, without introducing a second event format. The adapter must preserve signed content and must not suppress readings according to anomaly severity. Adapter implementations also connect domain-defined persistence and cryptographic ports to the selected libraries. This supports Q-MOD-1 and Q-IOP-1, at the cost of interface and contract tests.

4.2 Strategy: anomaly interpretation

Interchangeable anomaly strategies interpret sensor measurements, for example using a calibrated echo-duration threshold or a timeout classification. They remain outside the deterministic rules for event validity and finalization. Changing an interpretation policy therefore does not invalidate historical signed readings or alter logistical transitions. Raw values remain available, and timeout must remain distinguishable from a confirmed opening. This supports Q-MOD-1 and the physical-truth limitation. Thresholds and classification accuracy still require the P06 experiments.

4.3 Repository: durable protocol state

Repository interfaces expose persistence operations without placing SQL in domain rules. SQLite implementations store events, blocks, certificates, configuration history and durable votes; in-memory implementations support controlled tests. Application orchestration must use explicit transactional operations: finalized block, certificate and derived state are committed together, and a vote is durably stored before its signature is released. Separate repositories must not accidentally split these atomic boundaries into independent commits. This supports Q-CON-1, Q-CON-2 and Q-DUR-1. The trade-off is that transaction semantics must be visible in the interfaces rather than hidden behind generic CRUD operations.

4.4 Store-and-forward with idempotent consumers

The gateway's persistent buffer implements store-and-forward: retain an event before acknowledging durable receipt, attempt delivery independently to each validator, and resume after interruption. Validators authenticate and validate each request before deduplicating it by its verified event identity. Repeated delivery has one logical effect; it does not imply exactly-once network delivery. Payload removal follows verified finalization or the definitive-rejection procedure, not a receipt acknowledgement. This supports Q-INT-3 and Q-DIS-2. Storage capacity, backpressure and retry configuration remain implementation responsibilities.

Logistical state is a deterministic state machine driven only by finalized events. The three states and their transitions in section 1 are distinct from reception/waiting/finalization statuses and from anomaly classifications. The append-only ledger provides an auditable history, while materialized application state is updated atomically with finalization; this does not require introducing a separate event-sourcing framework or a full CQRS architecture.

5. TECHNOLOGY STACK AND HIGH-LEVEL ARCHITECTURE

5.1 Selected technologies and rationale

The software components use TypeScript with strict checking, aligned with the team's existing JavaScript experience. Runtime input validation remains necessary. A monorepo with npm workspaces reduces toolchain duplication; shared packages contain only agreed public contracts and do not expose validator internals to the gateway or dashboard.

[STACK_TABLE]

Ed25519 signs messages; SHA-256 computes hashes and identifiers. These are separate responsibilities. P04 defines restricted canonical JSON, domain-separated signing contexts and shared vectors; ordinary JSON parsing and schema validation alone cannot detect all forbidden lexical forms or duplicate keys. The parser must enforce these constraints before information is lost. Device feasibility remains open and may require a different board; moving signing to the gateway would change the trust boundary and require explicit contract revision.

Exact runtime patches, package versions and the proxy implementation will be selected with the executable skeleton. The earlier candidate numbers are not a verified dependency set. Reproducibility requires a pinned runtime and npm version, a committed lockfile, clean installation, type checking, tests, frontend build and SQLite checks on Windows, macOS and Docker. No installation compatibility or performance result is claimed here.

5.2 Component and deployment view

[FIGURE_2]

Figure 2. High-level component and deployment view. Solid arrows carry acquisition, ingestion or inter-node protocol traffic; dashed arrows represent read-only observation. Each validator owns its keys and database. Device-side signing is the intended boundary, subject to P06 feasibility. The organisational clients shown create the authorised logistical events already defined in P02; they do not introduce another service or bypass validation.

The gateway forwards device events to every validator; authorised organisational clients submit logistical events through the same event-ingestion contract. Only the Inspection Authority proposes blocks. Validators independently check proposals, persist their own votes and accept certificates with at least three valid distinct identities. Lagging nodes verify recovered history independently. The dashboard observes published states through the proxy and has no authority to write events, sign votes or finalize blocks.

The proxy serves the static dashboard and forwards only allowlisted GET requests, adding the reader token on the server side. It exposes node information and gateway diagnostics without placing credentials in the browser bundle. For the local demonstration, browser access is bound to loopback; plain HTTP remains an explicit confidentiality limitation.

Docker Compose starts the four validator instances with separate data volumes and keys, the gateway and the read-only proxy serving the dashboard. The simulator replaces hardware input when required. The physical board remains outside the containers; serial-device access depends on the host environment and must be verified during integration. The same validator application is deployed four times, rather than four independently developed implementations. A common host remains a shared failure and administrative domain.

5.3 Traceability and remaining work

The choices above connect directly to the quality scenarios: independent validation and durable votes support integrity and consistency; transactional repositories support atomic recovery; store-and-forward supports interrupted delivery; adapters and strategies isolate hardware and interpretation changes; the read-only proxy and explicit processing states support observation without granting ledger authority.

Before inter-node implementation, the team must complete the canonical block body, hash calculation and proposal authentication. Hardware signing, recovery and resource measurements, dependency compatibility, buffer sizing and proxy configuration remain planned work. The complete report and Gantt must be reviewed by both members before PDF submission on 22 November 2026 at 23:59.

Design basis: P02-P06 in documentazione/specifiche and Giovanni's quality-attributes contribution. This document consolidates the planned architecture; it reports no completed implementation, hardware experiment or benchmark.
'''

STACK_EN = [
('Runtime and language', 'Node.js 24.x target; TypeScript strict', 'One software language for validators, gateway, simulator and dashboard; exact versions pending compatibility checks.'),
('HTTP and input schemas', 'Fastify; Zod; strict JSON parser', 'Node endpoints and gateway diagnostics; runtime schemas complement canonical-format and lexical checks.'),
('Persistence', 'SQLite; better-sqlite3 candidate', 'Separate validator databases and durable gateway storage; transactions and native-module compatibility require verification.'),
('Cryptography', 'Ed25519; SHA-256; noble libraries or node:crypto adapters', 'Established implementations behind ports; select and verify concrete libraries against P04 vectors.'),
('Presentation', 'React; Vite; TypeScript', 'Static client with polling; no server-side rendering needed. Read-only proxy implementation pending.'),
('Acquisition', 'DeviceSource; serialport candidate; simulator', 'Common signed-event contract; serial integration depends on P06 and the host.'),
('Hardware and firmware', 'ELEGOO UNO R3; HC-SR04; Arduino C/C++', 'Echo duration profile hc_echo_us; signing, persistence, mounting and calibration remain experimental.'),
('Development and testing', 'npm workspaces; tsx; Vitest', 'Shared tooling, unit/integration tests and planned fault-injection scenarios.'),
('Demonstration', 'Docker Compose v2', 'Repeatable service startup with isolated keys/data; no claim of independent physical organisations.')]

IT = '''1. GESTIONE DEL PROGETTO, DOMINIO APPLICATIVO E PRINCIPALI SFIDE

1.1 Gestione del progetto e pianificazione

IoT-Blockchain Tracker è sviluppato da Orazio Amoruso e Giovanni Natilla attraverso incrementi successivi. Un repository GitHub privato condiviso consente di organizzare le attività mediante issue, branch dedicati e pull request con revisione reciproca.

Orazio segue il nucleo blockchain, il protocollo di validazione, la persistenza, la rotazione delle chiavi dei validatori e l'integrazione hardware. Giovanni segue gateway, simulatore di eventi, dashboard e monitoraggio. Le decisioni architetturali, i test di integrazione, la documentazione e la dimostrazione finale sono responsabilità condivise.

La Figura 1 riassume il calendario di novembre e dicembre 2026. La revisione della letteratura e le specifiche tecniche precedono la consegna architetturale, prevista per il 22 novembre 2026 alle 23:59. La consegna del prototipo è attesa a metà dicembre, ma la data esatta non è ancora confermata; le date di implementazione sono pertanto provvisorie.

[FIGURE_1]

Figura 1. Pianificazione del progetto, novembre-dicembre 2026. Sono distinte attività completate, in corso e pianificate. Il rombo indica la consegna architetturale del 22 novembre. Alla data del documento il report è in preparazione; la data finale resta da confermare. Il calendario riprende il Gantt fornito; i dettagli delle specifiche ancora aperti sono tracciati separatamente.

Il nucleo locale precede la validazione e la replica su quattro nodi; la rotazione delle chiavi dipende dalla finalizzazione e dallo storico delle configurazioni. Gateway e dashboard possono avanzare in parallelo sui contratti condivisi e su risposte simulate. La fattibilità hardware viene indagata presto perché potrebbe richiedere una scheda diversa. Test di integrazione e relazione procedono anche durante le ultime fasi di sviluppo, con un margine per gli imprevisti prima della consegna. Il formato canonico completo del blocco e l'autenticazione delle proposte sono prerequisiti per implementare il protocollo tra nodi.

1.2 Dominio applicativo

L'applicazione affronta la tracciabilità delle spedizioni tra organizzazioni che richiedono uno storico condiviso verificabile autonomamente. Lo scenario minimo comprende una spedizione, un contenitore, un dispositivo e una sessione autorizzata di acquisizione, dalla registrazione del produttore alla ricezione in magazzino.

Le quattro organizzazioni validatrici sono Produttore, Trasportatore, Magazzino di destinazione ed Ente Ispettore. Ognuna mantiene un database SQLite separato. L'Ente Ispettore è il proponente fisso; la finalizzazione richiede almeno tre firme valide di identità validatrici distinte.

Quattro eventi descrivono lo scenario: SHIPMENT_CREATED registra la spedizione e le sue associazioni; SHIPMENT_COLLECTED registra la presa in carico; SENSOR_READING aggiunge una misura numerata; SHIPMENT_RECEIVED registra la ricezione quando la sequenza dichiarata di misure è completa. Gli stati logistici sono CREATA, IN_TRASPORTO e RICEVUTA. Soltanto gli eventi finalizzati modificano questi stati.

Un sensore a ultrasuoni HC-SR04 collegato alla ELEGOO UNO R3 disponibile misura la durata dell'eco verso il coperchio. Le variazioni possono indicare un'apertura, mentre un timeout indica una misura non disponibile e non prova un'apertura. Firma sul dispositivo, montaggio e interpretazione delle misure richiedono verifica sperimentale. Il gateway conserva gli eventi in un buffer persistente e li inoltra ai quattro nodi. La dashboard mostra storico, eventi in attesa e stato dei nodi. Le anomalie restano separate dallo stato logistico e dalla finalizzazione.

1.3 Principali sfide

- Validazione condivisa e disponibilità: voto unico persistente e verifiche indipendenti devono impedire finalizzazioni incompatibili nell'ipotesi di al massimo un'identità validatrice compromessa. Il proponente fisso può comunque fermare l'avanzamento o omettere eventi; il prototipo non è un protocollo di consenso bizantino completo.

- Autenticità e fattibilità hardware: le firme attribuiscono i messaggi a chiavi registrate ma non provano la verità fisica. Il dispositivo deve produrre esattamente i byte attesi dai validatori, compatibilmente con la memoria richiesta da acquisizione, crittografia e recupero.

- Ordinamento e recupero: duplicati, ritardi ed eventi fuori ordine richiedono idempotenza, progressivi contigui e sessioni recuperabili. Non devono essere saltate silenziosamente letture mancanti, neppure dopo un riavvio.

- Persistenza e ciclo di vita delle chiavi: i voti devono sopravvivere ai crash; blocchi finalizzati, certificati e stato applicativo devono essere salvati atomicamente. La rotazione deve preservare la verifica storica. Le conferme di ricezione del gateway devono restare distinte dalla finalizzazione verificata.

- Perimetro e verifica: il gruppo di due persone deve produrre evidenze riproducibili nel tempo disponibile. Docker Compose dimostra una separazione logica su un host, non un'indipendenza amministrativa. Fattibilità hardware e prestazioni restano da verificare.

2. ATTRIBUTI ARCHITETTURALI DI QUALITÀ (REQUISITI NON FUNZIONALI)

2.1 Priorità e metodo di verifica

I seguenti 15 scenari traducono invarianti e limiti delle specifiche P02-P06 in requisiti verificabili. Integrità, autenticità, coerenza della finalizzazione e durabilità hanno priorità su disponibilità e velocità. Osservabilità, recuperabilità, efficienza sul dispositivo, interoperabilità, modificabilità e robustezza degli input sostengono questi obiettivi. Nessuno scenario è stato eseguito; fattibilità hardware e prestazioni restano non verificate.

Ogni scenario identifica stimolo, risposta attesa e verifica pianificata. I riferimenti sono P02 (caso d'uso), P03 (stack e architettura), P04 (eventi e firme), P05 (API), P06 (piano hardware). Le sigle V/I identificano i casi di verifica P02; le sigle H le fasi sperimentali P06. Formato canonico completo del blocco e autenticazione della proposta devono essere definiti prima di implementare i relativi test tra nodi.

2.2 Integrità e autenticità

Q-INT-1 — Integrità dei messaggi. Un evento alterato dopo la firma, con ID originale o ricalcolato, deve essere rifiutato con motivo esplicito senza entrare tra i pendenti. Devono essere rifiutati anche JSON con campi duplicati o aggiuntivi, 1.0, -0 e versioni di schema non ammesse. Variazioni consentite di ordine delle proprietà o spaziatura devono preservare byte canonici e ID. Verifica: parser e vettori P04; P02 I2 e P04 sezione 10.

Q-INT-2 — Autorizzazione e contesto di firma. Una firma valida non basta se l'autore ha un ruolo errato, il dispositivo non è associato alla spedizione o la firma di un evento viene riusata come voto. I nuovi voti usano la chiave del validatore attiva all'altezza pertinente; le firme storiche restano verificabili con la configurazione dell'epoca. Verifica: ruoli, dispositivi, contesti errati e rotazione; P02 I1/I6 e P04 sezioni 8/10.

Q-INT-3 — Idempotenza e resistenza al replay. Il reinvio dello stesso evento autentico produce un solo evento logico e al massimo un'applicazione. Un contenuto diverso che riusa un progressivo finalizzato è rifiutato. Due letture pendenti con lo stesso progressivo generano un conflitto osservabile; al massimo un candidato entra in proposta. Verifica: duplicati, replay e conflitti; P02 V3/I3/I8 e P04 sezione 6.

2.3 Coerenza della finalizzazione

Q-CON-1 — Voto unico durevole. Dopo aver votato un hash a una certa altezza, il validatore rifiuta un hash diverso alla stessa altezza, anche dopo timeout, riavvio o rotazione della chiave. Una richiesta ripetuta per la stessa proposta restituisce il voto persistito, salvato prima del rilascio. Verifica: proposte incompatibili e interruzioni durante la persistenza; P04 sezioni 7/10.

Q-CON-2 — Certificati e aggiornamenti atomici. Nessun blocco è finalizzato senza firme valide di almeno tre identità distinte e autorizzate; firme duplicate non aumentano il conteggio. Se il nodo si interrompe durante il commit di blocco, certificato e stato, il recupero espone lo stato precedente oppure quello nuovo completo, mai uno parziale. Verifica: certificati non validi e interruzioni forzate SQLite; P02 I5 e P04 sezione 7.

Q-CON-3 — Coerenza di sequenza e chiusura. Con arrivo 1, 3, 2, la lettura 3 attende e non viene votata nel registro prima della 2. La ricezione con progressivo finale N attende le letture mancanti ed è incompatibile con letture già finalizzate oltre N. Dopo la ricezione finalizzata, il flusso non può essere esteso. Verifica: riordinamento e casi limite di chiusura; P02 V2/V4/I5/I7/I8.

2.4 Disponibilità, recupero e durabilità

Q-DIS-1 — Disponibilità nei limiti del quorum. Con un non proponente indisponibile, gli altri tre devono poter finalizzare proposte valide se collaborano e comunicano; il nodo rientrante recupera i blocchi. Con due validatori o il proponente indisponibili, la finalizzazione si arresta senza sostituzione automatica. Gli eventi nel buffer restano conservati e il monitoraggio espone ritardo o stallo. Verifica: arresto e recupero dei nodi; P05 sezione 6.5.

Q-DIS-2 — Recupero del gateway. Dopo riavvio, interruzione di rete o timeout che nasconde una risposta già elaborata, gli eventi salvati durevolmente restano disponibili per reinvii idempotenti. Il payload viene eliminato soltanto dopo finalizzazione verificata o completamento della procedura P05 per il rifiuto definitivo; il rifiuto di un solo nodo non basta. Si assume storage locale recuperabile. Verifica: crash, risposte perse e interruzioni di rete; P04 sezione 6 e P05 sezione 6.

Q-DIS-3 — Riallineamento verificato. Un nodo arretrato verifica autonomamente i blocchi recuperati. Se un peer fornisce un blocco non valido, il recupero da quel peer si interrompe e può essere tentato un altro peer configurato. In assenza di uno storico verificabile il nodo resta sospeso e conserva i voti registrati. Verifica: recupero con un blocco alterato; P05 sezione 5.4.

Q-DUR-1 — Conferma durevole e recupero del dispositivo. Dopo aver confermato la ricezione durevole di un nuovo evento, il nodo lo conserva al riavvio; un generico 2xx non dimostra questa condizione né la finalizzazione. Dopo interruzioni del dispositivo attorno a persistenza, invio e conferma, il dispositivo ritrasmette lo stesso evento salvato o sospende l'acquisizione. Non salta eventi, non arretra il contatore e non riparte da 1 nella sessione. Verifica: riavvio del nodo e almeno dieci interruzioni del dispositivo per punto previsto; P04 sezione 5 e P06 H6.

2.5 Osservabilità e vincoli del dispositivo

Q-OSS-1 — Stati osservabili. Il client distingue ricezione durevole, attesa, finalizzazione e rifiuto motivato. Una soglia configurabile, proposta a 30 secondi, produce un avviso senza cambiare la validità. Ritardo e stallo sono indizi, non prove di censura. Hash di blocchi finalizzati incompatibili alla stessa altezza generano un allarme grave. Verifica: stati, ritardi e storici finalizzati incompatibili simulati; P02 sezione 6 e P05 sezioni 2.2/6.6.

Q-EFF-1 — Efficienza delle risorse. Con campionamento proposto ogni 15 secondi, il ciclo completo di acquisizione, firma, persistenza e conferma dovrebbe terminare entro 12 secondi, lasciando almeno il 20% di margine. Il firmware deve rispettare flash e SRAM con margine di stack misurato, evitare reset, overflow e troncamenti e rispettare il limite di 2048 byte canonici. In caso contrario si riconsiderano scheda o progetto. Verifica: valori limite e almeno 30 eventi integrati, con minimo, mediana e massimo dei tempi per fase e misure di memoria; P04 sezione 2 e P06 H4/H5/H7.

Q-IOP-1 — Interoperabilità crittografica. I messaggi firmati dal dispositivo devono riprodurre byte canonici, ID e firme deterministiche dei vettori P04 applicabili e superare la verifica indipendente sul PC. Vettori negativi verificano il rifiuto coerente di chiavi, firme e codifiche malformate nelle implementazioni selezionate. Verifica: vettori condivisi e controllo esterno, incluso ricalcolo ID; P04 sezione 11 e P06 H3.

2.6 Modificabilità e robustezza degli input

Q-MOD-1 — Modifiche isolate. La sostituzione del simulatore con il dispositivo riguarda l'adattatore di acquisizione e preserva il contratto degli eventi. Una diversa interpretazione delle anomalie non modifica la validità del registro né invalida letture storiche. Il dominio è verificabile con dipendenze controllate, senza rete, filesystem o orologio di sistema. Verifica: sostituzione adattatori, strategie alternative e repository in memoria; P03 sezione 4.

Q-SEC-1 — Input limitati e autorizzati. Eventi oltre 4096 byte ricevuti o 2048 canonici, JSON oltre profondità 6, richieste eccessive o non autorizzate sono rifiutati con stato HTTP pertinente senza modificare il registro. Controlli di dimensione, sintassi, frequenza e token precedono dove possibile la crittografia costosa; l'autorizzazione basata su identità registrate richiede comunque configurazione fidata. Il token non sostituisce firme o validazione deterministica. Verifica: limiti, input malformati, frequenza e ruoli; P04 sezione 2 e P05 sezione 7.

2.7 Limiti e misure ancora da eseguire

Questi requisiti non garantiscono verità fisica, inclusione completa o tempo massimo di finalizzazione. L'HC-SR04 misura la durata dell'eco; un timeout non prova apertura, e un'apertura più breve dell'intervallo di campionamento può sfuggire. Il progressivo N dichiarato dal magazzino non prova l'assenza di una coda mai consegnata. Il proponente fisso può ritardare o omettere eventi. Quattro processi sullo stesso host condividono un dominio di guasto; HTTP in chiaro non garantisce riservatezza.

Il controllo START è locale e fidato. La perdita del contatore o del journal del dispositivo richiede recupero manuale; la versione 1 non ruota le chiavi dei dispositivi. Le misure hardware comprendono anche dieci cicli chiuso/aperto, distinguendo apertura, rumore e timeout. Latenza di finalizzazione e riallineamento saranno misurate senza un limite superiore promesso. La compatibilità del modulo SQLite nativo sarà verificata su Windows, macOS e Docker. Le soglie sono criteri pianificati, non risultati misurati.

3. SCELTA MOTIVATA DEGLI STILI E DEGLI APPROCCI ARCHITETTURALI

L'architettura proposta combina un registro distribuito permissioned, un'organizzazione interna a strati con porte e adattatori e l'elaborazione asincrona degli eventi su HTTP. Queste scelte riguardano rispettivamente autorità sullo storico condiviso, separazione delle responsabilità e propagazione affidabile delle osservazioni. Descrivono il progetto previsto; implementazione e verifica sperimentale sono ancora da svolgere.

3.1 Registro distribuito permissioned

Le quattro organizzazioni eseguono istanze della stessa applicazione validatrice, ciascuna con chiavi e database propri. Ogni validatore verifica autonomamente i blocchi proposti secondo le regole condivise. L'Ente Ispettore propone; la finalizzazione richiede firme di almeno tre identità distinte. L'autorità di proposta è così separata da quella di finalizzazione e ciascun partecipante verifica localmente lo storico.

Un database centrale semplificherebbe il coordinamento ma assegnerebbe al gestore l'autorità esclusiva sul registro. La replica con certificati verificati autonomamente serve meglio l'obiettivo di dimostrare validazione condivisa tra organizzazioni. Una blockchain pubblica permissionless introdurrebbe una rete esterna e un modello di partecipazione oltre lo scenario limitato alle quattro organizzazioni. Il modello permissioned esplicita identità e responsabilità.

Il proponente fisso limita la complessità. Nell'ipotesi di al massimo un'identità validatrice difettosa e stato di voto unico preservato, due certificati da tre su quattro condividono almeno due identità, tra cui un validatore onesto che non può votare hash incompatibili alla stessa altezza. Resta però una dipendenza per l'avanzamento: il proponente indisponibile o non collaborativo può bloccarlo o omettere eventi. Non si rivendicano pertanto le garanzie di disponibilità di un protocollo bizantino completo. Le istanze Docker su un solo host conservano un dominio fisico di guasto comune.

3.2 Strati con porte e adattatori

In ogni validatore, le regole di dominio sono separate da orchestrazione applicativa, trasporto HTTP, persistenza e implementazioni crittografiche. Il dominio definisce le interfacce necessarie; gli adattatori infrastrutturali le implementano e l'applicazione coordina validazione, voto durevole e finalizzazione.

Le regole deterministiche restano indipendenti da framework web e accesso al database. Questo facilita test con input controllati e sostituzioni infrastrutturali senza ridefinire il protocollo. Mescolare handler HTTP, SQL e validazione ridurrebbe l'organizzazione iniziale ma renderebbe più difficile isolare e revisionare regole sensibili per la sicurezza. Le interfacce e la composizione introdotte devono restare proporzionate al prototipo.

Ogni organizzazione distribuisce un'unica applicazione validatrice. Suddividerne le responsabilità interne in microservizi aggiungerebbe comunicazioni remote e guasti attorno a operazioni che richiedono persistenza coordinata, senza un'esigenza dimostrata di distribuzione o scalabilità indipendente.

3.3 Elaborazione asincrona e osservazione client-server

Gli eventi firmati passano dalla sorgente a un gateway con buffer persistente e ai validatori. HTTP offre trasporto richiesta-risposta; buffer, reinvii e riconoscimento dei duplicati sostengono l'elaborazione asincrona in presenza di interruzioni. La ricezione è una fase intermedia; soltanto la finalizzazione verificata stabilisce l'inclusione nello storico autorevole. Dopo conferma durevole del gateway, il dispositivo può proseguire senza attendere la finalizzazione distribuita, nell'ipotesi dichiarata di gateway fidato.

HTTP diretto è adeguato a quattro destinazioni note e a un carico dimostrativo controllato. Un broker aggiungerebbe infrastruttura operativa, mentre ordinamento, idempotenza e finalizzazione richiederebbero comunque regole applicative. Il gateway deve quindi gestire esplicitamente lo stato durevole dei reinvii.

La dashboard segue un approccio client-server tramite proxy di sola lettura e polling delle informazioni pubblicate da nodi e gateway. L'osservazione resta separata dall'autorità di validazione. Il polling comporta ritardo di osservazione e richieste ripetute; aggiornamenti push potranno essere riconsiderati se requisiti misurati ne giustificheranno la complessità.

4. PATTERN ARCHITETTURALI RILEVANTI

Strati e porte/adattatori della sezione 3 definiscono l'organizzazione complessiva. I seguenti pattern rendono concreti confini specifici; sono scelte progettuali previste, non componenti già implementati.

4.1 Adapter: acquisizione e infrastruttura

L'interfaccia comune DeviceSource separa l'orchestrazione del gateway dalla sorgente. Gli adattatori per simulatore e dispositivo seriale rispettano lo stesso contratto degli eventi. L'integrazione software può così procedere prima della verifica hardware senza un secondo formato. L'adattatore preserva il contenuto firmato e non sopprime letture secondo la gravità delle anomalie. Altri adattatori collegano le porte di persistenza e crittografia alle librerie selezionate. Il pattern sostiene Q-MOD-1 e Q-IOP-1 e richiede interfacce e test dei contratti.

4.2 Strategy: interpretazione delle anomalie

Strategie sostituibili interpretano le misure, per esempio mediante una soglia calibrata sulla durata dell'eco o una classificazione dei timeout. Restano esterne alle regole deterministiche di validità e finalizzazione. Cambiare interpretazione non invalida letture firmate storiche e non modifica le transizioni logistiche. I valori grezzi restano disponibili; il timeout è distinto da un'apertura accertata. Il pattern sostiene Q-MOD-1 e il limite sulla verità fisica. Soglie e accuratezza richiedono gli esperimenti P06.

4.3 Repository: stato durevole del protocollo

Le interfacce Repository espongono la persistenza senza collocare SQL nelle regole di dominio. Le implementazioni SQLite memorizzano eventi, blocchi, certificati, storico delle configurazioni e voti durevoli; quelle in memoria permettono test controllati. L'applicazione usa operazioni transazionali esplicite: blocco finalizzato, certificato e stato derivato sono salvati insieme, mentre il voto è persistito prima del rilascio della firma. Repository distinti non devono spezzare questi confini atomici in commit indipendenti. Il pattern sostiene Q-CON-1, Q-CON-2 e Q-DUR-1; la semantica transazionale deve essere espressa dalle interfacce, non nascosta in operazioni CRUD generiche.

4.4 Store-and-forward e destinatari idempotenti

Il buffer persistente del gateway realizza store-and-forward: conserva l'evento prima della conferma durevole, tenta l'invio indipendentemente verso ciascun nodo e riprende dopo un'interruzione. I validatori autenticano e validano ogni richiesta prima della deduplicazione sull'identità verificata dell'evento. La consegna ripetuta ha un solo effetto logico; non equivale a consegna di rete esattamente una volta. Il payload viene rimosso dopo finalizzazione verificata o procedura di rifiuto definitivo, non dopo una conferma di ricezione. Il pattern sostiene Q-INT-3 e Q-DIS-2; capacità del buffer, gestione della saturazione e reinvii restano responsabilità implementative.

Lo stato logistico è una macchina a stati deterministica guidata soltanto da eventi finalizzati. Stati e transizioni della sezione 1 sono distinti da ricezione/attesa/finalizzazione e classificazioni delle anomalie. Il registro append-only offre uno storico verificabile e lo stato applicativo materializzato viene aggiornato atomicamente con la finalizzazione; questo non richiede un framework separato di event sourcing o un'architettura CQRS completa.

5. STACK TECNOLOGICO E ARCHITETTURA DI ALTO LIVELLO

5.1 Tecnologie selezionate e motivazioni

I componenti software usano TypeScript con controlli strict, in continuità con l'esperienza JavaScript del gruppo. La validazione degli input a runtime resta necessaria. Un monorepo con npm workspaces riduce la duplicazione degli strumenti; i pacchetti condivisi contengono soltanto contratti pubblici concordati e non espongono moduli interni dei validatori a gateway o dashboard.

[STACK_TABLE]

Ed25519 firma i messaggi; SHA-256 calcola hash e identificativi. Sono responsabilità separate. P04 definisce JSON canonico ristretto, contesti di firma separati e vettori condivisi; parsing JSON ordinario e validazione dello schema non rilevano da soli tutte le forme lessicali vietate o le chiavi duplicate. Il parser applica questi vincoli prima di perderne l'informazione. La fattibilità sul dispositivo resta aperta e può richiedere un'altra scheda; spostare la firma sul gateway cambierebbe il confine di fiducia e richiederebbe revisione esplicita dei contratti.

Patch esatte, versioni dei pacchetti e implementazione del proxy saranno selezionate con lo scheletro eseguibile. I numeri candidati precedenti non sono un insieme di dipendenze verificato. La riproducibilità richiede versioni fissate di runtime e npm, lockfile versionato, installazione pulita, controllo dei tipi, test, build frontend e prove SQLite su Windows, macOS e Docker. Non si dichiarano risultati di compatibilità o prestazioni.

5.2 Vista dei componenti e del deployment

[FIGURE_2]

Figura 2. Architettura di alto livello. Le frecce continue indicano acquisizione, invio eventi o protocollo tra nodi; quelle tratteggiate rappresentano osservazione di sola lettura. Ogni validatore possiede chiavi e database propri. Il confine previsto di firma sul dispositivo è soggetto alla fattibilità P06. I client organizzativi creano gli eventi logistici autorizzati già previsti da P02: non introducono un altro servizio né aggirano la validazione.

Il gateway inoltra gli eventi del dispositivo a ogni validatore; i client organizzativi autorizzati inviano gli eventi logistici tramite lo stesso contratto di ingresso. Soltanto l'Ente Ispettore propone blocchi. I validatori verificano autonomamente, salvano i propri voti e accettano certificati con almeno tre identità valide distinte. I nodi arretrati verificano lo storico recuperato. La dashboard osserva tramite proxy e non può scrivere eventi, firmare voti o finalizzare blocchi.

Il proxy serve la dashboard statica e inoltra soltanto GET consentite verso destinazioni configurate, aggiungendo il token reader lato server. Espone informazioni dei nodi e diagnostica del gateway senza inserire credenziali nel browser. L'accesso della demo locale è limitato a loopback; HTTP in chiaro resta un limite di riservatezza.

Docker Compose avvia quattro istanze validatrici con volumi e chiavi separati, il gateway e il proxy che serve la dashboard. Il simulatore sostituisce l'hardware quando necessario. La scheda fisica resta esterna ai container; l'accesso seriale dipende dall'host e sarà verificato durante l'integrazione. La stessa applicazione validatrice viene distribuita quattro volte: non sono quattro implementazioni sviluppate indipendentemente. L'host comune resta un dominio condiviso di guasto e amministrazione.

5.3 Tracciabilità e attività residue

Le scelte sostengono gli scenari di qualità: validazione indipendente e voti durevoli supportano integrità e coerenza; repository transazionali supportano il recupero atomico; store-and-forward supporta interruzioni della consegna; adattatori e strategie isolano variazioni hardware e interpretative; proxy di sola lettura e stati espliciti permettono osservazione senza autorità sul registro.

Prima del protocollo tra nodi devono essere completati body canonico del blocco, calcolo dell'hash e autenticazione della proposta. Firma, recupero e risorse hardware, compatibilità delle dipendenze, dimensioni del buffer e configurazione del proxy restano attività pianificate. Report e Gantt completi devono essere revisionati da entrambi prima della consegna PDF del 22 novembre 2026 alle 23:59.

Base progettuale: P02-P06 in documentazione/specifiche e contributo di Giovanni sugli attributi di qualità. Il documento consolida l'architettura prevista; non riporta implementazioni, esperimenti hardware o benchmark completati.
'''

STACK_IT = [
('Runtime e linguaggio', 'Node.js 24.x previsto; TypeScript strict', 'Un linguaggio software per nodi, gateway, simulatore e dashboard; versioni esatte dopo le verifiche.'),
('HTTP e schemi', 'Fastify; Zod; parser JSON rigoroso', 'Endpoint dei nodi e diagnostica gateway; schemi a runtime insieme ai controlli canonici e lessicali.'),
('Persistenza', 'SQLite; better-sqlite3 candidato', 'Database separati e storage durevole del gateway; transazioni e compatibilità nativa da verificare.'),
('Crittografia', 'Ed25519; SHA-256; adattatori noble o node:crypto', 'Primitive consolidate dietro porte; librerie concrete da selezionare e verificare con i vettori P04.'),
('Presentazione', 'React; Vite; TypeScript', 'Client statico in polling, senza rendering server; implementazione del proxy da scegliere.'),
('Acquisizione', 'DeviceSource; serialport candidato; simulatore', 'Contratto comune degli eventi firmati; collegamento seriale dipendente da P06 e dall’host.'),
('Hardware e firmware', 'ELEGOO UNO R3; HC-SR04; Arduino C/C++', 'Profilo hc_echo_us; firma, persistenza, montaggio e calibrazione sperimentali.'),
('Sviluppo e test', 'npm workspaces; tsx; Vitest', 'Strumenti condivisi, test unitari e di integrazione e iniezione di guasti pianificata.'),
('Dimostrazione', 'Docker Compose v2', 'Avvio riproducibile e chiavi/dati separati; nessuna indipendenza fisica tra organizzazioni.')]

def esc(s): return html.escape(s)

def diagram(lang):
    it=lang=='it'
    labels = {
      'title': 'Architettura logica e confini di deployment' if it else 'Logical architecture and deployment boundaries',
      'host': 'Host dimostrativo condiviso · Docker Compose · HTTP' if it else 'Shared demonstration host · Docker Compose · HTTP',
      'dev': 'UNO R3 + HC-SR04', 'sign':'Firma sul dispositivo: da verificare' if it else 'Device signing: feasibility pending',
      'sim':'Simulatore (alternativa)' if it else 'Simulator (alternative)',
      'adapter':'Adattatore DeviceSource' if it else 'DeviceSource adapter',
      'gate':'Gateway · buffer persistente' if it else 'Gateway · persistent buffer',
      'retry':'Reinvii idempotenti a tutti i nodi' if it else 'Idempotent retries to all nodes',
      'org':'Client logistici autorizzati' if it else 'Authorised logistical clients',
      'val':'Quattro istanze della stessa applicazione validatrice' if it else 'Four instances of the same validator application',
      'roles':['Produttore','Trasportatore','Magazzino','Ente Ispettore'] if it else ['Producer','Carrier','Warehouse','Inspection Authority'],
      'db':'SQLite + chiavi proprie' if it else 'Own SQLite + keys',
      'proposer':'Proponente fisso' if it else 'Fixed proposer',
      'peer':'HTTP tra nodi: proposte, voti, certificati e recupero' if it else 'Inter-node HTTP: proposals, votes, certificates and catch-up',
      'cert':'Finalizzazione: ≥3 identità distinte · verifica autonoma' if it else 'Finalization: ≥3 distinct identities · independent checks',
      'proxy':'Proxy GET · token reader lato server' if it else 'GET proxy · server-side reader token',
      'browser':'Browser · dashboard React · polling',
      'layers':'Ogni nodo: trasporto → applicazione → dominio; adattatori SQLite e crittografici' if it else 'Each node: transport → application → domain; SQLite and cryptographic adapters',
      'read':'sole letture' if it else 'read-only', 'events':'eventi firmati' if it else 'signed events',
      'asset':'asset statici + GET' if it else 'static assets + GET',
    }
    svg=['<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="860" viewBox="0 0 1100 860" role="img">', f'<title>{esc(labels["title"])}</title>', '''<defs><marker id="a" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto-start-reverse"><path d="M0 0 L8 4 L0 8Z" fill="#24566c"/></marker></defs><style>text{font-family:Arial,sans-serif;fill:#183543;font-size:16px}.small{font-size:13px}.bold{font-weight:bold}.line{fill:none;stroke:#24566c;stroke-width:2;marker-end:url(#a)}.read{stroke-dasharray:7 5}</style><rect width="1100" height="860" fill="white"/>''']
    def text(x,y,t,cls='',anchor='middle'): svg.append(f'<text x="{x}" y="{y}" text-anchor="{anchor}" class="{cls}">{esc(t)}</text>')
    def box(x,y,w,h,fill='#edf4f7',stroke='#8eabb8'): svg.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="9" fill="{fill}" stroke="{stroke}"/>')
    def line(d,read=False,both=False): svg.append(f'<path d="{d}" class="line{" read" if read else ""}"'+(' marker-start="url(#a)"' if both else '')+'/>')
    text(550,28,labels['title'],'bold')
    box(22,173,1056,661,'#f9fbfc'); text(43,199,labels['host'],'bold','start')
    box(25,52,295,78); text(172,82,labels['dev'],'bold');text(172,108,labels['sign'],'small')
    box(381,52,250,78);text(506,96,labels['sim'],'bold')
    box(810,52,267,78);text(943,96,labels['org'],'bold')
    box(63,229,570,101);text(348,256,labels['adapter'],'bold');text(348,284,labels['gate'],'bold');text(348,309,labels['retry'],'small')
    line('M172 130 V213 H210 V229'); line('M506 130 V229');line('M943 130 V383 H926');text(968,273,labels['events'],'small')
    text(550,366,labels['val'],'bold')
    line('M348 330 V383 H936');text(468,350,labels['events'],'small')
    svg.append('<rect x="45" y="394" width="1010" height="240" rx="10" fill="none" stroke="#8eabb8"/>')
    for i,role in enumerate(labels['roles']):
        x=57+i*251;box(x,408,232,121,'#e8f5ed' if i<3 else '#fff2d9');text(x+116,440,role,'bold');text(x+116,468,labels['db'],'small');text(x+116,502,labels['proposer'] if i==3 else 'Validator','small');line(f'M{x+116} 383 V408');line(f'M{x+116} 529 V563')
    line('M173 563 H926',both=True);text(550,589,labels['peer'],'small');text(550,615,labels['cert'],'bold')
    box(263,665,580,62);text(553,702,labels['proxy'],'bold')
    line('M553 665 V648 H1062 V486 H1055',True);text(931,668,labels['read'],'small')
    line('M263 696 H39 V280 H63',True)
    box(304,752,498,54);text(553,785,labels['browser'],'bold');line('M553 752 V727',True,both=True);text(815,747,labels['asset'],'small')
    text(550,850,labels['layers'],'small');svg.append('</svg>');return ''.join(svg)

def gantt(lang):
    it=lang=='it'; rows = [
      ('Revisione della letteratura','Literature review','Entrambi','Both',0,3,'done'),
      ('Requisiti e specifiche tecniche','Requirements and specifications','Entrambi','Both',2,5,'done'),
      ('Report architetturale','Architectural design report','Entrambi','Both',4,6,'ongoing'),
      ('Consegna architetturale','Architecture submission','Entrambi','Both',6,6,'milestone'),
      ('Prova di fattibilità hardware','Hardware feasibility experiment','Orazio','Orazio',5,8,'planned'),
      ('Nucleo blockchain locale','Local blockchain core','Orazio','Orazio',6,9,'planned'),
      ('Gateway e simulatore','Gateway and event simulator','Giovanni','Giovanni',7,9,'planned'),
      ('Validazione e replica su 4 nodi','Four-node validation and replication','Orazio','Orazio',9,11,'planned'),
      ('Dashboard e monitoraggio','Dashboard and monitoring','Giovanni','Giovanni',9,11,'planned'),
      ('Rotazione chiavi validatori','Validator key rotation','Orazio','Orazio',10,12,'planned'),
      ('Integrazione e test dei guasti','Integration and failure testing','Entrambi','Both',10,13,'planned'),
      ('Relazione finale e demo','Final report and demo preparation','Entrambi','Both',11,13,'planned'),
      ('Margine per imprevisti','Contingency buffer','Entrambi','Both',12,14,'planned')]
    # Boundary positions preserve the half-column bars of the supplied chart.
    edges=[0,60,120,180,240,300,367,428,488,532,593,654,715,776,837,881]
    # Original columns: 1–7, 8–14, 15–21, 22–28, 29–30, 1–7, 8–14, 15–21.
    edges=[0,58,116,174,232,300,365,424,483,526,585,644,703,762,821,864]
    # Calendar header boundaries follow the original widths; bars use its subdivision positions.
    w=1180; x0=350; scale=0.92
    out=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="680" viewBox="0 0 {w} 680"><title>Gantt</title><rect width="1180" height="680" fill="white"/><style>text{{font-family:Arial,sans-serif;font-size:13px;fill:#183543}}</style>']
    def t(x,y,s,size=13):out.append(f'<text x="{x}" y="{y}" style="font-size:{size}px">{esc(s)}</text>')
    t(20,28,'Pianificazione novembre–dicembre 2026' if it else 'Project schedule · November–December 2026',22)
    cols=[('1–7 Nov',0,116),('8–14 Nov',116,232),('15–21 Nov',232,365),('22–28 Nov',365,483),('29–30 Nov',483,526),('1–7 Dec',526,644),('8–14 Dec',644,762),('15–21 Dec',762,864)]
    t(20,63,'Attività' if it else 'Activity');t(260,63,'Referente' if it else 'Owner')
    for lab,a,b in cols:
        x=x0+a*scale;out.append(f'<path d="M{x} 75V602" stroke="#dbe4e8"/>');t(x+3,63,lab,10)
    colors={'done':'#86d9bb','ongoing':'#f1bd56','planned':'#0b8a78'}
    for i,(ti,en,oi,oe,a,b,state) in enumerate(rows):
        y=80+i*40;t(20,y+24,ti if it else en);t(260,y+24,oi if it else oe)
        out.append(f'<path d="M15 {y+39}H1160" stroke="#e5ecef"/>')
        if state=='milestone':
            x=x0+edges[a]*scale+15;out.append(f'<path d="M{x} {y+7}l12 12 -12 12 -12 -12Z" fill="#183543"/>');t(x+21,y+24,'22/11',11)
        else:out.append(f'<rect x="{x0+edges[a]*scale}" y="{y+6}" width="{(edges[b]-edges[a])*scale}" height="28" rx="3" fill="{colors[state]}"/>')
    for i,(key,label) in enumerate([('done','Completato' if it else 'Completed'),('ongoing','In corso' if it else 'Ongoing'),('planned','Pianificato' if it else 'Planned')]):
        x=20+i*210;out.append(f'<rect x="{x}" y="615" width="24" height="14" fill="{colors[key]}"/>');t(x+32,627,label)
    t(20,657,'Scadenza finale attesa a metà dicembre, da confermare. Report in corso al 18/11. Dettagli dei blocchi ancora aperti.' if it else 'Final deadline expected in mid-December, to be confirmed. Report ongoing on 18/11. Block-format details remain open.',12)
    out.append('</svg>');return ''.join(out)

def stack_html(rows,lang):
    headers=['Ambito','Tecnologie','Motivazione e stato'] if lang=='it' else ['Area','Technologies','Rationale and status']
    return '<table><thead><tr>'+''.join('<th>'+esc(h)+'</th>' for h in headers)+'</tr></thead><tbody>'+''.join('<tr>'+''.join('<td>'+esc(c)+'</td>' for c in row)+'</tr>' for row in rows)+'</tbody></table>'

def to_html(text,lang):
    pieces=[]
    for p in text.strip().split('\n\n'):
        p=p.strip()
        if p=='[FIGURE_1]':pieces.append('<figure>'+gantt(lang)+'</figure>')
        elif p=='[FIGURE_2]':pieces.append('<figure>'+diagram(lang)+'</figure>')
        elif p=='[STACK_TABLE]':pieces.append(stack_html(STACK_IT if lang=='it' else STACK_EN,lang))
        elif re.match(r'^\d+\.\d+ ',p):pieces.append('<h3>'+esc(p)+'</h3>')
        elif re.match(r'^\d+\. ',p):pieces.append('<h2>'+esc(p)+'</h2>')
        elif p.startswith('Q-'):
            label,body=p.split('. ',1);pieces.append('<p class="scenario"><strong>'+esc(label)+'.</strong> '+esc(body)+'</p>')
        elif p.startswith('- '):pieces.append('<p class="challenge">• '+esc(p[2:])+'</p>')
        else:pieces.append('<p>'+esc(p)+'</p>')
    subtitle='Relazione di progettazione architetturale' if lang=='it' else 'Architectural Design Report'
    intro='Versione italiana · 18 novembre 2026 · Consegna: 22 novembre 2026, 23:59' if lang=='it' else 'English version · 18 November 2026 · Submission: 22 November 2026, 23:59'
    return '<!doctype html><html lang="'+lang+'"><head><meta charset="utf-8"><title>IoT-Blockchain Tracker — '+subtitle+'</title><style>'+CSS+'</style></head><body><header><div class="kicker">SAPD · GROUP 42</div><h1>IoT-Blockchain Tracker</h1><div class="subtitle">'+subtitle+'</div><p>Orazio Amoruso · Giovanni Natilla</p><p class="meta">'+intro+'</p></header><main>'+''.join(pieces)+'</main></body></html>'

CSS='''@page{size:A4;margin:17mm 16mm 18mm}*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#20333e;max-width:960px;margin:40px auto;padding:0 28px;font-size:14px;line-height:1.55}header{border-bottom:3px solid #0b8a78;padding:12px 0 25px;margin-bottom:28px}.kicker{color:#0b796c;letter-spacing:2px;font-size:12px;font-weight:bold}h1{font-size:32px;margin:12px 0 4px;line-height:1.2}.subtitle{font-size:21px}.meta{color:#596e79;font-size:12px}h2{font-size:19px;color:#125b65;margin:34px 0 16px;line-height:1.35}h3{font-size:15px;margin:25px 0 10px}p{margin:10px 0;text-align:justify}figure{margin:22px 0;break-inside:avoid}svg{width:100%;height:auto;display:block}table{border-collapse:collapse;width:100%;font-size:12px;line-height:1.4;margin:18px 0}th{background:#e7f2f2;text-align:left}th,td{border:1px solid #c8d9de;padding:9px;vertical-align:top}th:first-child{width:19%}th:nth-child(2){width:32%}tr{break-inside:avoid}thead{display:table-header-group}.scenario{padding-left:10px;border-left:2px solid #c1d8dd}.challenge{padding-left:8px}@media print{body{max-width:none;margin:0;padding:0;font-size:10pt;line-height:1.4}header{padding:0 0 16px}h1{font-size:26pt}h2{font-size:14pt;break-before:page}h3{font-size:11pt;break-after:avoid}table{font-size:8.3pt}th,td{padding:6px}p{orphans:3;widows:3}figure{margin:12px 0}.meta{font-size:9pt}header+h2{break-before:auto}}'''

def plain(text,lang):
    rows=STACK_IT if lang=='it' else STACK_EN
    table='\n'.join(' | '.join(r) for r in rows)
    fig1='[Figura 1: assets/gantt-it.svg]' if lang=='it' else '[Figure 1: assets/gantt-en.svg]'
    fig2='[Figura 2: assets/architettura-it.svg]' if lang=='it' else '[Figure 2: assets/architettura-en.svg]'
    return text.replace('[STACK_TABLE]',table).replace('[FIGURE_1]',fig1).replace('[FIGURE_2]',fig2).strip()+'\n'

EN=source+EN_EXTRA
for lang,content in [('en',EN),('it',IT)]:
    for kind,svg in [('architettura',diagram(lang)),('gantt',gantt(lang))]:
        (OUT/'assets'/f'{kind}-{lang}.svg').write_text(svg,encoding='utf-8')
    (OUT/f'relazione_{lang}.html').write_text(to_html(content,lang),encoding='utf-8')
    (OUT/f'relazione_{lang}.txt').write_text(plain(content,lang),encoding='utf-8')
(OUT/'doc22').write_text(plain(EN,'en'),encoding='utf-8')
(OUT/'doc22_italiano.txt').write_text(plain(IT,'it'),encoding='utf-8')
for lang in ['en','it']:
    t=(OUT/f'relazione_{lang}.txt').read_text(encoding='utf-8')
    ids=re.findall(r'^Q-[A-Z]+-\d+',t,re.M)
    assert len(ids)==len(set(ids))==15
    assert len(re.findall(r'^[1-5]\. ',t,re.M))==5
    assert not re.search(r'\[(FIGURE|STACK)_',t)
    print(lang,'words:',len(t.split()),'scenarios:',len(ids))
