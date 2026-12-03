import assert from 'node:assert/strict';
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import Database from 'better-sqlite3';
import { eventIdBytes, eventSigningBytes } from '@iotbt/shared/events';
import type { EventBody } from '@iotbt/shared/events';
import { EventService } from '../app/event-service.ts';
import { parseLocalConfiguration } from '../app/local-config.ts';
import { nodeCrypto } from '../crypto/node_crypto_adapter.ts';
import { SqliteRepository } from '../persistence/sqlite-repository.ts';
import { buildHttpServer } from '../transport/http-server.ts';

const authors = { Producer: 'PRODUCER', Carrier: 'CARRIER', Warehouse: 'WAREHOUSE', Device: 'DEVICE' };
const seeds = new Map<string, string>();
const configuration = parseLocalConfiguration({
  chain_id: 'Chain',
  validator_id: 'Producer',
  authors: Object.entries(authors).map(([author_id, role]) => {
    // Public, distinct deterministic seeds exclusively for these integration fixtures.
    const seed = createHash('sha256').update('W02-A test only: ' + author_id).digest();
    seeds.set(author_id, seed.toString('hex'));
    const privateKey = createPrivateKey({
      key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
      format: 'der', type: 'pkcs8',
    });
    const public_key = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
    return { author_id, role, key_id: author_id + '-K1', public_key };
  }),
  measurement_profiles: [{ measurement_profile_id: 'hc_echo_us', min_value: 0, max_value: 30_000 }],
  tokens: [
    { role: 'ingest', token: 'test-ingest' },
    { role: 'reader', token: 'test-reader' },
    { role: 'peer', token: 'test-peer' },
  ],
});

const transport = { authorization: 'Bearer test-ingest', 'content-type': 'application/json' };
const reader = { authorization: 'Bearer test-reader' };

function fixture(part: Pick<EventBody, 'author_id'> & (
  | Pick<Extract<EventBody, { event_type: 'SHIPMENT_CREATED' }>, 'event_type' | 'payload'>
  | Pick<Extract<EventBody, { event_type: 'SHIPMENT_COLLECTED' }>, 'event_type' | 'payload'>
  | Pick<Extract<EventBody, { event_type: 'SENSOR_READING' }>, 'event_type' | 'payload'>
  | Pick<Extract<EventBody, { event_type: 'SHIPMENT_RECEIVED' }>, 'event_type' | 'payload'>
)) {
  const body: EventBody = {
    ...part, schema_version: 1, chain_id: 'Chain', shipment_id: 'Shipment',
    key_id: part.author_id + '-K1', timestamp_ms: 10,
  };
  const event_id = nodeCrypto.sha256(eventIdBytes(body));
  const seed = seeds.get(part.author_id);
  assert.ok(seed);
  return { body, event_id, signature: nodeCrypto.sign(eventSigningBytes({ body, event_id }), seed) };
}

const created = fixture({
  event_type: 'SHIPMENT_CREATED', author_id: 'Producer',
  payload: {
    container_id: 'Container', producer_id: 'Producer', carrier_id: 'Carrier', warehouse_id: 'Warehouse',
    device_id: 'Device', session_id: 'Session', measurement_profile_id: 'hc_echo_us',
  },
});
const collected = fixture({ event_type: 'SHIPMENT_COLLECTED', author_id: 'Carrier', payload: {} });
const received = fixture({
  event_type: 'SHIPMENT_RECEIVED', author_id: 'Warehouse', payload: { session_id: 'Session', final_sequence_number: 3 },
});
function reading(sequence_number: number, value = 150) {
  return fixture({
    event_type: 'SENSOR_READING', author_id: 'Device',
    payload: { device_id: 'Device', session_id: 'Session', measurement_profile_id: 'hc_echo_us', sequence_number, value },
  });
}

function node(t: TestContext, path = ':memory:') {
  const repository = new SqliteRepository(path, configuration.chainId);
  const service = new EventService(repository, configuration.configuration);
  const server = buildHttpServer({
    service,
    credentials: configuration.credentials,
    validatorId: configuration.validatorId,
    isOpen: () => repository.isOpen(),
  });
  const close = async () => {
    await server.close();
    if (repository.isOpen()) repository.close();
  };
  t.after(close);
  return {
    repository, close, server,
    post: (event: object | string) => server.inject({
      method: 'POST', url: '/v1/events', headers: transport,
      payload: typeof event === 'string' ? event : JSON.stringify(event),
    }),
    getEvent: (id: string, include = '') => server.inject({
      url: '/v1/events/' + id + include, headers: transport,
    }),
    shipment: () => server.inject({ url: '/v1/shipments/Shipment?view=local', headers: reader }),
  };
}

function file(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), 'iotbt-node-'));
  // Close the connections explicitly before test cleanup, including on failure.
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return join(directory, 'node.sqlite');
}

test('HTTP lifecycle, early receipt and buffered reading survive reopening SQLite', async (t) => {
  const path = file(t);
  const first = node(t, path);
  const one = reading(1);
  const two = reading(2);
  const three = reading(3);
  try {
    assert.equal((await first.server.inject('/v1/health')).statusCode, 200);
    assert.equal((await first.post(created)).statusCode, 202);
    assert.equal((await first.shipment()).json().local_logistic_state, 'CREATA');
    const standard = await first.server.inject({ url: '/v1/shipments/Shipment', headers: reader });
    assert.equal(standard.statusCode, 404);
    assert.equal((await first.post(collected)).statusCode, 202);
    assert.equal((await first.shipment()).json().local_logistic_state, 'IN_TRASPORTO');
    assert.equal((await first.post(one)).json().status, 'RECEIVED');
    const gap = await first.post(three);
    assert.equal(gap.statusCode, 202);
    assert.deepEqual(gap.json().waiting, { reason: 'MISSING_SEQUENCE', first_missing_sequence: 2 });
    const closure = await first.post(received);
    assert.equal(closure.statusCode, 202);
    assert.equal(closure.json().status, 'WAITING_DEPENDENCY');
    assert.deepEqual(closure.json().waiting, { reason: 'READINGS_NOT_FINALIZED' });
    const duplicate = await first.post(received);
    assert.equal(duplicate.statusCode, 200);
    assert.equal(duplicate.json().duplicate, true);
    assert.equal(duplicate.json().status, 'WAITING_DEPENDENCY');
  } finally {
    await first.close();
  }

  const restarted = node(t, path);
  try {
    const queue = await restarted.server.inject({ url: '/v1/events?status=WAITING_DEPENDENCY', headers: reader });
    assert.deepEqual(queue.json().events.map((event: { event_id: string }) => event.event_id), [received.event_id]);
    assert.equal((await restarted.getEvent(three.event_id)).json().status, 'WAITING_PREDECESSOR');
    assert.equal((await restarted.post(two)).statusCode, 202);
    const shipment = (await restarted.shipment()).json();
    assert.equal(shipment.local_logistic_state, 'RICEVUTA');
    assert.equal(shipment.last_locally_applied_sequence, 3);

    for (const event of [one, two, three, received]) {
      const result = await restarted.getEvent(event.event_id, '?include=event');
      assert.equal(result.statusCode, 200);
      assert.equal(result.json().status, 'RECEIVED');
      assert.equal(result.json().local_applied, true);
      assert.equal(result.json().finalization, null);
      assert.deepEqual(result.json().event, event);
    }
    const duplicate = await restarted.post(two);
    assert.equal(duplicate.statusCode, 200);
    assert.equal(duplicate.json().duplicate, true);
    assert.equal(restarted.repository.read().revision, 6);
  } finally {
    await restarted.close();
  }

  const last = node(t, path);
  try {
    assert.equal((await last.shipment()).json().local_logistic_state, 'RICEVUTA');
    assert.equal((await last.getEvent(received.event_id)).json().local_applied, true);
    const status = await last.server.inject({ url: '/v1/node/status', headers: transport });
    assert.equal(status.json().event_counts.FINALIZED, 0);
    assert.equal(status.json().event_counts.RECEIVED, 6);
  } finally {
    await last.close();
  }
});

test('parses raw P04 bytes and verifies the ID and signature before any acknowledgement or deduplication', async (t) => {
  const app = node(t);
  assert.equal((await app.post(created)).statusCode, 202);
  const original = JSON.stringify(created);
  const cases: [string | object, number, string, string?][] = [
    [{ ...created, signature: '0'.repeat(128) }, 422, 'EVENT_REJECTED', 'INVALID_SIGNATURE'],
    [{ ...created, body: { ...created.body, timestamp_ms: 11 } }, 422, 'EVENT_REJECTED', 'INVALID_EVENT_ID'],
    [{ ...created, body: { ...created.body, key_id: 'Unknown' } }, 422, 'EVENT_REJECTED', 'KEY_NOT_ACTIVE'],
    [original.replace('"body":', '"body":{},"body":'), 400, 'MALFORMED_REQUEST', 'DUPLICATE_KEY'],
    [original.replace('"timestamp_ms":10', '"timestamp_ms":1e1'), 400, 'MALFORMED_REQUEST', 'INVALID_NUMBER'],
    ['{"a":[[[[[[1]]]]]]}', 400, 'MALFORMED_REQUEST', 'DEPTH_LIMIT'],
    ['{"a":"' + 'a'.repeat(2100) + '"}', 413, 'PAYLOAD_TOO_LARGE', 'CANONICAL_SIZE_LIMIT'],
    [' '.repeat(4097), 413, 'PAYLOAD_TOO_LARGE'],
  ];
  for (const [body, statusCode, code, reason] of cases) {
    const response = await app.post(body);
    assert.equal(response.statusCode, statusCode, response.body);
    assert.equal(response.json().error.code, code);
    assert.equal(response.json().error.details?.reason, reason);
  }
  assert.equal(app.repository.read().revision, 1);
  assert.equal((await app.getEvent(created.event_id)).json().status, 'RECEIVED');
});

test('retains both variants of pending and locally applied sequences as conflict evidence', async (t) => {
  const app = node(t);
  await app.post(created);
  await app.post(collected);
  const one = reading(1);
  await app.post(one);
  const alternateOne = reading(1, 200);
  const existingSlot = await app.post(alternateOne);
  assert.equal(existingSlot.statusCode, 202);
  assert.equal(existingSlot.json().sequence_conflict, true);
  assert.equal(existingSlot.json().local_applied, false);
  assert.equal((await app.getEvent(one.event_id)).json().sequence_conflict, true);

  const three = reading(3);
  const alternateThree = reading(3, 210);
  await app.post(three);
  const pendingSlot = await app.post(alternateThree);
  assert.equal(pendingSlot.statusCode, 202);
  assert.equal(pendingSlot.json().sequence_conflict, true);
  assert.equal((await app.getEvent(three.event_id)).json().sequence_conflict, true);
  await app.post(reading(2));
  assert.equal((await app.shipment()).json().last_locally_applied_sequence, 2);
  assert.equal((await app.post(received)).json().status, 'WAITING_DEPENDENCY');
  assert.equal((await app.post(alternateThree)).statusCode, 200);
});

test('authorization, content type, bounds, snapshots and role separation', async (t) => {
  const app = node(t);
  const { server } = app;
  assert.equal((await server.inject({ url: '/v1/node/status' })).statusCode, 401);
  assert.equal((await server.inject({ url: '/v1/events', headers: transport })).statusCode, 403);
  assert.equal((await server.inject({
    method: 'POST', url: '/v1/events', headers: { ...reader, 'content-type': 'application/json' }, payload: created,
  })).statusCode, 403);
  assert.equal((await server.inject({
    method: 'POST', url: '/v1/events', headers: { ...transport, 'content-type': 'text/plain' }, payload: '{}',
  })).statusCode, 415);
  assert.equal((await app.getEvent('a'.repeat(64))).statusCode, 404);
  assert.equal((await app.getEvent('bad')).statusCode, 400);
  assert.equal((await server.inject({ url: '/v1/events?limit=201', headers: reader })).statusCode, 400);
  await app.post(created);
  await app.post(collected);
  const first = (await server.inject({ url: '/v1/events?limit=1', headers: reader })).json();
  assert.equal(first.has_more, true);
  await app.post(reading(1));
  const next = await server.inject({ url: '/v1/events?limit=1&after=' + first.next_cursor, headers: reader });
  assert.equal(next.statusCode, 200);
  assert.equal(next.json().events[0].event_id, collected.event_id);
  assert.equal(next.json().has_more, false);
  assert.equal(next.json().snapshot_cursor, first.snapshot_cursor);
  const changed = await server.inject({
    url: '/v1/events?status=RECEIVED&after=' + first.next_cursor, headers: reader,
  });
  assert.equal(changed.json().error.code, 'INVALID_CURSOR');
});

test('SQLite rolls back revision, snapshot and inbox on failed durable receipt', async (t) => {
  const path = file(t);
  const app = node(t, path);
  const other = new Database(path);
  try {
    const stale = app.repository.read();
    other.exec(`CREATE TRIGGER reject_insert BEFORE INSERT ON events
      BEGIN SELECT RAISE(ABORT, 'test write failure'); END`);
    const failure = await app.post(created);
    assert.equal(failure.statusCode, 503);
    assert.equal(failure.json().error.code, 'BUFFER_UNAVAILABLE');
    const state = app.repository.read();
    assert.equal(state.revision, 0);
    assert.equal(state.snapshot.shipments.size, 0);
    assert.equal(state.events.size, 0);
    other.exec('DROP TRIGGER reject_insert');
    assert.equal((await app.post(created)).statusCode, 202);
    assert.equal(app.repository.commit(stale, stale.snapshot, stale.events), false);
    assert.equal(app.repository.read().revision, 1);
    assert.equal((await app.shipment()).json().local_logistic_state, 'CREATA');
  } finally {
    other.close();
    await app.close();
  }
});
