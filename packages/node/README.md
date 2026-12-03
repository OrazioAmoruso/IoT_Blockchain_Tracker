# Validatore locale W02-A

Da PowerShell, con Node 24.20.0 e dipendenze già installate, impostare i
percorsi assoluti alla configurazione locale e al database. Il nodo crea
il file SQLite, ma la directory padre deve esistere.

```powershell
$env:NODE_CONFIG_PATH = 'C:\percorso\privato\node-local.json'
$env:DB_PATH = 'C:\percorso\privato\node-local.sqlite'
$env:HOST = '127.0.0.1'
$env:PORT = '4001'
npm.cmd run dev --workspace @iotbt/node
```

Per eseguire il JavaScript compilato, usare `npm.cmd run build` dalla
radice e poi `npm.cmd run start --workspace @iotbt/node`.
I valori di default sono host `127.0.0.1`, porta `4001` e database
`./node.sqlite` relativo alla directory del workspace. `DB_PATH=:memory:`
crea un database volatile.

## Configurazione

Lo schema del file JSON è il seguente. Sostituire ogni segnaposto
`public_key` con i 32 byte della chiave pubblica Ed25519 in hex minuscolo.
Impostare token distinti e condividere il token `ingest` con il gateway
per POST e lookup. Tenere il file fuori dal repository. Gli autori firmano
sul proprio client con le rispettive chiavi private.

```json
{
  "chain_id": "iotbt-demo",
  "validator_id": "PROD-001",
  "authors": [
    {"author_id":"PROD-001","role":"PRODUCER","key_id":"PROD-001-K1","public_key":"<hex della chiave pubblica del produttore>"},
    {"author_id":"CARR-001","role":"CARRIER","key_id":"CARR-001-K1","public_key":"<hex della chiave pubblica del trasportatore>"},
    {"author_id":"WH-001","role":"WAREHOUSE","key_id":"WH-001-K1","public_key":"<hex della chiave pubblica del magazzino>"},
    {"author_id":"DEV-001","role":"DEVICE","key_id":"DEV-001-K1","public_key":"<hex della chiave pubblica del dispositivo>"}
  ],
  "measurement_profiles": [
    {"measurement_profile_id":"hc_echo_us","min_value":0,"max_value":30000}
  ],
  "tokens": [
    {"role":"ingest","token":"<token-ingest>"},
    {"role":"reader","token":"<token-reader>"}
  ]
}
```

## Endpoint

| Metodo e percorso | Ruolo | Risposta |
| --- | --- | --- |
| `GET /v1/health` | pubblico | `200` con `status: ok` a DB aperto |
| `GET /v1/node/status` | ingest, reader, peer | `200` con conteggi locali e voto sospeso |
| `POST /v1/events` | ingest | `202` dopo commit, `200` per duplicato autenticato |
| `GET /v1/events/:event_id` | ingest, reader, peer | `200` con stato locale, `404` per ID ignoto. `?include=event` include l'envelope |
| `GET /v1/events` | reader | `200` con snapshot filtrabile e paginato. Usare `status=WAITING_DEPENDENCY` o `status=WAITING_PREDECESSOR` per le code |
| `GET /v1/shipments/:shipment_id` | reader | `404` in vista P05 finché manca una creazione finalizzata. `?view=local` restituisce `200` con lo snapshot locale se esiste |

Il corpo del POST è l'envelope P04 in UTF-8 con `Content-Type: application/json`.
Ogni richiesta protetta usa `Authorization: Bearer <token>`. Un ACK indica
conservazione durevole quando il DB è su file. Negli esiti, `local_applied`
riguarda lo snapshot di lavoro e `finalization` vale sempre `null`.
Candidati diversi per la stessa lettura restano osservabili tramite
`sequence_conflict: true`, anche quando uno è già nella proiezione locale.

Gli errori usano `error.code` e, quando pertinente, `error.details.reason`.
I codici HTTP sono `400` per payload o parametri malformati, `401` per token
assente o errato, `403` per ruolo HTTP fuori ambito, `404` per risorsa ignota,
`410` per uno snapshot scaduto, `413` per limiti P04 di dimensione, `415`
per un formato HTTP diverso da JSON UTF-8, `422` per ID, firma o regola
applicativa violati, `429` per il limite di frequenza e `503` per DB
indisponibile o ricezione non persistibile. I conflitti di sequenza pendenti
ricevono `202`. Il `409 SEQUENCE_ALREADY_FINALIZED` richiede finalizzazione.

Gli snapshot di consultazione durano 60 secondi in memoria. Il journal
`GET /v1/events/changes`, i blocchi e la finalizzazione sono fuori dal
perimetro di questo incremento.
