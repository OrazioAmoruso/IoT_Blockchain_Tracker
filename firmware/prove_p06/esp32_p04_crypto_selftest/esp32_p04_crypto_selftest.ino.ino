#include <Arduino.h>
#include <Crypto.h>
#include <SHA256.h>
#include <Ed25519.h>
#include <cstring>

// Vettore RFC 8032 / P04 (vettori_p04.json — SOLO per self-test, mai chiave operativa)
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

static int hexNibble(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

static bool hexToBytes(const char* hex, uint8_t* out, size_t outLen) {
  for (size_t i = 0; i < outLen; i++) {
    int hi = hexNibble(hex[2 * i]);
    int lo = hexNibble(hex[2 * i + 1]);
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

void setup() {
  Serial.begin(115200);
  delay(800);
  Serial.println("=== ESP32 P04 Crypto Self-Test ===");

  uint8_t seed[32];
  uint8_t pub[32];
  uint8_t hash[32];
  uint8_t sig[64];

  char pubHex[65];
  char eventIdHex[65];
  char sigHex[129];

  hexToBytes(TEST_SEED_HEX, seed, 32);

  // 1. Derivazione chiave pubblica Ed25519
  unsigned long t0 = micros();
  Ed25519::derivePublicKey(pub, seed);
  unsigned long tPub = micros() - t0;
  bytesToHexLower(pub, 32, pubHex);

  // 2. Calcolo event_id = SHA256("IOTBT/EVENT-ID/V1\n" || C(body))
  SHA256 sha;
  sha.reset();
  static const char ID_PREFIX[] = "IOTBT/EVENT-ID/V1\n";
  sha.update(ID_PREFIX, sizeof(ID_PREFIX) - 1);
  sha.update(TEST_BODY, strlen(TEST_BODY));
  sha.finalize(hash, 32);
  bytesToHexLower(hash, 32, eventIdHex);

  // 3. Costruzione signing_bytes = "IOTBT/EVENT-SIGN/V1\n" || C({"body":..., "event_id":...})
  static char signingBuf[512];
  int n = snprintf(
    signingBuf,
    sizeof(signingBuf),
    "IOTBT/EVENT-SIGN/V1\n{\"body\":%s,\"event_id\":\"%s\"}",
    TEST_BODY,
    eventIdHex
  );

  // 4. Firma Ed25519 puro + verifica locale
  unsigned long t1 = micros();
  Ed25519::sign(sig, seed, pub, signingBuf, static_cast<size_t>(n));
  unsigned long tSign = micros() - t1;
  bytesToHexLower(sig, 64, sigHex);

  bool localVerify = Ed25519::verify(sig, pub, signingBuf, static_cast<size_t>(n));
  bool pubOk = (strcmp(pubHex, EXPECTED_PUB_HEX) == 0);
  bool idOk  = (strcmp(eventIdHex, EXPECTED_EVENT_ID) == 0);
  bool sigOk = (strcmp(sigHex, EXPECTED_SIGNATURE) == 0);

  Serial.printf("signing_bytes len: %d (atteso 396)\n", n);
  Serial.printf("publicKey match : %s (%lu us)\n", pubOk ? "PASS" : "FAIL", tPub);
  Serial.printf("event_id  match : %s\n", idOk ? "PASS" : "FAIL");
  Serial.printf("signature match : %s (%lu us)\n", sigOk ? "PASS" : "FAIL", tSign);
  Serial.printf("local verify    : %s\n", localVerify ? "PASS" : "FAIL");
  Serial.printf("Free heap       : %u B | Min task stack free: %u B\n",
                ESP.getFreeHeap(),
                static_cast<unsigned>(uxTaskGetStackHighWaterMark(NULL)));

  if (pubOk && idOk && sigOk && localVerify) {
    Serial.println(">>> SELF-TEST P04: TUTTO VERDE! <<<");
  } else {
    Serial.println(">>> SELF-TEST P04: ERRORE! <<<");
    Serial.printf("pub: %s\n", pubHex);
    Serial.printf("id : %s\n", eventIdHex);
    Serial.printf("sig: %s\n", sigHex);
  }
}

void loop() {
  delay(5000);
}
