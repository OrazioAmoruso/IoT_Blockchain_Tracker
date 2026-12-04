# Gateway store-and-forward W02-B (fase 2A)

Riceve gli eventi P04 da una `DeviceSource` (per ora il simulatore), li
conserva in SQLite e li inoltra ai validatori con `POST /v1/events` (P05).
Il gateway non è un validatore: controlla solo che la riga sia un evento P04
ben formato e lascia autorizzazioni e firme ai nodi.

## Regole implementate (P04 §6, P05 §6)

- ACK alla sorgente solo dopo il commit SQLite (`synchronous = FULL`); se il DB
  non è scrivibile non c'è ACK e la sorgente ritrasmette.
- Una coda per nodo: backoff 1 s, raddoppio, tetto 60 s, jitter ±20%,
  `Retry-After` rispettato. Nessun limite di tentativi.
- 202/200 aggiornano solo la consegna a quel nodo: l'evento **resta conservato**.
- 400/409/413/415/422 da un nodo: niente retry identico verso quel nodo,
  evento in quarantena con le evidenze; gli altri nodi continuano.
- 401/403: nodo in pausa fino al riavvio del gateway (configurazione da correggere).
- Timeout, rete, 404, 429, 500, 503: errori temporanei.
- Ogni 2 s `GET /v1/events/{id}` sugli eventi consegnati. Il payload si libera
  solo se `FinalizationVerifier` verifica la prova. In questa fase il
  verificatore non conferma mai, quindi **nessun evento viene cancellato**:
  la verifica di blocchi e certificati arriverà con le funzioni di W03-A in
  `@iotbt/shared` (fase 2B).
- Ordine di invio: ordine di arrivo al gateway. Il fuori ordine lo gestiscono i nodi.

## Avvio locale

Copiare `gateway.config.example.json` fuori dal repository, sostituire i
segnaposto e indicare il percorso. Il token `ingest` di ogni nodo deve
coincidere con quello nella configurazione del nodo; nella configurazione
del nodo l'autore `DEV-001` deve avere la chiave pubblica stampata all'avvio
del gateway (derivata dal seme di prova del simulatore).

```powershell
$env:GATEWAY_CONFIG_PATH = 'C:\percorso\privato\gateway.json'
npm.cmd run dev --workspace @iotbt/gateway
```

Diagnostica, solo su loopback:

```powershell
curl.exe -H "Authorization: Bearer <token-reader>" http://127.0.0.1:4100/v1/gateway/status
```

Risposta: `retained_events`, `quarantined_events`, `released_events`,
`oldest_retained_age_ms`, `ingest_diagnostics` e per ogni nodo
`pending_delivery`, `rejected_events`, `last_durable_ack_at`,
`consecutive_failures`, `reachable` (falso dopo 3 errori consecutivi),
`paused`, `last_error`. Nessuna credenziale nelle risposte.
`pending_delivery = 0` non significa finalizzato.

## Test

```powershell
npm.cmd test -w @iotbt/gateway
```

Comprende validatori finti su loopback (202, 503, 429, 422, 401, 404,
timeout, finalizzazione) e una prova contro il validatore W02-A avviato come
processo separato, usando solo la sua API HTTP.
