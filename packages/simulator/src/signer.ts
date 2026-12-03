import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';

// Prefissi DER per chiavi Ed25519 da 32 byte (RFC 8410): seme privato in PKCS#8,
// chiave pubblica in SPKI. Stessa costruzione dell'adattatore del nodo, ma il
// simulatore non può importare moduli interni di packages/node (P03, regola 4).
const privateKeyPrefix = Buffer.from('302e020100300506032b657004220420', 'hex');
const publicKeyPrefix = Buffer.from('302a300506032b6570032100', 'hex');

export interface DeviceSigner {
  readonly publicKeyHex: string;
  sign(bytes: Uint8Array): string;
}

function isHex(value: string, bytes: number): boolean {
  return value.length === bytes * 2 && !/[^0-9a-f]/.test(value);
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Firmatario Ed25519 puro (P04 §1) a partire da un seme di 32 byte in hex minuscolo.
 * Il seme è materiale di prova: le chiavi del simulatore non sono identità operative.
 */
export function createEd25519Signer(seedHex: string): DeviceSigner {
  if (!isHex(seedHex, 32)) throw new TypeError('INVALID_PRIVATE_KEY');
  const privateKey = createPrivateKey({
    key: Buffer.concat([privateKeyPrefix, Buffer.from(seedHex, 'hex')]),
    format: 'der',
    type: 'pkcs8',
  });
  const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  const publicKeyHex = spki.subarray(publicKeyPrefix.length).toString('hex');
  return {
    publicKeyHex,
    sign: (bytes) => sign(null, bytes, privateKey).toString('hex'),
  };
}

export function verifyEd25519(bytes: Uint8Array, signatureHex: string, publicKeyHex: string): boolean {
  if (!isHex(signatureHex, 64) || !isHex(publicKeyHex, 32)) return false;
  const key = createPublicKey({
    key: Buffer.concat([publicKeyPrefix, Buffer.from(publicKeyHex, 'hex')]),
    format: 'der',
    type: 'spki',
  });
  return verify(null, bytes, key, Buffer.from(signatureHex, 'hex'));
}
