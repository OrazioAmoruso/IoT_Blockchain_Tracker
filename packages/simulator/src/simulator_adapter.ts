import type { DeviceSource } from '@iotbt/shared/device_source';
import type { SimulatedDevice } from './simulated_device.ts';

export type SimulatorAdapterOptions = {
  /** Valori delle letture da produrre, nell'ordine di acquisizione. */
  readonly values: readonly number[];
  /**
   * Progressivi da consegnare in ritardo: l'evento viene firmato e salvato
   * subito, ma consegnato dopo il successivo. Simula l'arrivo fuori ordine al
   * gateway senza buchi nella numerazione.
   */
  readonly delayedSequences?: readonly number[];
};

/**
 * Sorgente `DeviceSource` basata sul dispositivo simulato.
 *
 * All'avvio riconsegna prima gli eventi rimasti nel journal (ritrasmissione dopo
 * riavvio, stessi byte), poi produce le nuove letture dello scenario.
 */
export class SimulatorAdapter implements DeviceSource {
  readonly sourceId: string;
  readonly #device: SimulatedDevice;
  readonly #values: readonly number[];
  readonly #delayed: Set<number>;
  readonly #delivered = new Set<string>();
  #nextValue = 0;
  #closed = false;

  constructor(device: SimulatedDevice, options: SimulatorAdapterOptions) {
    this.#device = device;
    this.#values = options.values;
    this.#delayed = new Set(options.delayedSequences ?? []);
    this.sourceId = `simulator:${device.config.deviceId}`;
  }

  async next(): Promise<string | undefined> {
    if (this.#closed) return undefined;
    for (;;) {
      const waiting = this.#device.pending().filter((event) => !this.#delivered.has(event.event_id));
      const ready = waiting.find((event) => !this.#isHeld(event.sequence_number));
      if (ready !== undefined) {
        this.#delivered.add(ready.event_id);
        return ready.line;
      }
      if (this.#nextValue >= this.#values.length) {
        // Scenario finito: libera anche gli eventi trattenuti, nessuno resta indietro.
        const held = waiting[0];
        if (held === undefined) return undefined;
        this.#delayed.delete(held.sequence_number);
        continue;
      }
      this.#device.produceReading(this.#values[this.#nextValue]!);
      this.#nextValue++;
    }
  }

  async acknowledge(eventId: string): Promise<void> {
    this.#device.acknowledge(eventId);
  }

  /**
   * Rende di nuovo consegnabili gli eventi non confermati, come dopo un timeout
   * di attesa dell'ACK o la riconnessione del gateway.
   */
  redeliverUnacknowledged(): void {
    this.#delivered.clear();
  }

  async close(): Promise<void> {
    this.#closed = true;
  }

  /** Un evento ritardato resta trattenuto finché non è stato consegnato quello successivo. */
  #isHeld(sequence: number): boolean {
    if (!this.#delayed.has(sequence)) return false;
    const following = this.#device.pending().find((event) => event.sequence_number === sequence + 1);
    if (following !== undefined && this.#delivered.has(following.event_id)) {
      this.#delayed.delete(sequence);
      return false;
    }
    // Se il successivo è già stato confermato e rimosso dal journal, il ritardo è esaurito.
    if (following === undefined && this.#device.lastSequence > sequence) {
      this.#delayed.delete(sequence);
      return false;
    }
    return true;
  }
}
