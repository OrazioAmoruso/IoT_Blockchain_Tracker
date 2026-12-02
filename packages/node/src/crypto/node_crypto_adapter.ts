import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { eventIdBytes, eventSigningBytes, validateEvent } from '../../../shared/src/events.ts';
import type { HasherPort, SignaturePort } from './ports.ts';

// DER prefixes for Ed25519 keys carrying a 32-byte seed or public key (RFC 8410).
const privateKeyPrefix = Buffer.from('302e020100300506032b657004220420', 'hex');
const publicKeyPrefix = Buffer.from('302a300506032b6570032100', 'hex');

function isHex(value: string, bytes: number): boolean {
  return typeof value === 'string' && value.length === bytes * 2 && !/[^0-9a-f]/.test(value);
}

export const nodeCrypto: HasherPort & SignaturePort = {
  sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
  },
  sign(bytes, privateSeedHex) {
    if (!isHex(privateSeedHex, 32)) throw new TypeError('INVALID_PRIVATE_KEY');
    const key = createPrivateKey({
      key: Buffer.concat([privateKeyPrefix, Buffer.from(privateSeedHex, 'hex')]),
      format: 'der',
      type: 'pkcs8',
    });
    return sign(null, bytes, key).toString('hex');
  },
  verify(bytes, signatureHex, publicKeyHex) {
    if (!isHex(signatureHex, 64) || !isHex(publicKeyHex, 32)) return false;
    const key = createPublicKey({
      key: Buffer.concat([publicKeyPrefix, Buffer.from(publicKeyHex, 'hex')]),
      format: 'der',
      type: 'spki',
    });
    return verify(null, bytes, key, Buffer.from(signatureHex, 'hex'));
  },
};

// The caller resolves the public key from trusted configuration.
export function verifyEvent(event: unknown, publicKeyHex: string):
  'VALID' | 'EVENT_ID_MISMATCH' | 'EVENT_SIGNATURE_INVALID' {
  const validated = validateEvent(event);
  if (nodeCrypto.sha256(eventIdBytes(validated.body)) !== validated.event_id) return 'EVENT_ID_MISMATCH';
  return nodeCrypto.verify(eventSigningBytes(validated), validated.signature, publicKeyHex)
    ? 'VALID'
    : 'EVENT_SIGNATURE_INVALID';
}
