import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { MemoryJournal, SimulatorAdapter, createEd25519Signer, sha256Hex } from '@iotbt/simulator';
import type { DeviceSource } from '@iotbt/shared/device_source';
import { SerialAdapter } from '../acquisition/serial_adapter.ts';
import type { SerialLink } from '../acquisition/serial_adapter.ts';
import { device, harness, ingestToken, readerToken, testSeed } from './helpers.ts';

// Evento reale emesso dall'ESP32 (firmware/esp32_tracker), seq 1, value 3713.
const esp32PublicKey = '79b5562e8fe654f94078b112e8a98ba7901f853ae695bed7e0e3910bad049664';
const esp32Line = '{"body":{"author_id":"DEV-ESP32","chain_id":"iotbt-demo","event_type":"SENSOR_READING","key_id":"DEV-ESP32-K1","payload":{"device_id":"DEV-ESP32","measurement_profile_id":"hc_echo_us","sequence_number":1,"session_id":"SESSION-001","value":3713},"schema_version":1,"shipment_id":"SPED-001","timestamp_ms":0},"event_id":"59eb0997371e26e28055e1b59f06c3186ad34f1c6950a9c8c77a1fdad728c786","signature":"4f88e1348741975304069776ef5744067df472d2e618407716f6b212efa112f7eb4d51ee222e2d99524185d62039e8733d3e5532c8bd5eeef41bb76fe646680e"}';

/**
 * Prova d'integrazione con il validatore W02-A avviato come processo separato,
 * attraverso la sola API HTTP P05: il gateway non importa codice del nodo.
 */

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function publicKey(label: string): string {
  return createEd25519Signer(sha256Hex(Buffer.from(`IOTBT/GATEWAY-TEST/${label}`, 'utf8'))).publicKeyHex;
}

async function startNode(folder: string) {
  const port = await freePort();
  const configPath = join(folder, 'node-local.json');
  writeFileSync(configPath, JSON.stringify({
    chain_id: 'iotbt-demo',
    validator_id: 'PROD-001',
    authors: [
      { author_id: 'PROD-001', role: 'PRODUCER', key_id: 'PROD-001-K1', public_key: publicKey('PROD') },
      { author_id: 'CARR-001', role: 'CARRIER', key_id: 'CARR-001-K1', public_key: publicKey('CARR') },
      { author_id: 'WH-001', role: 'WAREHOUSE', key_id: 'WH-001-K1', public_key: publicKey('WH') },
      { author_id: 'DEV-001', role: 'DEVICE', key_id: 'DEV-001-K1', public_key: createEd25519Signer(testSeed).publicKeyHex },
      { author_id: 'DEV-ESP32', role: 'DEVICE', key_id: 'DEV-ESP32-K1', public_key: esp32PublicKey },
    ],
    measurement_profiles: [{ measurement_profile_id: 'hc_echo_us', min_value: 0, max_value: 30000 }],
    tokens: [{ role: 'ingest', token: ingestToken }, { role: 'reader', token: readerToken }],
  }));
  const entry = fileURLToPath(new URL('../../../node/src/index.ts', import.meta.url));
  const child = spawn(process.execPath, ['--conditions=development', entry], {
    cwd: fileURLToPath(new URL('../../../node/', import.meta.url)),
    env: { ...process.env, NODE_CONFIG_PATH: configPath, DB_PATH: join(folder, 'node.sqlite'), HOST: '127.0.0.1', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`nodo non avviato: ${output}`)), 20_000);
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.includes('listening at')) { clearTimeout(timer); resolve(); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`nodo terminato (${code}): ${output}`)); });
  });
  return {
    url: `http://127.0.0.1:${port}`,
    stop: () => new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.kill('SIGTERM');
    }),
  };
}

test('gateway e validatore W02-A reale: ricezione, attesa, duplicato e rifiuto per ID alterato', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'iotbt-e2e-'));
  const validator = await startNode(folder);
  try {
    const genuine = new SimulatorAdapter(device(), { values: [905, 900] });
    // Lettura di un'altra istanza, alterata dopo la firma: event_id non più coerente con il body.
    const tampered = JSON.parse(device(new MemoryJournal()).produceReading(910).line) as { body: { payload: { value: number } } };
    tampered.body.payload.value = 3121;
    const extra = [JSON.stringify(tampered)];
    const source: DeviceSource = {
      sourceId: 'e2e',
      next: async () => (await genuine.next()) ?? extra.shift(),
      acknowledge: (id) => genuine.acknowledge(id),
      close: async () => {},
    };
    const { gateway, buffer, clock } = harness({ nodes: { V1: validator.url }, source });

    const first = await gateway.ingestOnce();
    const second = await gateway.ingestOnce();
    const altered = await gateway.ingestOnce();
    assert.equal(first.kind, 'stored');
    assert.equal(second.kind, 'stored');
    assert.equal(altered.kind, 'stored', 'il gateway non è un validatore: lo schema è valido');

    assert.equal(await gateway.deliverOnce('V1'), 'delivered');
    assert.equal(await gateway.deliverOnce('V1'), 'delivered');
    assert.equal(await gateway.deliverOnce('V1'), 'rejected');

    const ids = [first, second, altered].map((r) => (r as { eventId: string }).eventId);
    const states = ids.map((id) => buffer.getDelivery(id, 'V1'));
    // Senza creazione e presa in carico della spedizione le letture restano in attesa sul nodo.
    assert.equal(states[0]?.node_status, 'WAITING_DEPENDENCY');
    assert.equal(states[0]?.last_http_status, 202);
    const evidence = JSON.parse(states[2]!.rejection_json!) as { http_status: number; reason: string };
    assert.equal(evidence.http_status, 422);
    assert.equal(evidence.reason, 'INVALID_EVENT_ID');
    assert.equal(buffer.getEvent(ids[2]!)?.quarantined, 1);

    clock.now += 2_000;
    assert.equal(await gateway.checkOnce('V1'), 2);
    assert.equal(buffer.getEvent(ids[0]!)?.state, 'RETAINED', 'nessuna finalizzazione: tutto conservato');

    // Reinvio identico (es. risposta persa): il nodo risponde duplicato senza seconda applicazione.
    buffer.requeue(ids[0]!, 'V1', clock.now);
    assert.equal(await gateway.deliverOnce('V1'), 'delivered');
    assert.equal(buffer.getDelivery(ids[0]!, 'V1')?.last_http_status, 200);
    buffer.close();
  } finally {
    await validator.stop();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('evento reale ESP32 → SerialAdapter → gateway → validatore W02-A: accettato e confermato al dispositivo', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'iotbt-e2e-esp32-'));
  const validator = await startNode(folder);
  try {
    const written: string[] = [];
    let emit: (line: string) => void = () => {};
    const link: SerialLink = {
      onLine: (listener) => { emit = listener; },
      onClose: () => {},
      write: async (text) => { written.push(text); },
      close: async () => {},
    };
    const adapter = new SerialAdapter(link, { sourceId: 'serial:COM3' });
    const { gateway, buffer } = harness({ nodes: { V1: validator.url }, source: adapter });
    for (const line of ['ets Jul 29 2019 12:21:46', 'rst:0x1 (POWERON_RESET)', '#READY', esp32Line]) emit(line);

    const stored = await gateway.ingestOnce();
    assert.equal(stored.kind, 'stored');
    const eventId = (stored as { eventId: string }).eventId;
    assert.deepEqual(written, [`ACK ${eventId}\n`]);
    assert.equal(await gateway.deliverOnce('V1'), 'delivered');
    const delivery = buffer.getDelivery(eventId, 'V1');
    assert.equal(delivery?.last_http_status, 202, 'firma e chiave DEV-ESP32-K1 accettate dal nodo');
    // Senza creazione e presa in carico di SPED-001 la lettura resta in attesa: non è un rifiuto.
    assert.equal(delivery?.node_status, 'WAITING_DEPENDENCY');
    assert.equal(buffer.getEvent(eventId)?.state, 'RETAINED');
    buffer.close();
    await adapter.close();
  } finally {
    await validator.stop();
    rmSync(folder, { recursive: true, force: true });
  }
});
