# Decisione di fattibilità hardware (P06 / W01)

- **Progetto:** IoT-Blockchain Tracker — Gruppo 42
- **Esecutore prove:** Orazio Amoruso
- **Revisore:** Giovanni Natilla
- **Riferimenti:** `documentazione/specifiche/piano_hardware.md` (P06), `documentazione/specifiche/vettori_p04.json` (P04), `W01`

---

## 1. Ambiente e hardware verificati (H0)

- **Scheda:** ELEGOO UNO R3 (`ATMEGA328P-U`, 32.256 B Flash utilizzabili, 2.048 B SRAM, 1 KB EEPROM) su `COM3`
- **Sensore:** HC-SR04 (`Vcc / Trig / Echo / Gnd`) collegato su `5V`, `D9`, `D10`, `GND`
- **Toolchain Arduino:** Arduino IDE `1.8.19` (Windows Store `1.8.57.0`), core `Arduino AVR Boards 1.8.3`, libreria `Crypto 0.4.0` (*Rhys Weatherley's arduinolibs*)
- **Verifica indipendente su PC:** Node.js `v24.20.0` (`node:crypto`)

---

## 2. Sintesi delle evidenze sperimentali (H1–H3b)

### H1 — Acquisizione HC-SR04 (senza crittografia)
- **Risorse:** Flash `3.140 / 32.256 B` (9%), SRAM statica `196 / 2.048 B` (9%, `1.852 B` liberi).
- **Misure:** separazione netta tra coperchio chiuso (`876–985 µs`, ~15–16 cm) e aperto (`3.121 µs` e `8.138–8.289 µs`, ~53–142 cm).
- **Timeout:** confermata la presenza di `timeout` (`echo_us=0`) e riflessioni oblique (`870–13.522 µs`) con bersaglio assente o inclinato, coerente con la regola P02/P06 (timeout = misura indisponibile, non prova certa di apertura).

### H2–H3b — Interoperabilità P04, tempi e picco reale di SRAM (*stack painting*)
- **Interoperabilità crittografica:** **6/6 controlli `true`** su PC con `node:crypto` (`EVENT_ID`, `SIGNING_BYTES_HEX` da 396 byte, `PUBKEY`, `SIGNATURE`, ricalcolo ID e verifica firma).
- **Risorse e tempi misurati nello sketch minimo (solo crittografia, senza sensore/EEPROM/seriale):**

| Metrica (H3b su UNO R3) | Valore misurato | Valutazione |
| :--- | :--- | :--- |
| Flash occupata | `25.692 / 32.256 B` (79%) | Residui `6.564 B` |
| SRAM statica (buffer + chiavi + seriale) | `997 / 2.048 B` (48%) | Residui `1.051 B` |
| Picco stack `SHA-256` (`56 ms`) | `271 B` (`759 B` liberi) | Sostenibile |
| Picco stack `Ed25519::derivePublicKey` (`5.867 ms`) | `885 B` (`145 B` liberi) | Solo all'avvio / pre-calcolata |
| Picco stack `Ed25519::sign` (`6.018 ms`) | **`1.021 B`** | **Critico** |
| **Margine minimo reale di SRAM (`MIN_FREE_RAM_AFTER_SIGN`)** | **`9 byte` su `2.048`** | **Insostenibile (NO-GO)** |
| Tempo per evento (con `pubKey` pre-calcolata) | `~6,07 s` | Entro il budget P06 (`<= 12 s`) |

---

## 3. Verdetto tecnico sull'UNO R3: **NO-GO per il firmware completo**

Nonostante la firma Ed25519 produca byte identici al vettore P04, **9 byte di margine di SRAM** nello sketch isolato non consentono di integrare in sicurezza il firmware completo:
1. Mancano ancora acquisizione HC-SR04, journal/contatore su EEPROM, protocollo seriale `START`/`ACK` e gestione retry.
2. Il passaggio dal vettore corto (`door_raw`, `timestamp_ms: 0`) al payload reale (`hc_echo_us`, timestamp a 13 cifre o ID più lunghi) supera già i 9 byte residui.
3. Durante i ~6 secondi di firma, un singolo interrupt (seriale o timer) richiede 20–30 byte di stack, causando corruzione silenziosa della memoria o reset.

---

## 4. Opzioni e decisione condivisa

Spuntare l'opzione concordata tra Orazio e Giovanni:

- [ ] **Opzione A — Migrazione a ESP32 (firma mantenuta sul dispositivo)**
  - **Pro:** >512 KB SRAM, 4 MB Flash, storage NVS integrato, firma in decine di ms; preserva intatto il confine di fiducia P04/P06.
  - **Vincoli:** acquisto scheda (~13–22 €), setup toolchain ESP32/driver USB e partitore resistivo (es. 1 kΩ + 2 kΩ) sul pin `ECHO` dell'HC-SR04 per adattare i 5V ai GPIO 3,3V.
- [ ] **Opzione B — UNO R3 come solo sensore + firma sul Gateway (fallback a costo zero)**
  - **Pro:** nessuna spesa o attesa di spedizione; UNO R3 resta al 9% di Flash/SRAM; sviluppo concentrato subito su core, 4 nodi e dashboard.
  - **Vincoli:** cambia il confine di fiducia (la firma autentica il gateway, non il collegamento seriale dal sensore); aggiornamento esplicito della documentazione secondo quanto già concordato con i tutor.

### Esito registrato
- [x] Esito registrato (12/12/2026): **GO su Opzione A — Freenove ESP32-WROOM** (firma P04 sul dispositivo, persistenza NVS atomica A/B,   scartata Opzione B).

---

## 5. Verifica sperimentale Opzione A — ESP32 (Esito: GO)

**Data collaudo:** 12 dicembre 2026  
**Verdetto:** **GO su Opzione A (ESP32)** — Opzione B (firma sul gateway) definitivamente scartata.

### 5.1 Configurazione hardware e software validata

| Componente | Configurazione verificata |
| :--- | :--- |
| **Scheda MCU** | Freenove ESP32-WROOM (`ESP32-D0WD-V3` rev. v3.1, Dual Core 240 MHz, 4 MB Flash, USB-C su `COM5`) |
| **Sensore** | HC-SR04 (alimentazione `5V` da pin USB della board) |
| **Pinout GPIO** | `VCC → 5V`, `GND → GND`, `TRIG → GPIO 26`, `ECHO → partitore → GPIO 27` |
| **Adattamento livelli `ECHO`** | Partitore resistivo `R1 = 1 kΩ` / `R2 = 2 kΩ` (riduce l'impulso da `5 V` a `3,33 V`, entro il limite `3,3 V` dei GPIO ESP32) |
| **Toolchain e librerie** | Core `esp32 4.0.0`, libreria `Crypto 0.4.0` (Rhys Weatherley: `SHA256`, `Ed25519`), `Preferences` (NVS) |
| **Interfaccia seriale** | `115200 baud`, `8N1`, UTF-8/ASCII, delimitatore `\n` (`LF`) |

### 5.2 Confronto sperimentale UNO R3 vs ESP32-WROOM

| Metrica P04 / P06 | ELEGOO UNO R3 (H3b) | Freenove ESP32-WROOM (12/12/2026) | Esito |
| :--- | :--- | :--- | :--- |
| **Vettore P04 (`vettori_p04.json`)** | PASS (solo firma isolata) | **PASS** (`publicKey`, `event_id`, `signature`, `verify` — `signing_bytes` 396 B) | Conformità P04 100% |
| **Tempo derivazione chiave pubblica** | — | **`49,59 ms`** (`49591 µs`) | Solo al boot / provisioning |
| **Tempo firma `Ed25519::sign`** | — | **`50,31 ms`** (`50312 µs`) | **`0,34%`** del periodo `15 s` |
| **Durata max ciclo (sensore + firma)** | — | **`~80,31 ms`** (`30 ms` timeout eco + `50,31 ms` firma) | **`0,54%`** del periodo `15 s` (**margine `99,46%`**, requisito P06 `≥ 20%`) |
| **Memoria residua dopo `Ed25519::sign`** | `9 B` SRAM residua | **`336.776 B` free heap** + **`5.840 B` task stack free** | Ampio margine operativo |
| **Storage persistente integrato** | EEPROM esterna/limitata | **NVS integrata** (doppio slot atomico A/B con `version` + `CRC32`) | Recupero garantito post-reset |
| **Esito gate P06** | **NO-GO** | **GO** | **Opzione A adottata** |

### 5.3 Evidenze raccolte nelle tre prove su hardware

1. **Collaudo sensore HC-SR04 (`esp32_hcsr04_echo_test/esp32_hcsr04_echo_test.ino`):**
   * Timeout configurato a `30000 µs` (`value = 0` su assenza eco).
   * **Ostacolo vicino ("coperchio chiuso", ~4–16 cm):** letture tra `235 µs` e `953 µs`, con stabilità di `774–783 µs` (~13,4 cm, oscillazione ±5 µs).
   * **Ostacolo lontano / campo aperto ("coperchio aperto"):** letture tra `12.661 µs` e `25.368 µs`, oppure `0` (`TIMEOUT`).
   * Il margine netto tra stato chiuso e aperto conferma l'adeguatezza della soglia provvisoria `2000 µs` lato Dashboard.

2. **Self-test crittografico P04 (`esp32_p04_crypto_selftest/esp32_p04_crypto_selftest.ino`):**
   * Eseguito contro il vettore pubblico `vettori_p04.json` (RFC 8032 §7.1 TEST 1).
   * Tutti i controlli (`publicKey`, `event_id`, `signature`, verifica locale Ed25519) hanno restituito `PASS` con `336.776 B` di heap libero e `5.840 B` di stack residuo.

3. **Collaudo firmware operativo (`firmware/esp32_tracker/esp32_tracker.ino`):**
   * **Provisioning locale e derivazione chiave:** comando `PROVISION` su NVS con chiave pubblica derivata (`79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664`), senza mai esporre il seed su seriale.
   * **Emissione P04 e verifica esterna indipendente:** prodotti e verificati esternamente (JSON canonico esatto, `SHA-256` `event_id` e firma `Ed25519`) sia `sequence_number = 1` (`value = 3713`, `528 B`) sia `sequence_number = 2` (`value = 0` timeout sensore, `525 B`).
   * **Backpressure e recovery NVS:** senza `ACK`, ritrasmissione ogni `3 s` degli stessi identici byte preceduti da `#BACKPRESSURE <event_id>`. Dopo reset fisico (`POWERON_RESET`), ripristino automatico da NVS (`#READY state=IDLE last_seq=1 pending=<event_id>`) e ritrasmissione identica dopo `START`.
   * **ACK idempotente:** la ricezione di `ACK <event_id>` libera lo slot pendente senza far regredire `last_sequence`, emette `#WARN OVERRUN_AFTER_ACK` se il periodo è scaduto durante l'attesa e abilita la lettura successiva (`sequence_number = 2`).

### 5.4 Decisione architetturale risultante (`W02-C`)

* **Architettura confermata:** firma end-to-end sul dispositivo **ESP32-WROOM** (`firmware/esp32_tracker/`), invio di righe JSON P04 (`{...}\n`) su USB seriale `115200 8N1` separate dai messaggi di controllo (`#...`), integrazione lato Gateway tramite `SerialAdapter implements DeviceSource`.
* **Evidenze versionate nel repository:**
  * `firmware/prove_p06/esp32_hcsr04_echo_test/esp32_hcsr04_echo_test.ino`
  * `firmware/prove_p06/esp32_p04_crypto_selftest/esp32_p04_crypto_selftest.ino`
  * `firmware/esp32_tracker/esp32_tracker.ino`