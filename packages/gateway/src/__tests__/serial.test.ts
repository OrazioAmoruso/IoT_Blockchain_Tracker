import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SerialPortMock } from 'serialport';
import { eventIdBytes, eventSigningBytes, parseEvent } from '@iotbt/shared/events';
import { sha256Hex, verifyEd25519 } from '@iotbt/simulator';
import { SerialAdapter } from '../acquisition/serial_adapter.ts';
import type { SerialLink } from '../acquisition/serial_adapter.ts';
import { linkFromPort } from '../acquisition/serial_link.ts';
import { ackCommand, classifyLine } from '../acquisition/serial_protocol.ts';
import { ConfigError, parseGatewayConfig } from '../config.ts';
import { harness, ingestToken, readerToken } from './helpers.ts';

// Evento reale emesso dall'ESP32 (firmware/esp32_tracker), seq 1, value 3713.
const esp32PublicKey = '79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664';
const esp32Line = '{"body":{"author_id":"DEV-ESP32","chain_id":"iotbt-demo","event_type":"SENSOR_READING","key_id":"DEV-ESP32-K1","payload":{"device_id":"DEV-ESP32","measurement_profile_id":"hc_echo_us","sequence_number":1,"session_id":"SESSION-001","value":3713},"schema_version":1,"shipment_id":"SPED-001","timestamp_ms":0},"event_id":"59eb0997371e26e28055e1b59f06c3186ad34f1c6950a9c8c77a1fdad728c786","signature":"4f88e1348741975304069776ef5744067df472d2e618407716f6b212efa112f7eb4d51ee222e2d99524185d62039e8733d3e5532c8bd5eeef41bb76fe646680e"}';
const esp32EventId = '59eb0997371e26e28055e1b59f06c3186ad34f1c6950a9c8c77a1fdad728c786';

class FakeLink implements SerialLink {
  readonly written: string[] = [];
  closed = false;
  failWrites = false;
  #line: (line: string) => void = () => {};
  #close: (reason: string) => void = () => {};
  onLine(listener: (line: string) => void) { this.#line = listener; }
  onClose(listener: (reason: string) => void) { this.#close = listener; }
  async write(text: string) {
    if (this.failWrites) throw new Error('WRITE_FAILED');
    this.written.push(text);
  }
  async close() { this.closed = true; }
  emit(...lines: string[]) { for (const line of lines) this.#line(line); }
  disconnect(reason = 'CLOSED') { this.#close(reason); }
}

const bootRom = [
  'ets Jul 29 2019 12:21:46',
  '',
  'rst:0x1 (POWERON_RESET),boot:0x13 (SPI_FAST_FLASH_BOOT)',
  'configsip: 0, SPIWP:0xee',
  'clk_drv:0x00,q_drv:0x00,d_drv:0x00,cs0_drv:0x00,hd_drv:0x00,wp_drv:0x00',
  'mode:DIO, clock div:1',
  'load:0x3fff0030,len:1184',
  'load:0x40078000,len:13232',
  'load:0x40080400,len:3028',
  'entry 0x400805e4',
  '\u0000ÿþ garbage',
];

test("l'evento reale dell'ESP32 è un evento P04 valido: JSON canonico, event_id e firma", () => {
  const event = parseEvent(Buffer.from(esp32Line, 'utf8'));
  assert.equal(event.event_id, esp32EventId);
  assert.equal(sha256Hex(eventIdBytes(event.body)), esp32EventId);
  assert.equal(verifyEd25519(eventSigningBytes(event), event.signature, esp32PublicKey), true);
  const altered = Buffer.from(eventSigningBytes(event));
  altered[altered.length - 2] = (altered[altered.length - 2] ?? 0) ^ 1;
  assert.equal(verifyEd25519(altered, event.signature, esp32PublicKey), false);
});

test('classificazione delle righe: eventi, controllo e rumore della boot ROM', () => {
  assert.deepEqual(classifyLine(esp32Line + '\r'), { kind: 'event', line: esp32Line });
  assert.deepEqual(classifyLine('#OK ACK ' + esp32EventId),
    { kind: 'control', name: 'OK', args: ['ACK', esp32EventId], line: '#OK ACK ' + esp32EventId });
  assert.equal((classifyLine('#READY') as { name: string }).name, 'READY');
  assert.equal((classifyLine('#BACKPRESSURE ' + esp32EventId) as { name: string }).name, 'BACKPRESSURE');
  for (const line of bootRom) assert.equal(classifyLine(line).kind, 'noise', line);
  assert.deepEqual(classifyLine('{' + 'x'.repeat(5000)), { kind: 'noise', reason: 'TOO_LONG' });
  assert.equal(ackCommand(esp32EventId), `ACK ${esp32EventId}\n`);
  assert.throws(() => ackCommand('ABC'), TypeError);
  assert.throws(() => ackCommand(esp32EventId.toUpperCase()), TypeError);
});

test('solo le righe evento arrivano a next(), in ordine; boot ROM e controllo ignorati', async () => {
  const link = new FakeLink();
  const adapter = new SerialAdapter(link, { sourceId: 'serial:test' });
  link.emit(...bootRom, '#READY', esp32Line, '#STATUS seq=1', '{"secondo":1}');
  assert.equal(await adapter.next(), esp32Line);
  assert.equal(await adapter.next(), '{"secondo":1}');
  assert.equal(await adapter.next(), undefined);
  const status = adapter.status();
  assert.equal(status.ready, true);
  assert.equal(status.ignoredLines, bootRom.length);
  assert.equal(status.lastControl, '#STATUS seq=1');
  assert.deepEqual(link.written, [], 'senza autoStart nessun comando inviato');
  await adapter.close();
});

test('autoStart: START a ogni #READY, oppure una volta se #READY non arriva', async () => {
  const link = new FakeLink();
  const adapter = new SerialAdapter(link, { autoStart: true, readyTimeoutMs: 20 });
  link.emit(...bootRom, '#READY');
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(link.written, ['START\n'], 'il timer non invia un secondo START dopo #READY');
  link.emit('#READY');
  assert.deepEqual(link.written, ['START\n', 'START\n'], 'dopo un reset della scheda si riparte');
  await adapter.close();

  const silent = new FakeLink();
  const quiet = new SerialAdapter(silent, { autoStart: true, readyTimeoutMs: 20 });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(silent.written, ['START\n']);
  await quiet.close();
  assert.deepEqual(silent.written, ['START\n', 'STOP\n']);
  assert.equal(silent.closed, true);
});

test('porta chiusa nei primi 3 s: nessun START dal timer, nessuna promise rifiutata, causa reale conservata', async () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);
  try {
    const link = new FakeLink();
    const adapter = new SerialAdapter(link, { autoStart: true, readyTimeoutMs: 20 });
    link.disconnect('USB_UNPLUGGED');
    link.disconnect('CLOSED');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(link.written, []);
    assert.equal(adapter.status().open, false);
    assert.equal(adapter.status().lastError, 'USB_UNPLUGGED', 'il close successivo non sovrascrive l\'errore');
    assert.deepEqual(unhandled, []);

    // Anche una scrittura fallita al momento del timer non lascia promise rifiutate.
    const failing = new FakeLink();
    failing.failWrites = true;
    const other = new SerialAdapter(failing, { autoStart: true, readyTimeoutMs: 10 });
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(unhandled, []);
    failing.failWrites = false;
    await other.close();

    // Una chiusura voluta non viene registrata come errore.
    const clean = new FakeLink();
    const closing = new SerialAdapter(clean);
    await closing.close();
    clean.disconnect('CLOSED');
    assert.equal(closing.status().lastError, null);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('ritrasmissioni ogni 3 s: le copie in coda si uniscono, #BACKPRESSURE viene contato', async () => {
  const link = new FakeLink();
  const adapter = new SerialAdapter(link);
  link.emit(esp32Line, '#BACKPRESSURE ' + esp32EventId, esp32Line, '#BACKPRESSURE ' + esp32EventId, esp32Line);
  assert.equal(await adapter.next(), esp32Line);
  assert.equal(await adapter.next(), undefined);
  assert.equal(adapter.status().backpressure, 2);
  assert.equal(adapter.status().eventsReceived, 3);
  // Dopo la consegna al gateway una nuova copia torna in coda: il gateway la vede come duplicato.
  link.emit(esp32Line);
  assert.equal(await adapter.next(), esp32Line);
  await adapter.close();
});

test('coda piena: le righe in eccesso non vengono accettate (il dispositivo le ritrasmetterà)', async () => {
  const link = new FakeLink();
  const adapter = new SerialAdapter(link, { maxQueued: 2 });
  link.emit('{"a":1}', '{"a":2}', '{"a":3}');
  assert.equal(adapter.status().queued, 2);
  assert.equal(await adapter.next(), '{"a":1}');
  await adapter.close();
});

test('gateway + SerialAdapter: evento ESP32 salvato, poi ACK; la ritrasmissione è un duplicato con nuovo ACK', async () => {
  const link = new FakeLink();
  const adapter = new SerialAdapter(link, { sourceId: 'serial:COM3' });
  const { gateway, buffer } = harness({ nodes: { V1: 'http://127.0.0.1:9' }, source: adapter });

  link.emit(...bootRom, '#READY', esp32Line);
  const stored = await gateway.ingestOnce();
  assert.deepEqual(stored, { kind: 'stored', eventId: esp32EventId });
  assert.deepEqual(link.written, [`ACK ${esp32EventId}\n`], 'ACK solo dopo il commit');
  assert.equal(buffer.getEvent(esp32EventId)?.line, esp32Line, 'byte conservati senza modifiche');
  assert.equal(buffer.getEvent(esp32EventId)?.source_id, 'serial:COM3');

  link.emit('#OK ACK ' + esp32EventId, esp32Line);
  assert.equal((await gateway.ingestOnce()).kind, 'duplicate');
  assert.deepEqual(link.written, [`ACK ${esp32EventId}\n`, `ACK ${esp32EventId}\n`]);
  assert.equal((await gateway.ingestOnce()).kind, 'idle');
  assert.equal(buffer.status(0).retained_events, 1);
  await adapter.close();
});

test('riga alterata o porta scollegata: nessun ACK', async () => {
  const link = new FakeLink();
  const adapter = new SerialAdapter(link);
  const { gateway, buffer } = harness({ nodes: { V1: 'http://127.0.0.1:9' }, source: adapter });
  link.emit('{"body":{"value":1},"event_id":"x","signature":"y"}');
  assert.equal((await gateway.ingestOnce()).kind, 'invalid');
  assert.deepEqual(link.written, []);
  assert.equal(buffer.status(0).ingest_diagnostics, 1);

  link.emit(esp32Line);
  link.disconnect('USB_UNPLUGGED');
  // L'evento è salvato ma l'ACK non può partire: dopo la riconnessione il dispositivo
  // ritrasmette e il gateway lo riconosce come duplicato.
  await assert.rejects(gateway.ingestOnce(), /SERIAL_PORT_CLOSED/);
  assert.equal(buffer.getEvent(esp32EventId)?.state, 'RETAINED');
  assert.equal(adapter.status().open, false);
  assert.equal(adapter.status().lastError, 'USB_UNPLUGGED');
});

test('collegamento serialport reale (MockBinding): righe spezzate tra pacchetti e comandi in uscita', async () => {
  SerialPortMock.binding.reset();
  SerialPortMock.binding.createPort('/dev/ESP32', { echo: false, record: true });
  const port = new SerialPortMock({ path: '/dev/ESP32', baudRate: 115200 });
  await new Promise<void>((resolve, reject) => port.on('open', resolve).on('error', reject));
  const adapter = new SerialAdapter(linkFromPort(port));

  const bytes = Buffer.from(`ets Jul 29 2019\r\n#READY\r\n${esp32Line}\n`, 'utf8');
  port.port!.emitData(bytes.subarray(0, 37));
  port.port!.emitData(bytes.subarray(37, 200));
  port.port!.emitData(bytes.subarray(200));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(await adapter.next(), esp32Line);
  assert.equal(adapter.status().ready, true);

  await adapter.acknowledge(esp32EventId);
  assert.equal(port.port!.recording.toString('ascii'), `ACK ${esp32EventId}\n`);
  await adapter.close();
  assert.equal(port.port!.recording.toString('ascii'), `ACK ${esp32EventId}\nSTOP\n`);
  assert.equal(port.isOpen, false);
});

test('configurazione: sorgente seriale oppure simulatore, mai entrambe', () => {
  const base = {
    db_path: 'gateway.sqlite',
    status_server: { host: '127.0.0.1', port: 4100 },
    reader_token: readerToken,
    nodes: [{ node_id: 'V1', base_url: 'http://127.0.0.1:4001', ingest_token: ingestToken }],
  };
  assert.deepEqual(parseGatewayConfig({ ...base, serial: { path: 'COM3' } }).serial,
    { path: 'COM3', baudRate: 115200, autoStart: true });
  assert.deepEqual(parseGatewayConfig({ ...base, serial: { path: '/dev/ttyUSB0', baud_rate: 9600, auto_start: false } }).serial,
    { path: '/dev/ttyUSB0', baudRate: 9600, autoStart: false });
  const simulator = {
    journal_path: 'j.json', chain_id: 'iotbt-demo', shipment_id: 'SPED-001', device_id: 'DEV-001',
    key_id: 'DEV-001-K1', session_id: 'SESSION-001', seed_hex: 'a'.repeat(64), scenario_seed: 1,
  };
  for (const input of [
    { ...base, serial: { path: 'COM3' }, simulator },
    { ...base, serial: { path: 'COM3; rm -rf' } },
    { ...base, serial: { path: 'COM3', baud_rate: '115200' } },
    { ...base, serial: { path: 'COM3', extra: 1 } },
  ]) {
    assert.throws(() => parseGatewayConfig(input), ConfigError);
  }
});
