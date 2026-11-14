# Contratti HTTP e stati visibili ai clien

**Issue:** P05 — Definire contratti HTTP e stati visibili ai client.
**Referente:** Giovanni. **Revisore:** Orazio. **Dipendenze:** P02 e P04.
**Stato:** bozza da approvare tramite pull request.

## 0. Ambito e convenzioni provvisorie

P02 (`caso_uso.md`) e P04 (`eventi_firme.md`) non sono presenti in questa revisione e non risultano chiuse. Questo documento propone percorsi, codici HTTP, stati, errori e comportamento in caso di guasto; non sostituisce le decisioni di quelle issue.

- I campi e le codifiche di evento, blocco, voto e certificato sono indicativi e marcati **P04**. P04 deve definire schema, serializzazione canonica, byte firmati, identificativi, firme, hash e versioni. Le stringhe esadecimali abbreviate negli esempi sono segnaposto e non messaggi verificabili.
- Tipi di evento (`SHIPMENT_CREATED`, `CUSTODY_TAKEN`, `SENSOR_READING`, `SHIPMENT_RECEIVED`) e stati logistici (`CREATA`, `IN_TRASPORTO`, `RICEVUTA`) sono candidati **P02**, ripresi da `BOZZA_DEMO.md`.
- Limiti, intervalli e timeout sono proposte configurabili da rivedere con Orazio, non requisiti già concordati.
- Il collegamento dispositivo-gateway non è HTTP: usa l'interfaccia `DeviceSource` di P03, da definire dopo P06. Il formato delle transazioni di governance, inclusa la rotazione delle chiavi, resta **P04**.

## 1. Convenzioni generali

- Base HTTP: `http://<host>:<porta>/v1`. Il prefisso di versione cambia solo per modifiche incompatibili.
- JSON UTF-8 con `Content-Type: application/json`; altri media type ricevono `415`.
- Date in ISO 8601 UTC, per esempio `2026-11-14T10:15:30.123Z`. `received_at` e `server_time` provengono dall'orologio locale del nodo; sono informativi e non partecipano alla validazione.
- Identificatori testuali: ASCII `[A-Za-z0-9._-]`, da 1 a 64 caratteri (proposta).
- Campi sconosciuti nei messaggi firmati (evento, blocco, voto, certificato): rifiutati con `400`, perché ogni campo può influire sulla serializzazione canonica **P04**. I client ignorano i campi non riconosciuti nelle risposte.
- Header facoltativo `X-Request-Id`, massimo 64 caratteri (proposta), ripetuto nelle risposte e nei log.
- Gli errori usano la forma della sezione 8. I client decidono in base a codice HTTP e `error.code`, mai al testo descrittivo.

### Attori e porte proposte

| Attore | Ruolo nelle chiamate | Credenziale | Porta proposta |
| --- | --- | --- | --- |
| Nodi validatori V1–V4 | Server; client HTTP verso gli altri nodi | `peer`, token distinto per identità | 4001–4004 |
| Gateway | Client di invio agli endpoint dei nodi; espone stato del proprio buffer | `ingest` verso i nodi | 4100 |
| Dashboard Next.js | Le route interne server-side leggono gli endpoint dei nodi e del gateway | `reader`, conservato sul server | 3000 |

### Riepilogo endpoin

| Metodo e percorso | Chiamante | Ruolo | Scopo |
| --- | --- | --- | --- |
| `POST /v1/events` | Gateway | `ingest` | Invio evento firmato **P04** |
| `GET /v1/events/{event_id}` | Gateway o dashboard | `ingest` o `reader` | Stato di un evento |
| `GET /v1/events` | Dashboard | `reader` | Elenco eventi, filtri e cursore |
| `GET /v1/shipments/{shipment_id}` | Dashboard | `reader` | Stato logistico e storico finalizzato **P02** |
| `GET /v1/node/status` | Dashboard o nodi | `reader` o `peer` | Stato del nodo e raggiungibilità peer |
| `GET /v1/health` | Qualsiasi client | Nessuno | Disponibilità minima del processo |
| `POST /v1/consensus/proposals` | Proponente V4 | `peer` | Proposta di blocco e rilascio voto |
| `POST /v1/consensus/votes` | Validatori | `peer` | Consegna asincrona di un voto firmato |
| `POST /v1/consensus/certificates` | Validatori | `peer` | Blocco con certificato di finalizzazione |
| `GET /v1/blocks` | Nodi | `peer` | Recupero paginato dei blocchi finalizzati |
| `GET /v1/blocks/{height}` | Nodi | `peer` | Recupero di un singolo blocco finalizzato |
| `GET /v1/gateway/status` (sul gateway) | Dashboard | `reader` | Stato del buffer e consegna per nodo |

## 2. Modello comune

### 2.1 Evento firmato — struttura provvisoria **P04**

```json
{
  "schema_version": 1,
  "network_id": "sapd42-demo",
  "event_id": "c41a...7e90",
  "type": "SENSOR_READING",
  "author_id": "device-01",
  "shipment_id": "SHP-0001",
  "stream": { "device_id": "device-01", "session_id": "s-0007", "seq": 12 },
  "payload": { "sensor": "SENSORE_DEMO", "value": 37 },
  "signature": "a3f1...09bc"
}
```

`stream` è previsto per letture del dispositivo con progressivo contiguo per coppia dispositivo/sessione. Per eventi degli attori può essere `null`; P04 definirà le relative regole distinte di ordinamento e replay. L'identificativo è calcolato dal firmatario secondo P04 e ricalcolato dal nodo. Il payload dipende dal tipo **P02** e dal sensore effettivo, ancora da verificare **P06**. Tutti i campi e le regole crittografiche dell'esempio sono provvisori **P04**.

### 2.2 Stati evento visibili ai clien

Lo stato è locale al nodo che risponde. Nodi diversi possono mostrare stati differenti per lo stesso evento a causa dei tempi di consegna e finalizzazione.

| Stato | Significato | Terminale | Non significa |
| --- | --- | --- | --- |
| `RECEIVED` | Ricevuto, verificato e salvato durevolmente dal nodo; nessun predecessore noto manca, quindi può essere incluso in una proposta | No | Non è incluso né finalizzato |
| `WAITING_PREDECESSOR` | Salvato durevolmente, ma manca almeno un progressivo precedente nello stesso flusso; non può essere finalizzato finché la lacuna non è colmata | No | Non è rifiutato |
| `FINALIZED` | Incluso in un blocco con certificato valido, applicato atomicamente dal nodo | Sì | Non dimostra la verità fisica della misura |
| `REJECTED` | Definitivamente non accettabile, con motivo esplicito | Sì | — |

Evento sconosciuto: `404 NOT_FOUND`. Un `2xx` a `POST /v1/events` conferma solo la ricezione durevole (`RECEIVED` o `WAITING_PREDECESSOR`), non la finalizzazione.

Transizioni ammesse: `WAITING_PREDECESSOR → RECEIVED` quando arrivano o vengono finalizzati i predecessori; `RECEIVED → FINALIZED`; `RECEIVED` o `WAITING_PREDECESSOR → REJECTED` solo quando lo stato finalizzato lo rende definitivamente inapplicabile. `FINALIZED` e `REJECTED` non cambiano più.

### 2.3 Motivi di rifiuto

Valori proposti per `rejection.reason`: `INVALID_SIGNATURE`, `INVALID_EVENT_ID`, `UNAUTHORIZED_AUTHOR`, `WRONG_NETWORK`, `UNSUPPORTED_SCHEMA`, `PAYLOAD_INVALID`, `SESSION_NOT_OPEN`, `SEQUENCE_ALREADY_FINALIZED`, `TRANSITION_NOT_ALLOWED`. L'elenco definitivo dipende da P02 e P04. Gli eventi rifiutati alla ricezione producono `422` e non entrano nella coda pendente. Un log diagnostico limitato (proposta: ultimi 1000 rifiuti) può renderli consultabili con `GET /v1/events?status=REJECTED`; dopo l'espulsione dal log, l'ID non è più reperibile e risponde `404`.

### 2.4 Blocco, voto e certificato — strutture provvisorie **P04**

```json
{
  "block": {
    "schema_version": 1,
    "network_id": "sapd42-demo",
    "height": 8,
    "prev_hash": "5d0e...a2c4",
    "proposer_id": "V4",
    "events": ["...eventi firmati nell'ordine di applicazione..."],
    "block_hash": "9f2c...e1b7",
    "proposer_signature": "77be...1d02"
  }
}
```

```json
{
  "network_id": "sapd42-demo",
  "height": 8,
  "block_hash": "9f2c...e1b7",
  "voter_id": "V2",
  "key_version": 1,
  "signature": "0b5e...c3a8"
}
```

```json
{
  "network_id": "sapd42-demo",
  "height": 8,
  "block_hash": "9f2c...e1b7",
  "votes": [
    { "voter_id": "V1", "key_version": 1, "signature": "e2a1...44d0" },
    { "voter_id": "V2", "key_version": 1, "signature": "0b5e...c3a8" },
    { "voter_id": "V4", "key_version": 2, "signature": "c9d3...71fe" }
  ]
}
```

Il modello previsto richiede almeno tre voti validi di identità distinte, verificati con le chiavi valide per l'altezza. L'altezza 0 è il genesis comune e non viene trasmesso. Un blocco H e il relativo certificato si verificano con la configurazione applicabile a H (in caso di rotazione finalizzata in H, con quella precedente). Formati e regole restano provvisori **P04**.

## 3. Invio e stato degli eventi

### 3.1 `POST /v1/events`

Ruolo: `ingest`. Corpo: un evento firmato (sezione 2.1). Il nodo risponde dopo il salvataggio durevole; non attende il consenso.

| Esito | HTTP | Corpo | Azione gateway |
| --- | --- | --- | --- |
| Nuovo evento, predecessori noti | `202` | Stato `RECEIVED` | Segnare consegnato a questo nodo |
| Nuovo evento con lacuna | `202` | Stato `WAITING_PREDECESSOR` e `first_missing_seq` | Segnare consegnato; proseguire sugli altri nodi |
| Evento già noto, contenuto identico | `200` | Stato corrente e `duplicate: true` | Segnare consegnato; reinvio innocuo |
| `event_id` noto con contenuto diverso | `409 EVENT_ID_CONFLICT` | Errore | Non ritentare; segnalare conflitto |
| Stesso flusso e progressivo, evento diverso | `409 SEQUENCE_CONFLICT` | Errore | Non ritentare automaticamente; segnalare conflitto |
| Evento non valido | `422 EVENT_REJECTED` | `details.reason` | Non ritentare; segnalare |
| JSON malformato, tipo errato o campo sconosciuto | `400 MALFORMED_REQUEST` | Errore | Non ritentare: errore del client |
| Corpo oltre limite | `413 PAYLOAD_TOO_LARGE` | Errore | Non ritentare |
| Troppe richieste | `429 RATE_LIMITED` | Errore e `Retry-After` | Ritentare dopo l'attesa indicata |
| Nodo non pronto o errore temporaneo | `503 NODE_NOT_READY` o `500 INTERNAL_ERROR` | Errore | Ritentare con backoff |

Esempio di richiesta:

```http
POST /v1/events HTTP/1.1
Authorization: Bearer <token-ingest>
Content-Type: application/json
```

```json
{
  "schema_version": 1,
  "network_id": "sapd42-demo",
  "event_id": "c41a...7e90",
  "type": "SENSOR_READING",
  "author_id": "device-01",
  "shipment_id": "SHP-0001",
  "stream": { "device_id": "device-01", "session_id": "s-0007", "seq": 1 },
  "payload": { "sensor": "SENSORE_DEMO", "value": 37 },
  "signature": "a3f1...09bc"
}
```

Risposta `202 Accepted`:

```json
{
  "event_id": "c41a...7e90",
  "status": "RECEIVED",
  "duplicate": false,
  "received_at": "2026-11-14T10:15:30.123Z",
  "server_time": "2026-11-14T10:15:30.140Z"
}
```

Esempio: arriva `seq: 3` prima di `seq: 2`.

```json
{
  "event_id": "d8b2...10aa",
  "status": "WAITING_PREDECESSOR",
  "duplicate": false,
  "stream": { "device_id": "device-01", "session_id": "s-0007", "seq": 3 },
  "first_missing_seq": 2,
  "received_at": "2026-11-14T10:15:33.002Z",
  "server_time": "2026-11-14T10:15:33.010Z"
}
```

Reinvio di evento già finalizzato (`200`):

```json
{
  "event_id": "c41a...7e90",
  "status": "FINALIZED",
  "duplicate": true,
  "finalization": { "height": 8, "block_hash": "9f2c...e1b7" },
  "server_time": "2026-11-14T10:16:02.511Z"
}
```

Firma non valida (`422`):

```json
{
  "error": {
    "code": "EVENT_REJECTED",
    "message": "La firma non corrisponde alla chiave dell'autore.",
    "details": { "reason": "INVALID_SIGNATURE", "event_id": "c41a...7e90" }
  }
}
```

### 3.2 `GET /v1/events/{event_id}`

Ruolo `ingest` o `reader`. Restituisce `200` con lo stato locale del nodo oppure `404` se sconosciuto o scaduto dal log dei rifiuti.

```json
{
  "event_id": "d8b2...10aa",
  "status": "FINALIZED",
  "type": "SENSOR_READING",
  "shipment_id": "SHP-0001",
  "stream": { "device_id": "device-01", "session_id": "s-0007", "seq": 3 },
  "received_at": "2026-11-14T10:15:33.002Z",
  "finalization": { "height": 8, "block_hash": "9f2c...e1b7", "position": 1 },
  "rejection": null,
  "first_missing_seq": null,
  "server_time": "2026-11-14T10:16:40.000Z"
}
```

Con `?include=event` la risposta include anche l'oggetto firmato completo (`event`). Per `REJECTED`, `rejection` contiene per esempio `{"reason":"TRANSITION_NOT_ALLOWED","decided_at":"..."}` e `finalization` è `null`.

### 3.3 `GET /v1/events`

Ruolo `reader`. Elenco in ordine di prima ricezione nel nodo, con cursore stabile.

| Parametro | Valori | Predefinito |
| --- | --- | --- |
| `status` | Uno o più stati separati da virgola | Tutti |
| `type`, `shipment_id`, `device_id`, `session_id` | Filtri esatti | Nessuno |
| `after` | Cursore opaco restituito dalla pagina precedente | Dall'inizio |
| `limit` | 1–200 (proposta) | 50 |

```json
{
  "events": [
    {
      "event_id": "d8b2...10aa",
      "status": "WAITING_PREDECESSOR",
      "type": "SENSOR_READING",
      "stream": { "device_id": "device-01", "session_id": "s-0007", "seq": 3 },
      "received_at": "2026-11-14T10:15:33.002Z",
      "first_missing_seq": 2
    }
  ],
  "next_cursor": "eyJpIjoyMDR9",
  "has_more": false,
  "server_time": "2026-11-14T10:15:41.000Z"
}
```

Gli elementi sono riepiloghi, senza evento firmato. Il client salva `next_cursor` per la chiamata successiva; se un evento cambia stato può comparire di nuovo con il nuovo stato. Per misurare l'età di un pendente, usare `server_time` della stessa risposta anziché l'orologio del browser.

### 3.4 `GET /v1/shipments/{shipment_id}` — modello **P02**

Restituisce lo stato derivato solo da eventi finalizzati; letture e anomalie non modificano lo stato logistico.

```json
{
  "shipment_id": "SHP-0001",
  "logistic_state": "IN_TRASPORTO",
  "device_id": "device-01",
  "last_finalized_height": 8,
  "finalized_events": [
    { "event_id": "a001...1111", "type": "SHIPMENT_CREATED", "height": 3 },
    { "event_id": "a002...2222", "type": "CUSTODY_TAKEN", "height": 4 },
    { "event_id": "c41a...7e90", "type": "SENSOR_READING", "height": 8 }
  ],
  "has_more": false,
  "server_time": "2026-11-14T10:16:40.000Z"
}
```

Tipi, transizioni e permessi logistici restano da allineare a P02. L'interpretazione delle letture/anomalie può essere presentata dalla dashboard con la propria politica di rilevamento; non modifica la validità o la finalizzazione del nodo.

## 4. Stato del nodo

### 4.1 `GET /v1/node/status`

Accessibile con `reader` o `peer`; restituisce `200` anche se il voto è sospeso, descrivendo tale condizione nel corpo.

```json
{
  "api_version": "1",
  "network_id": "sapd42-demo",
  "genesis_hash": "01ab...ff90",
  "validator_id": "V2",
  "is_proposer": false,
  "server_time": "2026-11-14T10:20:00.000Z",
  "finalized_height": 8,
  "last_block_hash": "9f2c...e1b7",
  "active_key_version": 1,
  "voting": { "state": "ACTIVE", "reason": null },
  "counts": { "received": 2, "waiting_predecessor": 1, "rejected_log": 0 },
  "oldest_pending_received_at": "2026-11-14T10:18:12.000Z",
  "peers": [
    { "validator_id": "V1", "reachable": true, "last_seen": "2026-11-14T10:19:57.000Z", "finalized_height": 8 },
    { "validator_id": "V3", "reachable": true, "last_seen": "2026-11-14T10:19:58.000Z", "finalized_height": 8 },
    { "validator_id": "V4", "reachable": false, "last_seen": "2026-11-14T10:17:41.000Z", "finalized_height": 8 }
  ]
}
```

`voting.state` è `ACTIVE` oppure `SUSPENDED`. Motivi proposti: `VOTE_STATE_UNTRUSTED` (stato dei voti perso o inaffidabile), `RECOVERING` (recupero in corso), `ADMIN_HOLD` (sospensione amministrativa). Un nodo sospeso continua a ricevere eventi e rispondere alle letture. `peers[].reachable` diventa `false` dopo 3 sondaggi falliti consecutivi (sondaggio ogni 5 s, timeout 2 s; proposte) e torna `true` al primo successo. `finalized_height` è l'ultimo valore noto, non una garanzia di raggiungibilità attuale.

### 4.2 `GET /v1/health`

Senza autenticazione né dettagli: `200 {"status":"ok"}` se il processo è attivo e il database è aperto; altrimenti `503`.

### 4.3 `GET /v1/gateway/status` (sul gateway)

Ruolo `reader`. Mostra lo stato locale del buffer e l'ultimo esito di consegna verso ciascun nodo.

```json
{
  "server_time": "2026-11-14T10:20:00.000Z",
  "buffer": { "total_unacked_events": 3, "oldest_event_age_seconds": 41 },
  "nodes": [
    { "validator_id": "V1", "reachable": true, "pending_events": 0, "last_ack_at": "2026-11-14T10:19:59.000Z", "consecutive_failures": 0 },
    { "validator_id": "V2", "reachable": true, "pending_events": 0, "last_ack_at": "2026-11-14T10:19:59.000Z", "consecutive_failures": 0 },
    { "validator_id": "V3", "reachable": false, "pending_events": 3, "last_ack_at": "2026-11-14T10:18:40.000Z", "consecutive_failures": 6 },
    { "validator_id": "V4", "reachable": true, "pending_events": 0, "last_ack_at": "2026-11-14T10:19:59.000Z", "consecutive_failures": 0 }
  ]
}
```

## 5. Interfacce tra nodi

Ogni chiamata tra nodi usa un token `peer` che identifica il validatore chiamante; i messaggi firmati contengono inoltre la firma di protocollo. L'identità associata al token deve coincidere con quella dichiarata nel messaggio e le firme sono verificate usando la chiave applicabile all'altezza **P04**. Il token autentica il trasporto, non rende valido il contenuto.

### 5.1 `POST /v1/consensus/proposals` — proposta di blocco

Chiamante: proponente fisso V4. Altri mittenti ricevono `403`. Corpo: `{"block": {...}}` (struttura provvisoria, sezione 2.4).

Il ricevente verifica indipendentemente rete, altezza, hash precedente, firme evento, autorizzazioni, duplicati e sequenze rispetto al proprio stato finalizzato. Prima di restituire un voto, persiste durevolmente la scelta per identità, rete e altezza.

| Esito | HTTP | Corpo |
| --- | --- | --- |
| Proposta valida, voto rilasciato o stesso voto già persistito | `200` | `{"vote": {...}}` |
| È già persistito un voto per hash diverso | `409 VOTE_CONFLICT` | `details.voted_hash` |
| Altezza già finalizzata | `409 ALREADY_FINALIZED` | `details.finalized_height`, `details.finalized_hash` |
| Altezza maggiore della successiva | `409 NODE_BEHIND` | `details.finalized_height`; il nodo avvia il recupero e non vota |
| Proposta non valida | `422 PROPOSAL_INVALID` | `details.reason`; nessun voto persistito |
| Voto sospeso | `503 VOTING_SUSPENDED` | `details.reason` |

Regole per il proponente:

1. Salvare durevolmente una sola proposta per altezza prima dell'invio. Dopo timeout/errore, ritentare la stessa proposta e `block_hash`; il timeout non dimostra che il voto non sia stato emesso e la ripetizione restituisce lo stesso voto.
2. Non inviare hash diversi ai nodi alla stessa altezza: i voti persistenti potrebbero dividersi e arrestare la catena.
3. Dopo `NODE_BEHIND`, ritentare dopo il recupero; con `ALREADY_FINALIZED`, recuperare lo storico prima di proseguire.

### 5.2 `POST /v1/consensus/votes` — voto firmato

Percorso asincrono: un validatore consegna al proponente (o a un altro nodo) un voto **P04**, per esempio quando la risposta alla proposta è andata persa. Idempotente.

| Esito | HTTP |
| --- | --- |
| Voto valido, nuovo o già noto | `200 {"accepted":true}` |
| Firma non valida o chiave non attiva all'altezza | `422 VOTE_INVALID` |
| Stesso validatore ha votato altro hash alla stessa altezza | `409 VOTE_CONFLICT` (anomalia da segnalare) |
| Altezza o proposta sconosciuta | `404 NOT_FOUND`; il mittente può ritentare più tardi |

### 5.3 `POST /v1/consensus/certificates` — blocco con certificato

Chiamante: qualsiasi nodo validatore (di norma V4 dopo aver raccolto almeno tre voti). Corpo: `{"block": {...}, "certificate": {...}}`. Il blocco è incluso interamente per consentire la verifica senza una richiesta separata. Il ricevente verifica hash precedente, certificato e transizioni; salva blocco, certificato e stato risultante in un'unica transazione.

| Esito | HTTP | Corpo |
| --- | --- | --- |
| Applicato o già applicato (idempotente) | `200` | `{"finalized_height":8,"block_hash":"9f2c...e1b7"}` |
| Altezza oltre la successiva | `409 NODE_BEHIND` | `details.finalized_height`; avvia il recupero |
| Certificato invalido (meno di 3 firme, firme duplicate, chiave errata) | `422 CERTIFICATE_INVALID` | `details.reason` |
| Altro blocco già finalizzato alla stessa altezza | `409 CONFLICTING_CERTIFICATE` | `details.finalized_hash` |

`CONFLICTING_CERTIFICATE` non dovrebbe verificarsi sotto le ipotesi di sicurezza del progetto. Il nodo non applica il secondo blocco, conserva entrambi i certificati per analisi e segnala la divergenza. Alla finalizzazione, gli eventi del blocco passano a `FINALIZED`; i predecessori arrivati possono sbloccare gli eventi `WAITING_PREDECESSOR`.

### 5.4 `GET /v1/blocks` e `GET /v1/blocks/{height}` — recupero

Ruolo `peer`. Parametri proposti per `GET /v1/blocks`: `from_height` (prima altezza richiesta, predefinito 1) e `limit` (1–50, predefinito 20).

```json
{
  "finalized_height": 8,
  "has_more": false,
  "blocks": [
    {
      "block": { "height": 8, "...": "..." },
      "certificate": {
        "height": 8,
        "block_hash": "9f2c...e1b7",
        "votes": ["..."]
      }
    }
  ]
}
```

`GET /v1/blocks/{height}` restituisce blocco e certificato, o `404`. Le rotazioni già finalizzate necessarie alla verifica delle chiavi sono ricostruite dalla catena precedente; il peer non è un'autorità fidata.

Procedura di riallineamento: confrontare `finalized_height` dichiarata dai peer, chiedere i blocchi mancanti a un peer e verificare autonomamente ogni blocco (collegamento hash, certificato con almeno tre identità distinte, chiavi valide all'altezza e transizioni) prima dell'applicazione atomica. Al primo blocco non valido, scartare quel peer e provare un altro. Se nessuna copia verificabile è disponibile, restare sospesi e conservare i dati locali; non cancellare voti per consentire voti incompatibili.

## 6. Duplicati, retry, timeout e nodo irraggiungibile

### 6.1 Idempotenza

| Operazione | Chiave d'identità | Ripetizione identica |
| --- | --- | --- |
| Invio evento | `event_id` e contenuto identico | `200` con stato corrente, senza doppia applicazione |
| Proposta | `network_id + height + block_hash` | Restituisce lo stesso voto persistito |
| Voto | `voter_id + network_id + height` | `200` se identico; hash diverso è `409` |
| Certificato | `network_id + height + block_hash` | `200` se già applicato |

Lo stesso identificativo con contenuto diverso è un conflitto, non un duplicato idempotente.

### 6.2 Classi di errore e retry

| Classe | Esempi | Retry |
| --- | --- | --- |
| Errore di rete/timeout | Connessione rifiutata, reset, timeout | Sì, con backoff e stessa richiesta |
| Temporaneo/sovraccarico | `429`, `500`, `503`, `NODE_BEHIND`, `VOTING_SUSPENDED` | Sì; rispettare `Retry-After` e attendere che termini il recupero |
| Contenuto o conflitto permanente | `400`, `413`, `415`, `422`, `EVENT_ID_CONFLICT`, `SEQUENCE_CONFLICT`, `VOTE_CONFLICT`, `CONFLICTING_CERTIFICATE` | No retry automatico; registrare e segnalare |
| Configurazione/autorizzazione | `401`, `403` | Non ritentare finché non è corretto token o ruolo |
| Risorsa non trovata | `404` | Dipende: per altezza/proposta temporaneamente ignota può essere ritentato più tardi; per ID errato no |

### 6.3 Timeout e backoff proposti

| Chiamata | Timeout connessione | Timeout totale |
| --- | ---: | ---: |
| `POST /v1/events` | 2 s | 5 s |
| Proposta, voto, certificato | 2 s | 10 s |
| `GET /v1/blocks` | 2 s | 10 s |
| GET della dashboard | 2 s | 3 s |

Backoff gateway: attesa iniziale 1 s, raddoppio per errore, massimo 60 s con jitter ±20%; azzerare al primo successo. Non è previsto un numero massimo di tentativi: mantenere l'evento nel buffer finché il nodo non lo conferma, oppure finché un rifiuto permanente è registrato e segnalato.

### 6.4 Comportamento del gateway

1. Salvare ciascun evento nel buffer persistente prima dell'invio.
2. Usare una coda e un worker per nodo: un destinatario lento o irraggiungibile non blocca gli altri.
3. Inviare in ordine di `seq` per flusso quando possibile, ma non attendere la conferma del precedente per inviare il successivo; il nodo può rispondere `WAITING_PREDECESSOR`.
4. Considerare consegnato a un nodo un evento che ha ricevuto `200` o `202`. Rimuoverlo dal buffer solo dopo che tutti e quattro i nodi l'hanno confermato o dopo aver registrato e segnalato un rifiuto permanente.
5. Non alterare né filtrare il contenuto firmato.
6. Dopo il riavvio riprendere il buffer; i reinvii devono essere idempotenti.

### 6.5 Nodo irraggiungibile

- Un validatore non proponente è irraggiungibile: gateway e proponente continuano con gli altri. È possibile finalizzare se proponente e altri due validatori collaborano. Il nodo, al ritorno, riceve gli eventi dal buffer e recupera i blocchi.
- Due validatori irraggiungibili: non si ottengono tre firme e non si finalizzano nuovi blocchi; gli eventi restano ricevuti o in attesa.
- Proponente V4 irraggiungibile: nessuna nuova proposta e nessuna sostituzione automatica; gli altri nodi continuano a ricevere eventi e la dashboard segnala la condizione.
- Dopo un timeout, V4 ritenta la medesima proposta (intervallo proposto 5 s) fino alla raccolta di almeno due voti oltre al proprio. Il timeout non annulla voti e non autorizza una proposta diversa alla stessa altezza.

Non sono previsti election/leader replacement, cambio vista, sblocco dei voti tramite timeout o protocollo BFT completo.

### 6.6 Comportamento della dashboard

- Polling a ogni nodo ogni 2 s (intervallo configurabile): `GET /v1/node/status` e `GET /v1/events` con cursore e stati richiesti.
- In caso di timeout, mostrare il nodo come non raggiungibile e l'ultimo dato con la sua età; non dedurre che sia fermo o corrotto.
- Una permanenza in `RECEIVED` oltre una soglia locale (proposta 30 s) può generare un allarme di ritardo d'inclusione. La soglia non cambia la validità dei blocchi.
- Se avanza l'altezza su altri flussi ma un evento resta pendente, mostrare ritardo selettivo; se non avanza per alcun flusso, mostrare stallo. Sono indizi, non prove di censura.
- Se nodi alla stessa altezza dichiarano `last_block_hash` diversi, mostrare un allarme grave.
- Distinguere per nodo `RECEIVED`, `WAITING_PREDECESSOR`, `FINALIZED` e `REJECTED`.
- Il silenzio di un flusso mai osservato non è rilevabile senza un'aspettativa indipendente di attività.

## 7. Autorizzazione e limiti degli inpu

### 7.1 Requisiti minimi di autorizzazione

1. Tutti gli endpoint tranne `GET /v1/health` richiedono `Authorization: Bearer <token>`.
2. Ruoli proposti: `ingest` (gateway), `reader` (letture dashboard), `peer` (un token per identità validatore).
3. Matrice proposta: `ingest` può usare `POST /v1/events` e `GET /v1/events/{id}`; `reader` può usare endpoint GET rivolti ai client, incluso lo stato del gateway; `peer` può usare consenso, `GET /v1/blocks`, `GET /v1/node/status` e `GET /v1/events/{id}` quando necessario alla replica. Un ruolo fuori ambito riceve `403`.
4. Token da variabili d'ambiente, mai versionati; confronto a tempo costante. Token assente o errato: `401`.
5. L'autenticazione HTTP non sostituisce la validità del messaggio: l'evento deve essere firmato da un autore autorizzato; la proposta da V4; voto e certificato devono avere firme valide dei validatori. Solo V4 può chiamare l'endpoint di proposta.
6. La dashboard Next.js chiama i nodi dal server tramite route interne; il browser interroga tali route della dashboard. Il token `reader` resta sul server e non viene inviato al browser.
7. La demo può usare HTTP in chiaro nella rete Docker: token e contenuti non sono riservati sul trasporto. TLS è fuori ambito e va dichiarato come limite.

### 7.2 Limiti input proposti

| Elemento | Limite proposto |
| --- | --- |
| Corpo `POST /v1/events` | 8 KiB |
| Corpo proposta o certificato | 512 KiB |
| Eventi per blocco | 64 |
| Risposta `GET /v1/blocks` | 50 blocchi |
| `GET /v1/events?limit=` | Massimo 200 elementi |
| Identificatori | ASCII `[A-Za-z0-9._-]`, 1–64 caratteri |
| `seq` | Intero da 1 a 2^53−1 (precisione intera JSON) |
| Firma, hash, chiave | Limiti di lunghezza/codifica da fissare in P04; non assumere il formato dell'esempio |
| JSON | Profondità massima 8; no campi sconosciuti nei messaggi firmati |
| Tempo di lettura richiesta | 10 s |
| Frequenza | 50 richieste/s per token `ingest`; 20/s per `reader`, poi `429` con `Retry-After` |

Validare limiti e struttura prima di calcolare firme/hash o accedere al database. Una violazione produce `400`, `413` o `429` e non modifica lo stato.

## 8. Formato degli errori

```json
{
  "error": {
    "code": "EVENT_REJECTED",
    "message": "Descrizione leggibile, in italiano o inglese, da non interpretare.",
    "details": {}
  }
}
```

| Codice | HTTP | Ritentabile | Significato |
| --- | ---: | --- | --- |
| `MALFORMED_REQUEST` | 400 | No | JSON invalido, tipo errato o campo sconosciuto |
| `UNAUTHENTICATED` | 401 | Dopo intervento | Token assente o errato |
| `FORBIDDEN` | 403 | Dopo intervento | Ruolo o identità non autorizzati |
| `NOT_FOUND` | 404 | Dipende | Evento, blocco o altezza sconosciuti |
| `EVENT_ID_CONFLICT`, `SEQUENCE_CONFLICT` | 409 | No | Conflitto con contenuto già noto |
| `VOTE_CONFLICT` | 409 | No | Voto persistito per hash diverso |
| `ALREADY_FINALIZED` | 409 | No | Altezza già finalizzata |
| `NODE_BEHIND` | 409 | Sì | Prima occorre recuperare blocchi |
| `CONFLICTING_CERTIFICATE` | 409 | No | Certificato incompatibile con stato finalizzato |
| `PAYLOAD_TOO_LARGE` | 413 | No | Limite superato |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | No | Corpo non JSON |
| `EVENT_REJECTED`, `PROPOSAL_INVALID`, `VOTE_INVALID`, `CERTIFICATE_INVALID` | 422 | No | Contenuto non valido; `details.reason` spiega il motivo |
| `RATE_LIMITED` | 429 | Sì | Troppe richieste |
| `INTERNAL_ERROR` | 500 | Sì | Errore interno temporaneo |
| `NODE_NOT_READY`, `VOTING_SUSPENDED` | 503 | Sì | Avvio/recupero in corso o voto sospeso |

## 9. Scenario completo per sviluppare senza backend

Scenario dimostrativo da `BOZZA_DEMO.md`: flusso `device-01 / s-0007`, nodi V1–V4; blocchi, eventi e firme nei payload sono segnaposto **P04** e i tipi/stati logistici sono candidati **P02**.

| Passo | Chiamata | Risposta | Stato risultante |
| ---: | --- | --- | --- |
| 1 | Gateway invia `seq: 1` ai quattro nodi con `POST /v1/events` | `202 RECEIVED` | `seq 1` ricevuto su ciascun nodo |
| 2 | Gateway invia `seq: 3` prima di `seq: 2` | `202 WAITING_PREDECESSOR`, `first_missing_seq: 2` | `seq 3` memorizzato in attesa |
| 3 | Gateway reinvia `seq: 1` | `200`, `duplicate: true` | Nessuna doppia applicazione |
| 4 | V4 invia a tutti la stessa proposta contenente `seq 1` | `200` con voto dei riceventi | Voti durevoli; ancora nessuna finalizzazione |
| 5 | V4 distribuisce blocco e certificato con tre voti validi | `200` | `seq 1` `FINALIZED` |
| 6 | Gateway invia `seq: 2` | `202 RECEIVED` | `seq 3` può passare a `RECEIVED` |
| 7 | Proposta e certificato con `seq 2` e `seq 3` in ordine | `200` | Entrambi `FINALIZED` |
| 8 | Invio evento con payload alterato dopo la firma | `422 EVENT_REJECTED`, `INVALID_SIGNATURE` | Nessun evento accettato |
| 9 | V3 è irraggiungibile | Nessuna risposta da V3 | Gli altri possono avanzare se i voti lo consentono; V3 recupera al ritorno |
| 10 | V4 è irraggiungibile | Nessuna nuova proposta | Eventi restano ricevuti; dashboard segnala ritardo/stallo |

Mock gateway: code HTTP, `error.code`, `Retry-After`, timeout, duplicati e buffer per destinatario sono sufficienti per riprodurre questi passi. Mock dashboard: polling, paginazione a cursore, stati locali per nodo, altezza/hash finalizzati, raggiungibilità, dati non aggiornati e allarmi di ritardo/divergenza. Non serve un backend attivo per realizzare schermate e logica di presentazione.

Sequenza di errore utile per i mock: connessione rifiutata, timeout con risposta eventualmente già applicata, `429 Retry-After: 2`, `503`, `422`, risposta duplicata `200`.

## 10. Punti aperti

- Allineare la busta evento, blocco, voto e certificato a P04: campi, codifica, calcolo degli identificativi e firme.
- Allineare tipi evento, stati logistici e permessi a P02; confermare `GET /v1/shipments/{id}`.
- Decidere con P04 come trasportare le transazioni di governance (rotazione chiavi): nuovo tipo su `POST /v1/events` o endpoint dedicato.
- Confermare con Orazio limiti, timeout, soglie, porte e token per ruolo; leggere i valori dalla configurazione dei nodi.
- Confermare la matrice dei ruoli e le necessità di lettura tra nodi per la replica.
- Valutare la generazione di OpenAPI in un'attività successiva concordata; questa specifica Markdown resta il riferimento P05.

## 11. Criteri di completamento P05

| Criterio | Copertura |
| --- | --- |
| Richieste e risposte per invio/stato evento e stato nodo | Sezioni 3 e 4 |
| Interfacce tra nodi per proposta, voto, certificato e recupero blocchi | Sezione 5 |
| Ricezione durevole, attesa del predecessore, finalizzazione e rifiuto distinti | Sezioni 2.2 e 3.1 |
| Duplicati, retry, timeout e nodo irraggiungibile | Sezione 6 |
| Requisiti minimi di autorizzazione e limiti degli input | Sezione 7 |
| Esempi sufficienti per gateway e dashboard senza backend | Sezioni 3, 4, 5 e 9 |
