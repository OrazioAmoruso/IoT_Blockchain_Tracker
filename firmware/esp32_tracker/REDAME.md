# ESP32 Tracker Firmware (`W02-C`)

Firmware operativo per **Freenove ESP32-WROOM** con sensore a ultrasuoni **HC-SR04** conforme alle specifiche **P04** (`SENSOR_READING`, profilo `hc_echo_us`, JSON canonico, `SHA-256`, firma `Ed25519` RFC 8032) e **P06** (persistenza NVS atomica, consegna *at-least-once*, backpressure e separazione eventi/diagnostica).

---

## 1. Hardware e cablaggio

> **Attenzione:** staccare sempre il cavo USB prima di modificare i collegamenti. I GPIO dell'ESP32 lavorano a **3,3 V** e non tollerano i 5 V: il pin `ECHO` dell'HC-SR04 (5 V) deve **sempre** passare attraverso un partitore resistivo.

| Pin HC-SR04 (5 V) | Collegamento su Freenove ESP32-WROOM | Note |
| :--- | :--- | :--- |
| **VCC** | `5V` | Alimentazione 5 V da porta USB |
| **GND** | `GND` | Massa comune con sensore e partitore |
| **TRIG** | `GPIO 26` | Output 3,3 V diretto |
| **ECHO** | Partitore `R1 = 1 kΩ` / `R2 = 2 kΩ` → `GPIO 27` | Riduce il segnale da `5 V` a `~3,33 V` (in alternativa `R2 = 1,5 kΩ` → `3,0 V`, oppure due `1 kΩ` in serie) |

Schema del partitore su `ECHO`:

    HC-SR04 [ECHO (5 V)] ──[ R1 = 1 kΩ ]──┬──▶ ESP32 [GPIO 27 (~3,33 V)]
                                          │
                                    [ R2 = 2 kΩ ]
                                          │
                                         GND

---

## 2. Compilazione e flash (Arduino IDE)

### Dipendenze
* **Core schede:** `esp32` by Espressif Systems (collaudato su `4.0.0`).
* **Libreria crittografica:** `Crypto` by Rhys Weatherley (`0.4.0`, fornisce `Crypto.h`, `SHA256.h`, `Ed25519.h`).
* **Storage:** `Preferences` (inclusa nel core ESP32).

### Impostazioni scheda
* **Scheda:** `ESP32 Dev Module`
* **Upload Speed:** `921600`
* **Monitor Seriale:** `115200 baud`, terminatore **`Nuova riga (NL)`**

### Build di laboratorio vs build di demo
* In laboratorio `#define ALLOW_LAB_WIPE 1` abilita il comando `WIPE_LAB CONFIRM` per azzerare la NVS tra un test e l'altro.
* Prima della build definitiva di demo impostare **`#define ALLOW_LAB_WIPE 0`** e ricaricare lo sketch.

---

## 3. Contratto seriale (`SerialAdapter implements DeviceSource`)

* **Parametri linea:** `115200 baud`, `8N1`, UTF-8/ASCII.
* **Delimitatori:** il firmware trasmette righe terminate da **`\n` (`LF`)** e accetta sia `\n` sia `\r\n` in ingresso.

### Messaggi Device → Gateway
* **Righe evento (`{...}\n`):** uniche righe che iniziano con `{`. Contengono un singolo oggetto `SignedEvent` P04 canonico (`≤ 2048 B`, profilo `hc_echo_us`, `value ∈ [0..30000]`, `value = 0` per timeout eco, `timestamp_ms = 0`). Solo queste righe vanno restituite da `SerialAdapter.next()`.
* **Righe di controllo/stato (`#...\n`):** prefissi `#READY`, `#OK`, `#WARN`, `#ERR`, `#BACKPRESSURE`, `#STATUS`. Vanno ignorate dal parser eventi (eventualmente loggate in debug), insieme alle righe di boot ROM emesse dall'ESP32 al reset su porta COM.

### Comandi Gateway / Operatore → Device

| Comando | Risposta | Comportamento |
| :--- | :--- | :--- |
| `PROVISION <chain_id> <shipment_id> <device_id> <key_id> <session_id> <seed_hex>` | `#OK PROVISION pubkey=<64hex>` / `#ERR <CODE>` | Salva identità e seed Ed25519 (64 hex) in NVS. Rifiutato se già provisionato (`#ERR ALREADY_PROVISIONED`). **Non stampa mai il seed.** |
| `START` | `#OK START` / `#ERR <CODE>` | Avvia il campionamento periodico; se è presente un evento pendente in NVS lo ritrasmette subito prima di nuove misure. |
| `STOP` | `#OK STOP` / `#ERR <CODE>` | Sospende nuove letture mantenendo intatto lo stato in NVS. |
| `ACK <event_id>` | `#OK ACK <event_id>` o `#OK ACK_DUP <event_id>` | Conferma idempotente (`event_id` 64 hex minuscoli), da inviare **solo dopo commit SQLite** nel Gateway. Libera lo slot pendente senza mai far regredire `last_sequence`. |
| `STATUS` | `#STATUS state=... last_seq=... pending=... pubkey=...` | Restituisce stato corrente, parametri attivi e chiave pubblica derivata. |
| `SELFTEST` | `#OK SELFTEST` / `#ERR SELFTEST` | Riesegue il self-test P04 contro il vettore pubblico `vettori_p04.json`. |
| `INTERVAL <ms>` | `#OK INTERVAL <ms>` / `#ERR ...` | Imposta il periodo di campionamento (`1000..60000 ms`, default `15000 ms` come da P06 §5). |
| `WIPE_LAB CONFIRM` | `#OK WIPE_LAB` | Cancella il namespace NVS `iotbt_v1` e riporta lo stato a `UNPROVISIONED` (solo se `ALLOW_LAB_WIPE == 1`). |

---

## 4. Persistenza NVS e semantica *at-least-once*

* **Doppio slot atomico A/B:** namespace NVS `iotbt_v1`, chiavi `slot_a` e `slot_b`. Ogni record include `magic`, `version`, `generation` crescente, `CRC32` IEEE e verifica in rilettura dopo scrittura.
* **Buffer da 1 evento pendente:** il firmware persiste atomicamente `last_sequence` e l'evento firmato **prima** di inviare `{...}\n` su seriale.
* **Backpressure e ritrasmissione:** se non riceve `ACK <event_id>` entro **`3000 ms`**, emette `#BACKPRESSURE <event_id>` e ritrasmette **gli stessi identici byte** senza avanzare `sequence_number` né rifirmare.
* **Recovery post-blackout:** all'avvio esegue il self-test P04 e verifica `slot_a`/`slot_b`; se integri rientra in `IDLE` con `last_seq` e `pending` intatti. Se lo storage risulta corrotto o `sequence_number` raggiunge `4294967295`, entra in **`HALTED`** (`#ERR STORAGE_CORRUPT` / `#ERR SEQ_EXHAUSTED`) senza mai azzerare il contatore.

---

## 5. Sequenza operativa (collaudo / demo)

1. **Collegamento:** connettere l'ESP32 via USB e attendere `#READY state=UNPROVISIONED` (se la scheda contiene dati di un test precedente in laboratorio, inviare `WIPE_LAB CONFIRM`).
2. **Provisioning locale (fuori dal repository):** generare un seed Ed25519 casuale da 32 byte (64 caratteri hex) e inviare il comando:
   `PROVISION <chain_id> <shipment_id> <device_id> <key_id> <session_id> <seed_hex>`
   Copiare la `pubkey` restituita in `#OK PROVISION pubkey=...` e registrarla nella configurazione/genesis dei validatori. **Non committare mai il `seed_hex` nel repository né nei log.**
3. **Avvio tracciamento:** dopo la finalizzazione di `SHIPMENT_COLLECTED`, avviare il Gateway con `SerialAdapter` sulla porta COM della scheda (invio `START` → ingestione righe `{...}` → `ACK <event_id>` dopo commit SQLite).
4. **Arresto:** alla chiusura del Gateway (`close()`), inviare `STOP`.