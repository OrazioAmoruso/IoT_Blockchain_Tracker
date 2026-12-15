import type { DeviceSource } from '@iotbt/shared/device_source';
import { ackCommand, classifyLine, startCommand, stopCommand } from './serial_protocol.ts';

/**
 * Collegamento a righe con il dispositivo. L'implementazione reale usa
 * `serialport` (vedi serial_link.ts); i test usano un collegamento finto.
 */
export interface SerialLink {
  /** Registra chi riceve ogni riga letta, senza il LF finale. */
  onLine(listener: (line: string) => void): void;
  /** Registra chi viene avvisato se la porta si chiude o va in errore. */
  onClose(listener: (reason: string) => void): void;
  /** Scrive e attende che i byte siano consegnati al driver. */
  write(text: string): Promise<void>;
  close(): Promise<void>;
}

export type SerialAdapterOptions = {
  readonly sourceId?: string;
  /** Invia START a ogni #READY e, se non arriva, una volta dopo `readyTimeoutMs`. */
  readonly autoStart?: boolean;
  readonly readyTimeoutMs?: number;
  /** Righe evento in attesa di `next()` oltre le quali le nuove vengono scartate (il dispositivo ritrasmette). */
  readonly maxQueued?: number;
  readonly log?: (message: string) => void;
};

export type SerialAdapterStatus = {
  readonly open: boolean;
  readonly ready: boolean;
  readonly queued: number;
  readonly eventsReceived: number;
  readonly ignoredLines: number;
  readonly backpressure: number;
  readonly lastControl: string | null;
  readonly lastError: string | null;
};

/**
 * Sorgente `DeviceSource` per l'ESP32 collegato via USB seriale.
 *
 * - Consegna al gateway solo le righe evento (`{...}`), nell'ordine di arrivo,
 *   senza modificarle: validazione e conservazione restano al gateway.
 * - `acknowledge(event_id)` invia `ACK <event_id>`: il gateway lo chiama solo
 *   dopo il commit SQLite. L'ACK è idempotente lato dispositivo.
 * - Senza ACK il dispositivo ritrasmette gli stessi byte ogni 3 s: le copie già
 *   in coda vengono unite, le altre arrivano al gateway come duplicati innocui.
 */
export class SerialAdapter implements DeviceSource {
  readonly sourceId: string;
  readonly #link: SerialLink;
  readonly #autoStart: boolean;
  readonly #maxQueued: number;
  readonly #log: (message: string) => void;
  readonly #queue: string[] = [];
  readonly #queued = new Set<string>();
  #readyTimer: ReturnType<typeof setTimeout> | undefined;
  #status: { -readonly [K in keyof SerialAdapterStatus]: SerialAdapterStatus[K] } = {
    open: true, ready: false, queued: 0, eventsReceived: 0, ignoredLines: 0, backpressure: 0, lastControl: null, lastError: null,
  };

  constructor(link: SerialLink, options: SerialAdapterOptions = {}) {
    this.#link = link;
    this.sourceId = options.sourceId ?? 'serial';
    this.#autoStart = options.autoStart ?? false;
    this.#maxQueued = options.maxQueued ?? 256;
    this.#log = options.log ?? (() => {});
    link.onLine((line) => this.#receive(line));
    link.onClose((reason) => {
      this.#clearReadyTimer();
      // serialport può emettere `error` e subito dopo `close`: il secondo avviso
      // non sovrascrive la causa reale. Una chiusura voluta (close()) non è un errore.
      if (!this.#status.open) return;
      this.#status.open = false;
      this.#status.lastError = reason;
      this.#log(`${this.sourceId}: porta chiusa (${reason})`);
    });
    if (this.#autoStart) {
      // Se la scheda non si riavvia all'apertura della porta, #READY può non arrivare.
      this.#readyTimer = setTimeout(() => {
        this.#readyTimer = undefined;
        if (!this.#status.ready && this.#status.open) void this.startSampling().catch(() => {});
      }, options.readyTimeoutMs ?? 3_000);
    }
  }

  status(): SerialAdapterStatus {
    return { ...this.#status, queued: this.#queue.length };
  }

  async next(): Promise<string | undefined> {
    const line = this.#queue.shift();
    if (line !== undefined) this.#queued.delete(line);
    return line;
  }

  async acknowledge(eventId: string): Promise<void> {
    await this.#write(ackCommand(eventId));
  }

  async startSampling(): Promise<void> {
    await this.#write(startCommand);
  }

  async close(): Promise<void> {
    this.#clearReadyTimer();
    if (this.#status.open) {
      try {
        await this.#link.write(stopCommand);
      } catch {
        // La porta può essere già scollegata: la chiusura procede comunque.
      }
    }
    this.#status.open = false;
    await this.#link.close();
  }

  #clearReadyTimer(): void {
    if (this.#readyTimer !== undefined) clearTimeout(this.#readyTimer);
    this.#readyTimer = undefined;
  }

  async #write(text: string): Promise<void> {
    if (!this.#status.open) throw new Error('SERIAL_PORT_CLOSED');
    try {
      await this.#link.write(text);
    } catch (error: unknown) {
      this.#status.lastError = error instanceof Error ? error.message : 'SERIAL_WRITE_FAILED';
      throw error;
    }
  }

  #receive(raw: string): void {
    const classified = classifyLine(raw);
    switch (classified.kind) {
      case 'event':
        this.#status.eventsReceived++;
        if (this.#queued.has(classified.line)) return;
        if (this.#queue.length >= this.#maxQueued) {
          // Nessun ACK per questa copia: il dispositivo la ritrasmetterà.
          this.#log(`${this.sourceId}: coda piena, riga evento rimandata alla prossima ritrasmissione`);
          return;
        }
        this.#queue.push(classified.line);
        this.#queued.add(classified.line);
        return;
      case 'control':
        this.#status.lastControl = classified.line;
        if (classified.name === 'READY') {
          this.#status.ready = true;
          this.#clearReadyTimer();
          if (this.#autoStart) void this.startSampling().catch(() => {});
        } else if (classified.name === 'BACKPRESSURE') {
          this.#status.backpressure++;
        } else if (classified.name === 'ERR') {
          this.#status.lastError = classified.line;
          this.#log(`${this.sourceId}: ${classified.line}`);
        }
        return;
      case 'noise':
        this.#status.ignoredLines++;
        return;
    }
  }
}
