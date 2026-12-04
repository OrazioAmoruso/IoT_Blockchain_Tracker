import Database from 'better-sqlite3';
import type { SignedEvent } from '@iotbt/shared/events';

/**
 * Buffer persistente del gateway (P05 §6.1).
 *
 * - `events`: un evento P04 conservato finché non esiste una prova di
 *   finalizzazione verificata. Solo allora la riga originale viene liberata
 *   (`line = NULL`) e resta il riferimento della prova.
 * - `deliveries`: una coda indipendente per ogni coppia evento/nodo.
 * - `nodes`: stato di consegna del destinatario, con backoff per nodo.
 *
 * Ogni modifica è una transazione SQLite con `synchronous = FULL`: un ACK al
 * dispositivo o un cambio di stato è dichiarato solo dopo il commit.
 */

export type DeliveryState = 'PENDING' | 'DELIVERED' | 'REJECTED';

export type StoredEvent = {
  readonly event_id: string;
  readonly line: string | null;
  readonly shipment_id: string;
  readonly event_type: string;
  readonly sequence_number: number | null;
  readonly source_id: string;
  readonly received_at: number;
  readonly state: 'RETAINED' | 'RELEASED';
  readonly quarantined: 0 | 1;
  readonly finalization_json: string | null;
};

export type Delivery = {
  readonly event_id: string;
  readonly node_id: string;
  readonly state: DeliveryState;
  readonly attempts: number;
  readonly node_status: string | null;
  readonly last_http_status: number | null;
  readonly last_error: string | null;
  readonly delivered_at: number | null;
  readonly next_check_at: number | null;
  readonly rejection_json: string | null;
};

export type NodeRecord = {
  readonly node_id: string;
  readonly consecutive_failures: number;
  readonly next_attempt_at: number;
  readonly last_durable_ack_at: number | null;
  readonly last_success_at: number | null;
  readonly last_failure_at: number | null;
  readonly last_error: string | null;
  readonly paused_reason: string | null;
};

export type StoreOutcome = 'STORED' | 'DUPLICATE' | 'CONFLICTING_DUPLICATE';

export type FinalizationReference = {
  readonly node_id: string;
  readonly height: number;
  readonly block_hash: string;
  readonly position: number;
  readonly verified_at: number;
};

const schema = `
CREATE TABLE IF NOT EXISTS events (
  event_id          TEXT PRIMARY KEY,
  line              TEXT,
  shipment_id       TEXT NOT NULL,
  event_type        TEXT NOT NULL,
  sequence_number   INTEGER,
  source_id         TEXT NOT NULL,
  received_at       INTEGER NOT NULL,
  state             TEXT NOT NULL CHECK (state IN ('RETAINED', 'RELEASED')),
  quarantined       INTEGER NOT NULL DEFAULT 0 CHECK (quarantined IN (0, 1)),
  finalization_json TEXT,
  released_at       INTEGER,
  CHECK ((state = 'RETAINED' AND line IS NOT NULL) OR (state = 'RELEASED' AND finalization_json IS NOT NULL))
) STRICT;

CREATE TABLE IF NOT EXISTS nodes (
  node_id              TEXT PRIMARY KEY,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  next_attempt_at      INTEGER NOT NULL DEFAULT 0,
  last_durable_ack_at  INTEGER,
  last_success_at      INTEGER,
  last_failure_at      INTEGER,
  last_error           TEXT,
  paused_reason        TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS deliveries (
  event_id         TEXT NOT NULL REFERENCES events(event_id),
  node_id          TEXT NOT NULL REFERENCES nodes(node_id),
  state            TEXT NOT NULL CHECK (state IN ('PENDING', 'DELIVERED', 'REJECTED')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  node_status      TEXT,
  last_http_status INTEGER,
  last_error       TEXT,
  delivered_at     INTEGER,
  next_check_at    INTEGER,
  rejection_json   TEXT,
  PRIMARY KEY (event_id, node_id)
) STRICT;

CREATE INDEX IF NOT EXISTS deliveries_pending ON deliveries (node_id, state, event_id);

CREATE TABLE IF NOT EXISTS ingest_diagnostics (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        INTEGER NOT NULL,
  source_id TEXT NOT NULL,
  reason    TEXT NOT NULL,
  size      INTEGER NOT NULL
) STRICT;
`;

const maxDiagnostics = 200;

export class GatewayBuffer {
  readonly #db: Database.Database;

  constructor(path: string, nodeIds: readonly string[]) {
    this.#db = new Database(path);
    this.#db.pragma('journal_mode = WAL');
    this.#db.pragma('synchronous = FULL');
    this.#db.pragma('foreign_keys = ON');
    this.#db.exec(schema);
    const insertNode = this.#db.prepare('INSERT OR IGNORE INTO nodes (node_id) VALUES (?)');
    this.#db.transaction(() => {
      for (const id of nodeIds) insertNode.run(id);
      // Un nodo aggiunto alla configurazione riceve anche gli eventi ancora conservati.
      this.#db.prepare(`
        INSERT OR IGNORE INTO deliveries (event_id, node_id, state)
        SELECT e.event_id, n.node_id, 'PENDING' FROM events e CROSS JOIN nodes n
        WHERE e.state = 'RETAINED'`).run();
    })();
  }

  close(): void {
    this.#db.close();
  }

  /**
   * Conserva un evento già validato con `parseEvent` e crea una consegna per
   * ogni nodo, nella stessa transazione. Restituisce l'esito solo dopo il commit.
   */
  storeEvent(event: SignedEvent, line: string, sourceId: string, now: number): StoreOutcome {
    return this.#db.transaction((): StoreOutcome => {
      const existing = this.#db.prepare('SELECT line, state FROM events WHERE event_id = ?')
        .get(event.event_id) as { line: string | null; state: string } | undefined;
      if (existing !== undefined) {
        if (existing.state === 'RELEASED' || existing.line === line) return 'DUPLICATE';
        return 'CONFLICTING_DUPLICATE';
      }
      const { body } = event;
      this.#db.prepare(`
        INSERT INTO events (event_id, line, shipment_id, event_type, sequence_number, source_id, received_at, state)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'RETAINED')`).run(
        event.event_id, line, body.shipment_id, body.event_type,
        body.event_type === 'SENSOR_READING' ? body.payload.sequence_number : null, sourceId, now,
      );
      this.#db.prepare(`
        INSERT INTO deliveries (event_id, node_id, state) SELECT ?, node_id, 'PENDING' FROM nodes`)
        .run(event.event_id);
      return 'STORED';
    })();
  }

  recordIngestDiagnostic(sourceId: string, reason: string, size: number, now: number): void {
    this.#db.transaction(() => {
      this.#db.prepare('INSERT INTO ingest_diagnostics (at, source_id, reason, size) VALUES (?, ?, ?, ?)')
        .run(now, sourceId, reason, size);
      this.#db.prepare(`DELETE FROM ingest_diagnostics WHERE id <= (SELECT MAX(id) FROM ingest_diagnostics) - ?`)
        .run(maxDiagnostics);
    })();
  }

  getEvent(eventId: string): StoredEvent | undefined {
    return this.#db.prepare('SELECT * FROM events WHERE event_id = ?').get(eventId) as StoredEvent | undefined;
  }

  getNode(nodeId: string): NodeRecord {
    const node = this.#db.prepare('SELECT * FROM nodes WHERE node_id = ?').get(nodeId) as NodeRecord | undefined;
    if (node === undefined) throw new Error(`UNKNOWN_NODE ${nodeId}`);
    return node;
  }

  getDelivery(eventId: string, nodeId: string): Delivery | undefined {
    return this.#db.prepare('SELECT * FROM deliveries WHERE event_id = ? AND node_id = ?')
      .get(eventId, nodeId) as Delivery | undefined;
  }

  /** Prossimo evento da inviare a un nodo, nell'ordine di arrivo al gateway (rowid, non l'orologio). */
  nextPending(nodeId: string): { event_id: string; line: string } | undefined {
    return this.#db.prepare(`
      SELECT d.event_id, e.line FROM deliveries d JOIN events e USING (event_id)
      WHERE d.node_id = ? AND d.state = 'PENDING' AND e.state = 'RETAINED'
      ORDER BY e.rowid LIMIT 1`).get(nodeId) as { event_id: string; line: string } | undefined;
  }

  /** Eventi consegnati a un nodo il cui stato va ricontrollato. */
  dueChecks(nodeId: string, now: number, limit: number): { event_id: string; line: string }[] {
    return this.#db.prepare(`
      SELECT d.event_id, e.line FROM deliveries d JOIN events e USING (event_id)
      WHERE d.node_id = ? AND d.state = 'DELIVERED' AND e.state = 'RETAINED'
        AND (d.next_check_at IS NULL OR d.next_check_at <= ?)
      ORDER BY d.next_check_at, e.rowid LIMIT ?`).all(nodeId, now, limit) as { event_id: string; line: string }[];
  }

  markDelivered(eventId: string, nodeId: string, httpStatus: number, nodeStatus: string, now: number, nextCheckAt: number): void {
    this.#db.transaction(() => {
      this.#db.prepare(`
        UPDATE deliveries SET state = 'DELIVERED', attempts = attempts + 1, node_status = ?, last_http_status = ?,
          last_error = NULL, delivered_at = ?, next_check_at = ? WHERE event_id = ? AND node_id = ?`)
        .run(nodeStatus, httpStatus, now, nextCheckAt, eventId, nodeId);
      this.#nodeSuccess(nodeId, now, true);
    })();
  }

  /**
   * Rifiuto permanente da parte di un solo nodo: si smette di reinviare a quel
   * nodo e l'evento va in quarantena, ma resta conservato e le altre consegne continuano.
   */
  markRejected(eventId: string, nodeId: string, httpStatus: number | null, evidence: unknown, now: number): void {
    this.#db.transaction(() => {
      this.#db.prepare(`
        UPDATE deliveries SET state = 'REJECTED', attempts = attempts + 1, last_http_status = ?, last_error = 'REJECTED',
          rejection_json = ? WHERE event_id = ? AND node_id = ?`)
        .run(httpStatus, JSON.stringify(evidence), eventId, nodeId);
      this.#db.prepare(`UPDATE events SET quarantined = 1 WHERE event_id = ? AND state = 'RETAINED'`).run(eventId);
      // Il nodo ha risposto: il collegamento funziona.
      this.#nodeSuccess(nodeId, now, false);
    })();
  }

  /** Errore temporaneo verso un nodo: backoff sul destinatario, l'evento resta PENDING. */
  recordTransientFailure(eventId: string, nodeId: string, httpStatus: number | null, error: string, now: number, nextAttemptAt: number): void {
    this.#db.transaction(() => {
      this.#db.prepare(`
        UPDATE deliveries SET attempts = attempts + 1, last_http_status = ?, last_error = ? WHERE event_id = ? AND node_id = ?`)
        .run(httpStatus, error, eventId, nodeId);
      this.#db.prepare(`
        UPDATE nodes SET consecutive_failures = consecutive_failures + 1, next_attempt_at = ?, last_failure_at = ?,
          last_error = ? WHERE node_id = ?`).run(nextAttemptAt, now, error, nodeId);
    })();
  }

  /** 401/403: configurazione da correggere, il nodo resta in pausa fino al riavvio del gateway. */
  pauseNode(nodeId: string, reason: string, now: number): void {
    this.#db.prepare(`UPDATE nodes SET paused_reason = ?, last_failure_at = ?, last_error = ? WHERE node_id = ?`)
      .run(reason, now, reason, nodeId);
  }

  resumeAllNodes(): void {
    this.#db.prepare('UPDATE nodes SET paused_reason = NULL').run();
  }

  /** Esito di un controllo di stato riuscito (anche se non ancora finalizzato). */
  recordCheck(eventId: string, nodeId: string, nodeStatus: string, now: number, nextCheckAt: number): void {
    this.#db.transaction(() => {
      this.#db.prepare(`UPDATE deliveries SET node_status = ?, next_check_at = ? WHERE event_id = ? AND node_id = ?`)
        .run(nodeStatus, nextCheckAt, eventId, nodeId);
      this.#nodeSuccess(nodeId, now, false);
    })();
  }

  /** 404 su un evento già consegnato: il nodo non lo conosce più, va reinviato. */
  requeue(eventId: string, nodeId: string, now: number): void {
    this.#db.transaction(() => {
      this.#db.prepare(`
        UPDATE deliveries SET state = 'PENDING', node_status = NULL, next_check_at = NULL, last_error = 'NOT_FOUND_ON_NODE'
        WHERE event_id = ? AND node_id = ?`).run(eventId, nodeId);
      this.#nodeSuccess(nodeId, now, false);
    })();
  }

  /**
   * Libera il payload dopo una prova di finalizzazione verificata. Unico punto
   * in cui la riga originale viene cancellata; il riferimento della prova resta.
   */
  release(eventId: string, proof: FinalizationReference, now: number): void {
    this.#db.prepare(`
      UPDATE events SET state = 'RELEASED', line = NULL, finalization_json = ?, released_at = ?
      WHERE event_id = ? AND state = 'RETAINED'`).run(JSON.stringify(proof), now, eventId);
  }

  #nodeSuccess(nodeId: string, now: number, durableAck: boolean): void {
    this.#db.prepare(`
      UPDATE nodes SET consecutive_failures = 0, next_attempt_at = 0, last_success_at = ?, last_error = NULL,
        last_durable_ack_at = CASE WHEN ? THEN ? ELSE last_durable_ack_at END WHERE node_id = ?`)
      .run(now, durableAck ? 1 : 0, now, nodeId);
  }

  /** Dati per GET /v1/gateway/status (P05 §4.3). Nessuna credenziale. */
  status(now: number) {
    const totals = this.#db.prepare(`
      SELECT
        SUM(state = 'RETAINED') AS retained,
        SUM(state = 'RETAINED' AND quarantined = 1) AS quarantined,
        MIN(CASE WHEN state = 'RETAINED' THEN received_at END) AS oldest,
        SUM(state = 'RELEASED') AS released
      FROM events`).get() as { retained: number | null; quarantined: number | null; oldest: number | null; released: number | null };
    const nodes = this.#db.prepare(`
      SELECT n.*,
        (SELECT COUNT(*) FROM deliveries d JOIN events e USING (event_id)
          WHERE d.node_id = n.node_id AND d.state = 'PENDING' AND e.state = 'RETAINED') AS pending_delivery,
        (SELECT COUNT(*) FROM deliveries d JOIN events e USING (event_id)
          WHERE d.node_id = n.node_id AND d.state = 'REJECTED' AND e.state = 'RETAINED') AS rejected
      FROM nodes n ORDER BY n.node_id`).all() as (NodeRecord & { pending_delivery: number; rejected: number })[];
    const diagnostics = this.#db.prepare('SELECT COUNT(*) AS n FROM ingest_diagnostics').get() as { n: number };
    return {
      retained_events: totals.retained ?? 0,
      quarantined_events: totals.quarantined ?? 0,
      released_events: totals.released ?? 0,
      oldest_retained_age_ms: totals.oldest === null ? null : Math.max(0, now - totals.oldest),
      ingest_diagnostics: diagnostics.n,
      nodes,
    };
  }
}
