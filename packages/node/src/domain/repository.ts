import type { ValidatorSnapshot } from './model.ts';

export interface VersionedSnapshot {
  readonly revision: number;
  readonly snapshot: ValidatorSnapshot;
}

export interface Repository {
  load(): VersionedSnapshot;

  /**
   * Replace shipment state, ledger and pending candidates atomically if the
   * revision still matches. Callers retry from load on a stale revision.
   */
  save(expectedRevision: number, snapshot: ValidatorSnapshot): boolean;
}

export class InMemoryRepository implements Repository {
  private current: VersionedSnapshot;

  constructor(initial: ValidatorSnapshot) {
    this.current = { revision: 0, snapshot: structuredClone(initial) };
  }

  load(): VersionedSnapshot {
    return structuredClone(this.current);
  }

  save(expectedRevision: number, snapshot: ValidatorSnapshot): boolean {
    if (expectedRevision !== this.current.revision) return false;
    if (snapshot.chainId !== this.current.snapshot.chainId) {
      throw new TypeError('SNAPSHOT_CHAIN_MISMATCH');
    }
    this.current = { revision: expectedRevision + 1, snapshot: structuredClone(snapshot) };
    return true;
  }
}
