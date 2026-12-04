import { canonicalize } from '@iotbt/shared/canonical';
import { eventIdBytes, eventSigningBytes, validateEvent } from '@iotbt/shared/events';
import type { EventBody, SignedEvent } from '@iotbt/shared/events';
import type { Journal, JournalState, PendingEvent } from './journal.ts';
import { JournalError } from './journal.ts';
import { hcEchoProfile } from './scenarios.ts';
import { createEd25519Signer, sha256Hex } from './signer.ts';
import type { DeviceSigner } from './signer.ts';

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const maxSequence = 0xffffffff;

export type DeviceConfig = {
  readonly chainId: string;
  readonly shipmentId: string;
  readonly deviceId: string;
  readonly keyId: string;
  readonly sessionId: string;
  /** Seme Ed25519 di prova (32 byte hex). Mai una chiave operativa nel repository. */
  readonly seedHex: string;
  /** Millisecondi Unix dichiarati (P04: informativi, 0 = non disponibile). */
  readonly clock?: () => number;
};

export class DeviceError extends Error {
  readonly code: 'INVALID_CONFIG' | 'INVALID_VALUE' | 'SEQUENCE_EXHAUSTED' | 'SESSION_MISMATCH';

  constructor(code: DeviceError['code'], detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'DeviceError';
    this.code = code;
  }
}

/**
 * Dispositivo simulato secondo P04 §5: produce letture SENSOR_READING firmate
 * con progressivi contigui da 1, salva evento e contatore prima dell'emissione
 * e, dopo un riavvio, ritrasmette gli stessi eventi senza rifirmarli.
 */
export class SimulatedDevice {
  readonly config: DeviceConfig;
  readonly signer: DeviceSigner;
  readonly #journal: Journal;
  readonly #clock: () => number;
  #state: JournalState;

  constructor(config: DeviceConfig, journal: Journal) {
    for (const field of ['chainId', 'shipmentId', 'deviceId', 'keyId', 'sessionId'] as const) {
      if (!idPattern.test(config[field])) throw new DeviceError('INVALID_CONFIG', field);
    }
    this.config = config;
    this.signer = createEd25519Signer(config.seedHex);
    this.#journal = journal;
    this.#clock = config.clock ?? Date.now;

    const stored = journal.load();
    if (stored === undefined) {
      this.#state = {
        version: 1,
        device_id: config.deviceId,
        session_id: config.sessionId,
        last_sequence: 0,
        pending: [],
      };
      journal.save(this.#state);
    } else {
      if (stored.device_id !== config.deviceId || stored.session_id !== config.sessionId) {
        // Una nuova sessione non può riusare il journal di un'altra (P04 §5).
        throw new DeviceError('SESSION_MISMATCH', `${stored.device_id}/${stored.session_id}`);
      }
      if (stored.last_sequence < 0 || stored.last_sequence > maxSequence) {
        throw new JournalError('JOURNAL_CORRUPTED');
      }
      this.#state = stored;
    }
  }

  get lastSequence(): number {
    return this.#state.last_sequence;
  }

  /** Eventi salvati e non ancora confermati, in ordine di progressivo. */
  pending(): readonly PendingEvent[] {
    return this.#state.pending;
  }

  /**
   * Crea, firma e rende durevole la lettura successiva. Solo dopo il salvataggio
   * l'evento può essere emesso.
   */
  produceReading(value: number): PendingEvent {
    if (!Number.isSafeInteger(value) || value < hcEchoProfile.min || value > hcEchoProfile.max) {
      throw new DeviceError('INVALID_VALUE', String(value));
    }
    if (this.#state.last_sequence >= maxSequence) {
      // Il contatore non va in overflow: l'acquisizione si arresta (P04 §5.4).
      throw new DeviceError('SEQUENCE_EXHAUSTED', String(this.#state.last_sequence));
    }
    const sequence = this.#state.last_sequence + 1;
    const body: EventBody = {
      schema_version: 1,
      chain_id: this.config.chainId,
      event_type: 'SENSOR_READING',
      shipment_id: this.config.shipmentId,
      author_id: this.config.deviceId,
      key_id: this.config.keyId,
      timestamp_ms: this.#clock(),
      payload: {
        device_id: this.config.deviceId,
        session_id: this.config.sessionId,
        sequence_number: sequence,
        measurement_profile_id: hcEchoProfile.id,
        value,
      },
    };
    const event_id = sha256Hex(eventIdBytes(body));
    const signature = this.signer.sign(eventSigningBytes({ body, event_id }));
    const event: SignedEvent = validateEvent({ body, event_id, signature });
    const pendingEvent: PendingEvent = { sequence_number: sequence, event_id, line: canonicalize(event) };

    this.#commit({
      ...this.#state,
      last_sequence: sequence,
      pending: [...this.#state.pending, pendingEvent],
    });
    return pendingEvent;
  }

  /** Libera un evento confermato dal gateway; il contatore resta invariato. */
  acknowledge(eventId: string): void {
    const remaining = this.#state.pending.filter((event) => event.event_id !== eventId);
    if (remaining.length === this.#state.pending.length) return;
    this.#commit({ ...this.#state, pending: remaining });
  }

  #commit(next: JournalState): void {
    // Se il salvataggio fallisce, lo stato in memoria non avanza e nulla viene emesso.
    this.#journal.save(next);
    this.#state = next;
  }
}
