import Database from 'better-sqlite3';
import { canonicalize } from '@iotbt/shared/canonical';
import { parseEvent } from '@iotbt/shared/events';
import type { EventRecord, EventStore, NodeState } from '../app/event-store.ts';
import type { LedgerEntry, Shipment, ValidatorSnapshot, VerifiedEvent } from '../domain/model.ts';

type StoredShipment = Omit<Shipment, 'readings'> & { readings: [number, string[]][] };
type Metadata = { chain_id: string; revision: number };
type EventRow = {
  envelope: string;
  received_at: string;
  updated_at: string;
  disposition: EventRecord['disposition']['status'];
  reason: string | null;
  domain_status: LedgerEntry['status'] | null;
  sequence_conflict: 0 | 1;
};

const schema = `
  CREATE TABLE IF NOT EXISTS node_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    chain_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK (revision >= 0)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS shipments (
    shipment_id TEXT PRIMARY KEY NOT NULL,
    snapshot TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS events (
    event_id TEXT PRIMARY KEY NOT NULL,
    shipment_id TEXT NOT NULL,
    logical_key TEXT NOT NULL,
    envelope TEXT NOT NULL,
    received_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    disposition TEXT NOT NULL CHECK (disposition IN ('DOMAIN', 'WAITING_DEPENDENCY', 'REJECTED', 'CONFLICT_EVIDENCE')),
    reason TEXT,
    domain_status TEXT CHECK (domain_status IN (
      'APPLIED', 'WAITING_PREDECESSOR', 'PENDING_SEQUENCE_CONFLICT', 'REJECTED_SHIPMENT_CLOSED'
    )),
    sequence_conflict INTEGER NOT NULL CHECK (sequence_conflict IN (0, 1)),
    CHECK ((disposition = 'DOMAIN' AND domain_status IS NOT NULL AND reason IS NULL)
      OR (disposition <> 'DOMAIN' AND domain_status IS NULL AND reason IS NOT NULL))
  ) STRICT;
  CREATE UNIQUE INDEX IF NOT EXISTS applied_logical_event
    ON events (shipment_id, logical_key) WHERE domain_status = 'APPLIED';
  CREATE INDEX IF NOT EXISTS event_candidates ON events (shipment_id, logical_key);
  CREATE INDEX IF NOT EXISTS waiting_events ON events (disposition, shipment_id);
`;

function logicalKey({ body }: VerifiedEvent): string {
  return body.event_type === 'SENSOR_READING'
    ? JSON.stringify([body.event_type, body.payload.device_id, body.payload.session_id, body.payload.sequence_number])
    : body.event_type;
}

export class SqliteRepository implements EventStore {
  private readonly db: Database.Database;
  private readonly chainId: string;

  constructor(path: string, chainId: string) {
    this.chainId = chainId;
    this.db = new Database(path);
    try {
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('synchronous = FULL');
      this.db.transaction(() => {
        this.db.exec(schema);
        this.db.prepare('INSERT OR IGNORE INTO node_state VALUES (1, ?, 0)').run(chainId);
        if (this.metadata().chain_id !== chainId) throw new Error('SNAPSHOT_CHAIN_MISMATCH');
      }).immediate();
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  private metadata(): Metadata {
    const row = this.db.prepare<[], Metadata>('SELECT chain_id, revision FROM node_state WHERE singleton = 1').get();
    if (!row) throw new Error('SNAPSHOT_METADATA_MISSING');
    return row;
  }

  read(): NodeState {
    return this.db.transaction(() => {
      const metadata = this.metadata();
      const shipments = new Map<string, Shipment>();
      const events = new Map<string, EventRecord>();
      const ledger = new Map<string, LedgerEntry>();
      for (const row of this.db.prepare<[], { shipment_id: string; snapshot: string }>(
        'SELECT shipment_id, snapshot FROM shipments ORDER BY shipment_id',
      ).iterate()) {
        const saved = JSON.parse(row.snapshot) as StoredShipment;
        shipments.set(row.shipment_id, { ...saved, readings: new Map(saved.readings) });
      }
      for (const row of this.db.prepare<[], EventRow>('SELECT * FROM events ORDER BY rowid').iterate()) {
        const event = parseEvent(row.envelope);
        const disposition = row.disposition === 'DOMAIN'
          ? { status: row.disposition }
          : { status: row.disposition, reason: row.reason! };
        events.set(event.event_id, {
          event, disposition, receivedAt: row.received_at, updatedAt: row.updated_at,
          ...(row.sequence_conflict ? { sequenceConflict: true } : {}),
        });
        if (row.domain_status) ledger.set(event.event_id, { event, status: row.domain_status });
      }
      return { revision: metadata.revision, snapshot: { chainId: metadata.chain_id, shipments, ledger }, events };
    })();
  }

  commit(base: NodeState, snapshot: ValidatorSnapshot, events: ReadonlyMap<string, EventRecord>): boolean {
    if (snapshot.chainId !== this.chainId) throw new Error('SNAPSHOT_CHAIN_MISMATCH');
    return this.db.transaction(() => {
      const updated = this.db.prepare(
        'UPDATE node_state SET revision = revision + 1 WHERE singleton = 1 AND revision = ?',
      ).run(base.revision);
      if (updated.changes !== 1) return false;

      const saveShipment = this.db.prepare(`
        INSERT INTO shipments VALUES (?, ?)
        ON CONFLICT (shipment_id) DO UPDATE SET snapshot = excluded.snapshot
      `);
      for (const [id, shipment] of snapshot.shipments) {
        if (shipment !== base.snapshot.shipments.get(id)) {
          saveShipment.run(id, JSON.stringify({ ...shipment, readings: [...shipment.readings] }));
        }
      }

      const saveEvent = this.db.prepare(`
        INSERT INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (event_id) DO UPDATE SET updated_at = excluded.updated_at,
          disposition = excluded.disposition, reason = excluded.reason, domain_status = excluded.domain_status,
          sequence_conflict = excluded.sequence_conflict
      `);
      for (const [id, record] of events) {
        const domainStatus = snapshot.ledger.get(id)?.status ?? null;
        if (record === base.events.get(id) && domainStatus === (base.snapshot.ledger.get(id)?.status ?? null)) continue;
        const { event, disposition } = record;
        saveEvent.run(id, event.body.shipment_id, logicalKey(event), canonicalize(event),
          record.receivedAt, record.updatedAt, disposition.status,
          disposition.status === 'DOMAIN' ? null : disposition.reason, domainStatus, record.sequenceConflict ? 1 : 0);
      }
      return true;
    }).immediate();
  }

  isOpen(): boolean {
    return this.db.open;
  }

  close(): void {
    this.db.close();
  }
}
