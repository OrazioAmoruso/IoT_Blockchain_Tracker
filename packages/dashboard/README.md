# Dashboard e proxy di sola lettura (W02-B, step 3)

Interfaccia React/Vite in polling ogni 2 s dietro un proxy di sola lettura
(P05 §1.3). Il browser parla solo con il proxy, same-origin, su `/api/...`:
non contiene token né indirizzi dei nodi.

## Proxy (`server/`)

Server Fastify su `127.0.0.1:3000` (solo loopback):

- serve `index.html` e `assets/` della build Vite, nient'altro di `dist/`;
- inoltra **solo GET** a un elenco fisso di percorsi, ricostruendo l'URL a monte
  da indirizzo configurato + percorso fisso + parametri validati:
  - `/api/nodes/{V1..V4}/v1/node/status`
  - `/api/nodes/{id}/v1/events` (`status`, `event_type`, `shipment_id`, `device_id`, `session_id`, `limit` ≤ 200, `after`)
  - `/api/nodes/{id}/v1/events/{event_id}` (`include=event`)
  - `/api/nodes/{id}/v1/shipments/{shipment_id}` (`view=local`, `limit`, `after`)
  - `/api/nodes/{id}/v1/blocks`, `/api/nodes/{id}/v1/blocks/{height}`
  - `/api/gateway/v1/gateway/status`
  - `/api/config`: solo gli identificativi dei nodi configurati
- aggiunge il token `reader` lato server e non inoltra alcun header del browser
  (Authorization compreso); POST e altri metodi: 405;
- nodo spento: 502, timeout 3 s: 504, token del proxy rifiutato: 502.

Mappa porte concordata: nodi V1–V4 `4001–4004`, gateway `4100`, proxy `3000`,
Vite in sviluppo `3001` (inoltra `/api` al proxy).

## Avvio

Copiare `proxy.config.example.json` fuori dal repository e sostituire i token
`reader` dei nodi e del gateway (devono coincidere con le rispettive configurazioni).

```powershell
npm.cmd run build -w @iotbt/dashboard
$env:DASHBOARD_PROXY_CONFIG = 'C:\percorso\privato\proxy.json'
npm.cmd run proxy -w @iotbt/dashboard
# aprire http://127.0.0.1:3000
```

Per sviluppare l'interfaccia con ricaricamento automatico, lasciare attivo il
proxy e in un altro terminale `npm.cmd run dev -w @iotbt/dashboard`
(http://127.0.0.1:3001).

## Cosa mostra

- **Validatori:** raggiungibilità con età dell'ultimo dato, modalità, altezza
  finalizzata, stato del voto, conteggi per stato.
- **Spedizione:** stato da `?view=local`, etichettato come vista locale del nodo,
  non come stato finalizzato.
- **Gateway:** eventi conservati, in quarantena, liberati con prova; per nodo
  consegne in coda, rifiuti e raggiungibilità.
- **Eventi:** per il nodo scelto, valori grezzi `hc_echo_us`. `0` è un timeout
  (misura non disponibile), non un'apertura. "Possibile apertura" usa una soglia
  provvisoria di 2000 µs ricavata dalle prove H1 (`src/logic.ts`), da ricalibrare
  sull'ESP32. Evidenziati gli eventi non finalizzati da oltre 30 s (P05 §6.3).

Nessun dato fittizio: in sviluppo i dati arrivano da simulatore → gateway → nodi.
`/v1/events/changes` non è ancora usato: per ora basta lo snapshot di `GET /v1/events`.

## Test

```powershell
npm.cmd test -w @iotbt/dashboard
```

Proxy (allowlist, token, header scartati, errori a monte, file statici,
configurazione) e logica di presentazione.
