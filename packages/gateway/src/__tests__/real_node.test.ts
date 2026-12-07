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
import { device, harness, ingestToken, readerToken, testSeed } from './helpers.ts';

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
