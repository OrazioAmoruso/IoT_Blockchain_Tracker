import { canonicalize } from '@iotbt/shared/canonical';
import type {
  DomainConfiguration, LedgerEntry, RejectionCode, Shipment, Transition,
  ValidatorSnapshot, VerifiedEvent,
} from './model.ts';

/**
 * Applies an authenticated event to a local working snapshot.
 * The caller must validate P04 schema, ID and signature before every call.
 * The working ledger can include arrivals in arbitrary order. A block validator
 * must execute its explicit proposal order on confirmed state.
 */
export function applyVerifiedEvent(
  snapshot: ValidatorSnapshot,
  config: DomainConfiguration,
  event: VerifiedEvent,
): Transition {
  const { body, event_id } = event;
  const { shipment_id, author_id, event_type } = body;
  const role = config.roles.get(author_id);
  const shipment = snapshot.shipments.get(shipment_id);

  function reject(code: RejectionCode, retryable = false): Transition {
    return { status: 'REJECTED', code, retryable, snapshot };
  }

  function conflict(
    code: Extract<Transition, { status: 'CONFLICT' }>['code'],
    conflictingEventIds: readonly string[],
    next = snapshot,
  ): Transition {
    return { status: 'CONFLICT', code, conflictingEventIds, snapshot: next };
  }

  function update(next: Shipment, ledger: ReadonlyMap<string, LedgerEntry>): ValidatorSnapshot {
    const shipments = new Map(snapshot.shipments);
    shipments.set(shipment_id, next);
    return { ...snapshot, shipments, ledger };
  }

  function applyLifecycle(next: Shipment, ledger = new Map(snapshot.ledger)): Transition {
    ledger.set(event_id, { event: structuredClone(event), status: 'APPLIED' });
    return { status: 'APPLIED', appliedEventIds: [event_id], snapshot: update(next, ledger) };
  }

  if (body.chain_id !== snapshot.chainId) return reject('WRONG_CHAIN');
  const existing = snapshot.ledger.get(event_id);
  if (existing) {
    return canonicalize(existing.event.body) === canonicalize(body)
      ? { status: 'DUPLICATE_IDEMPOTENT', snapshot }
      : conflict('EVENT_ID_COLLISION', [event_id]);
  }

  if (event_type === 'SHIPMENT_CREATED') {
    const { payload } = body;
    if (role !== 'PRODUCER' || author_id !== payload.producer_id
        || config.roles.get(payload.carrier_id) !== 'CARRIER'
        || config.roles.get(payload.warehouse_id) !== 'WAREHOUSE') {
      return reject('ROLE_NOT_AUTHORIZED');
    }
    if (!config.devices.has(payload.device_id)) return reject('DEVICE_NOT_ASSOCIATED');
    if (!config.measurementProfiles.has(payload.measurement_profile_id)) {
      return reject('MEASUREMENT_PROFILE_NOT_AUTHORIZED');
    }
    if (shipment?.status === 'RICEVUTA') return reject('SHIPMENT_CLOSED');
    if (shipment) return conflict('LIFECYCLE_ALREADY_APPLIED', [shipment.lifecycle.SHIPMENT_CREATED]);

    let deviceAssigned = false;
    for (const other of snapshot.shipments.values()) {
      if (other.association.device_id !== payload.device_id) continue;
      if (other.association.session_id === payload.session_id) return reject('SESSION_ALREADY_USED');
      if (other.status !== 'RICEVUTA') deviceAssigned = true;
    }
    if (deviceAssigned) return reject('DEVICE_ALREADY_ASSIGNED');

    return applyLifecycle({
      status: 'CREATA',
      association: { ...payload },
      lastSequence: 0,
      lifecycle: { SHIPMENT_CREATED: event_id },
      readings: new Map(),
    });
  }

  if ((event_type === 'SHIPMENT_COLLECTED' && role !== 'CARRIER')
      || (event_type === 'SHIPMENT_RECEIVED' && role !== 'WAREHOUSE')) {
    return reject('ROLE_NOT_AUTHORIZED');
  }
  if (event_type === 'SENSOR_READING'
      && (!config.devices.has(author_id) || author_id !== body.payload.device_id)) {
    return reject('DEVICE_NOT_ASSOCIATED');
  }
  if (!shipment) return reject('SHIPMENT_NOT_FINALIZED', true);
  const { association, status, lastSequence } = shipment;

  if (event_type === 'SHIPMENT_COLLECTED') {
    if (author_id !== association.carrier_id) return reject('ROLE_NOT_AUTHORIZED');
    if (status === 'RICEVUTA') return reject('SHIPMENT_CLOSED');
    const collectedId = shipment.lifecycle.SHIPMENT_COLLECTED;
    if (collectedId !== undefined) return conflict('LIFECYCLE_ALREADY_APPLIED', [collectedId]);
    return applyLifecycle({
      ...shipment,
      status: 'IN_TRASPORTO',
      lifecycle: { ...shipment.lifecycle, SHIPMENT_COLLECTED: event_id },
    });
  }

  if (event_type === 'SHIPMENT_RECEIVED' && author_id !== association.warehouse_id) {
    return reject('ROLE_NOT_AUTHORIZED');
  }
  if (event_type === 'SENSOR_READING' && author_id !== association.device_id) {
    return reject('DEVICE_NOT_ASSOCIATED');
  }
  if (body.payload.session_id !== association.session_id) return reject('SESSION_NOT_AUTHORIZED');

  if (event_type === 'SHIPMENT_RECEIVED') {
    if (status === 'RICEVUTA') return reject('SHIPMENT_CLOSED');
    if (status === 'CREATA') return reject('COLLECTION_NOT_FINALIZED', true);
    const finalSequence = body.payload.final_sequence_number;
    if (lastSequence < finalSequence) return reject('READINGS_NOT_FINALIZED', true);
    if (lastSequence > finalSequence) return reject('FINAL_SEQUENCE_TOO_LOW');

    const ledger = new Map(snapshot.ledger);
    for (const [sequence, candidates] of shipment.readings) {
      if (sequence <= lastSequence) continue;
      for (const id of candidates) {
        const entry = ledger.get(id);
        if (entry) ledger.set(id, { ...entry, status: 'REJECTED_SHIPMENT_CLOSED' });
      }
    }
    return applyLifecycle({
      ...shipment,
      status: 'RICEVUTA',
      lifecycle: { ...shipment.lifecycle, SHIPMENT_RECEIVED: event_id },
    }, ledger);
  }

  const { measurement_profile_id, sequence_number, value } = body.payload;
  const profile = config.measurementProfiles.get(measurement_profile_id);
  if (measurement_profile_id !== association.measurement_profile_id || !profile) {
    return reject('MEASUREMENT_PROFILE_NOT_AUTHORIZED');
  }
  if (value < profile.min_value || value > profile.max_value) return reject('MEASUREMENT_OUT_OF_RANGE');
  const candidates = shipment.readings.get(sequence_number) ?? [];
  if (sequence_number <= lastSequence) return conflict('SEQUENCE_ALREADY_APPLIED', candidates);
  if (status === 'RICEVUTA') return reject('SHIPMENT_CLOSED');
  if (status === 'CREATA') return reject('COLLECTION_NOT_FINALIZED', true);

  const readings = new Map(shipment.readings);
  const updatedCandidates = [...candidates, event_id];
  readings.set(sequence_number, updatedCandidates);
  const ledger = new Map(snapshot.ledger);
  ledger.set(event_id, { event: structuredClone(event), status: 'WAITING_PREDECESSOR' });

  if (candidates.length > 0) {
    for (const id of updatedCandidates) {
      const entry = ledger.get(id);
      if (entry) ledger.set(id, { ...entry, status: 'PENDING_SEQUENCE_CONFLICT' });
    }
    return conflict('PENDING_SEQUENCE_CONFLICT', candidates, update({ ...shipment, readings }, ledger));
  }
  if (sequence_number > lastSequence + 1) {
    return { status: 'BUFFERED_OUT_OF_ORDER', snapshot: update({ ...shipment, readings }, ledger) };
  }

  const appliedEventIds: string[] = [];
  let sequence = lastSequence;
  for (;;) {
    const next = readings.get(sequence + 1);
    // A contested slot needs a choice outside local arrival order.
    if (next?.length !== 1) break;
    const id = next[0];
    const entry = id === undefined ? undefined : ledger.get(id);
    if (!entry || entry.status !== 'WAITING_PREDECESSOR') break;
    ledger.set(entry.event.event_id, { ...entry, status: 'APPLIED' });
    appliedEventIds.push(entry.event.event_id);
    sequence++;
  }

  return {
    status: 'APPLIED',
    appliedEventIds,
    snapshot: update({ ...shipment, readings, lastSequence: sequence }, ledger),
  };
}
