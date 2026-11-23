# P05 — Contratti HTTP e stati visibili ai client

**Referente:** Giovanni. **Revisore:** Orazio.
**Dipendenze:** P02 e P04; stack coerente con P03 corretto.
**Stato:** specifica HTTP integrata in `main`; endpoint e verifiche applicative non ancora implementati.

## 0. Ambito e dipendenze

Questo documento corregge la bozza iniziale di Giovanni mantenendone gli ambiti:
invio/stato degli eventi, consultazione, consenso, recupero, errori e retry.
I contratti firmati seguono [P04](eventi_firme.md); gli eventi e le transizioni
seguono [P02](caso_uso.md), entrambi integrati come riferimento documentale.

La dashboard è React/Vite/TypeScript, senza route Next.js. Il gateway espone
un piccolo server HTTP per la sola diagnostica del buffer: questo giustifica
l'eventuale uso di Fastify sul gateway e la porta 4100, senza spostarvi il consenso.
L'acquisizione resta dietro `DeviceSource`, non diventa implicitamente HTTP.

L'integrazione proposta [W01-B](blocchi_proposte.md), del 23 novembre e da
revisionare con Giovanni, definisce `BLOCK` come oggetto esatto `body`,
`block_hash`, `proposer_signature`, insieme a genesis, transazioni e hash.
Gli esempi HTTP fanno riferimento a quel contratto, non a uno schema alternativo.
La sua revisione resta prerequisito del codice tra nodi: il solo token peer
non sostituisce la firma del proponente o la validazione indipendente.

## 1. Convenzioni e autorizzazione

### 1.1 Trasporto e oggetti

- Base di ogni servizio: `http://host:porta/v1` nella rete dimostrativa.
- JSON UTF-8, `Content-Type: application/json`; altro media type: `415`.
- Eventi, voti e rotazioni mantengono esattamente la forma P04, senza rinominare
  campi o aggiungere metadati all'interno degli oggetti firmati.
- Identità applicative: regex `^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$` di P04.
  ID evento, hash e ID rotazione: 64 caratteri hex minuscoli; firme: 128.
- `chain_id` è il nome di rete in tutti i messaggi, non `network_id`.
- `timestamp_ms` firmato segue P04. `received_at`, `updated_at` e `server_time`
  delle risposte sono ISO 8601 UTC locali, solo informativi.
- Metadati HTTP non firmati possono usare `null` e booleani. Queste forme non
  sono ammesse negli oggetti firmati P04. Le risposte possono aggiungere campi
  compatibili; un client ignora gli extra, senza estendere lo schema firmato.
- Header facoltativo `X-Request-Id`: ASCII alfanumerico con `_` o `-`, 1–64
  caratteri. L'errore si interpreta tramite HTTP e `error.code`, mai dal testo.

### 1.2 Ruoli

| Ruolo | Titolarità | Permessi |
| --- | --- | --- |
| `ingest` | Gateway e client delle organizzazioni, con token distinti | POST eventi; GET stato evento, blocchi e stato nodo per verificare conferme |
| `reader` | Proxy di lettura della dashboard | GET eventi, cambiamenti, spedizioni, blocchi, stato nodo e gateway |
| `peer` | Un token distinto per validatore | Consenso, GET blocchi/stato nodo/stato evento; POST rotazioni complete |

Tutti gli endpoint tranne `/health` richiedono Bearer token. Token assente/errato:
`401`; ruolo fuori ambito: `403`. Credenziali in configurazione esterna, mai nel
repository, negli eventi o nel bundle React. Verifica dei token a tempo costante.

I client di Produttore, Trasportatore e Magazzino firmano e inviano gli eventi
ai quattro nodi con retry indipendenti, come il gateway. Il loro ruolo di trasporto
`ingest` non estende i permessi dell'autore: la firma e P02 determinano chi può
creare, prendere in carico o ricevere la spedizione. Un token non sostituisce
la firma e non permette di produrre eventi del dispositivo.

### 1.3 Dashboard e proxy di sola lettura

Si propone un reverse proxy di sola lettura per servire gli asset statici React
e inoltrare le richieste agli indirizzi configurati dei nodi e del gateway:

```text
Browser React -> GET /api/nodes/V2/v1/node/status -> proxy -> nodo V2 /v1/node/status
Browser React -> GET /api/gateway/v1/gateway/status -> proxy -> gateway
```

Il proxy inserisce il token `reader` lato server. Consente solo GET per i percorsi
di lettura elencati sotto, destinazioni configurate e parametri ammessi; nessun
POST, destinazione arbitraria o header Authorization fornito dal browser viene
inoltrato. Per lo sviluppo Vite può inoltrare verso lo stesso proxy configurato;
Vite non viene usato come server di produzione. Nessuna route Next.js.

Le letture browser sono same-origin, quindi non serve esporre CORS permissivo
sui nodi. Il proxy è un componente di deployment descritto in
P03 e da riportare nel diagramma di consegna, non una nuova autorità applicativa. Implementazione concreta
da selezionare con Compose. La demo resta accessibile solo localmente, con porte
pubblicate su loopback: il proxy fornisce accesso di lettura ai visitatori locali,
non implementa autenticazione delle persone. Esporre il sistema ad altri utenti
richiederebbe una decisione esplicita su accessi e TLS. HTTP Docker non offre
riservatezza: è un limite della demo, non una configurazione per produzione.

### 1.4 Endpoint

| Metodo e percorso del servizio | Ruolo | Risultato |
| --- | --- | --- |
| POST `/v1/events` | ingest | Ricezione durevole di un evento P04 |
| GET `/v1/events/{event_id}` | ingest, reader, peer | Stato locale, eventuale evento e riferimento di finalizzazione |
| GET `/v1/events` | reader | Snapshot paginato |
| GET `/v1/events/changes` | reader | Cambiamenti successivi allo snapshot |
| GET `/v1/shipments/{shipment_id}` | reader | Stato derivato dal ledger e pagina di storico |
| GET `/v1/node/status` | ingest, reader, peer | Stato nodo e metadati della rete |
| GET `/v1/health` | nessuno | Liveness minima |
| POST `/v1/consensus/proposals` | peer V4 | Validazione proposta e voto persistente |
| POST `/v1/consensus/votes` | peer | Consegna idempotente di un voto |
| POST `/v1/consensus/certificates` | peer | Blocco completo e certificato |
| GET `/v1/blocks`, `/v1/blocks/{height}` | ingest, reader, peer | Blocchi e certificati verificabili |
| POST `/v1/governance/rotations` | peer | Ricezione di una rotazione già autorizzata |
| GET `/v1/governance/rotations/{rotation_id}` | peer | Stato della richiesta di rotazione |
| GET `/v1/gateway/status` (gateway) | reader | Consegna e conservazione nel buffer |

Il router deve distinguere la route letterale `/events/changes` dalla route con ID.
La stessa politica GET del proxy comprende i blocchi per mostrarne i certificati.

## 2. Messaggi firmati

### 2.1 Evento P04

Il corpo di POST `/events` è esattamente `{body,event_id,signature}`. Questo
esempio illustra i campi; ID e firma tra parentesi angolari sono segnaposto
esplicativi, non stringhe ammissibili o un vettore verificabile:

```json
{
  "body": {
    "schema_version": 1,
    "chain_id": "iotbt-demo",
    "event_type": "SENSOR_READING",
    "shipment_id": "SPED-001",
    "author_id": "DEV-001",
    "key_id": "DEV-001-K1",
    "timestamp_ms": 0,
    "payload": {
      "device_id": "DEV-001",
      "session_id": "SESSION-001",
      "sequence_number": 1,
      "measurement_profile_id": "door_raw",
      "value": 512
    }
  },
  "event_id": "<HEX32 calcolato secondo P04>",
  "signature": "<SIG calcolata secondo P04>"
}
```

Gli esempi crittograficamente concreti sono in `vettori_p04.json`. Non duplicarli
con hash abbreviati presentati come validi. Gli altri tipi sono `SHIPMENT_CREATED`,
`SHIPMENT_COLLECTED`, `SHIPMENT_RECEIVED`, con payload esatti di P04.

### 2.2 Voto, certificato e governance

Un voto è esattamente `{body,signature}`; il body P04 contiene `schema_version`,
`chain_id`, `height`, `block_hash`, `validator_id`, `key_id`, `config_version`.
Nessuna conversione in `voter_id` o `key_version`.

Per il trasporto si propone un certificato `{votes:[VOTE,...]}`, con 3 o 4 voti
completi, ordinati per `body.validator_id` ASCII. Identità tutte distinte; rete,
altezza, hash e versione devono coincidere e corrispondere al blocco. Ogni voto
si verifica con la configurazione applicabile all'altezza, non quella corrente
del ricevente. L'ordine è del contenitore HTTP; non cambia le firme P04.

Una rotazione ha esattamente `body`, `rotation_id`, `new_key_proof`, `approvals`
secondo P04. Non è uno dei quattro eventi di spedizione e non va su POST `/events`.
Il suo endpoint riceve un'autorizzazione già completa: non raccoglie firme,
non modifica la configurazione e non aggira il proponente.

## 3. Invio e stato degli eventi

### 3.1 Stati locali

| Stato | Significato |
| --- | --- |
| `RECEIVED` | Conservato durevolmente; dipendenze disponibili per la proposta, da rivalidare prima del voto |
| `WAITING_PREDECESSOR` | Conservato, manca almeno una lettura precedente della stessa sessione |
| `WAITING_DEPENDENCY` | Conservato, manca una dipendenza applicativa confermata |
| `FINALIZED` | Blocco e certificato verificati e applicati atomicamente |
| `REJECTED` | Evento precedentemente conservato diventato definitivamente incompatibile con lo stato confermato |

`WAITING_DEPENDENCY` include creazione/presa in carico non finalizzate e ricezione
con letture mancanti fino al progressivo finale. `waiting.reason` distingue
`SHIPMENT_NOT_FINALIZED`, `COLLECTION_NOT_FINALIZED`, `READINGS_NOT_FINALIZED`.
Uno stato mancante non viene trattato automaticamente come autore non autorizzato.
Chiave ignota o firma errata, invece, non diventano valide aspettando una dipendenza.

Gli stati non terminali sono rivalutati quando cambia lo stato confermato o la
disponibilità dei predecessori; possono avanzare o tornare in attesa. La presenza
dei predecessori in una proposta ordinata può consentire l'inclusione nello stesso
blocco. Non si usa la mempool locale come regola di validità del voto.
Qualsiasi stato non terminale può diventare direttamente `FINALIZED` quando il
nodo riceve un blocco completo valido, anche senza aver osservato l'evento via POST.
`FINALIZED` non regredisce; `REJECTED` terminale riguarda esclusivamente eventi
autentici, identificati correttamente e incompatibili con lo stato confermato.

### 3.2 POST `/v1/events`

Il nodo verifica parsing rigoroso, schema, ID e firma PRIMA della deduplicazione.
Poi verifica le autorizzazioni sullo stato disponibile o conserva in attesa.
Risponde 202 solo dopo persistenza durevole; non attende il consenso.

| Esito | HTTP / codice | Azione del mittente |
| --- | --- | --- |
| Nuovo evento conservato, anche in attesa | 202 e stato locale | Segnare ricevuto dal nodo, conservare l'originale |
| Stesso ID/body autentico già noto | 200, `duplicate:true`, stato corrente | Nessuna seconda applicazione |
| ID errato rispetto al body | 422 `EVENT_REJECTED`, motivo `INVALID_EVENT_ID` | Conservare evidenza, correggere la produzione |
| Firma errata | 422, motivo `INVALID_SIGNATURE` | Conservare evidenza; niente retry identico automatico |
| Autore/sessione/transizione definitivamente incompatibili | 422 con motivo | Segnalare; non equivale a decisione globale degli altri nodi |
| Progressivo già finalizzato con contenuto diverso | 409 `SEQUENCE_ALREADY_FINALIZED` | Verificare ledger e conflitto |
| Due eventi autentici diversi allo stesso progressivo pendente | 202, stato e `sequence_conflict:true` | Conservare entrambi, segnalare; non sovrascrivere |
| JSON/schema non ammesso | 400 `MALFORMED_REQUEST` | Correggere; niente retry identico |
| Input oltre limite | 413 `PAYLOAD_TOO_LARGE` | Segnalare |
| Coda piena/non persistibile | 503 `BUFFER_UNAVAILABLE` | Nessuna ricezione durevole; retry |
| Rate limit | 429 `RATE_LIMITED` e `Retry-After` | Retry dopo attesa |
| Avvio/stato non affidabile | 503 `NODE_NOT_READY` | Retry |

Per conflitti pendenti il proponente può includere al massimo un candidato;
gli altri diventano incompatibili solo dopo la finalizzazione, secondo P04.
Una firma invalida con ID di un evento valido non ne modifica lo stato:
i rifiuti di richieste malformate sono diagnostica della richiesta, non eventi
`REJECTED` indicizzati sul solo ID dichiarato dall'attaccante. Tale diagnostica
limitata resta separata dall'elenco eventi e non deve essere persistita per
garantire la risposta di errore.

Esempio di risposta di ricezione, con ID illustrativo:

```json
{
  "event_id": "<HEX32>",
  "status": "WAITING_PREDECESSOR",
  "duplicate": false,
  "sequence_conflict": false,
  "waiting": {"reason": "MISSING_SEQUENCE", "first_missing_sequence": 2},
  "received_at": "2026-11-16T10:15:30.000Z",
  "server_time": "2026-11-16T10:15:30.050Z"
}
```

Una risposta 2xx di duplicato può riferire `FINALIZED` o `REJECTED` e non è
una nuova ricezione. `waiting` è null se non pertinente. Un rifiuto include
`error.details.reason`: per esempio `UNAUTHORIZED_AUTHOR`, `WRONG_CHAIN`,
`UNSUPPORTED_SCHEMA`, `SESSION_NOT_AUTHORIZED`, `PAYLOAD_INVALID`,
`TRANSITION_NOT_ALLOWED`, `KEY_NOT_ACTIVE`.

### 3.3 GET `/v1/events/{event_id}`

200 con `event_id`, `status`, `received_at`, `updated_at`, `waiting`,
`sequence_conflict`, `rejection`, `finalization`, `server_time`.
`received_at` è null se noto soltanto attraverso il blocco e non una ricezione
precedente. `finalization`, quando presente, contiene `height`, `block_hash`,
`position` (indice zero-based). `rejection` contiene motivo e altezza dello stato
su cui è stata presa la decisione. Gli oggetti non pertinenti sono null.
`?include=event` aggiunge l'evento firmato completo come campo esterno.

404 `NOT_FOUND` significa ignoto localmente, non rifiutato o inesistente sulla rete.
Il gateway usa il riferimento di finalizzazione per recuperare e verificare
blocco, certificato e inclusione dell'evento: la sola stringa `FINALIZED` non basta.

### 3.4 Snapshot e aggiornamenti della dashboard

GET `/v1/events` accetta filtri esatti `status`, `event_type`, `shipment_id`,
`device_id`, `session_id`, `limit` 1–200 (default 50) e cursore opaco `after`.
La prima richiesta fissa uno snapshot con `snapshot_cursor`: tutte le pagine
rappresentano quello stesso stato e punto del journal. Le pagine successive
mantengono filtri e snapshot nel cursore; una loro modifica produce 400.
Risposta: `events`, `next_cursor` (null all'ultima), `has_more`,
`snapshot_cursor`, `server_time`. Lo snapshot dura 60 s configurabili; alla
scadenza 410 `CURSOR_EXPIRED`, con ripartenza da snapshot completo.

Terminato lo snapshot, GET `/v1/events/changes?after=<snapshot_cursor>&limit=200`
restituisce cambiamenti del nodo da un journal durevole, ordinati per contatore
locale monotono. Ogni elemento contiene il contatore e il riepilogo aggiornato
dell'evento. Il cursore avanzato `next_cursor` è sempre presente anche se la
pagina è vuota; `has_more` impone di svuotare le pagine prima del prossimo polling.
Non applicare filtri a questa route: il client aggiorna o rimuove la riga dalla
vista filtrata, evitando di perdere eventi che escono dal filtro corrente.

Cambio stato e registrazione nel journal sono atomici, inclusa la finalizzazione;
non si usa il timestamp locale per ordinare i cambiamenti. Retention proposta:
ultimi 10000 cambiamenti per nodo, persistiti anche dopo restart. Cursore di un
altro nodo: 400; cursore espulso o snapshot scaduto: 410 e nuovo snapshot.
Riavvio con journal affidabile mantiene i cursori; ricostruzione del journal
ne cambia l'epoca e invalida quelli precedenti. Snapshot e journal sono scelte
di P05 da verificare nello scheletro, non funzionalità già disponibili.

### 3.5 GET `/v1/shipments/{shipment_id}`

200 con `shipment_id`, `logistic_state`, associazioni fissate dalla creazione,
`last_finalized_sequence`, `finalized_height`, `last_block_hash`,
`finalized_events`, `next_cursor`, `has_more`, `server_time`; 404 se creazione
non finalizzata. Storico paginato per `(height,position)`, `limit` 1–200 e cursore
vincolato all'altezza letta dalla prima pagina. I nuovi blocchi si vedono in
una nuova consultazione, senza modificare le pagine già fissate.
Solo eventi finalizzati determinano `CREATA`, `IN_TRASPORTO`, `RICEVUTA`.
Le anomalie e le attese di consegna non modificano lo stato logistico.

## 4. Stato del nodo e del gateway

### 4.1 GET `/v1/node/status`

200 con `chain_id`, `genesis_hash`, `validator_id`, `is_proposer`, `server_time`,
`finalized_height`, `last_block_hash`, `config_version`, `active_key_id`,
`voting:{state,reason}`, conteggi per stato e osservazioni dei peer.
`active_key_id` e `config_version` si riferiscono alla prossima altezza da votare;
le chiavi storiche si ricostruiscono dal ledger. `voting.state` è `ACTIVE` o
`SUSPENDED`, con motivi `VOTE_STATE_UNTRUSTED`, `RECOVERING`, `ADMIN_HOLD`.

Sospensione del voto non implica necessariamente impossibilità di leggere o
ricevere eventi: se DB o configurazione non sono affidabili, gli endpoint che
non possono garantire correttezza rispondono 503, senza dichiarare persistenza.
Per ciascun peer: identità, `reachable`, `last_seen`, altezza/hash ultimi noti.
Reachability proposta: tre sondaggi falliti a distanza di 5 s, timeout 2 s;
un successo ripristina la raggiungibilità osservata. I dati precedenti non
vengono presentati come stato attuale del peer.

### 4.2 GET `/v1/health`

200 `{"status":"ok"}` se processo attivo e DB aperto, altrimenti 503.
Non garantisce capacità di votare, quorum o integrità del ledger.

### 4.3 GET `/v1/gateway/status`

200 con `server_time`, conteggio `retained_events` (in attesa di finalizzazione),
`quarantined_events`, età del più vecchio evento e per ciascun nodo:
`pending_delivery`, `last_durable_ack_at`, `consecutive_failures`, `reachable`.
Un evento ricevuto da tutti può ancora essere retained; `pending_delivery=0`
non significa finalizzato. I dati non includono chiavi private o credenziali.

## 5. Proposte, voti, certificati e recupero

Il token peer autentica il mittente HTTP, non tutti i firmatari contenuti.
Solo V4 può proporre. Per un voto consegnato direttamente il mittente deve
coincidere con `body.validator_id`; un certificato può essere ritrasmesso da
qualsiasi peer, senza coincidenza fra mittente e tutti i firmatari.

### 5.1 POST `/v1/consensus/proposals`

Corpo `{"block":BLOCK}` secondo W01-B. Il token peer appartiene al proponente
fisso; verificare anche `proposer_signature` con la chiave attiva in H.
Verificare proposta e stato fino a H-1; la risposta
200 `{"vote":VOTE}` arriva solo dopo persistenza durevole della scelta e del voto.
Non si vota sulla sola parola del proponente.

| Esito | Risposta |
| --- | --- |
| Stesso hash già votato e storia coerente | 200 con voto persistito, anche se già finalizzato |
| Hash diverso già votato | 409 `VOTE_CONFLICT` |
| Altezza finalizzata senza voto locale riutilizzabile | 409 `ALREADY_FINALIZED` con riferimento allo storico |
| Mancano blocchi precedenti | 409 `NODE_BEHIND`, recupero prima di votare |
| Proposta invalida | 422 `PROPOSAL_INVALID`, nessun nuovo voto |
| Voto sospeso | 503 `VOTING_SUSPENDED` |

Non rigenerare un voto storico con una chiave nuova. Se il voto persistito
non è recuperabile affidabilmente, sospendere, senza cancellare il vincolo.
V4 salva una sola proposta per altezza prima degli invii e ritenta quella dopo
timeout. Anche il suo voto segue le stesse regole di persistenza e validazione.

### 5.2 POST `/v1/consensus/votes`

Corpo: VOTE completo P04, consegna opzionale asincrona. 200 `{"accepted":true}`
se nuovo o già noto; 422 `VOTE_INVALID` se firma/configurazione errata;
409 `VOTE_CONFLICT` per voto incompatibile della stessa identità;
404 `PROPOSAL_NOT_FOUND` se manca la proposta, ritentabile dopo sincronizzazione.
La ricezione di un voto non finalizza da sola e non autorizza a votare per altri.

### 5.3 POST `/v1/consensus/certificates`

Corpo `{"block":BLOCK,"certificate":{"votes":[VOTE,VOTE,VOTE]}}`.
Il certificato ammette 3 o 4 voti ordinati per identità, secondo W01-B.
Verificare integralmente blocco e certificato prima di applicazione o risposta
idempotente: un hash noto non rende autentico un certificato malformato.
200 con altezza/hash se applicato o già applicato; 409 `NODE_BEHIND` se mancano
predecessori; 422 `CERTIFICATE_INVALID` o `PROPOSAL_INVALID` secondo il difetto.

Solo dopo verifica di un secondo certificato autentico incompatibile allo
stesso punto si risponde 409 `CONFLICTING_CERTIFICATE`, si sospendono proposta
e voto e si conservano evidenze per gestione amministrativa. Un messaggio con
firma inventata non deve poter causare lo stesso allarme di sicurezza.
Blocco, certificato, stato applicativo e aggiornamenti del journal sono atomici.

### 5.4 GET `/v1/blocks` e `/v1/blocks/{height}`

Accesso peer, ingest e reader per permettere replica e verifica delle conferme.
`from_height` POS32 default 1 e `limit` 1–50 default 20. Risposta:
`blocks:[{block,certificate}]`, `next_height`, `has_more`, `finalized_height`.
L'endpoint puntuale restituisce `{block,certificate}` oppure 404. Altezza 0 è
il genesis fidato locale, non scaricato come autorità da un peer.

Il client parte dal genesis noto, verifica collegamenti, blocchi, transizioni,
certificati e rotazioni in ordine. Non accetta una chiave storica dichiarata da
un nodo senza ricostruirne lo storico. Una copia invalida porta a tentare un
altro peer; nessuna copia verificabile porta alla sospensione, senza cancellare voti.

### 5.5 POST `/v1/governance/rotations`

Corpo: rotazione completa P04. Qualsiasi peer può inoltrarla; il token non
sostituisce le tre autorizzazioni degli altri validatori e la prova della nuova
chiave. 202 con `rotation_id` e stato `RECEIVED` dopo conservazione durevole;
200 per duplicato autentico. 422 `ROTATION_INVALID` per firme, versione,
chiavi o autorizzazioni non valide; 503 per problemi temporanei.
GET sul relativo ID restituisce stato, motivo eventuale e riferimento di
finalizzazione. L'invio ai quattro nodi ha retry indipendenti.

Una richiesta può diventare `REJECTED` se la versione attesa diventa obsoleta;
occorrono nuove autorizzazioni. Una già finalizzata resta `FINALIZED` nel lookup:
verifica storica e deduplicazione precedono il rifiuto per versione obsoleta.
Solo la finalizzazione da parte del normale protocollo modifica la configurazione:
blocco H con vecchie chiavi, nuova attiva da H+1. Non è un endpoint di revoca
immediata né una soluzione a un proponente non collaborativo.

## 6. Retry, buffer e guasti

### 6.1 Politica di consegna e conservazione

1. Gateway e client attori conservano durevolmente l'evento prima dell'invio.
2. Code indipendenti per nodo: un nodo lento non blocca gli altri.
3. Un 200/202 autentico di ricezione aggiorna il destinatario come consegnato,
   ma non elimina l'evento dal buffer di conservazione.
4. Dopo consegna, interrogare lo stato. Se arriva `FINALIZED`, recuperare blocco
   e certificato e verificare inclusione dell'evento sullo storico fidato.
5. Una prova valida di finalizzazione è sufficiente per liberare il payload
   dal buffer di ritrasmissione; non servono quattro conferme di ricezione.
   I nodi arretrati recuperano dal ledger. Conservare il riferimento della prova.
6. Un errore permanente interrompe il retry identico solo verso quel destinatario.
   Non cancellare globalmente il payload per la sola risposta di un nodo:
   conservarlo in quarantena con motivazione ed evidenze, continuando le altre
   consegne e la ricerca di finalizzazione. La chiusura definitiva del caso richiede
   verifica della causa su dati/configurazione fidati o revisione manuale esplicita.
7. Timeout, attesa, 404 e coda piena non sono rifiuti definitivi. Dopo restart
   riprendere code e controlli di finalizzazione senza duplicazioni logiche.

Il gateway non diventa validatore: verifica la prova prima della cancellazione,
ma non decide quali eventi possano essere votati né filtra letture non critiche.
Spazio esaurito: backpressure esplicita, nessun ACK di ricezione durevole se
non è possibile conservare. Il dimensionamento del buffer è da misurare.

### 6.2 Timeout proposti

| Chiamata | Connessione | Totale |
| --- | --- | --- |
| POST evento/rotazione | 2 s | 5 s |
| Proposta/voto/certificato/recupero blocchi | 2 s | 10 s |
| GET dashboard | 2 s | 3 s |

Backoff di consegna: 1 s iniziale, raddoppio, tetto base 60 s e jitter ±20%
(quindi attesa effettiva fino a 72 s); rispettare un `Retry-After` valido se
richiede un'attesa maggiore. Il primo successo azzera gli errori del destinatario.
Controlli di finalizzazione ogni 2 s proposti, senza reinviare continuamente
un evento già ricevuto. Nessun massimo tentativi che provochi perdita silenziosa.

429, 500, 503, problemi di rete, `NODE_BEHIND` e `PROPOSAL_NOT_FOUND` richiedono
retry contestuale. 401/403 richiedono correzione della configurazione; 400/413/415,
422 e conflitti richiedono diagnosi. Non risolvere conflitti modificando il
messaggio già firmato. Timeout non cambia proposta o voti alla stessa altezza.

### 6.3 Dashboard e disponibilità

Polling proposto ogni 2 s: stato dei nodi e journal dei cambiamenti, dopo snapshot.
Mostrare nodo irraggiungibile e dati precedenti con età, senza dedurne corruzione.
Segnalare attese oltre 30 s configurabili sia per eventi ricevuti sia in attesa,
distinguendone il motivo. Soglie basate su tempi locali servono al monitoraggio,
non alla validità. Differenze di hash alla stessa altezza sono un allarme da
verificare attraverso certificati, non una prova basata su digest non autenticati.

Un non proponente fermo può consentire avanzamento con gli altri tre; due fermi
impediscono quorum. Proponente fermo: nessuna nuova proposta. Nessuna elezione
automatica. Avanzamento di altri flussi può suggerire ritardo selettivo, non
provarne l'intenzionalità; il caso minimo P02 non include flussi concorrenti,
quindi l'esperimento multiflusso è un successivo scenario di validazione.

## 7. Limiti e validazione degli input

| Oggetto | Limite |
| --- | --- |
| Evento P04 | 4096 byte ricevuti, 2048 canonici |
| Rotazione P04 | 8192 byte ricevuti, 4096 canonici |
| Voto P04 | 2048 byte ricevuti, 1024 canonici |
| BLOCK completo | 256 KiB canonici, proposta W01-B da revisionare |
| Proposta o blocco con certificato HTTP | 512 KiB ricevuti, proposta W01-B da revisionare |
| Transazioni per blocco | 1–64 proposto W01-B, al massimo una rotazione secondo P04 |
| Progressivo | 1–4294967295, senza overflow |
| Oggetto evento/voto/rotazione | profondità massima 6 secondo P04 |
| Contenitore HTTP blocco/certificato | profondità massima 10 proposta; ogni oggetto firmato mantiene il proprio limite |
| Lettura richiesta | massimo 10 s |
| GET eventi / blocchi | massimo 200 elementi / 50 blocchi |

Per i messaggi P04 rifiutare anche chiavi duplicate, campi extra, BOM, numeri
non ammessi o con sintassi vietata, senza coercizioni. Il parser deve rilevare
duplicati e lessico prima che JSON.parse perda tali informazioni. Il limite
del contenitore non estende schema, dimensioni o profondità del singolo messaggio.

Limiti di frequenza proposti per servizio: ingest 50 richieste/s per token,
reader 20/s per token, peer 50/s per token. Il token reader del proxy è condiviso
tra letture locali: rispettare il budget aggregato. Superamento: 429 con
`Retry-After`. Parametri configurabili; la dimensione valida del blocco deve
essere un vincolo condiviso della rete, non diversa per ciascun validatore.

## 8. Errori

Forma uniforme:

```json
{
  "error": {
    "code": "EVENT_REJECTED",
    "message": "Descrizione leggibile, non interpretata dal client",
    "details": {"reason": "INVALID_SIGNATURE"}
  }
}
```

| HTTP | Codici principali |
| --- | --- |
| 400 | MALFORMED_REQUEST, INVALID_CURSOR |
| 401 / 403 | UNAUTHENTICATED / FORBIDDEN |
| 404 | NOT_FOUND, PROPOSAL_NOT_FOUND |
| 409 | SEQUENCE_ALREADY_FINALIZED, VOTE_CONFLICT, ALREADY_FINALIZED, NODE_BEHIND, CONFLICTING_CERTIFICATE |
| 410 | CURSOR_EXPIRED |
| 413 / 415 | PAYLOAD_TOO_LARGE / UNSUPPORTED_MEDIA_TYPE |
| 422 | EVENT_REJECTED, PROPOSAL_INVALID, VOTE_INVALID, CERTIFICATE_INVALID, ROTATION_INVALID |
| 429 | RATE_LIMITED |
| 500 | INTERNAL_ERROR |
| 503 | NODE_NOT_READY, VOTING_SUSPENDED, BUFFER_UNAVAILABLE |

Gli errori non espongono credenziali, chiavi private o stack trace. L'ID dichiarato
in una richiesta invalida non è presentato come identità verificata dell'evento.

## 9. Scenari per mock e verifiche future

Prerequisiti ordinari: genesis noto, creazione e presa in carico finalizzate,
dispositivo e sessione autorizzati. Il mock di trasporto può usare segnaposto;
un test di validazione usa i vettori concreti P04 e uno stato applicativo valido.

| Scenario | Risultato atteso |
| --- | --- |
| Invio lettura 1 ai quattro nodi | 202; payload ancora conservato dal gateway |
| Invio 3 prima di 2 | WAITING_PREDECESSOR, first_missing_sequence=2 |
| Reinvio identico di 1 | 200 duplicate, nessuna seconda applicazione |
| 200/202 da tutti senza blocco finalizzato | Il gateway conserva ancora l'evento |
| Blocco con 1 e certificato valido | Stato FINALIZED; cancellazione del buffer solo dopo verifica della prova |
| Arriva 2, poi blocco con 2 e 3 in ordine | Entrambi FINALIZED; journal emette i cambiamenti |
| Presa in carico prima della creazione finalizzata | WAITING_DEPENDENCY, nessuna regressione o rifiuto prematuro |
| Ricezione N=3 prima della lettura 3 | Attesa delle letture; non RICEVUTA |
| Due candidati autentici per un progressivo pendente | Entrambi conservati, conflitto segnalato; nessuna regola di voto sulla mempool locale |
| Firma invalida che dichiara l'ID di un evento valido | 422; nessuna alterazione dello stato dell'evento autentico |
| Un nodo rifiuta ma altri finalizzano validamente | Errore locale segnalato; prova valida risolve la conservazione globale |
| Evento già letto cambia stato | GET changes restituisce il nuovo stato senza perdere la riga |
| Cursore scaduto | 410; nuovo snapshot completo |
| Voto o certificato ritrasmesso | Idempotenza dopo verifica, nessuna firma incompatibile |
| Certificato inoltrato da un peer non firmatario | Accettabile se blocco e tre firme sono validi |
| POST rotazione valida | 202 pendente, nessun cambio chiave fino a H+1 dopo finalizzazione |
| Nodo non proponente fermo / proponente fermo | Avanzamento condizionato nel primo caso, nessuna nuova proposta nel secondo |

Mock dashboard: snapshot, journal, attese, finalizzazione, stato irraggiungibile
e certificati consultabili. Mock gateway: ACK distinto da finalizzazione,
quarantena, timeout con risposta eventualmente applicata, 429/503 e restart.
Questa sezione descrive verifiche pianificate, non esecuzioni già effettuate.

## 10. Revisione e criteri di completamento

| Criterio P05 | Copertura |
| --- | --- |
| Invio e stato eventi, stato nodo | 1–4 |
| Proposte, voti, certificati, recupero | 5 |
| Ricezione, dipendenze, finalizzazione e rifiuto distinti | 3 e 6 |
| Duplicati, retry, timeout, guasti | 3, 5, 6 |
| Autorizzazione e limiti | 1 e 7 |
| Esempi per gateway e dashboard | 2, 3 e 9 |

Proxy locale, diagnostica gateway, snapshot/journal, limiti operativi e quarantena
sono scelte di riferimento da verificare nello scheletro, coerenti con P02/P04.
Prima del codice tra nodi: revisionare e integrare W01-B per BLOCK, genesis,
hash, transazioni e firma della proposta. La proposta documentale non è ancora
un'implementazione o un accordo già revisionato dal team.

Il reverse proxy è riportato in P03 e va rappresentato nel diagramma di consegna, per
custodire credenziali lato server senza introdurre Next.js. I contratti HTTP
possono poi essere tradotti in OpenAPI in un'attività dedicata.

**Tracciamento delle revisioni:** cronologia Git e pull request. Nessun endpoint implementato.
