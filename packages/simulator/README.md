# Simulatore e client degli attori

## Dispositivo simulato

`SimulatedDevice` e `SimulatorAdapter` producono letture `SENSOR_READING`
firmate come l'ESP32 (profilo `hc_echo_us`), con journal persistente e
ritrasmissione degli stessi byte dopo un riavvio. Il gateway li usa come
`DeviceSource` con la sorgente `simulator` della sua configurazione.

## Client del ciclo di vita della spedizione

Firma e invia ai quattro nodi gli eventi degli attori organizzativi (P02, P04 §4):

| Comando | Evento | Firmato da |
| --- | --- | --- |
| `create --device <id> --session <id>` | `SHIPMENT_CREATED` | Produttore (V1) |
| `collect` | `SHIPMENT_COLLECTED` | Trasportatore (V2) |
| `receive --final <N\|auto>` | `SHIPMENT_RECEIVED` | Magazzino (V3) |
| `status` | — | stato locale della spedizione su ogni nodo |

Identità, chiavi e token vengono da `.demo-runtime/actors.private.json`,
generato da `node scripts/init-demo.mjs` (gitignorato: contiene semi privati
di demo, mai da versionare). Il file viene cercato risalendo dalla cartella
corrente; in alternativa `--actors <file>`.

```powershell
node scripts/init-demo.mjs --mode esp32 --port COM5 --esp32-pubkey <chiave pubblica della scheda>
# ... avvio di nodi, gateway e dashboard (docker compose / gateway sull'host)
npm.cmd run lifecycle -w @iotbt/simulator -- create --device DEV-ESP32 --session SESSION-001
npm.cmd run lifecycle -w @iotbt/simulator -- collect
# ... letture dalla scheda o dal simulatore
npm.cmd run lifecycle -w @iotbt/simulator -- status
npm.cmd run lifecycle -w @iotbt/simulator -- receive --final auto
```

Con il simulatore del Compose (`--mode sim`) usare `--device DEV-SIM --session SESSION-SIM-001`.
`--session` deve coincidere con la sessione configurata sul dispositivo; i nodi
rifiutano il riuso di una coppia dispositivo/sessione già usata.

- Ogni evento viene salvato in `.demo-runtime/outbox/` prima dell'invio.
  Rilanciare lo stesso comando ritrasmette gli stessi byte (i nodi rispondono
  duplicato) invece di firmare un nuovo evento con un altro timestamp. Un
  evento diverso per lo stesso passo richiede `--replace`.
- Invio ai quattro nodi con tentativi indipendenti sugli errori temporanei;
  il rifiuto di un nodo non ferma gli altri. Per ogni nodo viene mostrato
  l'esito (ricevuto, duplicato, in attesa con motivo, rifiutato, non raggiungibile).
- `receive --final auto` prende N dall'ultima lettura applicata nella vista
  locale del nodo del Magazzino (o del primo raggiungibile) e lo mostra.
  N resta una dichiarazione del Magazzino: non prova l'assenza di letture mai arrivate (P02).
- Gli stati mostrati sono viste locali: la finalizzazione arriverà con il consenso (W03-A).

## Test

```powershell
npm.cmd test -w @iotbt/simulator
```
