# W01-B — Genesis, blocchi e autenticazione delle proposte

**Referente:** Orazio Amoruso. **Revisore:** Giovanni Natilla.
**Stato:** proposta v1 del 23 novembre 2026, da revisionare insieme a P04/P05.
Questo identificatore è locale al piano W01, non un numero di issue GitHub.
Non attesta implementazione, consenso eseguito o fattibilità hardware.

Il documento completa [P04](eventi_firme.md) e specifica gli oggetti `BLOCK`
usati da [P05](api.md). In caso di revisione aggiornare insieme questi documenti.
Le convenzioni `C`, `H`, `LF`, i tipi e il parser ristretto restano quelli P04.
I nuovi limiti e schemi sono scelte proposte del progetto, non standard esterni.

## 1. Decisioni e limiti

- Un solo schema v1, quattro identità e ruoli fissi; Ente Ispettore proponente fisso.
- Blocchi non vuoti: da 1 a 64 transazioni ordinate, massimo una rotazione.
- Il blocco incorpora gli oggetti evento/rotazione completi P04, senza modificarli.
- Hash del solo body; firma della proposta separata dal voto e dal certificato.
- Nessun timestamp di blocco: i tempi informativi restano negli eventi e nel monitoraggio.
- Configurazione iniziale versione 0; rotazione in H attiva da H+1.
- Nessuna elezione, timeout che sblocca un voto o cambio automatico di genesis.

| Oggetto | Limite proposto |
| --- | --- |
| Genesis | 64 KiB canonici, 128 KiB ricevuti come file locale |
| BLOCK completo | 256 KiB canonici |
| Proposta HTTP `{block}` o finalizzazione `{block,certificate}` | 512 KiB ricevuti |
| Profondità oggetti contenitori | 10, con la stessa convenzione di P04 |
| Transazioni | 1–64, con al massimo una rotazione |

Eventi, voti e rotazioni mantengono i propri limiti individuali P04. Un limite
del contenitore non estende quelli del contenuto. La paginazione GET `/blocks`
può trasportare più record: verificare ogni blocco e limitare il buffer anche
lato client; il limite di una POST non è il limite aggregato della pagina GET.
I valori non derivano da benchmark e richiedono verifica nello scheletro.

## 2. Genesis e configurazione iniziale fidata

Il genesis è un oggetto JSON locale con esattamente i seguenti campi:

| Campo | Tipo/regola |
| --- | --- |
| `schema_version` | letterale 1 |
| `chain_id` | ID P04 |
| `config_version` | letterale 0 |
| `proposer_id` | ID dell'unico validatore con ruolo `INSPECTOR` |
| `validators` | esattamente 4 oggetti, ordinati per `validator_id` ASCII |
| `devices` | almeno 1 oggetto, ordinati per `device_id` ASCII |
| `measurement_profiles` | almeno 1 oggetto, ordinati per `measurement_profile_id` ASCII |

Ogni validatore ha esattamente `validator_id` (ID), `role` (uno fra `PRODUCER`,
`CARRIER`, `WAREHOUSE`, `INSPECTOR`), `key_id` (ID), `public_key` (HEX32).
Ogni ruolo appare una volta. Ogni dispositivo ha esattamente `device_id`,
`key_id` e `public_key`, con gli stessi tipi.

Ogni profilo ha esattamente `measurement_profile_id` (ID), `unit` (ID),
`scale` (POS32), `min_value`, `max_value` (VALUE), con min <= max.
Il profilo hardware `hc_echo_us` usa unità `microseconds`, scala 1 e intervallo
0–30000: 0 significa timeout, non distanza zero o apertura certa. Questo
significato è fissato dal contratto del profilo, non modificabile dalle letture.

Identità di validatori e dispositivi sono distinte; gli ID di chiave iniziali
sono univoci in questa configurazione. Tutte le chiavi pubbliche sono diverse,
ammissibili secondo i controlli Ed25519 concordati e risolte dalla configurazione,
mai accettate perché allegate arbitrariamente a un messaggio. Le regole P04
sul mancato riuso delle chiavi storiche valgono per le rotazioni successive.
Profili, dispositivi, membership e ruoli restano immutabili in v1.

```text
genesis_hash = H(ASCII("IOTBT/GENESIS-ID/V1") || LF || C(genesis))
```

Ogni organizzazione riceve genesis e hash atteso tramite provisioning fidato,
concordato fuori banda. L'hash atteso non deve essere appreso insieme a un
genesis sconosciuto da un peer: un hash autoconsistente non autentica la fonte.
All'avvio si confrontano hash, schema, identità e chiavi con quanto configurato.
Un mismatch sospende il nodo; non si accetta un nuovo genesis automaticamente.
Genesis non ha certificato di tre firme e non è una normale transazione.

Lo stato iniziale ha `height=0`, hash di testa `genesis_hash`, configurazione 0,
nessuna spedizione e nessuna sessione usata. Non si richiede altezza 0 tramite
GET `/v1/blocks/0`: il genesis rimane fidato locale come previsto da P05.

## 3. Body del blocco e transazioni

`BLOCK` contiene esattamente `body`, `block_hash`, `proposer_signature`.
`body` contiene esattamente:

| Campo | Tipo/regola |
| --- | --- |
| `schema_version` | letterale 1 |
| `chain_id` | ID del genesis |
| `height` | POS32, altezza della testa finalizzata + 1 |
| `previous_block_hash` | HEX32: genesis_hash per H=1, hash del blocco H-1 altrimenti |
| `config_version` | U32 della configurazione attiva all'inizio di H |
| `proposer_id` | ID fisso dell'Ente Ispettore nel genesis |
| `proposer_key_id` | ID della chiave di quell'identità attiva in H |
| `transactions` | array ordinato da 1 a 64 elementi |

Ogni elemento è una sola delle due forme esatte:

```text
{"kind":"EVENT","event":EVENT_COMPLETO_P04}
{"kind":"ROTATION","rotation":ROTAZIONE_COMPLETA_P04}
```

`kind` non sostituisce `body.event_type` o `body.transaction_type`: discriminante
e oggetto devono concordare. Non esistono nuovi tipi impliciti. Niente campi extra,
metadati HTTP, null, campi facoltativi o contenuti unsigned nelle transazioni.
Non si aggiungono le chiavi pubbliche ai messaggi evento o voto.

L'ordine scelto dal proponente è incluso nell'hash e nell'esecuzione; non si
riordina per ID, timestamp o ordine di arrivo. Il validatore applica gli eventi
in quell'ordine su una copia temporanea dello stato di H-1. Le precondizioni
possono essere soddisfatte da eventi precedenti nello stesso blocco, come già
stabilito da P04; la produzione fisica delle letture resta soggetta al controllo
di avvio dopo presa in carico finalizzata, non dimostrabile dal solo timestamp.

Due letture contigue possono essere nello stesso blocco nell'ordine corretto.
Due candidati con lo stesso progressivo non possono entrambi essere applicati.
Un ID evento o rotazione ripetuto nello stesso blocco, o già finalizzato nello
storico, invalida il blocco: la risposta idempotente a un reinvio HTTP non rende
lecita una seconda inclusione. Lo stato corrente deve anche escludere replay
semantici con ID diversi secondo P02/P04.

La rotazione è validata rispetto alla configurazione all'inizio di H, non
rispetto a un'ipotetica chiave già attiva durante il blocco. L'ordine della sua
posizione nell'array è vincolato dall'hash ma non anticipa l'efficacia a H+1:
tutti gli eventi organizzativi, la proposta e i voti in H usano le vecchie chiavi.
Al massimo una rotazione, con esattamente le tre autorizzazioni e la prova P04.
Le transazioni preparano la configurazione successiva, applicata solo con il commit.

## 4. Hash e firma della proposta

```text
block_hash = H(ASCII("IOTBT/BLOCK-ID/V1") || LF || C(body))
unsigned_proposal = {"body": body, "block_hash": block_hash}
proposal_message = ASCII("IOTBT/PROPOSAL-SIGN/V1") || LF || C(unsigned_proposal)
proposer_signature = hex(Ed25519.Sign(proposer_private_key_active_at_H, proposal_message))
block = {"body": body, "block_hash": block_hash, "proposer_signature": proposer_signature}
```

La firma è Ed25519 puro sui byte del messaggio, non sul digest o sul JSON
ricevuto. `proposer_signature` è SIG P04 e non entra in `block_hash`.
Il certificato non entra nel body, nell'hash o nei byte firmati della proposta.
Non esiste circolarità tra questi oggetti. Il voto P04 vincola l'hash calcolato
del body, la rete, l'altezza e la configurazione; non cambia formato.

Il verificatore risolve la chiave da `proposer_id/proposer_key_id` sullo storico
fidato di H, controlla il ruolo fisso, ricalcola l'hash e verifica la firma.
Il token peer da solo non autentica una proposta valida. La stessa firma
accompagna il blocco conservato e recuperato con il certificato.

Se in H ruota la chiave del proponente, la proposta e il suo eventuale voto in
H usano la vecchia chiave; in H+1 la nuova. Per un blocco storico il riferimento
è la configurazione storica, mai la chiave corrente del processo.

## 5. Certificato e trasporto

Il certificato contiene esattamente `votes`, array di 3 o 4 voti completi P04
ordinati per `body.validator_id` ASCII, senza ripetizioni. Tutti devono avere
stessi chain_id, height, block_hash e config_version del blocco e firme valide
con le rispettive chiavi attive in H. Nessuna identità o chiave sconosciuta.
Due chiavi della stessa identità non contano come due votanti; un voto con una
chiave inattiva è comunque invalido. Un certificato può includere il voto del
proponente, che non ha privilegi né esenzione dalla persistenza.

Forme HTTP P05, immutate nei nomi degli endpoint:

```text
POST /v1/consensus/proposals     {"block": BLOCK} -> {"vote": VOTE}
POST /v1/consensus/votes          VOTE
POST /v1/consensus/certificates  {"block": BLOCK, "certificate": {"votes": [...]}}
GET  /v1/blocks/{height}        {"block": BLOCK, "certificate": {"votes": [...]}}
```

Per la POST proposta, il token peer deve appartenere al proponente fisso e la
firma deve essere valida. Un certificato può essere inoltrato da qualunque peer:
il nodo verifica il BLOCK firmato e ogni voto indipendentemente dal mittente.
Un client reader/ingest può scaricare un certificato e verificarlo localmente,
ma non acquisisce permessi di scrittura peer. I codici di errore restano P05.

## 6. Ordine delle verifiche e confini transazionali

1. Limiti di input e autorizzazione di trasporto secondo P05; parsing rigoroso,
   schema esatto e limiti individuali prima di accettare oggetti in memoria persistente.
2. Ricostruire lo stato fidato fino a H-1. Se manca, recuperare prima di votare;
   un campo di configurazione fornito dal mittente non è autorità.
3. Verificare rete, altezza, collegamento, configurazione, identità del proponente,
   hash e firma. Un eventuale blocco storico usa lo stato storico pertinente.
4. Validare ogni transazione sulla copia temporanea, firme e precondizioni P04;
   rifiutare l'intero blocco al primo errore, senza modifiche parziali.
5. Per il voto: consultare il vincolo durevole `(validator_id, chain_id, height)`.
   Stesso hash e storia coerente: restituire il voto registrato dopo aver verificato
   la richiesta; hash diverso: conflitto, senza firmare. Persistenza atomica
   della scelta e del voto firmato prima del rilascio; niente risposta positiva
   prima del commit. La verifica del vincolo può essere anticipata per rifiutare
   un conflitto, ma non può sostituire l'autenticazione di un duplicato.
6. Per la finalizzazione: verificare anche tutto il certificato. In un'unica
   transazione locale salvare blocco, certificato, stato logistico, contatori,
   configurazione/storico chiavi e journal dei cambiamenti P05. Solo dopo il
   commit esporre lo stato finalizzato. Non generare automaticamente un voto
   locale mancante per il solo fatto di aver ricevuto un certificato.

Il proponente registra durevolmente il blocco proposto prima di inviarlo e
ritrasmette quello dopo restart. Le sue registrazioni di proposta e voto devono
essere coerenti con lo stesso hash. Non modifica ordine o contenuti per lo stesso
H dopo aver esposto la proposta; niente cambio di proposta per timeout.

Un blocco già applicato ha risposta idempotente solo dopo verifica completa
della richiesta e del certificato. Un certificato alternativo valido per lo
stesso hash non riapplica lo stato. Un hash diverso alla stessa altezza genera
sospensione solo se accompagnato da un secondo certificato autentico e da una
storia valida, non per una firma inventata. Un conflitto con un voto durevole
locale non viene cancellato: preservare evidenze e sospendere proposta/voto
per riconciliazione amministrativa se un certificato valido lo contraddice.

Crash durante il commit: recupero nello stato precedente o completo, mai a metà.
Timeout, rotazione, reset, ripristino da backup o errore di rete non autorizzano
la cancellazione del voto per firmare un altro hash. Stato durevole non affidabile
richiede sospensione e gestione manuale, non rigenerazione del genesis.

## 7. Vettori e verifica documentale

[vettori_blocchi.json](vettori_blocchi.json) usa una configurazione completa di
prova, con chiavi distinte derivate da etichette pubbliche. Non usare mai queste
chiavi come identità operative. Le fixture P04 precedenti restano invariate e
separate: il loro dispositivo e V1 condividono una chiave solo in esempi isolati,
quindi non formano il genesis di questo scenario.

Lo scenario contiene quattro blocchi: creazione, presa in carico, due letture
contigue più rotazione di V4, ultima lettura e ricezione. Le firme della proposta
e di V4 cambiano soltanto nel quarto blocco, che usa configurazione 1.

```powershell
node documentazione/specifiche/verifica_blocchi.mjs
python documentazione/specifiche/verifica_hash_blocchi.py
```

Il comando controlla fixture congelate, byte canonici, hash, firme e collegamenti,
inclusa la chiave storica del proponente. `--write` rigenera esplicitamente il file
per una modifica concordata; non serve per la verifica ordinaria. Non installa
pacchetti, non avvia nodi e non costituisce il parser o il validatore applicativo.
I casi negativi nel file documentano mutazioni e punto di rifiuto atteso; i
controlli crittografici eseguiti sono distinti dai test di dominio ancora futuri.
Il secondo comando ripete indipendentemente canonicalizzazione, hash,
collegamenti e limiti con la libreria standard Python; non verifica firme.
Python è opzionale e serve soltanto a questo riscontro documentale, non è un
secondo runtime del prototipo TypeScript.

## 8. Casi da implementare nel core

| Caso | Esito atteso |
| --- | --- |
| Stesso contenuto con proprietà/whitespace diversi | Stessi byte canonici, hash e firme verificabili |
| Transazioni riordinate senza ricalcolo hash | Hash non corrispondente |
| Body alterato e hash ricalcolato, firma precedente | Firma proposta invalida |
| Nuova firma valida ma autore diverso da INSPECTOR | Proposta non autorizzata |
| Predecessore/rete/configurazione errati | Proposta invalida oppure recupero se mancano predecessori |
| Firma valida, sequenza 2 prima di 1 o doppio ID nel blocco | Transizione invalida, nessun effetto parziale |
| Due rotazioni, blocco vuoto o 65 transazioni | Schema/limiti non ammessi |
| Solo due voti, votante ripetuto o hash differente in un voto | Certificato invalido |
| Rotazione di V4 in H=3 | Vecchia chiave in H=3, nuova in H=4; storico sempre verificabile |
| Stesso hash rivisto dopo restart | Restituzione del voto persistito, non una nuova scelta |
| Altro hash alla stessa altezza dopo timeout/rotazione | Rifiuto persistente del secondo voto |
| Crash nel commit dello stato | Stato precedente o completo; test SQLite ancora da implementare |
| Genesis non corrispondente all'hash fidato | Avvio sospeso, nessun rimpiazzo da peer |

## 9. Punti da revisionare con Giovanni

Confermare schemi e prefissi, nomi dei wrapper delle transazioni, limiti 64/256 KiB,
genesis e regole di configurazione immutabile. Confermare il binding della proposta
al proponente e i confini atomici. Dopo revisione integrare P04/P05 e implementare
prima il core locale, poi persistenza e protocollo fra nodi. Non considerare
questa proposta un'approvazione già ricevuta né i vettori una prova di consenso.
