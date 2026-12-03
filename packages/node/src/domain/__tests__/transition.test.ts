import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { eventIdBytes } from '@iotbt/shared/events';
import type { EventBody } from '@iotbt/shared/events';
import { emptySnapshot } from '../model.ts';
import type { DomainConfiguration, ValidatorSnapshot, VerifiedEvent } from '../model.ts';
import { InMemoryRepository } from '../repository.ts';
import { applyVerifiedEvent } from '../transition.ts';

const config: DomainConfiguration = {
  roles: new Map([
    ['Producer', 'PRODUCER'], ['Carrier', 'CARRIER'], ['Warehouse', 'WAREHOUSE'],
    ['Inspector', 'INSPECTOR'], ['OtherCarrier', 'CARRIER'], ['OtherWarehouse', 'WAREHOUSE'],
  ]),
  devices: new Set(['Device', 'OtherDevice']),
  measurementProfiles: new Map([
    ['hc_echo_us', { min_value: 0, max_value: 30_000 }],
    ['other_profile', { min_value: 0, max_value: 10 }],
  ]),
};

const common = {
  schema_version: 1, chain_id: 'Chain', shipment_id: 'Shipment', timestamp_ms: 10, key_id: 'Key',
} as const;

type CreationPayload = Extract<EventBody, { event_type: 'SHIPMENT_CREATED' }>['payload'];
type ReadingPayload = Extract<EventBody, { event_type: 'SENSOR_READING' }>['payload'];

function verified(body: EventBody): VerifiedEvent {
  // Domain tests model envelopes already authenticated by the application boundary.
  return {
    body,
    event_id: createHash('sha256').update(eventIdBytes(body)).digest('hex'),
    signature: '0'.repeat(128),
  };
}

function created(payload: Partial<CreationPayload> = {}, fields: Partial<Pick<EventBody, 'author_id' | 'shipment_id' | 'timestamp_ms'>> = {}) {
  return verified({
    ...common,
    author_id: 'Producer',
    ...fields,
    event_type: 'SHIPMENT_CREATED',
    payload: {
      container_id: 'Container', producer_id: 'Producer', carrier_id: 'Carrier', warehouse_id: 'Warehouse',
      device_id: 'Device', session_id: 'Session', measurement_profile_id: 'hc_echo_us', ...payload,
    },
  });
}

function collected(author_id = 'Carrier', timestamp_ms = 10) {
  return verified({ ...common, author_id, timestamp_ms, event_type: 'SHIPMENT_COLLECTED', payload: {} });
}

function reading(sequence_number: number, payload: Partial<ReadingPayload> = {}, author_id = 'Device') {
  return verified({
    ...common, author_id, event_type: 'SENSOR_READING',
    payload: { device_id: 'Device', session_id: 'Session', measurement_profile_id: 'hc_echo_us',
      sequence_number, value: 100, ...payload },
  });
}

function received(final_sequence_number: number, author_id = 'Warehouse', session_id = 'Session') {
  return verified({
    ...common, author_id, event_type: 'SHIPMENT_RECEIVED',
    payload: { session_id, final_sequence_number },
  });
}

function apply(snapshot: ValidatorSnapshot, event: VerifiedEvent) {
  return applyVerifiedEvent(snapshot, config, event);
}

function applied(snapshot: ValidatorSnapshot, event: VerifiedEvent) {
  const result = apply(snapshot, event);
  assert.equal(result.status, 'APPLIED');
  return result.snapshot;
}

function inTransit() {
  return applied(applied(emptySnapshot('Chain'), created()), collected());
}

function assertRejected(snapshot: ValidatorSnapshot, event: VerifiedEvent, code: string, retryable = false) {
  assert.deepEqual(apply(snapshot, event), { status: 'REJECTED', code, retryable, snapshot });
}

test('applies the complete shipment lifecycle and keeps historical retries idempotent', () => {
  const start = emptySnapshot('Chain');
  const first = applied(start, created());
  assert.equal(start.shipments.size, 0);
  assert.equal(first.shipments.get('Shipment')?.status, 'CREATA');

  const transit = applied(first, collected());
  assert.equal(transit.shipments.get('Shipment')?.status, 'IN_TRASPORTO');
  const readings = [reading(1), reading(2), reading(3)];
  const closed = applied(readings.reduce(applied, transit), received(3));

  assert.equal(closed.shipments.get('Shipment')?.status, 'RICEVUTA');
  assert.equal(closed.shipments.get('Shipment')?.lastSequence, 3);
  assert.equal(closed.ledger.size, 6);
  assert.deepEqual(apply(closed, reading(3)), { status: 'DUPLICATE_IDEMPOTENT', snapshot: closed });
  assert.deepEqual(apply(closed, received(3)), { status: 'DUPLICATE_IDEMPOTENT', snapshot: closed });
  assertRejected(closed, reading(4), 'SHIPMENT_CLOSED');
  assertRejected(closed, collected('Carrier', 11), 'SHIPMENT_CLOSED');
  assertRejected(closed, received(4), 'SHIPMENT_CLOSED');
});

test('buffers reading 3 and releases it after 2, leaving the previous snapshot intact', () => {
  const initial = applied(inTransit(), reading(1));
  assert.deepEqual(apply(initial, reading(1)), { status: 'DUPLICATE_IDEMPOTENT', snapshot: initial });
  const third = reading(3);
  const buffered = apply(initial, third);
  assert.equal(buffered.status, 'BUFFERED_OUT_OF_ORDER');
  assert.equal(buffered.snapshot.shipments.get('Shipment')?.lastSequence, 1);
  assert.equal(buffered.snapshot.ledger.get(third.event_id)?.status, 'WAITING_PREDECESSOR');
  assert.equal(initial.ledger.has(third.event_id), false);
  assert.deepEqual(apply(buffered.snapshot, third), {
    status: 'DUPLICATE_IDEMPOTENT', snapshot: buffered.snapshot,
  });

  const second = reading(2);
  const release = apply(buffered.snapshot, second);
  assert.equal(release.status, 'APPLIED');
  assert.deepEqual(release.appliedEventIds, [second.event_id, third.event_id]);
  assert.equal(release.snapshot.shipments.get('Shipment')?.lastSequence, 3);
  assert.equal(release.snapshot.ledger.get(third.event_id)?.status, 'APPLIED');
  assert.equal(buffered.snapshot.ledger.get(third.event_id)?.status, 'WAITING_PREDECESSOR');
});

test('retains both pending candidates and does not choose one when the gap closes', () => {
  const third = reading(3);
  const alternate = reading(3, { value: 101 });
  const buffered = apply(applied(inTransit(), reading(1)), third).snapshot;
  const conflict = apply(buffered, alternate);
  assert.equal(conflict.status, 'CONFLICT');
  assert.equal(conflict.code, 'PENDING_SEQUENCE_CONFLICT');
  assert.deepEqual(conflict.conflictingEventIds, [third.event_id]);
  assert.deepEqual(conflict.snapshot.ledger.get(alternate.event_id), {
    event: alternate, status: 'PENDING_SEQUENCE_CONFLICT',
  });
  assert.equal(conflict.snapshot.ledger.get(third.event_id)?.status, 'PENDING_SEQUENCE_CONFLICT');
  assert.deepEqual(apply(conflict.snapshot, alternate), {
    status: 'DUPLICATE_IDEMPOTENT', snapshot: conflict.snapshot,
  });

  const second = reading(2);
  const result = apply(conflict.snapshot, second);
  assert.equal(result.status, 'APPLIED');
  assert.deepEqual(result.appliedEventIds, [second.event_id]);
  assert.equal(result.snapshot.shipments.get('Shipment')?.lastSequence, 2);
  assertRejected(result.snapshot, received(3), 'READINGS_NOT_FINALIZED', true);
});

test('rejects a conflicting historical sequence and detects distinct body under the same ID', () => {
  const first = reading(1);
  const snapshot = applied(inTransit(), first);
  const changed = reading(1, { value: 101 });
  assert.deepEqual(apply(snapshot, changed), {
    status: 'CONFLICT', code: 'SEQUENCE_ALREADY_APPLIED', conflictingEventIds: [first.event_id], snapshot,
  });
  assert.deepEqual(apply(snapshot, { ...changed, event_id: first.event_id }), {
    status: 'CONFLICT', code: 'EVENT_ID_COLLISION', conflictingEventIds: [first.event_id], snapshot,
  });
});

test('checks chain, authorized device, session, profile and measurement bounds', () => {
  const transit = inTransit();
  assertRejected(transit, verified({ ...reading(1).body, chain_id: 'OtherChain' }), 'WRONG_CHAIN');
  assertRejected(transit, reading(1, { device_id: 'OtherDevice' }, 'OtherDevice'), 'DEVICE_NOT_ASSOCIATED');
  assertRejected(transit, reading(1, { device_id: 'OtherDevice' }), 'DEVICE_NOT_ASSOCIATED');
  assertRejected(transit, reading(1, { session_id: 'OldSession' }), 'SESSION_NOT_AUTHORIZED');
  assertRejected(transit, received(1, 'Warehouse', 'OldSession'), 'SESSION_NOT_AUTHORIZED');
  assertRejected(transit, reading(1, { measurement_profile_id: 'other_profile' }), 'MEASUREMENT_PROFILE_NOT_AUTHORIZED');
  assertRejected(transit, reading(1, { value: 30_001 }), 'MEASUREMENT_OUT_OF_RANGE');
  assertRejected(transit, reading(1, { value: -1 }), 'MEASUREMENT_OUT_OF_RANGE');
  applied(applied(transit, reading(1, { value: 0 })), reading(2, { value: 30_000 }));
});

test('allows only authorized roles and the actors assigned to the shipment', () => {
  const empty = emptySnapshot('Chain');
  assertRejected(empty, created({}, { author_id: 'Inspector' }), 'ROLE_NOT_AUTHORIZED');
  assertRejected(empty, created({ producer_id: 'Inspector' }), 'ROLE_NOT_AUTHORIZED');
  assertRejected(empty, created({ carrier_id: 'Warehouse' }), 'ROLE_NOT_AUTHORIZED');
  assertRejected(empty, created({ warehouse_id: 'Carrier' }), 'ROLE_NOT_AUTHORIZED');
  assertRejected(empty, created({ device_id: 'Unknown' }), 'DEVICE_NOT_ASSOCIATED');
  assertRejected(empty, created({ measurement_profile_id: 'Unknown' }), 'MEASUREMENT_PROFILE_NOT_AUTHORIZED');
  const initial = applied(empty, created());
  assertRejected(initial, collected('Producer'), 'ROLE_NOT_AUTHORIZED');
  assertRejected(initial, collected('OtherCarrier'), 'ROLE_NOT_AUTHORIZED');
  assertRejected(inTransit(), received(1, 'OtherWarehouse'), 'ROLE_NOT_AUTHORIZED');
  assertRejected(inTransit(), received(1, 'Carrier'), 'ROLE_NOT_AUTHORIZED');
});

test('prevents concurrent device assignment and replay of a device/session pair after closure', () => {
  const transit = applied(inTransit(), reading(1));
  const otherShipment = { shipment_id: 'OtherShipment' };
  const oldSession = created({}, otherShipment);
  const newSession = created({ session_id: 'NewSession' }, otherShipment);
  assertRejected(transit, oldSession, 'SESSION_ALREADY_USED');
  assertRejected(transit, newSession, 'DEVICE_ALREADY_ASSIGNED');

  const closed = applied(transit, received(1));
  assertRejected(closed, oldSession, 'SESSION_ALREADY_USED');
  const reused = applied(closed, newSession);
  assert.equal(reused.shipments.get('OtherShipment')?.association.session_id, 'NewSession');
  assert.equal(reused.shipments.get('Shipment')?.status, 'RICEVUTA');
});

test('reports missing dependencies and conflicting repeats of lifecycle actions', () => {
  const empty = emptySnapshot('Chain');
  assertRejected(empty, collected(), 'SHIPMENT_NOT_FINALIZED', true);
  assertRejected(empty, reading(1), 'SHIPMENT_NOT_FINALIZED', true);
  const initial = applied(empty, created());
  assertRejected(initial, reading(1), 'COLLECTION_NOT_FINALIZED', true);
  assertRejected(initial, received(1), 'COLLECTION_NOT_FINALIZED', true);
  const replacement = apply(initial, created({ container_id: 'Replacement' }));
  assert.equal(replacement.status, 'CONFLICT');
  assert.equal(replacement.code, 'LIFECYCLE_ALREADY_APPLIED');
  const transit = applied(initial, collected());
  const repeated = apply(transit, collected('Carrier', 11));
  assert.equal(repeated.status, 'CONFLICT');
  assert.equal(repeated.code, 'LIFECYCLE_ALREADY_APPLIED');
  assert.equal(repeated.snapshot, transit);
});

test('requires exact closure and marks retained readings beyond a valid closure', () => {
  const transit = applied(inTransit(), reading(1));
  assertRejected(transit, received(2), 'READINGS_NOT_FINALIZED', true);
  const second = applied(transit, reading(2));
  assertRejected(second, received(1), 'FINAL_SEQUENCE_TOO_LOW');
  const future = reading(4);
  const buffered = apply(second, future).snapshot;
  const closure = received(4);
  assertRejected(buffered, closure, 'READINGS_NOT_FINALIZED', true);
  assert.equal(applied(applied(buffered, reading(3)), closure).shipments.get('Shipment')?.status, 'RICEVUTA');
  const closed = applied(buffered, received(2));
  assert.equal(closed.ledger.get(future.event_id)?.status, 'REJECTED_SHIPMENT_CLOSED');
  assert.deepEqual(apply(closed, future), { status: 'DUPLICATE_IDEMPOTENT', snapshot: closed });
});

test('repository atomically saves snapshot and ledger and rejects a stale revision', () => {
  const repository = new InMemoryRepository(inTransit());
  const first = repository.load();
  const stale = repository.load();
  const buffered = apply(first.snapshot, reading(3)).snapshot;
  assert.equal(repository.save(first.revision, buffered), true);
  assert.equal(repository.save(stale.revision, applied(stale.snapshot, reading(1))), false);

  const saved = repository.load();
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.snapshot, buffered);
  const one = applied(saved.snapshot, reading(1));
  assert.equal(repository.save(saved.revision, applied(one, reading(2))), true);
  assert.equal(repository.load().snapshot.shipments.get('Shipment')?.lastSequence, 3);
  assert.equal(repository.load().snapshot.ledger.get(reading(3).event_id)?.status, 'APPLIED');
  assert.throws(() => repository.save(2, emptySnapshot('OtherChain')), /SNAPSHOT_CHAIN_MISMATCH/);
  assert.equal(repository.load().revision, 2);
});
