import { canonicalize } from '@iotbt/shared/canonical';
import { eventIdBytes, eventSigningBytes, validateEvent } from '@iotbt/shared/events';
import type { EventBody, SignedEvent } from '@iotbt/shared/events';
import { createEd25519Signer, sha256Hex } from '../signer.ts';
import type { Actor } from './actors.ts';

/** Firma un evento degli attori secondo P04 §3 e restituisce la riga JSON canonica. */
export function signEvent(actor: Actor, body: EventBody): { event: SignedEvent; line: string } {
  if (body.author_id !== actor.authorId || body.key_id !== actor.keyId) throw new TypeError('AUTHOR_MISMATCH');
  const signer = createEd25519Signer(actor.seedHex);
  const event_id = sha256Hex(eventIdBytes(body));
  const signature = signer.sign(eventSigningBytes({ body, event_id }));
  const event = validateEvent({ body, event_id, signature });
  return { event, line: canonicalize(event) };
}

type Common = { readonly chainId: string; readonly shipmentId: string; readonly timestampMs: number };

function base(actor: Actor, common: Common) {
  return {
    schema_version: 1 as const,
    chain_id: common.chainId,
    shipment_id: common.shipmentId,
    author_id: actor.authorId,
    key_id: actor.keyId,
    timestamp_ms: common.timestampMs,
  };
}

/** SHIPMENT_CREATED firmato dal Produttore (P04 §4): fissa attori, dispositivo, sessione e profilo. */
export function shipmentCreated(producer: Actor, common: Common, payload: {
  readonly containerId: string;
  readonly carrierId: string;
  readonly warehouseId: string;
  readonly deviceId: string;
  readonly sessionId: string;
  readonly measurementProfileId: string;
}) {
  if (producer.role !== 'PRODUCER') throw new TypeError('ROLE_MISMATCH');
  return signEvent(producer, {
    ...base(producer, common),
    event_type: 'SHIPMENT_CREATED',
    payload: {
      container_id: payload.containerId,
      producer_id: producer.authorId,
      carrier_id: payload.carrierId,
      warehouse_id: payload.warehouseId,
      device_id: payload.deviceId,
      session_id: payload.sessionId,
      measurement_profile_id: payload.measurementProfileId,
    },
  });
}

/** SHIPMENT_COLLECTED firmato dal Trasportatore assegnato: payload vuoto. */
export function shipmentCollected(carrier: Actor, common: Common) {
  if (carrier.role !== 'CARRIER') throw new TypeError('ROLE_MISMATCH');
  return signEvent(carrier, { ...base(carrier, common), event_type: 'SHIPMENT_COLLECTED', payload: {} });
}

/** SHIPMENT_RECEIVED firmato dal Magazzino con il progressivo finale dichiarato N. */
export function shipmentReceived(warehouse: Actor, common: Common, payload: {
  readonly sessionId: string;
  readonly finalSequenceNumber: number;
}) {
  if (warehouse.role !== 'WAREHOUSE') throw new TypeError('ROLE_MISMATCH');
  return signEvent(warehouse, {
    ...base(warehouse, common),
    event_type: 'SHIPMENT_RECEIVED',
    payload: { session_id: payload.sessionId, final_sequence_number: payload.finalSequenceNumber },
  });
}
