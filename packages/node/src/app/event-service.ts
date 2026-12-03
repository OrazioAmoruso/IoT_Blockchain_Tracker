import { EventSchemaError, parseEvent } from '@iotbt/shared/events';
import { StrictJsonError } from '@iotbt/shared/strict_json';
import { verifyEvent } from '../crypto/node_crypto_adapter.ts';
import { applyVerifiedEvent } from '../domain/transition.ts';
import type { DomainConfiguration, Transition, ValidatorSnapshot, VerifiedEvent } from '../domain/model.ts';
import type { EventRecord, EventStore, NodeState } from './event-store.ts';

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly reason: string | undefined;

  constructor(statusCode: number, code: string, reason?: string) {
    super(code);
    this.statusCode = statusCode;
    this.code = code;
    this.reason = reason;
  }
}

export interface EventConfiguration extends DomainConfiguration {
  readonly keys: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

function publicReason(code: string): string {
  switch (code) {
    case 'ROLE_NOT_AUTHORIZED': return 'UNAUTHORIZED_AUTHOR';
    case 'SHIPMENT_CLOSED': return 'TRANSITION_NOT_ALLOWED';
    default: return code;
  }
}

export function eventView(state: NodeState, record: EventRecord) {
  const { event, disposition } = record;
  const shipment = state.snapshot.shipments.get(event.body.shipment_id);
  const domainStatus = state.snapshot.ledger.get(event.event_id)?.status;
  const sequenceConflict = record.sequenceConflict === true || domainStatus === 'PENDING_SEQUENCE_CONFLICT';
  const firstMissing = (shipment?.lastSequence ?? 0) + 1;
  const waitingForSequence = domainStatus === 'WAITING_PREDECESSOR'
    || (domainStatus === 'PENDING_SEQUENCE_CONFLICT' && event.body.event_type === 'SENSOR_READING'
      && firstMissing < event.body.payload.sequence_number);
  const rejection = disposition.status === 'REJECTED' ? disposition.reason
    : domainStatus === 'REJECTED_SHIPMENT_CLOSED' ? 'TRANSITION_NOT_ALLOWED' : null;
  const status: 'REJECTED' | 'WAITING_DEPENDENCY' | 'WAITING_PREDECESSOR' | 'RECEIVED' = rejection ? 'REJECTED'
    : disposition.status === 'WAITING_DEPENDENCY' ? 'WAITING_DEPENDENCY'
    : waitingForSequence ? 'WAITING_PREDECESSOR' : 'RECEIVED';

  return {
    event_id: event.event_id,
    shipment_id: event.body.shipment_id,
    event_type: event.body.event_type,
    status,
    local_applied: domainStatus === 'APPLIED',
    sequence_conflict: sequenceConflict,
    waiting: disposition.status === 'WAITING_DEPENDENCY' ? { reason: disposition.reason }
      : waitingForSequence ? { reason: 'MISSING_SEQUENCE', first_missing_sequence: firstMissing } : null,
    rejection: rejection ? { reason: rejection, height: null } : null,
    finalization: null,
    received_at: record.receivedAt,
    updated_at: record.updatedAt,
  };
}

function disposition(result: Transition): EventRecord['disposition'] {
  if (result.status === 'REJECTED') {
    return {
      status: result.retryable ? 'WAITING_DEPENDENCY' : 'REJECTED',
      reason: publicReason(result.code),
    };
  }
  if (result.status === 'CONFLICT') {
    if (result.code === 'SEQUENCE_ALREADY_APPLIED') return { status: 'CONFLICT_EVIDENCE', reason: result.code };
    if (result.code !== 'PENDING_SEQUENCE_CONFLICT') return { status: 'REJECTED', reason: result.code };
  }
  return { status: 'DOMAIN' };
}

function retainConflict(
  result: Transition, events: Map<string, EventRecord>, id: string, now: string,
): void {
  if (result.status !== 'CONFLICT'
      || (result.code !== 'SEQUENCE_ALREADY_APPLIED' && result.code !== 'PENDING_SEQUENCE_CONFLICT')) return;
  // Keep the conflict observable if a later local transition changes the candidate's status.
  for (const candidate of [id, ...result.conflictingEventIds]) {
    const record = events.get(candidate);
    if (record && !record.sequenceConflict) events.set(candidate, { ...record, sequenceConflict: true, updatedAt: now });
  }
}

export class EventService {
  private readonly store: EventStore;
  private readonly config: EventConfiguration;
  private readonly now: () => string;

  constructor(
    store: EventStore,
    config: EventConfiguration,
    now = () => new Date().toISOString(),
  ) {
    this.store = store;
    this.config = config;
    this.now = now;
  }

  read(): NodeState {
    return this.store.read();
  }

  ingest(raw: Uint8Array) {
    const event = this.authenticate(raw);
    for (let attempt = 0; attempt < 3; attempt++) {
      const base = this.store.read();
      const existing = base.events.get(event.event_id);
      if (existing) {
        return { statusCode: 200, body: { ...eventView(base, existing), duplicate: true, server_time: this.now() } };
      }

      const result = applyVerifiedEvent(base.snapshot, this.config, event);
      const nextDisposition = disposition(result);
      if (nextDisposition.status === 'REJECTED') {
        const cause = nextDisposition.reason;
        throw new ApiError(422, 'EVENT_REJECTED', cause);
      }

      const now = this.now();
      const record = { event, disposition: nextDisposition, receivedAt: now, updatedAt: now };
      const events = new Map(base.events);
      events.set(event.event_id, record);
      retainConflict(result, events, event.event_id, now);
      const snapshot = result.status === 'APPLIED'
        ? this.releaseDependencies(result.snapshot, events, event.body.shipment_id, now)
        : result.snapshot;
      const next = { ...base, snapshot, events };

      for (const [id, previous] of base.events) {
        const current = events.get(id);
        if (!current || current !== previous) continue;
        const before = eventView(base, previous);
        const after = eventView(next, current);
        if (before.status !== after.status || before.local_applied !== after.local_applied
            || before.sequence_conflict !== after.sequence_conflict
            || JSON.stringify(before.waiting) !== JSON.stringify(after.waiting)) {
          events.set(id, { ...current, updatedAt: now });
        }
      }

      if (this.store.commit(base, snapshot, events)) {
        return {
          statusCode: 202,
          body: { ...eventView(next, events.get(event.event_id) ?? record), duplicate: false, server_time: now },
        };
      }
    }
    throw new ApiError(503, 'BUFFER_UNAVAILABLE');
  }

  private authenticate(raw: Uint8Array): VerifiedEvent {
    let event;
    try {
      event = parseEvent(raw);
    } catch (error) {
      if (!(error instanceof StrictJsonError || error instanceof EventSchemaError)) throw error;
      const oversized = error.code === 'RECEIVED_SIZE_LIMIT' || error.code === 'CANONICAL_SIZE_LIMIT';
      throw new ApiError(oversized ? 413 : 400, oversized ? 'PAYLOAD_TOO_LARGE' : 'MALFORMED_REQUEST', error.code);
    }
    const key = this.config.keys.get(event.body.author_id)?.get(event.body.key_id);
    if (!key) throw new ApiError(422, 'EVENT_REJECTED', 'KEY_NOT_ACTIVE');
    const verification = verifyEvent(event, key);
    if (verification !== 'VALID') {
      throw new ApiError(422, 'EVENT_REJECTED', verification === 'EVENT_ID_MISMATCH'
        ? 'INVALID_EVENT_ID' : 'INVALID_SIGNATURE');
    }
    return event;
  }

  private releaseDependencies(
    initial: ValidatorSnapshot, events: Map<string, EventRecord>, shipmentId: string, now: string,
  ): ValidatorSnapshot {
    let snapshot = initial;
    // Iterate in durable arrival order until no dependency can be unlocked.
    let progressed: boolean;
    do {
      progressed = false;
      for (const [id, record] of events) {
        if (record.event.body.shipment_id !== shipmentId || record.disposition.status !== 'WAITING_DEPENDENCY') continue;
        const result = applyVerifiedEvent(snapshot, this.config, record.event);
        const next = disposition(result);
        if (next.status === 'WAITING_DEPENDENCY' && next.reason === record.disposition.reason) continue;
        events.set(id, { ...record, disposition: next, updatedAt: now });
        retainConflict(result, events, id, now);
        snapshot = result.snapshot;
        if (result.status === 'APPLIED') progressed = true;
      }
    } while (progressed);
    return snapshot;
  }
}
