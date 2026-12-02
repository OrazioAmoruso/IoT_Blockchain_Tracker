import { canonicalize, domainBytes, domains } from './canonical.ts';
import { messageLimits, parseStrictJson, StrictJsonError } from './strict_json.ts';

type CreatedPayload = {
  container_id: string;
  producer_id: string;
  carrier_id: string;
  warehouse_id: string;
  device_id: string;
  session_id: string;
  measurement_profile_id: string;
};

type ReadingPayload = {
  device_id: string;
  session_id: string;
  sequence_number: number;
  measurement_profile_id: string;
  value: number;
};

type ReceivedPayload = {
  session_id: string;
  final_sequence_number: number;
};

export type EventBody = {
  schema_version: 1;
  chain_id: string;
  shipment_id: string;
  author_id: string;
  key_id: string;
  timestamp_ms: number;
} & (
  | { event_type: 'SHIPMENT_CREATED'; payload: CreatedPayload }
  | { event_type: 'SHIPMENT_COLLECTED'; payload: Record<string, never> }
  | { event_type: 'SENSOR_READING'; payload: ReadingPayload }
  | { event_type: 'SHIPMENT_RECEIVED'; payload: ReceivedPayload }
);

export type SignedEvent = {
  body: EventBody;
  event_id: string;
  signature: string;
};

type EventErrorCode = 'INVALID_FIELDS' | 'INVALID_FIELD' | 'INVALID_SCHEMA_VERSION';

export class EventSchemaError extends Error {
  readonly code: EventErrorCode;

  constructor(code: EventErrorCode, path: string) {
    super(`${code} at ${path}`);
    this.name = 'EventSchemaError';
    this.code = code;
  }
}

function exactObject(value: unknown, fields: readonly string[], path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object') {
    throw new EventSchemaError('INVALID_FIELDS', path);
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if ((prototype !== null && prototype !== Object.prototype)
      || Reflect.ownKeys(value).length !== fields.length
      || !fields.every((field) => {
        const descriptor = Object.getOwnPropertyDescriptor(value, field);
        return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
      })) {
    throw new EventSchemaError('INVALID_FIELDS', path);
  }
  return value as Record<string, unknown>;
}

function checkId(value: unknown, path: string): void {
  if (typeof value !== 'string' || value.length > 32
      || !/^[A-Za-z0-9]/.test(value) || /[^A-Za-z0-9_-]/.test(value)) {
    throw new EventSchemaError('INVALID_FIELD', path);
  }
}

function checkHex(value: unknown, length: number, path: string): void {
  if (typeof value !== 'string' || value.length !== length || /[^0-9a-f]/.test(value)) {
    throw new EventSchemaError('INVALID_FIELD', path);
  }
}

function checkInteger(value: unknown, min: number, max: number, path: string): void {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || Object.is(value, -0)
      || value < min || value > max) {
    throw new EventSchemaError('INVALID_FIELD', path);
  }
}

const bodyIds = ['chain_id', 'shipment_id', 'author_id', 'key_id'] as const;
const readingIds = ['device_id', 'session_id', 'measurement_profile_id'] as const;
const createdIds = ['container_id', 'producer_id', 'carrier_id', 'warehouse_id', ...readingIds] as const;

export function validateEvent(value: unknown): SignedEvent {
  const event = exactObject(value, ['body', 'event_id', 'signature'], 'event');
  checkHex(event.event_id, 64, 'event_id');
  checkHex(event.signature, 128, 'signature');
  const body = exactObject(
    event.body, [...bodyIds, 'schema_version', 'event_type', 'timestamp_ms', 'payload'], 'body',
  );
  if (body.schema_version !== 1) throw new EventSchemaError('INVALID_SCHEMA_VERSION', 'body.schema_version');
  for (const field of bodyIds) checkId(body[field], 'body.' + field);
  checkInteger(body.timestamp_ms, 0, Number.MAX_SAFE_INTEGER, 'body.timestamp_ms');

  const path = 'body.payload';
  switch (body.event_type) {
    case 'SHIPMENT_CREATED': {
      const payload = exactObject(body.payload, createdIds, path);
      for (const field of createdIds) checkId(payload[field], path + '.' + field);
      break;
    }
    case 'SHIPMENT_COLLECTED':
      exactObject(body.payload, [], path);
      break;
    case 'SENSOR_READING': {
      const payload = exactObject(body.payload, [...readingIds, 'sequence_number', 'value'], path);
      for (const field of readingIds) checkId(payload[field], path + '.' + field);
      checkInteger(payload.sequence_number, 1, 0xffffffff, path + '.sequence_number');
      checkInteger(payload.value, -0x80000000, 0x7fffffff, path + '.value');
      break;
    }
    case 'SHIPMENT_RECEIVED': {
      const payload = exactObject(body.payload, ['session_id', 'final_sequence_number'], path);
      checkId(payload.session_id, path + '.session_id');
      checkInteger(payload.final_sequence_number, 1, 0xffffffff, path + '.final_sequence_number');
      break;
    }
    default:
      throw new EventSchemaError('INVALID_FIELD', 'body.event_type');
  }
  if (Buffer.byteLength(canonicalize(event), 'utf8') > messageLimits.event.canonical) {
    throw new StrictJsonError('CANONICAL_SIZE_LIMIT');
  }
  return value as SignedEvent;
}

export function parseEvent(input: string | Uint8Array): SignedEvent {
  return validateEvent(parseStrictJson(input));
}

export function eventIdBytes(body: EventBody): Buffer {
  return domainBytes(domains.eventId, body);
}

export function eventSigningBytes({ body, event_id }: Pick<SignedEvent, 'body' | 'event_id'>): Buffer {
  return domainBytes(domains.eventSign, { body, event_id });
}
