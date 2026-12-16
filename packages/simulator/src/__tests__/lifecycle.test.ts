import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { eventIdBytes, eventSigningBytes, parseEvent } from '@iotbt/shared/events';
import { ActorsFileError, actorFor, findActorsFile, parseActorsFile } from '../lifecycle/actors.ts';
import { shipmentCollected, shipmentCreated, shipmentReceived } from '../lifecycle/events.ts';
import { Outbox } from '../lifecycle/outbox.ts';
import { readShipment, sendToAllNodes } from '../lifecycle/send.ts';
import { createEd25519Signer, sha256Hex, verifyEd25519 } from '../signer.ts';

const cleanup: (() => void | Promise<void>)[] = [];
after(async () => {
  for (const step of cleanup.reverse()) await step();
});

function seed(label: string) {
  const seedHex = sha256Hex(Buffer.from(`IOTBT/LIFECYCLE-TEST/${label}`));
  return { seed_hex: seedHex, public_key: createEd25519Signer(seedHex).publicKeyHex };
}

// Stesso formato di scripts/init-demo.mjs (.demo-runtime/actors.private.json), con semi di prova pubblici.
function rawFile(nodes: { node_id: string; base_url: string }[] = [{ node_id: 'V1', base_url: 'http://127.0.0.1:4001' }]) {
  return {
    chain_id: 'iotbt-demo',
    shipment_id: 'SPED-001',
    nodes: nodes.map((n) => ({ ...n, ingest_token: `${n.node_id}-ingest-token`, reader_token: `${n.node_id}-reader-token` })),
    actors: [
      { author_id: 'V1', key_id: 'V1-K1', role: 'PRODUCER', ...seed('V1') },
      { author_id: 'V2', key_id: 'V2-K1', role: 'CARRIER', ...seed('V2') },
      { author_id: 'V3', key_id: 'V3-K1', role: 'WAREHOUSE', ...seed('V3') },
      { author_id: 'V4', key_id: 'V4-K1', role: 'INSPECTOR', ...seed('V4') },
    ],
  };
}

test('file attori: formato di init-demo, ruoli e corrispondenza seme/chiave pubblica', () => {
  const file = parseActorsFile(rawFile());
  assert.equal(actorFor(file, 'PRODUCER').authorId, 'V1');
  assert.equal(actorFor(file, 'WAREHOUSE').keyId, 'V3-K1');
  const wrongKey = rawFile();
  wrongKey.actors[1]!.public_key = seed('altro').public_key;
  assert.throws(() => parseActorsFile(wrongKey), (e: unknown) => e instanceof ActorsFileError && e.message === 'ACTORS_FILE_KEY_MISMATCH');
  const badRole = rawFile();
  badRole.actors[0]!.role = 'ADMIN';
  assert.throws(() => parseActorsFile(badRole), ActorsFileError);
  const noCarrier = rawFile();
  noCarrier.actors.splice(1, 1);
  assert.throws(() => actorFor(parseActorsFile(noCarrier), 'CARRIER'), /ACTORS_FILE_MISSING_CARRIER/);
});

test('ricerca del file attori risalendo dalla cartella del pacchetto alla radice', () => {
  const root = mkdtempSync(join(tmpdir(), 'iotbt-actors-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const nested = join(root, 'packages', 'simulator');
  mkdirSync(join(root, '.demo-runtime'));
  mkdirSync(nested, { recursive: true });
  writeFileSync(join(root, '.demo-runtime', 'actors.private.json'), '{}');
  assert.equal(findActorsFile([nested]), join(root, '.demo-runtime', 'actors.private.json'));
  assert.equal(findActorsFile([tmpdir()]), undefined);
});

test('eventi firmati P04 validi, con autori e payload richiesti dal nodo', () => {
  const file = parseActorsFile(rawFile());
  const common = { chainId: 'iotbt-demo', shipmentId: 'SPED-001', timestampMs: 1_765_000_000_000 };
  const created = shipmentCreated(actorFor(file, 'PRODUCER'), common, {
    containerId: 'CONT-001', carrierId: 'V2', warehouseId: 'V3',
    deviceId: 'DEV-ESP32', sessionId: 'SESSION-001', measurementProfileId: 'hc_echo_us',
  });
  const collected = shipmentCollected(actorFor(file, 'CARRIER'), common);
  const received = shipmentReceived(actorFor(file, 'WAREHOUSE'), common, { sessionId: 'SESSION-001', finalSequenceNumber: 23 });

  for (const [{ line }, author] of [[created, 'V1'], [collected, 'V2'], [received, 'V3']] as const) {
    const event = parseEvent(line);
    assert.equal(event.body.author_id, author);
    assert.equal(sha256Hex(eventIdBytes(event.body)), event.event_id);
    const key = file.actors.find((a) => a.authorId === author)!.publicKey;
    assert.equal(verifyEd25519(eventSigningBytes(event), event.signature, key), true);
  }
  assert.deepEqual({ ...parseEvent(created.line).body.payload }, {
    container_id: 'CONT-001', producer_id: 'V1', carrier_id: 'V2', warehouse_id: 'V3',
    device_id: 'DEV-ESP32', session_id: 'SESSION-001', measurement_profile_id: 'hc_echo_us',
  });
  assert.deepEqual({ ...parseEvent(collected.line).body.payload }, {});
  assert.deepEqual({ ...parseEvent(received.line).body.payload }, { session_id: 'SESSION-001', final_sequence_number: 23 });
  assert.throws(() => shipmentCollected(actorFor(file, 'PRODUCER'), common), /ROLE_MISMATCH/);
});

test("outbox: l'evento firmato si rilegge identico e si ritrasmette senza rifirmarlo", () => {
  const folder = mkdtempSync(join(tmpdir(), 'iotbt-outbox-'));
  cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
  const file = parseActorsFile(rawFile());
  const outbox = new Outbox(join(folder, 'outbox'));
  assert.equal(outbox.load('SPED-001', 'SHIPMENT_COLLECTED'), undefined);
  const { line } = shipmentCollected(actorFor(file, 'CARRIER'), { chainId: 'iotbt-demo', shipmentId: 'SPED-001', timestampMs: 1 });
  outbox.save('SPED-001', 'SHIPMENT_COLLECTED', line);
  assert.equal(outbox.load('SPED-001', 'SHIPMENT_COLLECTED'), line);
  writeFileSync(join(folder, 'outbox', 'SPED-001.SHIPMENT_CREATED.json'), '{"rotto":');
  assert.throws(() => outbox.load('SPED-001', 'SHIPMENT_CREATED'), /OUTBOX_CORRUPTED/);
});

test('invio ai quattro nodi: tentativi indipendenti, rifiuti e attese riportati per nodo', async () => {
  const calls: Record<string, number> = {};
  const replies: Record<string, (n: number) => { status: number; body: unknown }> = {
    V1: () => ({ status: 202, body: { status: 'RECEIVED', duplicate: false, waiting: null } }),
    V2: () => ({ status: 200, body: { status: 'RECEIVED', duplicate: true } }),
    V3: (n) => (n === 1 ? { status: 503, body: { error: { code: 'NODE_NOT_READY' } } }
      : { status: 202, body: { status: 'WAITING_DEPENDENCY', duplicate: false, waiting: { reason: 'SHIPMENT_NOT_FINALIZED' } } }),
    V4: () => ({ status: 422, body: { error: { code: 'EVENT_REJECTED', details: { reason: 'ROLE_NOT_AUTHORIZED' } } } }),
  };
  const server = createServer((request, response) => {
    const node = request.url!.split('/')[1]!;
    calls[node] = (calls[node] ?? 0) + 1;
    assert.equal(request.headers.authorization, `Bearer ${node}-ingest-token`);
    const reply = replies[node]!(calls[node]!);
    response.writeHead(reply.status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const file = parseActorsFile(rawFile(['V1', 'V2', 'V3', 'V4', 'V5'].map((id) => ({
    node_id: id, base_url: id === 'V5' ? 'http://127.0.0.1:9' : `${base}/${id}`,
  }))));

  const results = await sendToAllNodes(file.nodes, '{"evento":1}', { sleep: async () => {} });
  assert.deepEqual(results.map((r) => [r.nodeId, r.outcome, r.httpStatus, r.detail]), [
    ['V1', 'RECEIVED', 202, 'RECEIVED'],
    ['V2', 'DUPLICATE', 200, 'RECEIVED'],
    ['V3', 'RECEIVED', 202, 'WAITING_DEPENDENCY (SHIPMENT_NOT_FINALIZED)'],
    ['V4', 'REJECTED', 422, 'EVENT_REJECTED (ROLE_NOT_AUTHORIZED)'],
    ['V5', 'UNAVAILABLE', null, 'NETWORK_ERROR'],
  ]);
  assert.equal(calls['V3'], 2, 'il 503 viene ritentato');
  assert.equal(calls['V4'], 1, 'il 422 no');
  assert.deepEqual(await readShipment(file.nodes[4]!, 'SPED-001'),
    { nodeId: 'V5', state: 'NON_RAGGIUNGIBILE', lastSequence: null });
});
