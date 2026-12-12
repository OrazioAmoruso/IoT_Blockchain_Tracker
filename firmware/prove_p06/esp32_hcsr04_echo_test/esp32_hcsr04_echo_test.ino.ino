#include <Arduino.h>

constexpr int PIN_TRIG = 26;
constexpr int PIN_ECHO = 27;

// Timeout 30.000 us (~5 m max): oltre questa soglia pulseIn restituisce 0 (TIMEOUT)
constexpr unsigned long ECHO_TIMEOUT_US = 30000UL;
constexpr unsigned long SAMPLE_INTERVAL_MS = 1000UL;

unsigned long seq = 0;

void setup() {
  Serial.begin(115200);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  digitalWrite(PIN_TRIG, LOW);

  delay(800);
  Serial.println("=== ESP32 HC-SR04 test (hc_echo_us) ===");
  Serial.println("TRIG=GPIO26 | ECHO=GPIO27 | baud=115200");
}

void loop() {
  // Impulso di trigger pulito da 10 us
  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(4);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);

  // Lettura durata impulso HIGH su ECHO in microsecondi grezzi
  unsigned long echo_us = pulseIn(PIN_ECHO, HIGH, ECHO_TIMEOUT_US);
  seq++;

  if (echo_us == 0) {
    Serial.printf("#%lu | hc_echo_us=0 | stato=TIMEOUT (nessun eco o fuori portata)\n", seq);
  } else {
    float approx_cm = echo_us / 58.3f;
    Serial.printf("#%lu | hc_echo_us=%lu | ~%.1f cm\n", seq, echo_us, approx_cm);
  }

  delay(SAMPLE_INTERVAL_MS);
}
