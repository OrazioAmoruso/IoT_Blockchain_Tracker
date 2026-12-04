import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { eventIdBytes, eventSigningBytes, parseEvent } from '@iotbt/shared/events';
import { FileJournal, JournalError, MemoryJournal } from '../journal.ts';
import { demoScenario, hcEchoProfile, scenarioValues } from '../scenarios.ts';
import { createEd25519Signer, sha256Hex, verifyEd25519 } from '../signer.ts';
import { DeviceError, SimulatedDevice } from '../simulated_device.ts';
import type { DeviceConfig } from '../simulated_device.ts';
import { SimulatorAdapter } from '../simulator_adapter.ts';

type EventVector = {
  event_vector: {
    public_key_hex: string;
    signing_bytes_hex: string;
    event: { signature: string };
  };
};

const vectors = JSON.parse(readFileSync(
  new URL('../../../../documentazione/specifiche/vettori_p04.json', import.meta.url), 'utf8',
)) as EventVector;

// Seme RFC 8032 §7.1 TEST 1: materiale pubblico, lo stesso dei vettori P04.
const rfcSeed = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
// Seme pubblico di prova del simulatore; mai un'identità operativa.
const testSeed = sha256Hex(Buffer.from('IOTBT/SIMULATOR/PUBLIC-TEST-SEED/DEV-001', 'utf8'));

function config(clockStart = 1_765_000_000_000): DeviceConfig {
  let now = clockStart;
  return {
    chainId: 'iotbt-demo',
    shipmentId: 'SPED-001',
    deviceId: 'DEV-001',
    keyId: 'DEV-001-K1',
    sessionId: 'SESSION-001',
    seedHex: testSeed,
    clock: () => (now += 15_000),
  };
}

async function drain(source: SimulatorAdapter): Promise<string[]> {
  const lines: string[] = [];
  for (let line = await source.next(); line !== undefined; line = await source.next()) lines.push(line);
  return lines;
}

function sequenceOf(line: string): number {
  const { body } = parseEvent(line);
  assert.equal(body.event_type, 'SENSOR_READING');
  return body.payload.sequence_number;
}

test('il firmatario riproduce chiave pubblica e firma del vettore evento P04', () => {
  const signer = createEd25519Signer(rfcSeed);
  const vector = vectors.event_vector;
  assert.equal(signer.publicKeyHex, vector.public_key_hex);
  assert.equal(signer.sign(Buffer.from(vector.signing_bytes_hex, 'hex')), vector.event.signature);
  assert.equal(
    verifyEd25519(Buffer.from(vector.signing_bytes_hex, 'hex'), vector.event.signature, vector.public_key_hex),
    true,
  );
});

test('le letture sono eventi P04 validi, firmati e con progressivi contigui da 1', async () => {
  const device = new SimulatedDevice(config(), new MemoryJournal());
  const values = scenarioValues(demoScenario, 42);
  const lines = await drain(new SimulatorAdapter(device, { values }));

  assert.equal(lines.length, demoScenario.length);
  lines.forEach((line, index) => {
    assert.ok(!line.includes('\n'), 'la riga non contiene il LF di trasporto');
    const event = parseEvent(Buffer.from(line, 'utf8'));
    const { body } = event;
    assert.equal(body.event_type, 'SENSOR_READING');
    assert.equal(body.author_id, 'DEV-001');
    assert.equal(body.payload.sequence_number, index + 1);
    assert.equal(body.payload.measurement_profile_id, 'hc_echo_us');
    assert.equal(body.payload.value, values[index]);
    assert.equal(body.timestamp_ms, 1_765_000_000_000 + 15_000 * (index + 1));
    assert.equal(sha256Hex(eventIdBytes(body)), event.event_id);
    assert.equal(verifyEd25519(eventSigningBytes(event), event.signature, device.signer.publicKeyHex), true);
  });
});

test('gli scenari sono deterministici e rispettano il profilo hc_echo_us', () => {
  const values = scenarioValues(demoScenario, 7);
  assert.deepEqual(scenarioValues(demoScenario, 7), values);
  demoScenario.forEach((kind, index) => {
    const value = values[index]!;
    assert.ok(value >= hcEchoProfile.min && value <= hcEchoProfile.max);
    if (kind === 'timeout') assert.equal(value, 0);
    if (kind === 'closed') assert.ok(value >= 876 && value <= 985);
    if (kind === 'open') assert.ok(value === 3121 || (value >= 8138 && value <= 8289));
  });
});

test('la consegna fuori ordine non crea buchi né duplicati nella numerazione', async () => {
  const device = new SimulatedDevice(config(), new MemoryJournal());
  const values = scenarioValues(['closed', 'closed', 'closed', 'open', 'open', 'timeout'], 1);
  const adapter = new SimulatorAdapter(device, { values, delayedSequences: [2, 6] });
  const order = (await drain(adapter)).map(sequenceOf);

  assert.deepEqual(order, [1, 3, 2, 4, 5, 6]);
  assert.deepEqual([...order].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6]);
});

test('dopo un riavvio ritrasmette gli stessi byte e il contatore prosegue', async () => {
  const journal = new MemoryJournal();
  const before = new SimulatedDevice(config(), journal);
  const first = new SimulatorAdapter(before, { values: [900, 910, 920] });
  const delivered = await drain(first);
  await first.acknowledge(parseEvent(delivered[0]!).event_id);

  // "Crash": nuovo processo con lo stesso journal e un orologio diverso.
  const after = new SimulatedDevice(config(9_000_000_000_000), journal);
  assert.equal(after.lastSequence, 3);
  const second = new SimulatorAdapter(after, { values: [930] });
  const resent = await drain(second);

  assert.deepEqual(resent.slice(0, 2), delivered.slice(1), 'eventi pendenti identici, non rifirmati');
  assert.equal(sequenceOf(resent[2]!), 4);
  assert.equal(parseEvent(resent[2]!).body.timestamp_ms, 9_000_000_000_000 + 15_000);
});

test('ACK idempotente e riconsegna dei non confermati', async () => {
  const device = new SimulatedDevice(config(), new MemoryJournal());
  const adapter = new SimulatorAdapter(device, { values: [900, 3121] });
  const [one, two] = await drain(adapter);
  const id = parseEvent(one!).event_id;

  await adapter.acknowledge(id);
  await adapter.acknowledge(id);
  await adapter.acknowledge('0'.repeat(64));
  assert.equal(device.lastSequence, 2);
  assert.deepEqual(device.pending().map((event) => event.sequence_number), [2]);

  assert.equal(await adapter.next(), undefined);
  adapter.redeliverUnacknowledged();
  assert.equal(await adapter.next(), two);
});

test('journal su file: sopravvive al riavvio, rifiuta file corrotti e sessioni diverse', () => {
  const folder = mkdtempSync(join(tmpdir(), 'iotbt-simulator-'));
  const path = join(folder, 'journal.json');
  try {
    const device = new SimulatedDevice(config(), new FileJournal(path));
    const event = device.produceReading(950);
    const restarted = new SimulatedDevice(config(), new FileJournal(path));
    assert.equal(restarted.lastSequence, 1);
    assert.deepEqual(restarted.pending(), [event]);

    assert.throws(
      () => new SimulatedDevice({ ...config(), sessionId: 'SESSION-002' }, new FileJournal(path)),
      (error: unknown) => error instanceof DeviceError && error.code === 'SESSION_MISMATCH',
    );

    writeFileSync(path, '{"version":1,');
    assert.throws(() => new SimulatedDevice(config(), new FileJournal(path)), JournalError);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('rifiuta valori fuori profilo, configurazioni non valide e overflow del contatore', () => {
  const device = new SimulatedDevice(config(), new MemoryJournal());
  for (const value of [-1, 30001, 1.5, Number.NaN]) {
    assert.throws(() => device.produceReading(value),
      (error: unknown) => error instanceof DeviceError && error.code === 'INVALID_VALUE');
  }
  assert.equal(device.lastSequence, 0, 'un valore rifiutato non consuma progressivi');

  assert.throws(() => new SimulatedDevice({ ...config(), deviceId: 'DEV 001' }, new MemoryJournal()),
    (error: unknown) => error instanceof DeviceError && error.code === 'INVALID_CONFIG');
  assert.throws(() => new SimulatedDevice({ ...config(), seedHex: 'abc' }, new MemoryJournal()), TypeError);

  const full = new MemoryJournal();
  full.save({ version: 1, device_id: 'DEV-001', session_id: 'SESSION-001', last_sequence: 0xffffffff, pending: [] });
  assert.throws(() => new SimulatedDevice(config(), full).produceReading(900),
    (error: unknown) => error instanceof DeviceError && error.code === 'SEQUENCE_EXHAUSTED');
});
