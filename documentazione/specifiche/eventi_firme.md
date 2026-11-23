# P04 — Eventi firmati, sequenze e sessioni

**Referente:** Orazio Amoruso. **Revisore:** Giovanni Natilla.
**Stato:** contratto documentale v1 integrato in `main`; implementazione e interoperabilità hardware da verificare.

Dipendenze: [P02](caso_uso.md) e [P03](stack_architettura.md), presenti nella
stessa cartella. [P05](api.md) definisce il trasporto HTTP; [P06](piano_hardware.md)
pianifica le prove hardware. Ogni modifica concordata dei contratti deve essere
riportata nei documenti dipendenti prima dell'implementazione.

**Integrazione proposta W01-B (23 novembre):** [blocchi_proposte.md](blocchi_proposte.md)
definisce genesis, BLOCK e firma della proposta, con nuovi vettori separati.
La proposta è da revisionare con Giovanni; non modifica i vettori P04 esistenti.

## 1. Decisioni e notazione

- Ed25519 puro per firma/verifica; SHA-256 per identificativi e hash.
  Non usare Ed25519ph né firmare automaticamente un digest SHA-256 al posto
  dei byte qui specificati. Il prefisso applicativo non è Ed25519ctx.
- Librerie consolidate, senza implementazioni crittografiche artigianali.
- `C(x)` indica i byte UTF-8 della serializzazione canonica definita sotto.
- `ASCII(s)` indica i byte ASCII del testo letterale s.
- `||` indica concatenazione di byte. `LF` è un solo byte `0a`.
- `H(b)` è SHA-256 dei byte b, rappresentato in esadecimale minuscolo.
- Chiave pubblica Ed25519: 32 byte, trasmessi come 64 caratteri hex minuscoli.
- Firma Ed25519: 64 byte, trasmessi come 128 caratteri hex minuscoli.
- Le chiavi private non sono mai campi dei messaggi o della configurazione pubblica.

P04 specifica contratti e casi attesi. Il vettore allegato è un controllo
documentale di interoperabilità, non un'implementazione o un test del prototipo.

## 2. Profilo JSON ristretto e limiti

Si adotta un profilo applicativo ristretto compatibile con JCS (RFC 8785),
anziché consentire tutte le forme di JSON. Le restrizioni sono intenzionali:

| Tipo | Regola |
| --- | --- |
| `ID` | Stringa ASCII con regex `^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$`, case-sensitive |
| `HEX32` | Stringa con regex `^[0-9a-f]{64}$` |
| `SIG` | Stringa con regex `^[0-9a-f]{128}$` |
| `U32` | Intero da 0 a 4294967295 |
| `POS32` | Intero da 1 a 4294967295 |
| `TIME` | Intero da 0 a 9007199254740991, informativo |
| `VALUE` | Intero da -2147483648 a 2147483647 |

Nei messaggi sono ammessi solo oggetti a campi esatti, stringhe vincolate,
interi e gli array esplicitamente previsti. Vietati campi extra, campi duplicati
anche dentro oggetti annidati, `null`, booleani, float, NaN e infinito.
Nessun campo facoltativo: un campo non pertinente è assente secondo lo schema,
non rappresentato con `null`. Non convertire stringhe numeriche in numeri.

Sul trasporto, gli interi devono usare la grammatica `0|-?[1-9][0-9]*`, entro
i limiti del campo: rifiutare `-0`, decimali ed esponenti prima di perdere
l'informazione lessicale nel parser. Input UTF-8 valido senza BOM; rifiutare
nomi duplicati prima che il parser li sovrascriva. La validazione del solo
oggetto ottenuto con `JSON.parse` non è sufficiente a questi controlli.

Serializzazione C: ordinare ricorsivamente le proprietà per nome ASCII crescente;
nessuno spazio, indentazione o newline; numeri in base 10 senza zeri iniziali;
stringhe tra doppi apici, senza escape nell'output poiché gli alfabeti ammessi
non li richiedono. Gli array mantengono l'ordine. Non usare `localeCompare`.
Tutti i byte generati sono ASCII e quindi anche UTF-8. L'ordine delle proprietà
e gli spazi del JSON ricevuto non influiscono sulla firma; campi o valori diversi sì.
Escape JSON equivalenti sono decodificati prima della validazione dei valori.

Limiti v1: evento completo massimo 2048 byte canonici e 4096 byte ricevuti;
rotazione completa massimo 4096 byte canonici e 8192 byte ricevuti; voto massimo
1024 byte canonici e 2048 byte ricevuti. Profondità JSON massima 6, contando
l'oggetto radice come 1. P05 deve applicare questi limiti prima di accumulare
input illimitato. Nessuna compressione è richiesta dal contratto v1.

Solo `schema_version=1` è accettato. Cambiare schema o algoritmo richiede
una revisione esplicita e una configurazione coerente della rete.

## 3. Evento: body, ID e firma

L'evento completo ha esattamente tre campi: `body`, `event_id`, `signature`.
Il body contiene esattamente:

| Campo | Tipo | Significato |
| --- | --- | --- |
| `schema_version` | intero letterale 1 | Versione |
| `chain_id` | ID | Rete, fissata dal genesis |
| `event_type` | enum dei quattro tipi P02 | Discriminante del payload |
| `shipment_id` | ID | Spedizione |
| `author_id` | ID | Identità stabile dell'autore |
| `key_id` | ID | Riferimento alla chiave pubblica, non una chiave inviata dall'autore |
| `timestamp_ms` | TIME | Millisecondi Unix dichiarati; 0 indica tempo non disponibile |
| `payload` | oggetto esatto per tipo | Dati applicativi |

Il timestamp non prova l'ora fisica e non è confrontato con l'orologio locale
per decidere validità o ordine. Non esiste scadenza automatica degli eventi
basata su questo campo. Gli orari di ricezione locali appartengono al monitoraggio.

Calcolo, in quest'ordine:

```text
event_id = H(ASCII("IOTBT/EVENT-ID/V1") || LF || C(body))
unsigned = {"body": body, "event_id": event_id}
message = ASCII("IOTBT/EVENT-SIGN/V1") || LF || C(unsigned)
signature = hex(Ed25519.Sign(private_key, message))
event = {"body": body, "event_id": event_id, "signature": signature}
```

Quindi ID e firma non dipendono circolarmente: l'ID dipende dal body;
la firma vincola body e ID; nessuno dei due contiene la firma. Non firmare
il JSON di trasporto, un suo base64 o la stringa hex del digest al posto di message.
Un cambiamento della firma non crea un nuovo ID. Due contenuti identici hanno
lo stesso ID; cambiare il timestamp crea un altro ID ma non aggira regole e sequenze.

I validatori risolvono `author_id/key_id` usando configurazione verificata e
stato applicabile all'altezza di inclusione. Non accettano una chiave pubblica
arbitraria allegata all'evento. Per gli eventi delle organizzazioni si propone
di usare le chiavi versionate delle rispettive identità validatrici; è un ruolo
di firma diverso dal voto, separato dai prefissi. P04 non introduce altre chiavi
amministrative. Il dispositivo ha identità e chiave distinte, statiche in v1.

Un evento pendente firmato con una chiave organizzativa divenuta inattiva non
può essere incluso dopo la rotazione: occorre un nuovo evento autorizzato con
la chiave attiva, dopo verifica che il precedente non sia già finalizzato.
Le firme storiche si verificano con le chiavi attive all'altezza storica pertinente.

## 4. Payload esatti e autorizzazioni

### SHIPMENT_CREATED

Payload con esattamente `container_id`, `producer_id`, `carrier_id`,
`warehouse_id`, `device_id`, `session_id`, `measurement_profile_id`, tutti ID.
Autore: `producer_id`, con ruolo Produttore autorizzato nel genesis.
I soggetti devono avere i ruoli attesi e il dispositivo deve essere autorizzato.

La creazione finalizzata autorizza l'unica sessione della spedizione.
Si registra anche l'associazione al profilo di misura immutabile del genesis:
tipo, unità, scala e intervallo sono selezionati nel piano P06: `hc_echo_us`,
microsecondi interi 0–30000, scala 1, 0 come timeout e non distanza zero.
Questo profilo va configurato coerentemente nel genesis prima di avviare la rete
e verificato nelle prove; non è deciso arbitrariamente da ogni lettura.
Il produttore può solo scegliere associazioni già consentite dalla configurazione.

### SHIPMENT_COLLECTED

Payload esattamente `{}`. Autore: trasportatore assegnato. Richiede `CREATA`
e porta a `IN_TRASPORTO`. Non modifica dispositivo, sessione o assegnazioni.

### SENSOR_READING

Payload esattamente `device_id` (ID), `session_id` (ID), `sequence_number`
(POS32), `measurement_profile_id` (ID), `value` (VALUE).
Autore: lo stesso `device_id` associato alla spedizione; sessione e profilo
devono corrispondere alla creazione. Il profilo può restringere ulteriormente
l'intervallo VALUE. Le eventuali misure frazionarie usano un intero con scala
fissata nel profilo; niente floating point o unità scelte dal mittente.

Richiede `IN_TRASPORTO` e progressivo contiguo. La lettura non cambia lo stato
logistico. L'interpretazione di un'anomalia non è una regola di validità del blocco.

### SHIPMENT_RECEIVED

Payload esattamente `session_id` (ID) e `final_sequence_number` (POS32).
Autore: magazzino assegnato. Richiede `IN_TRASPORTO`, sessione corretta e
ultimo progressivo confermato esattamente uguale al finale N.
Se l'ultimo è minore di N, attesa; se è maggiore, evento incompatibile.
La finalizzazione porta a `RICEVUTA` e impedisce nuove letture del flusso.
Resta il limite P02: N dichiarato non dimostra assenza di una coda mai ricevuta.

Per gli eventi degli attori non esiste un contatore condiviso con il dispositivo:
ID e transizioni monotone impediscono doppia applicazione e replay semantico.
Non sono previsti heartbeat firmati o altri tipi di evento impliciti in v1.

## 5. Apertura della sessione, contatore e riavvio

1. Il produttore sceglie `session_id` prima della creazione e lo configura sul
   dispositivo con una procedura di provisioning fidata, fuori dal ledger.
   La firma del produttore autorizza l'associazione; non prova il provisioning fisico.
2. I validatori rifiutano il riuso della coppia `(device_id, session_id)` anche
   dopo la chiusura e l'assegnazione contemporanea del dispositivo a due spedizioni.
3. Il dispositivo inizia a produrre letture solo dopo la presa in carico
   finalizzata e verificata dal client di controllo. Il modo in cui il client
   comunica l'avvio al dispositivo è da verificare in P06, senza inventare una PKI.
4. L'ultimo progressivo iniziale del flusso è 0; la prima lettura è 1.
   Il contatore non va in overflow: raggiunto 4294967295 si arresta l'acquisizione.
5. Prima dell'emissione, il dispositivo rende recuperabili l'evento firmato
   completo e l'avanzamento del contatore come operazione logicamente indivisibile.
   Dopo il riavvio ritrasmette lo stesso evento, senza ricrearlo con nuovo timestamp.
6. Dopo consegna durevole al gateway, il dispositivo può liberare il contenuto
   dal buffer, ma conserva sessione e contatore in modo affidabile. La conferma
   del gateway non è finalizzazione e non protegge da un gateway malevolo.
7. Crash prima della persistenza: nessuna emissione del nuovo evento è consentita.
   Crash dopo la persistenza: ritrasmettere l'evento recuperato. Se non si può
   stabilire cosa sia stato emesso, fermare l'acquisizione e segnalare il problema.

La fattibilità del buffer e della persistenza sull'UNO R3 è un rischio P06:
vanno misurati spazio, tempi e usura. Non è una funzionalità già disponibile.
Non basta salvare il solo contatore prima di un evento che potrebbe andare perso.
Se il requisito non è fattibile, si rivedono hardware o contratto esplicitamente.

Una nuova sessione dopo un guasto non può aggirare un buco: v1 non ammette
sostituzioni durante la spedizione. Perdita di contatore o journal richiede
sospensione e gestione manuale documentata, non reset silenzioso o nuovo genesis.
Lo stesso principio vale per il simulatore persistente.

## 6. Ricezione, fuori ordine, duplicati e conflitti

Prima di conservare un evento, controllare limiti, schema, ID e firma con una
chiave nota. Se manca lo stato applicativo precedente, distinguere tale attesa
da un'autorizzazione definitivamente errata. Ripetere tutti i controlli sullo
stato confermato prima del voto; la mempool non autorizza l'inclusione.

Con `last_sequence=L` sullo stato verificato:

| Caso | Comportamento |
| --- | --- |
| Stesso ID e stesso body già finalizzati | Risposta idempotente; nessuna seconda applicazione |
| Stesso ID e stesso body pendenti | Un solo evento logico, nessuna duplicazione |
| ID dichiarato non corrispondente al body | Rifiuto prima della deduplicazione |
| Firma non valida di un duplicato | Rifiuto; il solo ID noto non autentica il messaggio ricevuto |
| Lettura con progressivo L+1 e precondizioni soddisfatte | Ammissibile per proposta |
| Lettura con progressivo maggiore di L+1 | Conservata in attesa dei predecessori |
| Progressivo già finalizzato, body differente | Rifiuto di replay/conflitto, nessuna sovrascrittura |
| Due body firmati diversi per stessa coppia flusso/progressivo ancora pendente | Conservare evidenza di conflitto; non sovrascrivere in base all'ordine di arrivo |

Per il conflitto ancora pendente, il proponente può selezionare al massimo un
candidato valido. I validatori lo valutano sullo stato confermato, non sulla
presenza dell'altro candidato nella propria mempool. Il primo candidato
finalizzato occupa il progressivo; gli altri diventano incompatibili. Non si
pretende di stabilire quale lettura fosse fisicamente vera.

Nel blocco le transazioni sono applicate in ordine su uno stato temporaneo:
2 e 3 possono seguire 1 nello stesso blocco, ma non 3 prima di 2. Ogni errore
invalida la proposta senza effetti parziali. Una lacuna può bloccare il flusso;
il timeout segnala ritardo ma non autorizza un salto.

Il gateway conserva gli eventi fino a finalizzazione verificabile oppure
rifiuto definitivo motivato. Un'attesa o un HTTP 2xx non bastano a cancellarli.
Quando un limite di coda/spazio impedisce ricezione durevole, comunicarlo
esplicitamente affinché il mittente ritenti: non dichiarare accettati eventi
scartati. P05 definisce il comportamento di coda e retry e i parametri iniziali;
il dimensionamento effettivo del buffer resta da verificare nello scheletro.

## 7. Voto e certificato: contesto separato

Un voto ha esattamente `body` e `signature`. Il body contiene esattamente:

```text
schema_version: 1
chain_id: ID
height: POS32
block_hash: HEX32
validator_id: ID
key_id: ID
config_version: U32
```

```text
message = ASCII("IOTBT/VOTE-SIGN/V1") || LF || C(body)
signature = hex(Ed25519.Sign(validator_private_key, message))
```

La chiave è quella dell'identità all'altezza H, ricostruita dallo storico;
`config_version` deve corrispondere alla configurazione all'inizio di H.
Il blocco è identificato dal suo hash SHA-256. Il body esatto e il calcolo
canonico sono proposti in [W01-B](blocchi_proposte.md), da revisionare prima
del codice del protocollo. Il voto resta nel formato qui definito e vincola
tale hash; nessun formato alternativo è implicito negli esempi HTTP.

Prima di esporre la firma il nodo salva durevolmente la scelta e il voto per
`(validator_id, chain_id, height)`. Stesso hash: restituzione del voto registrato;
hash diverso: rifiuto anche dopo restart, timeout o cambio chiave.
Il certificato contiene 3 o 4 voti di identità distinte sul medesimo hash,
rete, altezza e versione; il certificato non entra nell'hash del blocco.
La validazione del blocco e dello storico resta necessaria oltre alle firme.

## 8. Governance: rotazione delle chiavi

Transazione esattamente `body`, `rotation_id`, `new_key_proof`, `approvals`.
Il body contiene esattamente:

```text
schema_version: 1
chain_id: ID
transaction_type: "VALIDATOR_KEY_ROTATION"
validator_id: ID                 # identità interessata
old_key_id: ID
new_key_id: ID
new_public_key: HEX32
expected_config_version: U32
```

```text
rotation_id = H(ASCII("IOTBT/ROTATION-ID/V1") || LF || C(body))
request = {"body": body, "rotation_id": rotation_id}
proof_message = ASCII("IOTBT/ROTATION-POP/V1") || LF || C(request)
new_key_proof = hex(Ed25519.Sign(new_private_key, proof_message))
```

Ogni elemento di `approvals` ha esattamente `validator_id`, `key_id`, `signature`.
Il messaggio di ciascuna autorizzazione è:

```text
approval_body = {"request": request, "validator_id": approver_id, "key_id": approver_key_id}
approval_message = ASCII("IOTBT/ROTATION-APPROVAL/V1") || LF || C(approval_body)
```

Servono esattamente le tre altre identità, una volta ciascuna, ordinate per
`validator_id` ASCII. Nessuna firma del destinatario può sostituirle. Le firme
autorizzano la richiesta esatta; il possesso della nuova chiave è verificato
separatamente tramite `new_key_proof`. Queste firme non sono voti del blocco.

Validazione sullo stato prima del blocco H: versione attesa uguale a quella
corrente, vecchio key_id corretto, nuovo key_id mai usato per l'identità,
nuova chiave diversa da tutte le chiavi storiche dei validatori e dei dispositivi,
nuova chiave Ed25519 ammissibile secondo la libreria scelta, prova e autorizzazioni
valide con le vecchie chiavi. Si ammette al massimo una rotazione per blocco.
La configurazione iniziale ha versione 0; la rotazione incrementa di 1 da H+1.
Al limite U32 nessun incremento è consentito senza una revisione del protocollo.

Il blocco H, gli eventi e il certificato in H usano la configurazione precedente;
nuova chiave da H+1, verifica storica con configurazioni storiche. Il voto resta
indicizzato per identità, non per chiave. Replay di una rotazione finalizzata
non è una nuova operazione; autorizzazioni con versione obsoleta non valgono
per un'altra rotazione. Richieste concorrenti diventano obsolete al primo cambio
di configurazione: occorrono nuove autorizzazioni, non la modifica dei body firmati.

Un proponente non collaborativo può bloccare la rotazione. Il recupero eccezionale
resta esterno al protocollo automatico e non cancella i voti per consentire conflitti.
Le chiavi dei dispositivi non vengono ruotate con questa transazione v1.

## 9. Esempio e vettore documentale

Un body di lettura, per fixture con profilo `door_raw` e valore 512 ammesso:

```json
{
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
}
```

`door_raw` è un profilo di fixture, non una scelta hardware già effettuata.
Il [vettore JSON](vettori_p04.json) contiene body, stringhe canoniche, byte
firmati in hex, ID, chiave pubblica di prova e firma concreta per questo evento,
un voto e una rotazione. L'ammissibilità applicativa richiede comunque genesis,
associazioni, storico, tre autorizzazioni e precondizioni: una firma valida non basta.
Le stringhe canoniche non comprendono un newline finale; il solo separatore LF
è quello esplicitamente concatenato dopo ciascun prefisso.

## 10. Casi attesi da trasformare in verifiche eseguibili

| Caso | Esito atteso |
| --- | --- |
| Vettori allegati ricostruiti dai campi | Stessi byte, hash e firme verificabili |
| Proprietà riordinate o indentazione diversa sul trasporto | Stessi byte canonici e ID |
| Campo extra, duplicato o versione 2 | Rifiuto, non ignorare il campo |
| Numero `1.0`, `1e0`, `-0`, stringa `"1"` nel progressivo | Rifiuto lessicale/di tipo |
| Cambio value con vecchi ID e firma | ID errato; rifiuto |
| Cambio value e ID ricalcolato, firma precedente | Firma errata; rifiuto |
| Firma evento usata come voto o autorizzazione | Rifiuto per contenuto e contesto diverso |
| Stesso evento reinviato | Nessuna seconda applicazione |
| Nuovo evento con stesso progressivo già finalizzato | Rifiuto di replay/conflitto |
| Arrivano 1, 3 e poi 2 | 3 conservato; dopo 2 finalizzazione contigua |
| Due letture diverse firmate con stesso progressivo | Conflitto osservabile; nessuna sovrascrittura silenziosa |
| Reset contatore o nuova sessione durante spedizione | Non autorizzati; nessun aggiramento della lacuna |
| Restart con evento persistito non ancora consegnato | Reinvio degli stessi byte logici, stesso ID |
| Journal o contatore non affidabili | Sospensione, nessuna ripartenza da 1 |
| Ricezione N con predecessori mancanti | Attesa; nessuna chiusura anticipata |
| Chiave sostitutiva cambiata dopo autorizzazioni | Prova e/o autorizzazioni non valide |
| Due autorizzazioni o firmatario duplicato | Rotazione non valida |
| Vecchia chiave usata a H+1 | Rifiuto; firme storiche in H restano verificabili |
| Restart e secondo hash alla stessa altezza | Rifiuto del secondo voto |

I controlli sui parser, la persistenza e il riavvio sono requisiti futuri;
non sono dimostrati dai soli vettori crittografici.

## 11. Revisione e punti da completare

Le scelte di riferimento comprendono profilo JSON e limiti, uso delle chiavi
organizzative anche per gli eventi, sessione singola senza reset, regole sui
conflitti e attivazione delle chiavi. Mantenere coerenza con P02/P03 nelle revisioni.

Prima del codice del protocollo: revisionare e integrare [W01-B](blocchi_proposte.md)
su formato del blocco, hash, genesis e autenticazione delle proposte;
prima della demo hardware: verificare profilo misura e comando di avvio pianificati
in P06, libreria Ed25519 candidata e persistenza sul dispositivo. Verificare anche che le librerie
scelte abbiano criteri compatibili di accettazione delle chiavi e firme Ed25519
malformate; usare vettori negativi comuni, senza implementare verificatori propri.

**Tracciamento delle revisioni:** cronologia Git e pull request. Nessuna prova
hardware è attestata dalla sola integrazione del documento.

## Riferimenti

- [RFC 8032 — EdDSA](https://www.rfc-editor.org/rfc/rfc8032): algoritmo Ed25519
  e vettori pubblici. Il vettore applicativo usa il seed di test pubblico n. 1.
- [RFC 8785 — JCS](https://www.rfc-editor.org/rfc/rfc8785): riferimento per la
  rappresentazione deterministica; il profilo v1 limita ulteriormente tipi e alfabeti.

Prefissi, schemi, limiti e regole applicative sono scelte del progetto, non
prescrizioni di questi RFC.
