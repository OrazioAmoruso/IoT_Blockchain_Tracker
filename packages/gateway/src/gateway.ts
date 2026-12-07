import { parseEvent } from '@iotbt/shared/events';
import type { DeviceSource } from '@iotbt/shared/device_source';
import type { GatewayBuffer } from './buffer/sqlite_buffer.ts';
import { NodeClient } from './delivery/node_client.ts';
import { backoffDelay } from './delivery/retry_policy.ts';
import type { FinalizationVerifier } from './finalization/verifier.ts';
import { ingestOnce } from './ingest.ts';
import type { IngestResult } from './ingest.ts';

export type GatewayTimings = {
  /** Attesa tra due letture della sorgente quando non ci sono eventi. */
  readonly idlePollMs: number;
  /** Controllo dello stato degli eventi consegnati (P05 §6.2: 2 s). */
  readonly finalizationCheckMs: number;
  /** Controlli di stato per nodo a ogni giro. */
  readonly checkBatch: number;
};

export const defaultTimings: GatewayTimings = { idlePollMs: 500, finalizationCheckMs: 2_000, checkBatch: 20 };

export type GatewayOptions = {
  readonly buffer: GatewayBuffer;
  readonly nodes: readonly NodeClient[];
  readonly source: DeviceSource;
  readonly verifier: FinalizationVerifier;
  readonly clock?: () => number;
  readonly random?: () => number;
  readonly timings?: GatewayTimings;
  readonly log?: (message: string) => void;
};

export type DeliverResult = 'idle' | 'waiting' | 'paused' | 'delivered' | 'rejected' | 'transient' | 'config_error';

/**
 * Gateway store-and-forward: sorgente → buffer SQLite → quattro code
 * indipendenti verso i validatori → controllo della finalizzazione.
 *
 * I metodi `*Once` eseguono un solo passo e servono ai test; `start()` li
 * ripete con un ciclo indipendente per la sorgente e per ogni nodo.
 */
export class Gateway {
  readonly buffer: GatewayBuffer;
  readonly #nodes: ReadonlyMap<string, NodeClient>;
  readonly #source: DeviceSource;
  readonly #verifier: FinalizationVerifier;
  readonly #clock: () => number;
  readonly #random: () => number;
  readonly #timings: GatewayTimings;
  readonly #log: (message: string) => void;
  readonly #timers = new Set<NodeJS.Timeout>();
  #running = false;

  constructor(options: GatewayOptions) {
    this.buffer = options.buffer;
    this.#nodes = new Map(options.nodes.map((client) => [client.endpoint.nodeId, client]));
    this.#source = options.source;
    this.#verifier = options.verifier;
    this.#clock = options.clock ?? Date.now;
    this.#random = options.random ?? Math.random;
    this.#timings = options.timings ?? defaultTimings;
    this.#log = options.log ?? (() => {});
  }

  get nodeIds(): string[] {
    return [...this.#nodes.keys()];
  }

  ingestOnce(): Promise<IngestResult> {
    return ingestOnce(this.#source, this.buffer, this.#clock);
  }

  /** Invia a un nodo il prossimo evento in coda, se il nodo non è in backoff o in pausa. */
  async deliverOnce(nodeId: string): Promise<DeliverResult> {
    const client = this.#client(nodeId);
    const node = this.buffer.getNode(nodeId);
    if (node.paused_reason !== null) return 'paused';
    const now = this.#clock();
    if (node.next_attempt_at > now) return 'waiting';
    const next = this.buffer.nextPending(nodeId);
    if (next === undefined) return 'idle';

    const outcome = await client.postEvent(next.line);
    const after = this.#clock();
    switch (outcome.kind) {
      case 'accepted':
        this.buffer.markDelivered(next.event_id, nodeId, outcome.httpStatus, outcome.nodeStatus, after,
          after + this.#timings.finalizationCheckMs);
        return 'delivered';
      case 'rejected':
        this.buffer.markRejected(next.event_id, nodeId, outcome.httpStatus, outcome.evidence, after);
        this.#log(`nodo ${nodeId}: evento ${next.event_id} rifiutato (${outcome.evidence.code ?? outcome.httpStatus}), in quarantena`);
        return 'rejected';
      case 'config_error':
        this.buffer.pauseNode(nodeId, outcome.error, after);
        this.#log(`nodo ${nodeId}: ${outcome.error}, consegne sospese fino a correzione della configurazione`);
        return 'config_error';
      case 'transient': {
        const failures = node.consecutive_failures + 1;
        const delay = backoffDelay(failures, this.#random, outcome.retryAfterMs);
        this.buffer.recordTransientFailure(next.event_id, nodeId, outcome.httpStatus, outcome.error, after, after + delay);
        return 'transient';
      }
    }
  }

  /**
   * Controlla lo stato degli eventi già consegnati a un nodo. Un `FINALIZED`
   * porta alla verifica della prova; senza esito `VERIFIED` l'evento resta conservato.
   */
  async checkOnce(nodeId: string): Promise<number> {
    const client = this.#client(nodeId);
    const node = this.buffer.getNode(nodeId);
    if (node.paused_reason !== null || node.next_attempt_at > this.#clock()) return 0;
    let checked = 0;
    for (const item of this.buffer.dueChecks(nodeId, this.#clock(), this.#timings.checkBatch)) {
      const outcome = await client.getEventStatus(item.event_id);
      const now = this.#clock();
      checked++;
      if (outcome.kind === 'unknown') {
        this.buffer.requeue(item.event_id, nodeId, now);
        continue;
      }
      if (outcome.kind === 'config_error') {
        this.buffer.pauseNode(nodeId, outcome.error, now);
        break;
      }
      if (outcome.kind === 'transient') {
        const failures = this.buffer.getNode(nodeId).consecutive_failures + 1;
        this.buffer.recordTransientFailure(item.event_id, nodeId, outcome.httpStatus, outcome.error, now,
          now + backoffDelay(failures, this.#random, outcome.retryAfterMs));
        break;
      }
      this.buffer.recordCheck(item.event_id, nodeId, outcome.nodeStatus, now, now + this.#timings.finalizationCheckMs);
      if (outcome.nodeStatus === 'FINALIZED' && outcome.finalization !== null) {
        const result = await this.#verifier.verify({ event: parseEvent(item.line), reference: outcome.finalization, source: client });
        if (result.kind === 'VERIFIED') {
          this.buffer.release(item.event_id, { node_id: nodeId, ...outcome.finalization, verified_at: this.#clock() }, this.#clock());
          this.#log(`evento ${item.event_id} finalizzato all'altezza ${outcome.finalization.height}: payload liberato`);
        }
      }
    }
    return checked;
  }

  start(): void {
    if (this.#running) return;
    this.#running = true;
    // Dopo un riavvio, un nodo in pausa viene ritentato: la configurazione può essere stata corretta.
    this.buffer.resumeAllNodes();
    this.#loop(async () => ((await this.ingestOnce()).kind === 'stored' ? 0 : this.#timings.idlePollMs));
    for (const nodeId of this.#nodes.keys()) {
      this.#loop(async () => {
        const result = await this.deliverOnce(nodeId);
        if (result === 'delivered' || result === 'rejected') return 0;
        const node = this.buffer.getNode(nodeId);
        return Math.max(50, Math.min(this.#timings.idlePollMs, node.next_attempt_at - this.#clock()));
      });
      this.#loop(async () => {
        await this.checkOnce(nodeId);
        return this.#timings.finalizationCheckMs;
      });
    }
  }

  async stop(): Promise<void> {
    this.#running = false;
    for (const timer of this.#timers) clearTimeout(timer);
    this.#timers.clear();
    await this.#source.close();
  }

  #client(nodeId: string): NodeClient {
    const client = this.#nodes.get(nodeId);
    if (client === undefined) throw new Error(`UNKNOWN_NODE ${nodeId}`);
    return client;
  }

  #loop(step: () => Promise<number>): void {
    const run = async (): Promise<void> => {
      if (!this.#running) return;
      let delay: number;
      try {
        delay = await step();
      } catch (error: unknown) {
        this.#log(`errore nel ciclo del gateway: ${error instanceof Error ? error.message : String(error)}`);
        delay = this.#timings.idlePollMs;
      }
      if (!this.#running) return;
      const timer = setTimeout(() => {
        this.#timers.delete(timer);
        void run();
      }, delay);
      this.#timers.add(timer);
    };
    void run();
  }
}
