import { parseEvent } from '@iotbt/shared/events';
import type { DeviceSource } from '@iotbt/shared/device_source';
import type { GatewayBuffer } from './buffer/sqlite_buffer.ts';

export type IngestResult =
  | { readonly kind: 'idle' }
  | { readonly kind: 'stored' | 'duplicate'; readonly eventId: string }
  | { readonly kind: 'invalid' | 'conflicting_duplicate' | 'storage_failed'; readonly reason: string };

/**
 * Riceve una riga dalla sorgente, la valida con il parser rigoroso P04 di
 * @iotbt/shared e la conserva. L'ACK alla sorgente parte solo dopo il commit.
 *
 * Il gateway non è un validatore: non verifica autorizzazioni né firme con
 * chiavi della rete. Scarta solo ciò che non è un evento P04 ben formato.
 */
export async function ingestOnce(source: DeviceSource, buffer: GatewayBuffer, now: () => number): Promise<IngestResult> {
  const line = await source.next();
  if (line === undefined) return { kind: 'idle' };

  let event;
  try {
    event = parseEvent(Buffer.from(line, 'utf8'));
  } catch (error: unknown) {
    const reason = error instanceof Error && 'code' in error ? String((error as { code: unknown }).code) : 'INVALID_EVENT';
    // Nessun ID affidabile da confermare: la riga non viene conservata come evento.
    buffer.recordIngestDiagnostic(source.sourceId, reason, Buffer.byteLength(line, 'utf8'), now());
    return { kind: 'invalid', reason };
  }

  let outcome;
  try {
    outcome = buffer.storeEvent(event, line, source.sourceId, now());
  } catch {
    // Spazio esaurito o DB non disponibile: nessun ACK, la sorgente ritrasmetterà (backpressure).
    return { kind: 'storage_failed', reason: 'BUFFER_UNAVAILABLE' };
  }

  if (outcome === 'CONFLICTING_DUPLICATE') {
    // Stesso ID con byte diversi (firma diversa): si conserva il primo, si registra il caso, nessun ACK.
    buffer.recordIngestDiagnostic(source.sourceId, 'CONFLICTING_DUPLICATE', Buffer.byteLength(line, 'utf8'), now());
    return { kind: 'conflicting_duplicate', reason: event.event_id };
  }
  await source.acknowledge(event.event_id);
  return { kind: outcome === 'STORED' ? 'stored' : 'duplicate', eventId: event.event_id };
}
