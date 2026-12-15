# Gateway store-and-forward (W02-B, W03)

Riceve gli eventi P04 da una `DeviceSource` (simulatore oppure ESP32 su USB seriale), li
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

## Sorgente ESP32 su USB seriale

`SerialAdapter` (`src/acquisition/`) implementa `DeviceSource` secondo il
protocollo di `firmware/esp32_tracker`: 115200 baud 8N1, righe terminate da LF.

- Dispositivo → gateway: solo le righe che iniziano con `{` sono eventi P04 e
  vanno a `next()` senza modifiche. Le righe `#...` (`#READY`, `#OK`, `#ERR`,
  `#BACKPRESSURE`, `#STATUS`) aggiornano lo stato dell'adapter; le righe della
  boot ROM al reset e ogni altra riga sono ignorate. Righe oltre 4096 byte scartate.
- Gateway → dispositivo: `ACK <event_id>` solo dopo il commit SQLite; `START`
  a ogni `#READY` se `auto_start` è attivo (o una volta dopo 3 s se `#READY`
  non arriva); `STOP` alla chiusura.
- Senza ACK la scheda ritrasmette gli stessi byte ogni 3 s: le copie già in coda
  si uniscono, le altre il gateway le riconosce come duplicati e conferma di nuovo.

Configurazione (vedi `gateway.serial.example.json`): al posto di `simulator`

```json
"serial": { "path": "COM3", "baud_rate": 115200, "auto_start": true }
```

`baud_rate` e `auto_start` sono facoltativi (default 115200 e `true`).
Simulatore e seriale insieme non sono ammessi. La porta COM si trova in
Gestione dispositivi → Porte (COM e LPT), oppure con
`node -e "import('serialport').then(async m => console.log(await m.SerialPort.list()))"`
dalla cartella `packages/gateway`. Chiudere il monitor seriale di Arduino IDE
prima di avviare il gateway: la porta può essere aperta da un solo programma.

Nella configurazione di ogni nodo serve l'autore del dispositivo, per esempio:

```json
{"author_id":"DEV-ESP32","role":"DEVICE","key_id":"DEV-ESP32-K1","public_key":"<chiave pubblica stampata dal firmware>"}
```

Finché la spedizione non è creata e presa in carico, le letture risultano
`WAITING_DEPENDENCY` sul nodo: è un'attesa, non un rifiuto.

## Test

```powershell
npm.cmd test -w @iotbt/gateway
```

Comprende il `SerialAdapter` (anche con l'evento reale firmato dall'ESP32 e una
porta `serialport` simulata), validatori finti su loopback (202, 503, 429, 422, 401, 404,
timeout, finalizzazione) e una prova contro il validatore W02-A avviato come
processo separato, usando solo la sua API HTTP.
