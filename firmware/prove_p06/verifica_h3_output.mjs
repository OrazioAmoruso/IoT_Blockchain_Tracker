import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';

const serialLogPath = process.argv[2] ?? path.join('firmware', 'prove_p06', 'H3b_serial_output.txt');
const vectorPath = process.argv[3] ?? path.join('documentazione', 'specifiche', 'vettori_p04.json');

const logText = fs.readFileSync(serialLogPath, 'utf8');
const vector = JSON.parse(fs.readFileSync(vectorPath, 'utf8')).event_vector;

// Estrae l'ultimo run completo (ignora eventuali righe tronche pre-reset DTR)
const parsed = {};
for (const rawLine of logText.split(/\r?\n/)) {
  const line = rawLine.trim();
  const eq = line.indexOf('=');
  if (eq > 0 && /^[A-Z0-9_]+$/.test(line.slice(0, eq))) {
    parsed[line.slice(0, eq)] = line.slice(eq + 1);
  }
}

const required = ['EVENT_ID', 'SIGNING_BYTES_HEX', 'PUBKEY', 'SIGNATURE'];
for (const key of required) {
  if (!parsed[key]) {
    console.error(`Campo mancante nel log seriale: ${key}`);
    process.exit(1);
  }
}

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const pubKeyObj = crypto.createPublicKey({
  key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(parsed.PUBKEY, 'hex')]),
  format: 'der',
  type: 'spki',
});

const signingBytesBuf = Buffer.from(parsed.SIGNING_BYTES_HEX, 'hex');
const sigBuf = Buffer.from(parsed.SIGNATURE, 'hex');

// Ricalcolo indipendente di event_id partendo dai signing_bytes emessi dall'UNO R3
const signingText = signingBytesBuf.toString('utf8');
const prefix = 'IOTBT/EVENT-SIGN/V1\n';
let recomputedIdMatch = false;
if (signingText.startsWith(prefix)) {
  const unsignedStr = signingText.slice(prefix.length);
  const bodyMarker = '{"body":';
  const idMarker = ',"event_id":"';
  const idIdx = unsignedStr.lastIndexOf(idMarker);
  if (unsignedStr.startsWith(bodyMarker) && idIdx > bodyMarker.length) {
    const rawBody = unsignedStr.slice(bodyMarker.length, idIdx);
    const idInput = Buffer.concat([Buffer.from('IOTBT/EVENT-ID/V1\n', 'ascii'), Buffer.from(rawBody, 'utf8')]);
    const recomputedId = crypto.createHash('sha256').update(idInput).digest('hex');
    recomputedIdMatch = recomputedId === parsed.EVENT_ID;
  }
}

const checks = {
  event_id_matches_p04: parsed.EVENT_ID === vector.event.event_id,
  signing_bytes_matches_p04: parsed.SIGNING_BYTES_HEX === vector.signing_bytes_hex,
  pubkey_matches_p04: parsed.PUBKEY === vector.public_key_hex,
  signature_matches_p04: parsed.SIGNATURE === vector.event.signature,
  recomputed_event_id_from_device_bytes: recomputedIdMatch,
  node_crypto_verify_device_signature: crypto.verify(null, signingBytesBuf, pubKeyObj, sigBuf),
};

console.log('Node version:', process.version);
console.log('Serial log:', serialLogPath);
console.log('Device metrics:', {
  STACK_PAINTED_BYTES: parsed.STACK_PAINTED_BYTES ?? null,
  MIN_FREE_RAM_AFTER_SHA256: parsed.MIN_FREE_RAM_AFTER_SHA256 ?? null,
  MIN_FREE_RAM_AFTER_DERIVE: parsed.MIN_FREE_RAM_AFTER_DERIVE ?? null,
  PEAK_STACK_DERIVE: parsed.PEAK_STACK_DERIVE ?? null,
  MIN_FREE_RAM_AFTER_SIGN: parsed.MIN_FREE_RAM_AFTER_SIGN ?? null,
  PEAK_STACK_SIGN: parsed.PEAK_STACK_SIGN ?? null,
  STACK_COLLISION: parsed.STACK_COLLISION ?? null,
  SHA256_MS: parsed.SHA256_MS ?? null,
  DERIVE_MS: parsed.DERIVE_MS ?? null,
  SIGN_MS: parsed.SIGN_MS ?? null,
});
console.log('Checks:', JSON.stringify(checks, null, 2));

if (Object.values(checks).some((ok) => !ok)) {
  process.exitCode = 1;
}