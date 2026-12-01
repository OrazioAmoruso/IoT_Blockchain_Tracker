// H3b - Verifica P04 (Ed25519 + SHA-256) con misura reale del picco di SRAM (stack painting)
// Usa SOLO il seed pubblico RFC 8032 section 7.1 TEST 1 (vettori_p04.json).
// Mai usare questo seed per identita' operative.

#include <Arduino.h>
#include <avr/io.h>
#include <avr/interrupt.h>
#include <avr/pgmspace.h>
#include <Crypto.h>
#include <SHA256.h>
#include <Ed25519.h>

static const uint8_t STACK_CANARY = 0xC5;

// Seed pubblico RFC 8032 TEST 1 (32 byte) in Flash
const uint8_t TEST_SEED_PROGMEM[32] PROGMEM = {
  0x9d, 0x61, 0xb1, 0x9d, 0xef, 0xfd, 0x5a, 0x60,
  0xba, 0x84, 0x4a, 0xf4, 0x92, 0xec, 0x2c, 0xc4,
  0x44, 0x49, 0xc5, 0x69, 0x7b, 0x32, 0x69, 0x19,
  0x70, 0x3b, 0xac, 0x03, 0x1c, 0xae, 0x7f, 0x60
};

// Buffer statici espliciti per rendere trasparente la SRAM globale
static char msgBuf[405];
static char eventIdHex[65];
static uint8_t privKey[32];
static uint8_t pubKey[32];
static uint8_t sig[64];

static uint8_t* heapEnd() {
  extern uint8_t __heap_start;
  extern uint8_t *__brkval;
  return (__brkval == 0) ? &__heap_start : __brkval;
}

// Dipinge tutta la SRAM tra fine .bss/heap e (SP - 16) con 0xC5
static __attribute__((noinline)) uint16_t paintStack() {
  uint8_t sreg = SREG;
  cli();
  volatile uint8_t *p = heapEnd();
  uint8_t *limit = (uint8_t*)(SP - 16);
  uint16_t painted = 0;
  while (p < limit) {
    *p++ = STACK_CANARY;
    painted++;
  }
  SREG = sreg;
  return painted;
}

// Conta dal basso quanti byte 0xC5 sono rimasti intatti = headroom minimo reale
static __attribute__((noinline)) uint16_t countUntouchedStack() {
  uint8_t sreg = SREG;
  cli();
  volatile uint8_t *p = heapEnd();
  uint8_t *limit = (uint8_t*)(SP - 16);
  uint16_t untouched = 0;
  while (p < limit && *p == STACK_CANARY) {
    p++;
    untouched++;
  }
  SREG = sreg;
  return untouched;
}

static void bytesToHex(const uint8_t* src, size_t len, char* dst) {
  static const char HEX_CHARS[] PROGMEM = "0123456789abcdef";
  for (size_t i = 0; i < len; i++) {
    dst[i * 2]     = pgm_read_byte(&HEX_CHARS[(src[i] >> 4) & 0x0F]);
    dst[i * 2 + 1] = pgm_read_byte(&HEX_CHARS[src[i] & 0x0F]);
  }
  dst[len * 2] = '\0';
}

static void printHex(const uint8_t* data, size_t len) {
  static const char HEX_CHARS[] PROGMEM = "0123456789abcdef";
  for (size_t i = 0; i < len; i++) {
    Serial.write((char)pgm_read_byte(&HEX_CHARS[(data[i] >> 4) & 0x0F]));
    Serial.write((char)pgm_read_byte(&HEX_CHARS[data[i] & 0x0F]));
  }
  Serial.println();
}

static __attribute__((noinline)) void stepComputeEventId(uint32_t seq, int32_t value, uint32_t tsMs) {
  int n = snprintf_P(
    msgBuf, sizeof(msgBuf),
    PSTR("IOTBT/EVENT-ID/V1\n"
         "{\"author_id\":\"DEV-001\",\"chain_id\":\"iotbt-demo\","
         "\"event_type\":\"SENSOR_READING\",\"key_id\":\"DEV-001-K1\","
         "\"payload\":{\"device_id\":\"DEV-001\",\"measurement_profile_id\":\"door_raw\","
         "\"sequence_number\":%lu,\"session_id\":\"SESSION-001\",\"value\":%ld},"
         "\"schema_version\":1,\"shipment_id\":\"SPED-001\",\"timestamp_ms\":%lu}"),
    (unsigned long)seq, (long)value, (unsigned long)tsMs
  );

  SHA256 sha;
  uint8_t digest[32];
  sha.reset();
  sha.update(msgBuf, (size_t)n);
  sha.finalize(digest, sizeof(digest));
  bytesToHex(digest, sizeof(digest), eventIdHex);
}

static __attribute__((noinline)) int stepBuildSigningBytes(uint32_t seq, int32_t value, uint32_t tsMs) {
  return snprintf_P(
    msgBuf, sizeof(msgBuf),
    PSTR("IOTBT/EVENT-SIGN/V1\n"
         "{\"body\":{\"author_id\":\"DEV-001\",\"chain_id\":\"iotbt-demo\","
         "\"event_type\":\"SENSOR_READING\",\"key_id\":\"DEV-001-K1\","
         "\"payload\":{\"device_id\":\"DEV-001\",\"measurement_profile_id\":\"door_raw\","
         "\"sequence_number\":%lu,\"session_id\":\"SESSION-001\",\"value\":%ld},"
         "\"schema_version\":1,\"shipment_id\":\"SPED-001\",\"timestamp_ms\":%lu},"
         "\"event_id\":\"%s\"}"),
    (unsigned long)seq, (long)value, (unsigned long)tsMs, eventIdHex
  );
}

static __attribute__((noinline)) void stepDerivePublicKey() {
  Ed25519::derivePublicKey(pubKey, privKey);
}

static __attribute__((noinline)) void stepSignMessage(size_t signLen) {
  Ed25519::sign(sig, privKey, pubKey, msgBuf, signLen);
}

void setup() {
  Serial.begin(115200);
  while (!Serial) {}
  delay(300);

  memcpy_P(privKey, TEST_SEED_PROGMEM, 32);

  Serial.println(F("=== H3b P04 Ed25519 + Stack Watermark (UNO R3) ==="));

  uint16_t painted = paintStack();
  Serial.print(F("STACK_PAINTED_BYTES="));
  Serial.println(painted);

  // Fase 1: SHA-256 event_id
  unsigned long t0 = millis();
  stepComputeEventId(1UL, 512L, 0UL);
  unsigned long shaMs = millis() - t0;
  uint16_t minAfterSha = countUntouchedStack();

  Serial.print(F("EVENT_ID="));
  Serial.println(eventIdHex);
  Serial.print(F("SHA256_MS="));
  Serial.println(shaMs);
  Serial.print(F("MIN_FREE_RAM_AFTER_SHA256="));
  Serial.println(minAfterSha);

  // Fase 2: costruzione signing_bytes
  int signLen = stepBuildSigningBytes(1UL, 512L, 0UL);
  Serial.print(F("SIGNING_LEN="));
  Serial.println(signLen);
  Serial.print(F("SIGNING_BYTES_HEX="));
  printHex((const uint8_t*)msgBuf, (size_t)signLen);
  Serial.flush();

  // Fase 3: derivePublicKey (dipingiamo di nuovo per isolarne il picco)
  paintStack();
  unsigned long tDerive0 = millis();
  stepDerivePublicKey();
  unsigned long deriveMs = millis() - tDerive0;
  uint16_t minAfterDerive = countUntouchedStack();

  Serial.print(F("PUBKEY="));
  printHex(pubKey, 32);
  Serial.print(F("DERIVE_MS="));
  Serial.println(deriveMs);
  Serial.print(F("MIN_FREE_RAM_AFTER_DERIVE="));
  Serial.println(minAfterDerive);
  Serial.print(F("PEAK_STACK_DERIVE="));
  Serial.println(painted - minAfterDerive);
  Serial.flush();

  // Fase 4: Ed25519::sign (dipingiamo di nuovo per isolarne il picco)
  paintStack();
  unsigned long tSign0 = millis();
  stepSignMessage((size_t)signLen);
  unsigned long signMs = millis() - tSign0;
  uint16_t minAfterSign = countUntouchedStack();

  Serial.print(F("SIGNATURE="));
  printHex(sig, 64);
  Serial.print(F("SIGN_MS="));
  Serial.println(signMs);
  Serial.print(F("MIN_FREE_RAM_AFTER_SIGN="));
  Serial.println(minAfterSign);
  Serial.print(F("PEAK_STACK_SIGN="));
  Serial.println(painted - minAfterSign);
  Serial.print(F("STACK_COLLISION="));
  Serial.println(minAfterSign == 0 ? F("YES") : F("NO"));
  Serial.println(F("=== DONE ==="));
}

void loop() {
}
