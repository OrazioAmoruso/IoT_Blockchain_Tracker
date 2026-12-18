# IoT-Blockchain Tracker

University project for **Software Architecture and Pattern Design (SAPD)** — Politecnico di Bari, **Group 42**.

**Authors:** Orazio Amoruso (Spokesperson), Giovanni Natilla.

End-to-end prototype for tamper-evident supply-chain tracking combining an **ESP32 + HC-SR04** edge device, an **Ed25519**-authenticated canonical protocol (**P04 / W01-B / W02-C**), a store-and-forward **Gateway**, four containerized **Validator Nodes**, a **Lifecycle CLI** with a persistent outbox, a read-only **React/Vite Dashboard**, and an isolated cryptographic verification library (**W03-A**).

---

## Architecture Overview

- **Edge Device (`firmware/esp32_tracker/`):** ESP32 microcontroller paired with an HC-SR04 ultrasonic sensor. Signs `SENSOR_READING` events on-device with **Ed25519** using P04 canonical JSON, maintains a monotonic sequence counter in NVS, and enforces at-least-once delivery over serial (`W02-C` protocol with 3 s retransmission until `ACK`).
- **Gateway (`packages/gateway/`):** Edge store-and-forward service backed by **SQLite**. Uses the `DeviceSource` adapter interface (`SerialAdapter` for real ESP32 hardware, `SimulatorAdapter` for hardware-free runs), persists events before sending `ACK`, and manages independent delivery queues to all four validators with exponential backoff, jitter, and `422` quarantine.
- **Validator Nodes (`packages/node/`):** Four independent nodes (`V1` Producer, `V2` Carrier, `V3` Warehouse, `V4` Inspector) built with Clean/Layered architecture (`domain`, `app`, `persistence`, `transport`, `crypto`), separate SQLite databases, strict P04 parsing, Ed25519 signature checks, and deterministic shipment state transitions.
- **Lifecycle CLI & Simulator (`packages/simulator/`):** Command-line client driving the shipment workflow (`SHIPMENT_CREATED` → `SHIPMENT_COLLECTED` → `SHIPMENT_RECEIVED`) with a persistent **Transactional Outbox** (`.demo-runtime/outbox`) so retries resend identical signed bytes without conflicts, plus a deterministic software device simulator.
- **Read-Only Dashboard (`packages/dashboard/`):** React + Vite frontend polling validator nodes and gateway diagnostics through a strict server-side reverse proxy (`buildProxy`) that whitelists `GET` routes and keeps bearer tokens out of the browser.
- **Shared Contracts & W03-A Verifiers (`packages/shared/`):** Canonical serializer, strict JSON parser, P04 event validators, and **W03-A** block/certificate verification library (genesis hash, fixed `INSPECTOR` proposer authentication, key rotation taking effect at `H+1`, 3/4 finality certificates, full chain verification, and event inclusion proofs).

### Scope & Transparency Note
The running multi-node stack executes **independent local validation** across all four validators (`V1`–`V4`), while block, key-rotation, and 3/4 finality certificate verification is implemented and tested as an isolated library in `@iotbt/shared` (`W03-A`). Inter-node consensus networking (proposer block gossip and vote exchange) is documented as future work.

---

## Prerequisites

- **Node.js** `24.x` (see `.nvmrc`) and **npm**
- **Docker** with Docker Compose v2 (for the 4 validator nodes, Dashboard, and optional simulated Gateway)
- *(Optional, for hardware mode)* **ESP32** flashed with `firmware/esp32_tracker/` and connected over USB serial (e.g., `COM5` on Windows)

---

## Build, Typecheck, and Automated Tests

From the repository root:

```powershell
npm ci
npm run build
npm run typecheck --workspaces --if-present
npm test
```

The automated test suite verifies **84 tests across 5 workspaces**:
- `@iotbt/shared`: **17** tests (P04 canonicalization/vectors + W03-A 4-block chain, key rotation `V4-K1 → V4-K2`, inclusion proofs, negative cases `N01`–`N08`)
- `@iotbt/node`: **15** tests (domain transitions, conflict retention, SQLite atomicity/rollback, HTTP integration)
- `@iotbt/gateway`: **30** tests (store-and-forward, `ACK` semantics, backoff/jitter, quarantine, `SerialAdapter` + `MockBinding`, real node integration)
- `@iotbt/simulator`: **13** tests (deterministic scenarios, journal recovery, lifecycle outbox, actor provisioning)
- `@iotbt/dashboard`: **9** tests (strict read-only proxy whitelist, credential isolation, UI state logic)

---

## Running the Demo

### Option A — Containerized Demo with Simulated Device (No Hardware Required)

1. Generate fresh runtime configs and credentials (gitignored in `.demo-runtime/`):
   ```powershell
   node scripts/init-demo.mjs --mode sim --force
   ```
2. Start the 4 validator nodes (`4001`–`4004`), Dashboard (`3000`), and simulated Gateway (`4100`):
   ```powershell
   docker compose --profile sim up -d --build
   docker compose --profile sim ps
   ```
3. Open the Dashboard at **`http://127.0.0.1:3000`**.
4. Drive the shipment lifecycle using the device/session IDs configured in `.demo-runtime/config/gateway-sim.json`:
   ```powershell
   npm.cmd run lifecycle -w @iotbt/simulator -- create --device <DEVICE_ID> --session <SESSION_ID>
   npm.cmd run lifecycle -w @iotbt/simulator -- collect
   # Wait for simulated readings to appear on V1–V4, then close the shipment:
   npm.cmd run lifecycle -w @iotbt/simulator -- receive --final auto
   npm.cmd run lifecycle -w @iotbt/simulator -- status
   ```
5. Tear down and wipe demo volumes when finished:
   ```powershell
   docker compose --profile sim down -v
   ```

### Option B — Full Hardware-in-the-Loop Demo (ESP32 on Windows Serial + Docker)

To avoid USB serial passthrough issues on Docker Desktop / WSL2, the 4 validators and Dashboard run in Docker while the Gateway runs natively on the Windows host bound to the ESP32 COM port.

1. Reset previous demo state and provision the ESP32 with a fresh CSPRNG keypair (`last_seq = 0`):
   ```powershell
   docker compose --profile sim down -v
   Remove-Item -Recurse -Force .demo-runtime -ErrorAction SilentlyContinue

   node firmware/esp32_tracker/tools/provision_esp32.mjs --port COM5 --wipe --chain iotbt-demo --shipment SPED-001 --device DEV-ESP32 --key-id DEV-ESP32-K1 --session SESSION-001
   ```
   Copy the `public_key_hex` printed at the end of provisioning.
2. Generate runtime configs referencing the provisioned ESP32 public key and start the 4 validators + Dashboard:
   ```powershell
   node scripts/init-demo.mjs --mode esp32 --port COM5 --esp32-pubkey <PUBKEY_HEX>
   docker compose up -d --build
   docker compose ps
   ```
3. Open **`http://127.0.0.1:3000`** and verify that `V1`–`V4` are online.
4. Create and collect the shipment (Terminal 1):
   ```powershell
   npm.cmd run lifecycle -w @iotbt/simulator -- create --device DEV-ESP32 --session SESSION-001
   npm.cmd run lifecycle -w @iotbt/simulator -- collect
   ```
5. Start the host Gateway connected to `COM5` (Terminal 2):
   ```powershell
   $env:GATEWAY_CONFIG_PATH = (Resolve-Path .demo-runtime\config\gateway-host.json).Path
   npm --workspace @iotbt/gateway run dev
   ```
   Live HC-SR04 readings signed by the ESP32 stream through the Gateway to `V1`–`V4` and appear on the Dashboard.
6. Stop the Gateway with **`Ctrl + C`** (sends `STOP` to the ESP32), then close the shipment (Terminal 1):
   ```powershell
   npm.cmd run lifecycle -w @iotbt/simulator -- receive --final auto
   npm.cmd run lifecycle -w @iotbt/simulator -- status
   ```
   All four validators converge to **`RICEVUTA`**.

---

## Repository Structure

```text
packages/
  shared/                      Canonical JSON (P04), event/block schemas, W03-A verifiers
  node/                        Validator node (Clean Architecture, SQLite, Fastify HTTP)
  gateway/                     Store-and-forward Gateway, SerialAdapter, SQLite buffer, retry/backoff
  simulator/                   Deterministic device simulator + shipment lifecycle CLI & outbox
  dashboard/                   React/Vite UI + strict read-only reverse proxy
firmware/
  esp32_tracker/               ESP32 firmware (Ed25519 + HC-SR04 + W02-C serial) & provisioning tools
  prove_p06/                   Hardware feasibility decision record (P06)
scripts/
  init-demo.mjs                Generates local demo configs, tokens, and actor keypairs (.demo-runtime/)
documentazione/                Specifications (P02–P06, W01-B), test vectors, and architectural reports
Dockerfile                     Multi-workspace Node 24 image for validators, Dashboard, and sim Gateway
docker-compose.yml             4-validator stack, Dashboard, and optional --profile sim Gateway
```

---

## Documentation & Specifications

- [Documentation Index](documentazione/README.md)
- [Specifications Index (P02–P06, W01-B)](documentazione/specifiche/README.md)
- [Events & Signatures (P04)](documentazione/specifiche/eventi_firme.md)
- [Blocks, Proposals & Certificates (W01-B)](documentazione/specifiche/blocchi_proposte.md)
- [HTTP API Contracts (P05)](documentazione/specifiche/api.md)
- [ESP32 Firmware & Serial Tools](firmware/esp32_tracker/README.md)
- [Hardware Decision Record (P06)](firmware/prove_p06/decisione_hardware_p06.md)
- [Collaboration & Contribution Guide](CONTRIBUTING.md)