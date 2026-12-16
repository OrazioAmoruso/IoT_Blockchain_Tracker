import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { parseEvent } from '@iotbt/shared/events';

/**
 * Conservazione durevole degli eventi degli attori prima dell'invio (P05 §6.1).
 * Ripetere un comando ritrasmette gli stessi byte invece di firmare un nuovo
 * evento con un altro timestamp, che per il nodo sarebbe un conflitto (P04 §5).
 */
export class Outbox {
  readonly #directory: string;

  constructor(directory: string) {
    this.#directory = directory;
  }

  #path(shipmentId: string, eventType: string): string {
    return join(this.#directory, `${shipmentId}.${eventType}.json`);
  }

  load(shipmentId: string, eventType: string): string | undefined {
    try {
      const line = readFileSync(this.#path(shipmentId, eventType), 'utf8');
      parseEvent(line);
      return line;
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw new Error('OUTBOX_CORRUPTED');
    }
  }

  save(shipmentId: string, eventType: string, line: string): void {
    mkdirSync(this.#directory, { recursive: true });
    const path = this.#path(shipmentId, eventType);
    const temporary = `${path}.tmp`;
    const descriptor = openSync(temporary, 'w');
    try {
      writeSync(descriptor, line);
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, path);
  }
}
