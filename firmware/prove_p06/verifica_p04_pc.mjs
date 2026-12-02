import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

const vectorPath = process.argv[2] ?? path.join('documentazione', 'specifiche', 'vettori_p04.json');
const raw = JSON.parse(fs.readFileSync(vectorPath, 'utf8'));
const v = raw.event_vector;

// Serializzazione canonica P04: chiavi ordinate ASCII, nessuno spazio, niente localeCompare
function canonicalize(value) {
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalize).join(',') + ']';
  }
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

// Prefix ASN.1 SPKI standard per avvolgere una chiave pubblica Ed25519 grezza (32 byte)
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
function importEd25519PublicKey(hexKey) {
  const der = Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(hexKey, 'hex')]);
  return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
}

const body = v.event.body;
const canonicalBody = canonicalize(body);
const idInput = Buffer.concat([
  Buffer.from('IOTBT/EVENT-ID/V1', 'ascii'),
  Buffer.from([0x0a]),
  Buffer.from(canonicalBody, 'utf8'),
]);
const computedEventId = crypto.createHash('sha256').update(idInput).digest('hex');

const unsigned = { body, event_id: computedEventId };
const signingBytes = Buffer.concat([
  Buffer.from('IOTBT/EVENT-SIGN/V1', 'ascii'),
  Buffer.from([0x0a]),
  Buffer.from(canonicalize(unsigned), 'utf8'),
]);

const pubKey = importEd25519PublicKey(v.public_key_hex);
const sigBuf = Buffer.from(v.event.signature, 'hex');

// Controlli positivi
const checks = {
  canonical_body_match: canonicalBody === v.canonical_body,
  id_input_hex_match: idInput.toString('hex') === v.id_input_hex,
  event_id_match: computedEventId === v.event.event_id,
  signing_bytes_hex_match: signingBytes.toString('hex') === v.signing_bytes_hex,
  signature_valid: crypto.verify(null, signingBytes, pubKey, sigBuf),
};

// Controlli negativi minimi (valore alterato e prefisso errato)
const tamperedBody = { ...body, payload: { ...body.payload, value: body.payload.value + 1 } };
const tamperedUnsigned = { body: tamperedBody, event_id: computedEventId };
const tamperedBytes = Buffer.concat([
  Buffer.from('IOTBT/EVENT-SIGN/V1', 'ascii'),
  Buffer.from([0x0a]),
  Buffer.from(canonicalize(tamperedUnsigned), 'utf8'),
]);
const wrongPrefixBytes = Buffer.concat([
  Buffer.from('IOTBT/VOTE-SIGN/V1', 'ascii'),
  Buffer.from([0x0a]),
  Buffer.from(canonicalize(unsigned), 'utf8'),
]);

checks.tampered_value_rejected = !crypto.verify(null, tamperedBytes, pubKey, sigBuf);
checks.wrong_context_rejected = !crypto.verify(null, wrongPrefixBytes, pubKey, sigBuf);

console.log('Node version:', process.version);
console.log('Vector file:', vectorPath);
console.log('Computed event_id:', computedEventId);
console.log('Checks:', JSON.stringify(checks, null, 2));

if (Object.values(checks).some((ok) => !ok)) {
  process.exitCode = 1;
}