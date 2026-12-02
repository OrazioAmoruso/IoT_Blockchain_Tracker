export type JsonValue = string | number | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export const domains = {
  eventId: 'IOTBT/EVENT-ID/V1',
  eventSign: 'IOTBT/EVENT-SIGN/V1',
  voteSign: 'IOTBT/VOTE-SIGN/V1',
  rotationId: 'IOTBT/ROTATION-ID/V1',
  rotationProof: 'IOTBT/ROTATION-POP/V1',
  rotationApproval: 'IOTBT/ROTATION-APPROVAL/V1',
  genesisId: 'IOTBT/GENESIS-ID/V1',
  blockId: 'IOTBT/BLOCK-ID/V1',
  proposalSign: 'IOTBT/PROPOSAL-SIGN/V1',
} as const;

export function isProfileString(value: string): boolean {
  return value.length > 0 && !/[^A-Za-z0-9_-]/.test(value);
}

function quote(value: string): string {
  if (!isProfileString(value)) throw new TypeError('INVALID_STRING');
  return '"' + value + '"';
}

export function canonicalize(value: unknown): string {
  if (typeof value === 'string') return quote(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || Object.is(value, -0)) {
      throw new TypeError('INVALID_NUMBER');
    }
    return String(value);
  }
  if (Array.isArray(value)) {
    const items: string[] = [];
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index)) throw new TypeError('INVALID_ARRAY');
      items.push(canonicalize(value[index]));
    }
    return '[' + items.join(',') + ']';
  }
  if (value !== null && typeof value === 'object') {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype === null || prototype === Object.prototype) {
      const object = value as Record<string, unknown>;
      return '{' + Object.keys(object).sort().map(
        (key) => quote(key) + ':' + canonicalize(object[key]),
      ).join(',') + '}';
    }
  }
  throw new TypeError('INVALID_VALUE');
}

export function domainBytes(domain: typeof domains[keyof typeof domains], value: unknown): Buffer {
  return Buffer.from(domain + '\n' + canonicalize(value), 'utf8');
}
