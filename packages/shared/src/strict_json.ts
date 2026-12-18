import { canonicalize, isProfileString } from './canonical.ts';
import type { JsonValue } from './canonical.ts';

export const messageLimits = {
  event: { received: 4096, canonical: 2048, maxDepth: 6 },
  vote: { received: 2048, canonical: 1024, maxDepth: 6 },
  rotation: { received: 8192, canonical: 4096, maxDepth: 6 },
  genesis: { received: 131072, canonical: 65536, maxDepth: 10 },
  block: { received: 524288, canonical: 262144, maxDepth: 10 },
  certificate: { received: 524288, canonical: 262144, maxDepth: 10 },
  finalizedBlock: { received: 524288, canonical: 524288, maxDepth: 10 },
} as const;

type JsonErrorCode =
  | 'RECEIVED_SIZE_LIMIT' | 'CANONICAL_SIZE_LIMIT' | 'DEPTH_LIMIT'
  | 'DUPLICATE_KEY' | 'INVALID_NUMBER' | 'INVALID_STRING'
  | 'INVALID_UTF8' | 'INVALID_JSON' | 'INVALID_VALUE';

export class StrictJsonError extends Error {
  readonly code: JsonErrorCode;

  constructor(code: JsonErrorCode, offset?: number) {
    super(offset === undefined ? code : `${code} at offset ${offset}`);
    this.name = 'StrictJsonError';
    this.code = code;
  }
}

export function parseStrictJson(
  input: string | Uint8Array,
  kind: keyof typeof messageLimits = 'event',
): JsonValue {
  const limits = messageLimits[kind];
  const size = typeof input === 'string' ? Buffer.byteLength(input, 'utf8') : input.byteLength;
  if (size > limits.received) throw new StrictJsonError('RECEIVED_SIZE_LIMIT');

  let source: string;
  try {
    source = typeof input === 'string'
      ? input
      : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(input);
  } catch {
    throw new StrictJsonError('INVALID_UTF8');
  }
  if (source.startsWith('\uFEFF') || !source.isWellFormed()) {
    throw new StrictJsonError('INVALID_UTF8');
  }

  let offset = 0;
  const whitespace = /[ \t\r\n]*/y;
  const stringToken = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
  const numberToken = /[^ \t\r\n,}\]]*/y;

  function fail(code: JsonErrorCode): never {
    throw new StrictJsonError(code, offset);
  }

  function skipWhitespace(): void {
    whitespace.lastIndex = offset;
    whitespace.exec(source);
    offset = whitespace.lastIndex;
  }

  function consume(character: string): boolean {
    skipWhitespace();
    if (source[offset] !== character) return false;
    offset++;
    return true;
  }

  function readString(): string {
    stringToken.lastIndex = offset;
    const match = stringToken.exec(source);
    if (match === null) fail('INVALID_STRING');
    const decoded = JSON.parse(match[0]) as string;
    if (!isProfileString(decoded)) fail('INVALID_STRING');
    offset = stringToken.lastIndex;
    return decoded;
  }

  function readNumber(): number {
    numberToken.lastIndex = offset;
    const token = numberToken.exec(source)?.[0] ?? '';
    const value = Number(token);
    if (/[^0-9-]/.test(token) || !/^(?:0|-?[1-9][0-9]*)$/.test(token) || !Number.isSafeInteger(value)) {
      fail('INVALID_NUMBER');
    }
    offset = numberToken.lastIndex;
    return value;
  }

  function readObject(depth: number): JsonValue {
    const object: Record<string, JsonValue> = Object.create(null);
    if (consume('}')) return object;
    do {
      if (source[offset] !== '"') fail('INVALID_JSON');
      const key = readString();
      if (Object.hasOwn(object, key)) fail('DUPLICATE_KEY');
      if (!consume(':')) fail('INVALID_JSON');
      object[key] = readValue(depth + 1);
      if (consume('}')) return object;
      if (!consume(',')) fail('INVALID_JSON');
      skipWhitespace();
    } while (true);
  }

  function readArray(depth: number): JsonValue {
    const items: JsonValue[] = [];
    if (consume(']')) return items;
    do {
      items.push(readValue(depth + 1));
      if (consume(']')) return items;
      if (!consume(',')) fail('INVALID_JSON');
    } while (true);
  }

  function readValue(depth: number): JsonValue {
    skipWhitespace();
    const character = source[offset];
    if (character === '{' || character === '[') {
      if (depth > limits.maxDepth) fail('DEPTH_LIMIT');
      offset++;
      return character === '{' ? readObject(depth) : readArray(depth);
    }
    if (character === '"') return readString();
    if (character !== undefined && /[0-9+.-]/.test(character)) return readNumber();
    if (/^(?:true|false|null)/.test(source.slice(offset))) fail('INVALID_VALUE');
    return fail('INVALID_JSON');
  }

  const result = readValue(1);
  skipWhitespace();
  if (offset !== source.length) fail('INVALID_JSON');
  if (Buffer.byteLength(canonicalize(result), 'utf8') > limits.canonical) {
    throw new StrictJsonError('CANONICAL_SIZE_LIMIT');
  }
  return result;
}