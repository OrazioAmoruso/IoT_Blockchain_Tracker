// H2-H3 - Verifica compilazione, SRAM e interoperabilita' P04 (Ed25519 + SHA-256)
// Usa SOLO il seed pubblico RFC 8032 section 7.1 TEST 1 (vettori_p04.json).
// Mai usare questo seed per identita' operative.

#include <Arduino.h>
#include <avr/pgmspace.h>
#include <Crypto.h>
#include <SHA256.h>
#include <Ed25519.h>

// Seed pubblico RFC 8032 TEST 1 (32 byte) tenuto in Flash (PROGMEM)
const uint8_t TEST_SEED_PROGMEM[32] PROGMEM = {
  0x9d, 0x61, 0xb1, 0x9d, 0xef, 0xfd, 0x5a, 0x60,
  0xba, 0x84, 0x4a, 0xf4, 0x92, 0xec, 0x2c, 0xc4,
  0x44, 0x49, 0xc5, 0x69, 0x7b, 0x32, 0x69, 0x19,
  0x70, 0x3b, 0xac, 0x03, 0x1c, 0xae, 0x7f, 0x60
};

// Buffer singolo condiviso (id_input = 307 byte, signing_bytes = 396 byte)
static char msgBuf[405];

// Stima della SRAM libera tra heap e stack pointer su AVR
int freeRam() {
  extern int __heap_start, *__brkval;
  int v;
  return (int)&v - (__brkval == 0 ? (int)&__heap_start : (int)__brkval);
}

void bytesToHex(const uint8_t* src, size_t len, char* dst) {
  static const char HEX_CHARS[] PROGMEM = "0123456789abcdef";
  for (size_t i = 0; i < len; i++) {
    dst[i * 2]     = pgm_read_byte(&HEX_CHARS[(src[i] >> 4) & 0x0F]);
    dst[i * 2 + 1] = pgm_read_byte(&HEX_CHARS[src[i] & 0x0F]);
  }
  dst[len * 2] = '\0';
}

void printHex(const uint8_t* data, size_t len) {
  static const char HEX_CHARS[] PROGMEM = "0123456789abcdef";
  for (size_t i = 0; i < len; i++) {
    Serial.write((char)pgm_read_byte(&HEX_CHARS[(data[i] >> 4) & 0x0F]));
    Serial.write((char)pgm_read_byte(&HEX_CHARS[data[i] & 0x0F]));
  }
  Serial.println();
}

// Isolata in una funzione per liberare lo stack di SHA256 prima di Ed25519::sign
void computeEventId(uint32_t seq, int32_t value, uint32_t tsMs, char eventIdHex[65]) {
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

void setup() {
  Serial.begin(115200);
  while (!Serial) {}
  delay(300);

  Serial.println(F("=== H2-H3 P04 Ed25519 Test (UNO R3) ==="));
  Serial.print(F("FREE_RAM_START="));
  Serial.println(freeRam());

  char eventIdHex[65];
  unsigned long t0 = millis();
  computeEventId(1UL, 512L, 0UL, eventIdHex);
  unsigned long shaMs = millis() - t0;

  Serial.print(F("EVENT_ID="));
  Serial.println(eventIdHex);
  Serial.print(F("SHA256_MS="));
  Serial.println(shaMs);

  // Costruzione dei 396 byte esatti da firmare (IOTBT/EVENT-SIGN/V1)
  int signLen = snprintf_P(
    msgBuf, sizeof(msgBuf),
    PSTR("IOTBT/EVENT-SIGN/V1\n"
         "{\"body\":{\"author_id\":\"DEV-001\",\"chain_id\":\"iotbt-demo\","
         "\"event_type\":\"SENSOR_READING\",\"key_id\":\"DEV-001-K1\","
         "\"payload\":{\"device_id\":\"DEV-001\",\"measurement_profile_id\":\"door_raw\","
         "\"sequence_number\":%lu,\"session_id\":\"SESSION-001\",\"value\":%ld},"
         "\"schema_version\":1,\"shipment_id\":\"SPED-001\",\"timestamp_ms\":%lu},"
         "\"event_id\":\"%s\"}"),
    1UL, 512L, 0UL, eventIdHex
  );

  Serial.print(F("SIGNING_LEN="));
  Serial.println(signLen);
  Serial.print(F("SIGNING_BYTES_HEX="));
  printHex((const uint8_t*)msgBuf, (size_t)signLen);

  uint8_t privKey[32];
  uint8_t pubKey[32];
  uint8_t sig[64];
  memcpy_P(privKey, TEST_SEED_PROGMEM, 32);

  Serial.print(F("FREE_RAM_BEFORE_ED25519="));
  Serial.println(freeRam());
  Serial.flush(); // svuota la seriale prima della chiamata pesante, utile in caso di reset

  unsigned long tDerive0 = millis();
  Ed25519::derivePublicKey(pubKey, privKey);
  unsigned long deriveMs = millis() - tDerive0;

  Serial.print(F("PUBKEY="));
  printHex(pubKey, 32);
  Serial.print(F("DERIVE_MS="));
  Serial.println(deriveMs);
  Serial.flush();

  unsigned long tSign0 = millis();
  Ed25519::sign(sig, privKey, pubKey, msgBuf, (size_t)signLen);
  unsigned long signMs = millis() - tSign0;

  Serial.print(F("SIGNATURE="));
  printHex(sig, 64);
  Serial.print(F("SIGN_MS="));
  Serial.println(signMs);
  Serial.print(F("FREE_RAM_AFTER_ED25519="));
  Serial.println(freeRam());
  Serial.println(F("=== DONE ==="));
}

void loop() {
  // Esecuzione singola in setup()
}
