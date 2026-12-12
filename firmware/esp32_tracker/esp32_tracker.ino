#include <Arduino.h>
#include <Preferences.h>
#include <Crypto.h>
#include <SHA256.h>
#include <Ed25519.h>
#include <cstring>
#include <cstdio>
#include <cstdlib>

// ============================================================================
// IoT-Blockchain-Tracker — Firmware ESP32 (W02-C, P04 + P06)
// Board: Freenove ESP32-WROOM | Sensore: HC-SR04 (5V + partitore su ECHO)
// ============================================================================

// Impostare a 0 nella build finale di demo per disabilitare WIPE_LAB CONFIRM
#define ALLOW_LAB_WIPE 1

constexpr int PIN_TRIG = 26;
constexpr int PIN_ECHO = 27;

constexpr uint32_t ECHO_TIMEOUT_US            = 30000UL;
constexpr uint32_t MIN_SENSOR_COOLDOWN_MS     = 65UL;      // P06: > 60 ms tra misure
constexpr uint32_t DEFAULT_SAMPLE_INTERVAL_MS = 15000UL;   // P06 §5: 15 s
constexpr uint32_t MIN_SAMPLE_INTERVAL_MS     = 1000UL;
constexpr uint32_t MAX_SAMPLE_INTERVAL_MS     = 60000UL;
constexpr uint32_t RETRANSMIT_INTERVAL_MS     = 3000UL;    // Backpressure retry

constexpr uint32_t RECORD_MAGIC   = 0x494F5442UL; // "IOTB"
constexpr uint16_t RECORD_VERSION = 1;
constexpr uint16_t FLAG_PROVISIONED = 0x0001;
constexpr uint16_t FLAG_HAS_PENDING = 0x0002;

constexpr char NVS_NAMESPACE[] = "iotbt_v1";
constexpr char NVS_SLOT_A[]    = "slot_a";
constexpr char NVS_SLOT_B[]    = "slot_b";
constexpr char PROFILE_ID[]    = "hc_echo_us";

// Vettore RFC 8032 / P04 (vettori_p04.json — solo per self-test, mai chiave operativa)
static const char* TEST_SEED_HEX =
  "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60";
static const char* EXPECTED_PUB_HEX =
  "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a";
static const char* TEST_BODY =
  "{\"author_id\":\"DEV-001\",\"chain_id\":\"iotbt-demo\",\"event_type\":\"SENSOR_READING\","
  "\"key_id\":\"DEV-001-K1\",\"payload\":{\"device_id\":\"DEV-001\",\"measurement_profile_id\":\"door_raw\","
  "\"sequence_number\":1,\"session_id\":\"SESSION-001\",\"value\":512},\"schema_version\":1,"
  "\"shipment_id\":\"SPED-001\",\"timestamp_ms\":0}";
static const char* EXPECTED_EVENT_ID =
  "f6054d18b88368fb29ce49c0564207c715cdcbb55abcf43169f7c31b4bd07898";
static const char* EXPECTED_SIGNATURE =
  "2b21e35be0f03081957ccc2046fff66c20e3610a50bb167dc9f43fee4c2393d3"
  "0a12be4959f7dae130a4f4e7e5aa85d81bdaedc5bd9d9fca388521ac63946300";

enum TrackerState : uint8_t {
  STATE_UNPROVISIONED = 0,
  STATE_IDLE          = 1,
  STATE_RUNNING       = 2,
  STATE_WAIT_ACK      = 3,
  STATE_HALTED        = 4
};

struct TrackerRecord {
  uint32_t magic;
  uint16_t version;
  uint16_t flags;
  uint32_t generation;

  char chain_id[33];
  char shipment_id[33];
  char device_id[33];
  char key_id[33];
  char session_id[33];
  char profile_id[33];

  uint8_t  seed[32];            // Mai stampato su seriale
  uint32_t last_sequence;       // Monotono crescente (0..4294967295)

  // Unico slot pendente: conserva i campi esatti per ritrasmissione lossless
  uint32_t pending_sequence;
  uint32_t pending_value;
  uint64_t pending_timestamp_ms;
  uint8_t  pending_event_id[32];
  uint8_t  pending_signature[64];

  uint32_t crc32;               // CRC32 IEEE di tutti i byte precedenti
};

// Stato globale (buffer statici per zero frammentazione heap)
static Preferences   gPrefs;
static TrackerRecord gRec;
static int8_t        gActiveSlot = -1; // -1 = nessuno, 0 = slot_a, 1 = slot_b
static uint8_t       gPubKey[32];
static char          gPubKeyHex[65];
static TrackerState  gState = STATE_UNPROVISIONED;

static uint32_t gSampleIntervalMs = DEFAULT_SAMPLE_INTERVAL_MS;
static uint32_t gNextSampleAtMs   = 0;
static uint32_t gLastTxAtMs       = 0;
static uint32_t gLastMeasureAtMs  = 0;

static char gBodyBuf[640];
static char gSigningBuf[768];
static char gEventBuf[1024];

constexpr size_t LINE_BUF_SIZE = 384;
static char   gLineBuf[LINE_BUF_SIZE];
static size_t gLineLen = 0;
static bool   gLineOverflow = false;

// ============================================================================
// Utility: CRC32, Hex, Validazione ID P04
// ============================================================================

static uint32_t computeCrc32(const uint8_t* data, size_t len) {
  uint32_t crc = 0xFFFFFFFFUL;
  for (size_t i = 0; i < len; i++) {
    crc ^= data[i];
    for (int b = 0; b < 8; b++) {
      crc = (crc & 1UL) ? ((crc >> 1) ^ 0xEDB88320UL) : (crc >> 1);
    }
  }
  return ~crc;
}

static uint32_t recordCrc(const TrackerRecord& r) {
  return computeCrc32(reinterpret_cast<const uint8_t*>(&r), offsetof(TrackerRecord, crc32));
}

static int hexNibble(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static bool hexToBytes(const char* hex, uint8_t* out, size_t outLen, bool strictLower) {
  if (!hex || strlen(hex) != outLen * 2) return false;
  for (size_t i = 0; i < outLen; i++) {
    char cHi = hex[2 * i];
    char cLo = hex[2 * i + 1];
    if (strictLower) {
      if ((cHi >= 'A' && cHi <= 'F') || (cLo >= 'A' && cLo <= 'F')) return false;
    }
    int hi = hexNibble(cHi);
    int lo = hexNibble(cLo);
    if (hi < 0 || lo < 0) return false;
    out[i] = static_cast<uint8_t>((hi << 4) | lo);
  }
  return true;
}

static void bytesToHexLower(const uint8_t* in, size_t len, char* out) {
  static const char HEX_CHARS[] = "0123456789abcdef";
  for (size_t i = 0; i < len; i++) {
    out[2 * i]     = HEX_CHARS[(in[i] >> 4) & 0x0F];
    out[2 * i + 1] = HEX_CHARS[in[i] & 0x0F];
  }
  out[2 * len] = '\0';
}

// P04 ID: ^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$
static bool isValidP04Id(const char* s) {
  if (!s) return false;
  size_t len = strnlen(s, 33);
  if (len < 1 || len > 32) return false;
  auto isAlnum = [](char c) {
    return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
  };
  if (!isAlnum(s[0])) return false;
  for (size_t i = 1; i < len; i++) {
    char c = s[i];
    if (!isAlnum(c) && c != '_' && c != '-') return false;
  }
  return true;
}

static bool isNulTerminated(const char* arr, size_t cap) {
  for (size_t i = 0; i < cap; i++) {
    if (arr[i] == '\0') return true;
  }
  return false;
}

static const char* stateName(TrackerState st) {
  switch (st) {
    case STATE_UNPROVISIONED: return "UNPROVISIONED";
    case STATE_IDLE:          return "IDLE";
    case STATE_RUNNING:       return "RUNNING";
    case STATE_WAIT_ACK:      return "WAIT_ACK";
    case STATE_HALTED:        return "HALTED";
    default:                  return "UNKNOWN";
  }
}

static void enterHalted(const char* code) {
  gState = STATE_HALTED;
  Serial.printf("#ERR %s\n", code);
}

// ============================================================================
// Self-Test Crittografico P04 (vettori_p04.json)
// ============================================================================

static bool runP04SelfTest() {
  uint8_t seed[32], pub[32], hash[32], sig[64];
  char pubHex[65], idHex[65], sigHex[129];

  if (!hexToBytes(TEST_SEED_HEX, seed, 32, true)) return false;
  Ed25519::derivePublicKey(pub, seed);
  bytesToHexLower(pub, 32, pubHex);
  if (strcmp(pubHex, EXPECTED_PUB_HEX) != 0) return false;

  SHA256 sha;
  sha.reset();
  static const char ID_PREFIX[] = "IOTBT/EVENT-ID/V1\n";
  sha.update(ID_PREFIX, sizeof(ID_PREFIX) - 1);
  sha.update(TEST_BODY, strlen(TEST_BODY));
  sha.finalize(hash, 32);
  bytesToHexLower(hash, 32, idHex);
  if (strcmp(idHex, EXPECTED_EVENT_ID) != 0) return false;

  int n = snprintf(
    gSigningBuf,
    sizeof(gSigningBuf),
    "IOTBT/EVENT-SIGN/V1\n{\"body\":%s,\"event_id\":\"%s\"}",
    TEST_BODY,
    idHex
  );
  if (n <= 0 || static_cast<size_t>(n) >= sizeof(gSigningBuf)) return false;

  Ed25519::sign(sig, seed, pub, gSigningBuf, static_cast<size_t>(n));
  bytesToHexLower(sig, 64, sigHex);
  if (strcmp(sigHex, EXPECTED_SIGNATURE) != 0) return false;

  return Ed25519::verify(sig, pub, gSigningBuf, static_cast<size_t>(n));
}

// ============================================================================
// Persistenza NVS Atomica a Doppio Slot A/B
// ============================================================================

static bool validateRecord(const TrackerRecord& r) {
  if (r.magic != RECORD_MAGIC) return false;
  if (r.version != RECORD_VERSION) return false;
  if (r.generation == 0) return false;
  if ((r.flags & FLAG_PROVISIONED) == 0) return false;
  if (recordCrc(r) != r.crc32) return false;

  if (!isNulTerminated(r.chain_id, sizeof(r.chain_id))) return false;
  if (!isNulTerminated(r.shipment_id, sizeof(r.shipment_id))) return false;
  if (!isNulTerminated(r.device_id, sizeof(r.device_id))) return false;
  if (!isNulTerminated(r.key_id, sizeof(r.key_id))) return false;
  if (!isNulTerminated(r.session_id, sizeof(r.session_id))) return false;
  if (!isNulTerminated(r.profile_id, sizeof(r.profile_id))) return false;

  if (!isValidP04Id(r.chain_id)) return false;
  if (!isValidP04Id(r.shipment_id)) return false;
  if (!isValidP04Id(r.device_id)) return false;
  if (!isValidP04Id(r.key_id)) return false;
  if (!isValidP04Id(r.session_id)) return false;
  if (strcmp(r.profile_id, PROFILE_ID) != 0) return false;

  if ((r.flags & FLAG_HAS_PENDING) != 0) {
    if (r.last_sequence == 0) return false;
    if (r.pending_sequence != r.last_sequence) return false;
    if (r.pending_value > ECHO_TIMEOUT_US) return false;
  }
  return true;
}

static bool sameIdentity(const TrackerRecord& a, const TrackerRecord& b) {
  return strcmp(a.chain_id, b.chain_id) == 0 &&
         strcmp(a.shipment_id, b.shipment_id) == 0 &&
         strcmp(a.device_id, b.device_id) == 0 &&
         strcmp(a.key_id, b.key_id) == 0 &&
         strcmp(a.session_id, b.session_id) == 0 &&
         strcmp(a.profile_id, b.profile_id) == 0 &&
         memcmp(a.seed, b.seed, 32) == 0;
}

static void loadNvsSlot(const char* key, TrackerRecord& out, bool& exists, bool& valid) {
  exists = gPrefs.isKey(key);
  valid = false;
  if (!exists) return;

  size_t len = gPrefs.getBytesLength(key);
  if (len != sizeof(TrackerRecord)) return;

  size_t got = gPrefs.getBytes(key, &out, sizeof(TrackerRecord));
  if (got != sizeof(TrackerRecord)) return;

  valid = validateRecord(out);
}

static bool commitRecord(const TrackerRecord& candidate) {
  TrackerRecord nextRec = candidate;
  nextRec.magic      = RECORD_MAGIC;
  nextRec.version    = RECORD_VERSION;
  nextRec.generation = (gActiveSlot < 0) ? 1UL : (gRec.generation + 1UL);
  nextRec.crc32      = recordCrc(nextRec);

  int8_t targetSlot = (gActiveSlot < 0) ? 0 : (1 - gActiveSlot);
  const char* slotKey = (targetSlot == 0) ? NVS_SLOT_A : NVS_SLOT_B;

  size_t written = gPrefs.putBytes(slotKey, &nextRec, sizeof(TrackerRecord));
  if (written != sizeof(TrackerRecord)) return false;

  // Verifica in rilettura
  TrackerRecord verifyRec;
  size_t readBack = gPrefs.getBytes(slotKey, &verifyRec, sizeof(TrackerRecord));
  if (readBack != sizeof(TrackerRecord)) return false;
  if (memcmp(&nextRec, &verifyRec, sizeof(TrackerRecord)) != 0) return false;

  gRec = nextRec;
  gActiveSlot = targetSlot;
  return true;
}

static void deriveActivePublicKey() {
  Ed25519::derivePublicKey(gPubKey, gRec.seed);
  bytesToHexLower(gPubKey, 32, gPubKeyHex);
}

static void bootRecoveryFromNvs() {
  TrackerRecord recA, recB;
  bool existsA = false, validA = false;
  bool existsB = false, validB = false;

  loadNvsSlot(NVS_SLOT_A, recA, existsA, validA);
  loadNvsSlot(NVS_SLOT_B, recB, existsB, validB);

  if (!existsA && !existsB) {
    memset(&gRec, 0, sizeof(gRec));
    gActiveSlot = -1;
    gPubKeyHex[0] = '\0';
    gState = STATE_UNPROVISIONED;
    return;
  }

  if (validA && validB) {
    if (!sameIdentity(recA, recB)) {
      enterHalted("STORAGE_CORRUPT");
      return;
    }
    uint32_t diff = (recA.generation > recB.generation)
                      ? (recA.generation - recB.generation)
                      : (recB.generation - recA.generation);
    if (diff != 1UL) {
      enterHalted("STORAGE_CORRUPT");
      return;
    }
    if (recA.generation > recB.generation) {
      gRec = recA;
      gActiveSlot = 0;
    } else {
      gRec = recB;
      gActiveSlot = 1;
    }
  } else if (validA) {
    if (existsB) Serial.println("#WARN RECOVERY_FALLBACK_SLOT_A");
    gRec = recA;
    gActiveSlot = 0;
  } else if (validB) {
    if (existsA) Serial.println("#WARN RECOVERY_FALLBACK_SLOT_B");
    gRec = recB;
    gActiveSlot = 1;
  } else {
    enterHalted("STORAGE_CORRUPT");
    return;
  }

  deriveActivePublicKey();
  gState = STATE_IDLE;
}

// ============================================================================
// Costruzione JSON Canonico P04, Firma ed Emissione Seriale
// ============================================================================

static int buildCanonicalBody(
  char* outBuf,
  size_t outSize,
  const TrackerRecord& r,
  uint32_t seq,
  uint32_t value,
  uint64_t timestampMs
) {
  // Chiavi rigorosamente in ordine ASCII crescente:
  // body:    author_id, chain_id, event_type, key_id, payload, schema_version, shipment_id, timestamp_ms
  // payload: device_id, measurement_profile_id, sequence_number, session_id, value
  int n = snprintf(
    outBuf,
    outSize,
    "{\"author_id\":\"%s\",\"chain_id\":\"%s\",\"event_type\":\"SENSOR_READING\","
    "\"key_id\":\"%s\",\"payload\":{\"device_id\":\"%s\",\"measurement_profile_id\":\"%s\","
    "\"sequence_number\":%lu,\"session_id\":\"%s\",\"value\":%lu},\"schema_version\":1,"
    "\"shipment_id\":\"%s\",\"timestamp_ms\":%llu}",
    r.device_id,
    r.chain_id,
    r.key_id,
    r.device_id,
    r.profile_id,
    static_cast<unsigned long>(seq),
    r.session_id,
    static_cast<unsigned long>(value),
    r.shipment_id,
    static_cast<unsigned long long>(timestampMs)
  );
  if (n <= 0 || static_cast<size_t>(n) >= outSize) return -1;
  return n;
}

static bool emitPendingEvent() {
  if ((gRec.flags & FLAG_HAS_PENDING) == 0) return false;

  int bodyLen = buildCanonicalBody(
    gBodyBuf,
    sizeof(gBodyBuf),
    gRec,
    gRec.pending_sequence,
    gRec.pending_value,
    gRec.pending_timestamp_ms
  );
  if (bodyLen <= 0) {
    enterHalted("SERIALIZE_ERROR");
    return false;
  }

  char idHex[65];
  char sigHex[129];
  bytesToHexLower(gRec.pending_event_id, 32, idHex);
  bytesToHexLower(gRec.pending_signature, 64, sigHex);

  int evLen = snprintf(
    gEventBuf,
    sizeof(gEventBuf),
    "{\"body\":%s,\"event_id\":\"%s\",\"signature\":\"%s\"}",
    gBodyBuf,
    idHex,
    sigHex
  );
  if (evLen <= 0 || static_cast<size_t>(evLen) >= sizeof(gEventBuf) || evLen > 2048) {
    enterHalted("EVENT_TOO_LARGE");
    return false;
  }

  // Riga evento pura: inizia con '{', termina con LF ('\n')
  Serial.write(reinterpret_cast<const uint8_t*>(gEventBuf), static_cast<size_t>(evLen));
  Serial.write('\n');
  gLastTxAtMs = millis();
  return true;
}

// ============================================================================
// Acquisizione HC-SR04 + Firma + Commit NVS Atomico
// ============================================================================

static uint32_t readHcEchoUs() {
  uint32_t now = millis();
  if (gLastMeasureAtMs != 0 && (now - gLastMeasureAtMs) < MIN_SENSOR_COOLDOWN_MS) {
    delay(MIN_SENSOR_COOLDOWN_MS - (now - gLastMeasureAtMs));
  }

  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(4);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);

  unsigned long echoUs = pulseIn(PIN_ECHO, HIGH, ECHO_TIMEOUT_US);
  gLastMeasureAtMs = millis();

  // Enforce stretto del profilo hc_echo_us: [0..30000] (0 = timeout / nessun eco)
  if (echoUs > ECHO_TIMEOUT_US) {
    echoUs = 0UL;
  }
  return static_cast<uint32_t>(echoUs);
}

static void produceAndEmitNextReading() {
  if (gRec.last_sequence == 0xFFFFFFFFUL) {
    enterHalted("SEQ_EXHAUSTED");
    return;
  }

  uint32_t cycleStartMs = millis();
  uint32_t nextSeq      = gRec.last_sequence + 1UL;
  uint32_t valueUs      = readHcEchoUs();
  uint64_t tsMs         = 0ULL; // P04: 0 quando ora Unix non disponibile (mai millis!)

  int bodyLen = buildCanonicalBody(gBodyBuf, sizeof(gBodyBuf), gRec, nextSeq, valueUs, tsMs);
  if (bodyLen <= 0) {
    enterHalted("SERIALIZE_ERROR");
    return;
  }

  // 1. event_id = SHA256("IOTBT/EVENT-ID/V1\n" || C(body))
  uint8_t eventIdBytes[32];
  char eventIdHex[65];
  SHA256 sha;
  sha.reset();
  static const char ID_PREFIX[] = "IOTBT/EVENT-ID/V1\n";
  sha.update(ID_PREFIX, sizeof(ID_PREFIX) - 1);
  sha.update(gBodyBuf, static_cast<size_t>(bodyLen));
  sha.finalize(eventIdBytes, 32);
  bytesToHexLower(eventIdBytes, 32, eventIdHex);

  // 2. signing_bytes = "IOTBT/EVENT-SIGN/V1\n" || C({"body":..., "event_id":...})
  int signLen = snprintf(
    gSigningBuf,
    sizeof(gSigningBuf),
    "IOTBT/EVENT-SIGN/V1\n{\"body\":%s,\"event_id\":\"%s\"}",
    gBodyBuf,
    eventIdHex
  );
  if (signLen <= 0 || static_cast<size_t>(signLen) >= sizeof(gSigningBuf)) {
    enterHalted("SERIALIZE_ERROR");
    return;
  }

  // 3. Firma Ed25519 puro
  uint8_t sigBytes[64];
  Ed25519::sign(sigBytes, gRec.seed, gPubKey, gSigningBuf, static_cast<size_t>(signLen));

  // 4. Commit atomico NVS PRIMA della trasmissione seriale (P04 §5 / P06 §6)
  TrackerRecord nextRec = gRec;
  nextRec.flags               |= FLAG_HAS_PENDING;
  nextRec.last_sequence        = nextSeq;
  nextRec.pending_sequence     = nextSeq;
  nextRec.pending_value        = valueUs;
  nextRec.pending_timestamp_ms = tsMs;
  memcpy(nextRec.pending_event_id, eventIdBytes, 32);
  memcpy(nextRec.pending_signature, sigBytes, 64);

  if (!commitRecord(nextRec)) {
    enterHalted("NVS_COMMIT_FAILED");
    return;
  }

  uint32_t elapsedMs = millis() - cycleStartMs;
  if (elapsedMs > gSampleIntervalMs) {
    Serial.printf("#WARN OVERRUN cycle_ms=%lu interval_ms=%lu\n",
                  static_cast<unsigned long>(elapsedMs),
                  static_cast<unsigned long>(gSampleIntervalMs));
  }

  // 5. Emissione evento su seriale e attesa ACK
  if (emitPendingEvent()) {
    gState = STATE_WAIT_ACK;
    gNextSampleAtMs = cycleStartMs + gSampleIntervalMs;
  }
}

// ============================================================================
// Gestione Comandi Seriali
// ============================================================================

static void printStatus() {
  if (gState == STATE_UNPROVISIONED) {
    Serial.printf("#STATUS state=UNPROVISIONED interval_ms=%lu\n",
                  static_cast<unsigned long>(gSampleIntervalMs));
    return;
  }
  char pendingHex[65];
  if ((gRec.flags & FLAG_HAS_PENDING) != 0) {
    bytesToHexLower(gRec.pending_event_id, 32, pendingHex);
  } else {
    strcpy(pendingHex, "none");
  }
  Serial.printf(
    "#STATUS state=%s chain_id=%s shipment_id=%s device_id=%s key_id=%s session_id=%s "
    "last_seq=%lu pending=%s interval_ms=%lu pubkey=%s\n",
    stateName(gState),
    gRec.chain_id,
    gRec.shipment_id,
    gRec.device_id,
    gRec.key_id,
    gRec.session_id,
    static_cast<unsigned long>(gRec.last_sequence),
    pendingHex,
    static_cast<unsigned long>(gSampleIntervalMs),
    gPubKeyHex
  );
}

static void handleProvision(char* args) {
  if (gState == STATE_HALTED) {
    Serial.println("#ERR HALTED");
    return;
  }
  if (gState != STATE_UNPROVISIONED) {
    Serial.println("#ERR ALREADY_PROVISIONED");
    return;
  }

  // PROVISION <chain_id> <shipment_id> <device_id> <key_id> <session_id> <seed_hex>
  char* tok[6];
  char* savePtr = nullptr;
  for (int i = 0; i < 6; i++) {
    tok[i] = strtok_r(i == 0 ? args : nullptr, " ", &savePtr);
    if (!tok[i]) {
      Serial.println("#ERR BAD_PROVISION_ARGS");
      return;
    }
  }
  if (strtok_r(nullptr, " ", &savePtr) != nullptr) {
    Serial.println("#ERR BAD_PROVISION_ARGS");
    return;
  }

  for (int i = 0; i < 5; i++) {
    if (!isValidP04Id(tok[i])) {
      Serial.println("#ERR INVALID_ID");
      return;
    }
  }

  uint8_t seed[32];
  if (!hexToBytes(tok[5], seed, 32, false)) {
    Serial.println("#ERR INVALID_SEED");
    return;
  }

  TrackerRecord initRec;
  memset(&initRec, 0, sizeof(initRec));
  initRec.flags = FLAG_PROVISIONED;
  strncpy(initRec.chain_id,    tok[0], 32);
  strncpy(initRec.shipment_id, tok[1], 32);
  strncpy(initRec.device_id,   tok[2], 32);
  strncpy(initRec.key_id,      tok[3], 32);
  strncpy(initRec.session_id,  tok[4], 32);
  strncpy(initRec.profile_id,  PROFILE_ID, 32);
  memcpy(initRec.seed, seed, 32);
  initRec.last_sequence = 0;

  if (!commitRecord(initRec)) {
    enterHalted("NVS_COMMIT_FAILED");
    return;
  }

  deriveActivePublicKey();
  gState = STATE_IDLE;
  Serial.printf("#OK PROVISION pubkey=%s\n", gPubKeyHex);
}

static void handleAck(const char* arg) {
  if (gState == STATE_HALTED) {
    Serial.println("#ERR HALTED");
    return;
  }
  if (gState == STATE_UNPROVISIONED) {
    Serial.println("#ERR NOT_PROVISIONED");
    return;
  }

  uint8_t ackId[32];
  if (!arg || !hexToBytes(arg, ackId, 32, true)) {
    Serial.println("#ERR BAD_ACK_FORMAT");
    return;
  }

  // ACK sul pendente corrente: libera lo slot senza far regredire last_sequence
  if ((gRec.flags & FLAG_HAS_PENDING) != 0 &&
      memcmp(gRec.pending_event_id, ackId, 32) == 0) {
    TrackerRecord nextRec = gRec;
    nextRec.flags &= static_cast<uint16_t>(~FLAG_HAS_PENDING);
    nextRec.pending_sequence     = 0;
    nextRec.pending_value        = 0;
    nextRec.pending_timestamp_ms = 0;
    memset(nextRec.pending_event_id, 0, 32);
    memset(nextRec.pending_signature, 0, 64);

    if (!commitRecord(nextRec)) {
      enterHalted("NVS_COMMIT_FAILED");
      return;
    }

    Serial.printf("#OK ACK %s\n", arg);

    if (gState == STATE_WAIT_ACK) {
      gState = STATE_RUNNING;
      uint32_t now = millis();
      if (static_cast<int32_t>(now - gNextSampleAtMs) > 0) {
        Serial.println("#WARN OVERRUN_AFTER_ACK");
        gNextSampleAtMs = now;
      }
    }
    return;
  }

  // Idempotenza: ACK ripetuto o per evento già confermato non altera stato né contatore
  Serial.printf("#OK ACK_DUP %s\n", arg);
}

static void handleStart() {
  if (gState == STATE_HALTED) {
    Serial.println("#ERR HALTED");
    return;
  }
  if (gState == STATE_UNPROVISIONED) {
    Serial.println("#ERR NOT_PROVISIONED");
    return;
  }
  if (gState == STATE_RUNNING || gState == STATE_WAIT_ACK) {
    Serial.println("#OK START");
    return;
  }

  Serial.println("#OK START");
  if ((gRec.flags & FLAG_HAS_PENDING) != 0) {
    // Recovery pendente da NVS: ritrasmette gli stessi identici byte
    gState = STATE_WAIT_ACK;
    gNextSampleAtMs = millis() + gSampleIntervalMs;
    emitPendingEvent();
  } else {
    gState = STATE_RUNNING;
    gNextSampleAtMs = millis(); // Prima lettura subito dopo START
  }
}

static void handleStop() {
  if (gState == STATE_HALTED) {
    Serial.println("#ERR HALTED");
    return;
  }
  if (gState == STATE_UNPROVISIONED) {
    Serial.println("#ERR NOT_PROVISIONED");
    return;
  }
  gState = STATE_IDLE;
  Serial.println("#OK STOP");
}

static void handleInterval(const char* arg) {
  if (!arg || *arg == '\0') {
    Serial.println("#ERR BAD_INTERVAL");
    return;
  }
  char* endPtr = nullptr;
  unsigned long val = strtoul(arg, &endPtr, 10);
  if (*endPtr != '\0' || val < MIN_SAMPLE_INTERVAL_MS || val > MAX_SAMPLE_INTERVAL_MS) {
    Serial.printf("#ERR INTERVAL_RANGE %lu..%lu\n",
                  static_cast<unsigned long>(MIN_SAMPLE_INTERVAL_MS),
                  static_cast<unsigned long>(MAX_SAMPLE_INTERVAL_MS));
    return;
  }
  gSampleIntervalMs = static_cast<uint32_t>(val);
  Serial.printf("#OK INTERVAL %lu\n", static_cast<unsigned long>(gSampleIntervalMs));
}

static void processCommandLine(char* line) {
  if (line[0] == '\0') return;

  if (strcmp(line, "START") == 0) {
    handleStart();
  } else if (strcmp(line, "STOP") == 0) {
    handleStop();
  } else if (strcmp(line, "STATUS") == 0) {
    printStatus();
  } else if (strcmp(line, "SELFTEST") == 0) {
    Serial.println(runP04SelfTest() ? "#OK SELFTEST" : "#ERR SELFTEST");
  } else if (strncmp(line, "ACK ", 4) == 0) {
    handleAck(line + 4);
  } else if (strncmp(line, "PROVISION ", 10) == 0) {
    handleProvision(line + 10);
  } else if (strncmp(line, "INTERVAL ", 9) == 0) {
    handleInterval(line + 9);
  }
#if ALLOW_LAB_WIPE
  else if (strcmp(line, "WIPE_LAB CONFIRM") == 0) {
    gPrefs.clear();
    memset(&gRec, 0, sizeof(gRec));
    memset(gPubKey, 0, sizeof(gPubKey));
    gPubKeyHex[0] = '\0';
    gActiveSlot = -1;
    gState = STATE_UNPROVISIONED;
    Serial.println("#OK WIPE_LAB");
  }
#endif
  else {
    Serial.println("#ERR UNKNOWN_CMD");
  }
}

static void pollSerialCommands() {
  while (Serial.available() > 0) {
    int ch = Serial.read();
    if (ch < 0) break;
    if (ch == '\r') continue;

    if (ch == '\n') {
      if (gLineOverflow) {
        gLineOverflow = false;
        gLineLen = 0;
        Serial.println("#ERR LINE_TOO_LONG");
      } else {
        gLineBuf[gLineLen] = '\0';
        gLineLen = 0;
        processCommandLine(gLineBuf);
      }
      continue;
    }

    if (gLineOverflow) continue;

    if (gLineLen + 1 < LINE_BUF_SIZE) {
      gLineBuf[gLineLen++] = static_cast<char>(ch);
    } else {
      gLineOverflow = true;
    }
  }
}

// ============================================================================
// Setup & Loop
// ============================================================================

void setup() {
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  digitalWrite(PIN_TRIG, LOW);

  Serial.begin(115200);
  delay(500);
  Serial.write('\n'); // Isola eventuali byte spuri del boot ROM

  if (!runP04SelfTest()) {
    enterHalted("SELFTEST_FAILED");
    return;
  }

  if (!gPrefs.begin(NVS_NAMESPACE, false)) {
    enterHalted("NVS_OPEN_FAILED");
    return;
  }

  bootRecoveryFromNvs();
  if (gState == STATE_UNPROVISIONED) {
    Serial.println("#READY state=UNPROVISIONED");
  } else if (gState == STATE_IDLE) {
    char pendingHex[65];
    if ((gRec.flags & FLAG_HAS_PENDING) != 0) {
      bytesToHexLower(gRec.pending_event_id, 32, pendingHex);
    } else {
      strcpy(pendingHex, "none");
    }
    Serial.printf("#READY state=IDLE last_seq=%lu pending=%s\n",
                  static_cast<unsigned long>(gRec.last_sequence),
                  pendingHex);
  }
}

void loop() {
  pollSerialCommands();

  uint32_t now = millis();

  if (gState == STATE_RUNNING) {
    if (static_cast<int32_t>(now - gNextSampleAtMs) >= 0) {
      produceAndEmitNextReading();
    }
  } else if (gState == STATE_WAIT_ACK) {
    if ((now - gLastTxAtMs) >= RETRANSMIT_INTERVAL_MS) {
      char pendingHex[65];
      bytesToHexLower(gRec.pending_event_id, 32, pendingHex);
      Serial.printf("#BACKPRESSURE %s\n", pendingHex);
      emitPendingEvent();
    }
  }
}
