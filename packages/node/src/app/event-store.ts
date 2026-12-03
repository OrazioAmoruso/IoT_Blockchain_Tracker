import type { ValidatorSnapshot, VerifiedEvent } from '../domain/model.ts';
import type { VersionedSnapshot } from '../domain/repository.ts';

export interface EventRecord {
  readonly event: VerifiedEvent;
  readonly receivedAt: string;
  readonly updatedAt: string;
  readonly sequenceConflict?: true;
  readonly disposition:
    | { readonly status: 'DOMAIN' }
    | { readonly status: 'WAITING_DEPENDENCY' | 'REJECTED' | 'CONFLICT_EVIDENCE'; readonly reason: string };
}

export interface NodeState extends VersionedSnapshot {
  readonly events: ReadonlyMap<string, EventRecord>;
}

export interface EventStore {
  read(): NodeState;
  commit(base: NodeState, snapshot: ValidatorSnapshot, events: ReadonlyMap<string, EventRecord>): boolean;
}
