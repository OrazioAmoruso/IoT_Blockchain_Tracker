import type { EventBody, SignedEvent } from '@iotbt/shared/events';

type ImmutableBody<T extends EventBody> = T extends EventBody
  ? Readonly<Omit<T, 'payload'> & { payload: Readonly<T['payload']> }>
  : never;

export type VerifiedEvent = Readonly<Omit<SignedEvent, 'body'> & {
  body: ImmutableBody<EventBody>;
}>;

export type Role = 'PRODUCER' | 'CARRIER' | 'WAREHOUSE' | 'INSPECTOR';

export interface DomainConfiguration {
  readonly roles: ReadonlyMap<string, Role>;
  readonly devices: ReadonlySet<string>;
  readonly measurementProfiles: ReadonlyMap<string, {
    readonly min_value: number;
    readonly max_value: number;
  }>;
}

type Creation = Extract<VerifiedEvent['body'], { event_type: 'SHIPMENT_CREATED' }>;

export interface Shipment {
  readonly status: 'CREATA' | 'IN_TRASPORTO' | 'RICEVUTA';
  readonly association: Creation['payload'];
  readonly lastSequence: number;
  readonly lifecycle: {
    readonly SHIPMENT_CREATED: string;
    readonly SHIPMENT_COLLECTED?: string;
    readonly SHIPMENT_RECEIVED?: string;
  };
  // Each slot retains all locally observed candidates, including conflict evidence.
  readonly readings: ReadonlyMap<number, readonly string[]>;
}

export interface LedgerEntry {
  readonly event: VerifiedEvent;
  readonly status: 'APPLIED' | 'WAITING_PREDECESSOR' | 'PENDING_SEQUENCE_CONFLICT'
    | 'REJECTED_SHIPMENT_CLOSED';
}

export interface ValidatorSnapshot {
  readonly chainId: string;
  readonly shipments: ReadonlyMap<string, Shipment>;
  readonly ledger: ReadonlyMap<string, LedgerEntry>;
}

export function emptySnapshot(chainId: string): ValidatorSnapshot {
  return { chainId, shipments: new Map(), ledger: new Map() };
}

export type RejectionCode =
  | 'WRONG_CHAIN'
  | 'ROLE_NOT_AUTHORIZED'
  | 'SHIPMENT_NOT_FINALIZED'
  | 'COLLECTION_NOT_FINALIZED'
  | 'SHIPMENT_CLOSED'
  | 'DEVICE_NOT_ASSOCIATED'
  | 'DEVICE_ALREADY_ASSIGNED'
  | 'SESSION_ALREADY_USED'
  | 'SESSION_NOT_AUTHORIZED'
  | 'MEASUREMENT_PROFILE_NOT_AUTHORIZED'
  | 'MEASUREMENT_OUT_OF_RANGE'
  | 'READINGS_NOT_FINALIZED'
  | 'FINAL_SEQUENCE_TOO_LOW';

export type Transition = { readonly snapshot: ValidatorSnapshot } & (
  | { readonly status: 'APPLIED'; readonly appliedEventIds: readonly string[] }
  | { readonly status: 'BUFFERED_OUT_OF_ORDER' }
  | { readonly status: 'DUPLICATE_IDEMPOTENT' }
  | {
    readonly status: 'CONFLICT';
    readonly code: 'EVENT_ID_COLLISION' | 'LIFECYCLE_ALREADY_APPLIED'
      | 'SEQUENCE_ALREADY_APPLIED' | 'PENDING_SEQUENCE_CONFLICT';
    readonly conflictingEventIds: readonly string[];
  }
  | { readonly status: 'REJECTED'; readonly code: RejectionCode; readonly retryable: boolean }
);
