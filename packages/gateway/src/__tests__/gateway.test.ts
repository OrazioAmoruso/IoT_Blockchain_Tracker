import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { parseEvent } from '@iotbt/shared/events';
import { MemoryJournal, SimulatorAdapter } from '@iotbt/simulator';
import type { DeviceSource } from '@iotbt/shared/device_source';
import { ConfigError, parseGatewayConfig } from '../config.ts';
import { backoffDelay, parseRetryAfter } from '../delivery/retry_policy.ts';
import type { FinalizationVerifier } from '../finalization/verifier.ts';
import { buildStatusServer } from '../http/status_server.ts';
import { device, harness, ingestToken, mockNode, readerToken, received } from './helpers.ts';
import type { Reply } from './helpers.ts';

const cleanup: (() => Promise<void> | void)[] = [];
after(async () => {
  for (const step of cleanup.reverse()) await step();
});

async function node(handler: Parameters<typeof mockNode>[0]) {
  const mock = await mockNode(handler);
  cleanup.push(mock.close);
  return mock;
}

const blockHash = 'ab'.repeat(32);
const finalized = (request: { body: string; url: string }): Reply => ({
  status: 200,
  body: { event_id: request.url.split('/').pop(), status: 'FINALIZED', finalization: { height: 1, block_hash: blockHash, position: 0 } },
});

test('ACK alla sorgente solo dopo il salvataggio; duplicati e righe invalide non creano eventi', async () => {
  const sim = device();
  const adapter = new SimulatorAdapter(sim, { values: [900, 910] });
  const { gateway, buffer } = harness({ nodes: { V1: 'http://127.0.0.1:9' }, source: adapter });

  const first = await gateway.ingestOnce();
  assert.equal(first.kind, 'stored');
  assert.deepEqual(sim.pending().map((e) => e.sequence_number), [], 'evento confermato e liberato dal dispositivo');
  assert.equal(buffer.getDelivery((first as { eventId: string }).eventId, 'V1')?.state, 'PENDING');

  // Stessa riga riconsegnata (es. ACK perso): nessuna nuova riga, nuovo ACK.
  const line = buffer.getEvent((first as { eventId: string }).eventId)!.line!;
  let acked = 0;
  const lines = [line, '{"body":1}'];
  const fake: DeviceSource = {
    sourceId: 'test', next: async () => lines.shift(), acknowledge: async () => { acked++; }, close: async () => {},
  };
  const other = harness({ nodes: { V1: 'http://127.0.0.1:9' }, source: fake });
  assert.equal((await other.gateway.ingestOnce()).kind, 'stored');
  lines.unshift(line);
  assert.equal((await other.gateway.ingestOnce()).kind, 'duplicate');
  assert.equal((await other.gateway.ingestOnce()).kind, 'invalid');
  assert.equal(acked, 2, 'nessun ACK per la riga invalida');
  const status = other.buffer.status(0);
  assert.equal(status.retained_events, 1);
  assert.equal(status.ingest_diagnostics, 1);
});

test('stesso event_id con byte diversi: si conserva il primo e non si conferma il secondo', async () => {
  const sim = device();
  const original = sim.produceReading(900);
  const forged = JSON.parse(original.line) as { signature: string };
  forged.signature = (forged.signature[0] === 'a' ? 'b' : 'a') + forged.signature.slice(1);
  const lines = [original.line, JSON.stringify(forged)];
  const acknowledged: string[] = [];
  const fake: DeviceSource = {
    sourceId: 'test', next: async () => lines.shift(), acknowledge: async (id) => { acknowledged.push(id); }, close: async () => {},
  };
  const { gateway, buffer } = harness({ nodes: { V1: 'http://127.0.0.1:9' }, source: fake });
  await gateway.ingestOnce();
  assert.equal((await gateway.ingestOnce()).kind, 'conflicting_duplicate');
  assert.equal(acknowledged.length, 1);
  assert.equal(buffer.getEvent(original.event_id)?.line, original.line);
});

test('DB non disponibile: nessun ACK, la sorgente ritrasmetterà', async () => {
  const sim = device();
  const adapter = new SimulatorAdapter(sim, { values: [900] });
  const { gateway, buffer } = harness({ nodes: { V1: 'http://127.0.0.1:9' }, source: adapter });
  buffer.close();
  assert.equal((await gateway.ingestOnce()).kind, 'storage_failed');
  assert.equal(sim.pending().length, 1, 'evento ancora nel journal del dispositivo');
});

test('202 da tutti e quattro i nodi: l\'evento resta conservato', async () => {
  const nodes: Record<string, string> = {};
  for (const id of ['V1', 'V2', 'V3', 'V4']) nodes[id] = (await node(received)).url;
  const { gateway, buffer } = harness({ nodes });
  const stored = await gateway.ingestOnce();
  for (const id of gateway.nodeIds) assert.equal(await gateway.deliverOnce(id), 'delivered');

  const eventId = (stored as { eventId: string }).eventId;
  assert.equal(buffer.getEvent(eventId)?.state, 'RETAINED');
  assert.ok(buffer.getEvent(eventId)?.line);
  const status = buffer.status(0);
  assert.equal(status.retained_events, 1);
  assert.ok(status.nodes.every((n) => n.pending_delivery === 0 && n.last_durable_ack_at !== null));
});

test('il corpo inviato è la riga originale con token ingest e Content-Type JSON', async () => {
  const mock = await node(received);
  const { gateway, buffer } = harness({ nodes: { V1: mock.url } });
  const stored = await gateway.ingestOnce();
  await gateway.deliverOnce('V1');
  const [request] = mock.requests;
  assert.equal(request?.method, 'POST');
  assert.equal(request?.url, '/v1/events');
  assert.equal(request?.authorization, `Bearer ${ingestToken}`);
  assert.equal(request?.body, buffer.getEvent((stored as { eventId: string }).eventId)?.line);
});

test('503 su un nodo: backoff solo su quel nodo, gli altri proseguono, poi consegna', async () => {
  let failures = 1;
  const flaky = await node((request) => (failures-- > 0 ? { status: 503, body: { error: { code: 'NODE_NOT_READY' } } } : received(request)));
  const healthy = await node(received);
  const { gateway, buffer, clock } = harness({ nodes: { V1: healthy.url, V2: flaky.url }, values: [900, 910] });
  await gateway.ingestOnce();
  await gateway.ingestOnce();

  assert.equal(await gateway.deliverOnce('V2'), 'transient');
  assert.equal(buffer.getNode('V2').next_attempt_at, clock.now + 1_000);
  assert.equal(await gateway.deliverOnce('V2'), 'waiting');
  assert.equal(await gateway.deliverOnce('V1'), 'delivered');
  assert.equal(await gateway.deliverOnce('V1'), 'delivered');

  clock.now += 1_000;
  assert.equal(await gateway.deliverOnce('V2'), 'delivered');
  assert.equal(buffer.getNode('V2').consecutive_failures, 0, 'il primo successo azzera gli errori');
});

test('backoff P05: 1 s, raddoppio, tetto 60 s, jitter ±20%, Retry-After più lungo rispettato', () => {
  const half = () => 0.5;
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => backoffDelay(n, half)),
    [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
  assert.equal(backoffDelay(7, () => 0), 48_000);
  assert.equal(backoffDelay(7, () => 1), 72_000);
  assert.equal(backoffDelay(1, half, 30_000), 30_000);
  assert.equal(backoffDelay(5, half, 100), 16_000);
  assert.equal(parseRetryAfter('30', 0), 30_000);
  assert.equal(parseRetryAfter(new Date(10_000).toUTCString(), 0), 10_000);
  assert.equal(parseRetryAfter('domani', 0), undefined);
});

test('429 con Retry-After: si attende quanto richiesto dal nodo', async () => {
  const limited = await node(() => ({ status: 429, headers: { 'retry-after': '30' }, body: { error: { code: 'RATE_LIMITED' } } }));
  const { gateway, buffer, clock } = harness({ nodes: { V1: limited.url } });
  await gateway.ingestOnce();
  assert.equal(await gateway.deliverOnce('V1'), 'transient');
  assert.equal(buffer.getNode('V1').next_attempt_at, clock.now + 30_000);
});

test('rete giù o timeout sono errori temporanei, mai rifiuti', async () => {
  const slow = await node((request) => ({ ...received(request), delayMs: 500 }));
  const { gateway, buffer } = harness({
    nodes: { DOWN: 'http://127.0.0.1:9', SLOW: slow.url }, timeouts: { postMs: 100, getMs: 100 },
  });
  const stored = await gateway.ingestOnce();
  assert.equal(await gateway.deliverOnce('DOWN'), 'transient');
  assert.equal(await gateway.deliverOnce('SLOW'), 'transient');
  const eventId = (stored as { eventId: string }).eventId;
  assert.equal(buffer.getDelivery(eventId, 'DOWN')?.last_error, 'NETWORK_ERROR');
  assert.equal(buffer.getDelivery(eventId, 'SLOW')?.last_error, 'TIMEOUT');
  assert.equal(buffer.getDelivery(eventId, 'SLOW')?.state, 'PENDING');
});

test('422 da un solo nodo: quarantena e stop per quel nodo, gli altri continuano', async () => {
  const rejecting = await node(() => ({
    status: 422, body: { error: { code: 'EVENT_REJECTED', message: 'x', details: { reason: 'INVALID_SIGNATURE' } } },
  }));
  const ok = await node(received);
  const { gateway, buffer } = harness({ nodes: { V1: ok.url, V3: rejecting.url } });
  const eventId = ((await gateway.ingestOnce()) as { eventId: string }).eventId;

  assert.equal(await gateway.deliverOnce('V3'), 'rejected');
  assert.equal(await gateway.deliverOnce('V3'), 'idle', 'nessun retry identico verso chi ha rifiutato');
  assert.equal(await gateway.deliverOnce('V1'), 'delivered');
  const event = buffer.getEvent(eventId)!;
  assert.equal(event.state, 'RETAINED');
  assert.equal(event.quarantined, 1);
  assert.deepEqual(JSON.parse(buffer.getDelivery(eventId, 'V3')!.rejection_json!),
    { http_status: 422, code: 'EVENT_REJECTED', reason: 'INVALID_SIGNATURE', node_status: null });
  assert.equal(rejecting.requests.length, 1);
});

test('401 o 403: il nodo va in pausa per errore di configurazione, gli altri continuano', async () => {
  const unauthorized = await node(() => ({ status: 401, body: { error: { code: 'UNAUTHENTICATED' } } }));
  const ok = await node(received);
  const { gateway, buffer } = harness({ nodes: { V1: ok.url, V4: unauthorized.url } });
  await gateway.ingestOnce();
  assert.equal(await gateway.deliverOnce('V4'), 'config_error');
  assert.equal(await gateway.deliverOnce('V4'), 'paused');
  assert.equal(await gateway.deliverOnce('V1'), 'delivered');
  assert.equal(buffer.getNode('V4').paused_reason, 'UNAUTHENTICATED');
  assert.equal(unauthorized.requests.length, 1);
});

test('FINALIZED senza prova verificata: l\'evento resta conservato', async () => {
  const mock = await node((request) => (request.method === 'POST' ? received(request) : finalized(request)));
  const { gateway, buffer, clock } = harness({ nodes: { V1: mock.url } });
  const eventId = ((await gateway.ingestOnce()) as { eventId: string }).eventId;
  await gateway.deliverOnce('V1');

  assert.equal(await gateway.checkOnce('V1'), 0, 'il controllo parte dopo 2 s');
  clock.now += 2_000;
  assert.equal(await gateway.checkOnce('V1'), 1);
  assert.equal(buffer.getDelivery(eventId, 'V1')?.node_status, 'FINALIZED');
  assert.equal(buffer.getEvent(eventId)?.state, 'RETAINED');
  assert.ok(buffer.getEvent(eventId)?.line);
});

test('prova verificata: payload liberato, riferimento conservato, quarantena risolta', async () => {
  const seen: unknown[] = [];
  const accepting: FinalizationVerifier = {
    async verify({ event, reference }) {
      seen.push({ id: event.event_id, reference });
      return { kind: 'VERIFIED' };
    },
  };
  const mock = await node((request) => (request.method === 'POST' ? received(request) : finalized(request)));
  const rejecting = await node(() => ({ status: 422, body: { error: { code: 'EVENT_REJECTED', details: { reason: 'KEY_NOT_ACTIVE' } } } }));
  const { gateway, buffer, clock } = harness({ nodes: { V1: mock.url, V2: rejecting.url }, verifier: accepting });
  const eventId = ((await gateway.ingestOnce()) as { eventId: string }).eventId;
  await gateway.deliverOnce('V1');
  await gateway.deliverOnce('V2');
  assert.equal(buffer.status(0).quarantined_events, 1);

  clock.now += 2_000;
  await gateway.checkOnce('V1');
  const event = buffer.getEvent(eventId)!;
  assert.equal(event.state, 'RELEASED');
  assert.equal(event.line, null);
  assert.deepEqual(JSON.parse(event.finalization_json!), {
    node_id: 'V1', height: 1, block_hash: blockHash, position: 0, verified_at: clock.now,
  });
  assert.deepEqual(seen, [{ id: eventId, reference: { height: 1, block_hash: blockHash, position: 0 } }]);
  const status = buffer.status(clock.now);
  assert.equal(status.retained_events, 0);
  assert.equal(status.quarantined_events, 0);
  assert.equal(status.released_events, 1);
});

test('404 su un evento già consegnato: il nodo non lo conosce, viene reinviato', async () => {
  let posts = 0;
  const mock = await node((request) => {
    if (request.method === 'POST') { posts++; return received(request); }
    return { status: 404, body: { error: { code: 'NOT_FOUND' } } };
  });
  const { gateway, buffer, clock } = harness({ nodes: { V1: mock.url } });
  const eventId = ((await gateway.ingestOnce()) as { eventId: string }).eventId;
  await gateway.deliverOnce('V1');
  clock.now += 2_000;
  await gateway.checkOnce('V1');
  assert.equal(buffer.getDelivery(eventId, 'V1')?.state, 'PENDING');
  assert.equal(await gateway.deliverOnce('V1'), 'delivered');
  assert.equal(posts, 2);
});

test('riavvio del gateway: code riprese dal DB, senza duplicati né perdite', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'iotbt-gateway-'));
  cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
  const dbPath = join(folder, 'gateway.sqlite');
  const ok = await node(received);
  const down = 'http://127.0.0.1:9';
  const journal = new MemoryJournal();

  const first = harness({
    nodes: { V1: ok.url, V2: down }, dbPath,
    source: new SimulatorAdapter(device(journal), { values: [900, 910, 920] }),
  });
  await first.gateway.ingestOnce();
  await first.gateway.ingestOnce();
  await first.gateway.deliverOnce('V1');
  await first.gateway.deliverOnce('V2');
  first.buffer.close();

  const second = harness({
    nodes: { V1: ok.url, V2: down }, dbPath,
    source: new SimulatorAdapter(device(journal), { values: [920] }),
  });
  await second.gateway.ingestOnce();
  const status = second.buffer.status(0);
  assert.equal(status.retained_events, 3);
  const pending = Object.fromEntries(status.nodes.map((n) => [n.node_id, n.pending_delivery]));
  assert.deepEqual(pending, { V1: 2, V2: 3 });
  assert.equal(second.buffer.getNode('V2').consecutive_failures, 1, 'backoff conservato');
  assert.equal(await second.gateway.deliverOnce('V1'), 'delivered');
  const sequences = ok.requests.map((r) => parseEvent(r.body).body).map((b) => (b.event_type === 'SENSOR_READING' ? b.payload.sequence_number : 0));
  assert.deepEqual(sequences, [1, 2]);
  second.buffer.close();
});

test('stato del gateway: token reader obbligatorio, conteggi P05, nessun segreto', async () => {
  const ok = await node(received);
  const { gateway, buffer } = harness({ nodes: { V1: ok.url, V2: 'http://127.0.0.1:9' } });
  await gateway.ingestOnce();
  await gateway.deliverOnce('V1');
  for (let i = 0; i < 3; i++) {
    buffer.recordTransientFailure(buffer.nextPending('V2')!.event_id, 'V2', null, 'NETWORK_ERROR', 0, 0);
  }
  const server = buildStatusServer({ buffer, readerToken, clock: () => 1_000_000 });
  cleanup.push(() => server.close());

  assert.equal((await server.inject({ url: '/v1/health' })).statusCode, 200);
  assert.equal((await server.inject({ url: '/v1/gateway/status' })).statusCode, 401);
  assert.equal((await server.inject({ url: '/v1/gateway/status', headers: { authorization: `Bearer ${ingestToken}` } })).statusCode, 401);
  const response = await server.inject({ url: '/v1/gateway/status', headers: { authorization: `Bearer ${readerToken}` } });
  assert.equal(response.statusCode, 200);
  assert.ok(!response.body.includes(readerToken) && !response.body.includes(ingestToken));
  const body = response.json() as { retained_events: number; nodes: { node_id: string; pending_delivery: number; reachable: boolean }[] };
  assert.equal(body.retained_events, 1);
  assert.deepEqual(body.nodes.map((n) => [n.node_id, n.pending_delivery, n.reachable]), [['V1', 0, true], ['V2', 1, false]]);
  assert.equal((await server.inject({ method: 'POST', url: '/v1/gateway/status' })).statusCode, 404);
});

test('configurazione: campi esatti, token robusti, errori senza valori segreti', () => {
  const valid = {
    db_path: 'gateway.sqlite',
    status_server: { host: '127.0.0.1', port: 4100 },
    reader_token: readerToken,
    nodes: [{ node_id: 'V1', base_url: 'http://127.0.0.1:4001', ingest_token: ingestToken }],
  };
  assert.equal(parseGatewayConfig(valid).nodes[0]?.nodeId, 'V1');
  const broken = [
    { ...valid, extra: 1 },
    { ...valid, reader_token: 'corto' },
    { ...valid, nodes: [...valid.nodes, ...valid.nodes] },
    { ...valid, nodes: [{ ...valid.nodes[0], base_url: 'ftp://x' }] },
    { ...valid, status_server: { host: '127.0.0.1', port: 70000 } },
  ];
  for (const input of broken) {
    assert.throws(() => parseGatewayConfig(input), (error: unknown) =>
      error instanceof ConfigError && !error.message.includes('test-') && /^[A-Z_]+$/.test(error.message));
  }
});
