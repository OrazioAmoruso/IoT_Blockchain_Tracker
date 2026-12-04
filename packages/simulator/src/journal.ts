import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';

/** Evento firmato salvato prima dell'emissione e non ancora confermato dal gateway. */
export type PendingEvent = {
  readonly sequence_number: number;
  readonly event_id: string;
  /** Evento P04 completo in JSON, senza il LF di trasporto. */
  readonly line: string;
};

/**
 * Stato recuperabile del dispositivo (P04 §5). `last_sequence` e gli eventi
 * pendenti sono salvati insieme, prima di emettere un nuovo evento.
 */
export type JournalState = {
  readonly version: 1;
  readonly device_id: string;
  readonly session_id: string;
  readonly last_sequence: number;
  readonly pending: readonly PendingEvent[];
};

export interface Journal {
  load(): JournalState | undefined;
  /** Deve rendere lo stato durevole prima di restituire. */
  save(state: JournalState): void;
}

export class JournalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JournalError';
  }
}

/** Journal in memoria per i test: sopravvive al "riavvio" del dispositivo, non al processo. */
export class MemoryJournal implements Journal {
  #state: JournalState | undefined;

  load(): JournalState | undefined {
    return this.#state === undefined ? undefined : structuredClone(this.#state);
  }

  save(state: JournalState): void {
    this.#state = structuredClone(state);
  }
}

function checkState(value: unknown): JournalState {
  const state = value as Partial<JournalState> | null;
  if (state === null || typeof state !== 'object' || state.version !== 1
      || typeof state.device_id !== 'string' || typeof state.session_id !== 'string'
      || !Number.isSafeInteger(state.last_sequence) || !Array.isArray(state.pending)) {
    throw new JournalError('JOURNAL_CORRUPTED');
  }
  return state as JournalState;
}

/**
 * Journal su file JSON. La scrittura è atomica: file temporaneo, fsync, rename
 * sullo stesso volume. Un file illeggibile ferma il simulatore invece di
 * ripartire da zero (P04 §5: niente reset silenzioso del contatore).
 */
export class FileJournal implements Journal {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  load(): JournalState | undefined {
    let text: string;
    try {
      text = readFileSync(this.#path, 'utf8');
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    try {
      return checkState(JSON.parse(text));
    } catch {
      throw new JournalError('JOURNAL_CORRUPTED');
    }
  }

  save(state: JournalState): void {
    const temporary = this.#path + '.tmp';
    const descriptor = openSync(temporary, 'w');
    try {
      writeSync(descriptor, JSON.stringify(state));
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, this.#path);
  }
}
