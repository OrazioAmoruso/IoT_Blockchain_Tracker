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
- **Scelta confermata:** *(Opzione A / Opzione B)*
- **Data decisione:** `2026-12-__`
- **Prossimo passo assegnato a Orazio:** *(es. avvio core locale + ordine/setup ESP32 oppure adattamento sketch seriale UNO R3 e aggiornamento confine di fiducia)*