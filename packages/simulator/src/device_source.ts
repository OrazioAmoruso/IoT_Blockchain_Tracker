/**
 * Contratto d'ingresso tra una sorgente di eventi del dispositivo e il gateway.
 *
 * POSIZIONE PROVVISORIA: proposto di spostarlo in packages/shared, così gateway,
 * simulatore e futuro adapter ESP32 lo condividono senza dipendere l'uno
 * dall'altro (da concordare con Orazio).
 *
 * Semantica, allineata a P04 §5 e al protocollo seriale previsto da P06:
 * - `next()` restituisce una riga: un evento P04 completo in JSON, senza il LF
 *   di trasporto. Il gateway la tratta come input non fidato e la valida con
 *   `parseEvent` di @iotbt/shared prima di conservarla.
 * - `acknowledge(event_id)` va chiamato solo dopo che il gateway ha reso
 *   l'evento durevole. Solo allora la sorgente può liberarlo dal proprio buffer;
 *   la conferma non è una finalizzazione.
 * - Un evento non confermato può essere riconsegnato (almeno una volta):
 *   il gateway deve deduplicare per `event_id`.
 */
export interface DeviceSource {
  /** Identificativo diagnostico della sorgente, es. "simulator:DEV-001". */
  readonly sourceId: string;
  /** Prossima riga da consegnare, oppure `undefined` se al momento non ce ne sono. */
  next(): Promise<string | undefined>;
  /** Conferma di conservazione durevole da parte del gateway. Idempotente. */
  acknowledge(eventId: string): Promise<void>;
  close(): Promise<void>;
}
