import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalize, domainBytes, domains } from '../canonical.ts';
import type { JsonValue } from '../canonical.ts';
import { eventIdBytes, eventSigningBytes, parseEvent } from '../events.ts';
import type { SignedEvent } from '../events.ts';
import { parseStrictJson } from '../strict_json.ts';
import { nodeCrypto, verifyEvent } from '../../../node/src/crypto/node_crypto_adapter.ts';

type Fixtures = {
  event_vector: {
    event: SignedEvent;
    public_key_hex: string;
    canonical_body: string;
    id_input_hex: string;
    signing_bytes_hex: string;
  };
  vote_vector: {
    vote: { body: JsonValue; signature: string };
    public_key_hex: string;
    signing_bytes_hex: string;
  };
  rotation_vector: {
    rotation: {
      body: JsonValue;
      rotation_id: string;
      new_key_proof: string;
      approvals: { validator_id: string; key_id: string; signature: string }[];
    };
    new_public_key_hex: string;
    canonical_body: string;
    id_input_hex: string;
    proof_signing_bytes_hex: string;
    approval_vectors: {
      validator_id: string;
      public_key_hex: string;
      canonical_approval_body: string;
      signing_bytes_hex: string;
    }[];
  };
};

const fixtures = JSON.parse(readFileSync(
  new URL('../../../../documentazione/specifiche/vettori_p04.json', import.meta.url), 'utf8',
)) as Fixtures;
const vector = fixtures.event_vector;
const transport = JSON.stringify(vector.event);

test('event vector matches canonical body, ID input, hash, signing bytes and signature', () => {
  const event = parseEvent(Buffer.from(transport));
  assert.equal(canonicalize(event.body), vector.canonical_body);
  assert.equal(eventIdBytes(event.body).toString('hex'), vector.id_input_hex);
  assert.equal(nodeCrypto.sha256(eventIdBytes(event.body)), vector.event.event_id);
  assert.equal(eventSigningBytes(event).toString('hex'), vector.signing_bytes_hex);
  assert.equal(verifyEvent(event, vector.public_key_hex), 'VALID');

  // Public test seed for the key used in the P04 event fixture (RFC 8032, test 1).
  const seed = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';
  assert.equal(nodeCrypto.sign(eventSigningBytes(event), seed), event.signature);
});

test('rejects a changed reading with either the original or the recalculated ID', () => {
  const event = parseEvent(transport);
  assert.equal(event.body.event_type, 'SENSOR_READING');
  if (event.body.event_type !== 'SENSOR_READING') assert.fail('Expected a sensor reading');
  event.body.payload.value++;
  assert.equal(verifyEvent(event, vector.public_key_hex), 'EVENT_ID_MISMATCH');
  event.event_id = nodeCrypto.sha256(eventIdBytes(event.body));
  assert.equal(verifyEvent(event, vector.public_key_hex), 'EVENT_SIGNATURE_INVALID');
});

test('verifies the vote vector and rejects reuse of an event signature in another domain', () => {
  const { vote, public_key_hex, signing_bytes_hex } = fixtures.vote_vector;
  const bytes = domainBytes(domains.voteSign, vote.body);
  assert.equal(bytes.toString('hex'), signing_bytes_hex);
  assert.equal(nodeCrypto.verify(bytes, vote.signature, public_key_hex), true);
  assert.equal(public_key_hex, vector.public_key_hex);
  assert.equal(nodeCrypto.verify(bytes, vector.event.signature, public_key_hex), false);

  const { body, event_id } = vector.event;
  const sameContent = domainBytes(domains.voteSign, { body, event_id });
  assert.equal(nodeCrypto.verify(sameContent, vector.event.signature, public_key_hex), false);
});

test('reconstructs the rotation ID, proof of possession and three approval vectors', () => {
  const expected = fixtures.rotation_vector;
  const { body, rotation_id, new_key_proof, approvals } = expected.rotation;
  const request = { body, rotation_id };
  const idBytes = domainBytes(domains.rotationId, body);
  const proofBytes = domainBytes(domains.rotationProof, request);
  assert.equal(canonicalize(body), expected.canonical_body);
  assert.equal(idBytes.toString('hex'), expected.id_input_hex);
  assert.equal(nodeCrypto.sha256(idBytes), rotation_id);
  assert.equal(proofBytes.toString('hex'), expected.proof_signing_bytes_hex);
  assert.equal(nodeCrypto.verify(proofBytes, new_key_proof, expected.new_public_key_hex), true);

  assert.equal(approvals.length, 3);
  for (const { validator_id, key_id, signature } of approvals) {
    const fixture = expected.approval_vectors.find((item) => item.validator_id === validator_id);
    assert.ok(fixture);
    const approval = { request, validator_id, key_id };
    const bytes = domainBytes(domains.rotationApproval, approval);
    assert.equal(canonicalize(approval), fixture.canonical_approval_body);
    assert.equal(bytes.toString('hex'), fixture.signing_bytes_hex);
    assert.equal(nodeCrypto.verify(bytes, signature, fixture.public_key_hex), true);
  }
});

test('rejects malformed or wrong-length raw key and signature hex', () => {
  const bytes = eventSigningBytes(vector.event);
  assert.equal(nodeCrypto.verify(bytes, vector.event.signature, vector.public_key_hex + '\n'), false);
  assert.equal(nodeCrypto.verify(bytes, vector.event.signature.slice(1), vector.public_key_hex), false);
  assert.throws(() => nodeCrypto.sign(bytes, 'g'.repeat(64)), /INVALID_PRIVATE_KEY/);
});

test('accepts all four payload shapes and applies exact fields, versions and ranges', () => {
  const body = vector.event.body;
  const { device_id, session_id, measurement_profile_id } = {
    device_id: 'DEV-001', session_id: 'SESSION-001', measurement_profile_id: 'door_raw',
  };
  const variants = [
    { event_type: 'SHIPMENT_CREATED', payload: {
      container_id: 'C1', producer_id: 'P1', carrier_id: 'T1', warehouse_id: 'W1',
      device_id, session_id, measurement_profile_id,
    } },
    { event_type: 'SHIPMENT_COLLECTED', payload: {} },
    { event_type: 'SHIPMENT_RECEIVED', payload: { session_id, final_sequence_number: 0xffffffff } },
    { event_type: 'SENSOR_READING', payload: {
      device_id, session_id, measurement_profile_id, sequence_number: 1, value: -0x80000000,
    } },
  ];
  for (const variant of variants) {
    const event = { ...vector.event, body: { ...body, ...variant } };
    assert.equal(parseEvent(JSON.stringify(event)).body.event_type, variant.event_type);
    assert.throws(() => parseEvent(JSON.stringify({
      ...event, body: { ...event.body, payload: { ...variant.payload, extra: 1 } },
    })), { code: 'INVALID_FIELDS' });
  }
  assert.throws(() => parseEvent(transport.replace('"body":', '"extra":1,"body":')), { code: 'INVALID_FIELDS' });
  assert.throws(() => parseEvent(transport.replace('"key_id":"DEV-001-K1",', '')), { code: 'INVALID_FIELDS' });
  assert.throws(() => parseEvent(transport.replace('"schema_version":1', '"schema_version":2')), {
    code: 'INVALID_SCHEMA_VERSION',
  });
  for (const replacement of ['"1"', '0', '4294967296']) {
    assert.throws(() => parseEvent(transport.replace('"sequence_number":1', '"sequence_number":' + replacement)), {
      code: 'INVALID_FIELD',
    });
  }
  for (const chainId of ['_leading', 'a'.repeat(33)]) {
    assert.throws(() => parseEvent(transport.replace('iotbt-demo', chainId)), { code: 'INVALID_FIELD' });
  }
});

test('rejects duplicate keys at both levels, including equivalent escaped keys', () => {
  assert.throws(() => parseEvent(transport.replace('"body":', '"body":{},"body":')), { code: 'DUPLICATE_KEY' });
  assert.throws(() => parseEvent(transport.replace('"value":512', '"value":512,"v\\u0061lue":512')), {
    code: 'DUPLICATE_KEY',
  });
});

test('rejects non-P04 integer spellings before numeric conversion', () => {
  for (const token of ['1.0', '-0', '1e0', '1E+0', '01', '+1', '1\u2028', '9007199254740992']) {
    assert.throws(() => parseEvent(transport.replace('"sequence_number":1', '"sequence_number":' + token)), {
      code: 'INVALID_NUMBER',
    });
  }
});

test('rejects forbidden strings, invalid UTF-8, BOM and unsupported JSON values', () => {
  for (const token of ['"é"', '"a b"', '"\\u0000"', '"\\ud800"', '"a\\/b"', '""']) {
    assert.throws(() => parseStrictJson(token), { code: 'INVALID_STRING' });
  }
  assert.throws(() => parseStrictJson(Buffer.from([0x22, 0xc0, 0xaf, 0x22])), { code: 'INVALID_UTF8' });
  assert.throws(() => parseStrictJson(Buffer.from('\uFEFF{}')), { code: 'INVALID_UTF8' });
  for (const token of ['null', 'true', 'false']) {
    assert.throws(() => parseStrictJson(token), { code: 'INVALID_VALUE' });
  }
  for (const token of ['{}{}', '{"x":1,}', '[1,]', '{"x" 1}']) {
    assert.throws(() => parseStrictJson(token), { code: 'INVALID_JSON' });
  }
});

test('enforces inclusive received and canonical byte limits and container depth', () => {
  assert.equal(canonicalize(parseStrictJson(' '.repeat(4094) + '{}')), '{}');
  assert.throws(() => parseStrictJson(' '.repeat(4095) + '{}'), { code: 'RECEIVED_SIZE_LIMIT' });
  assert.throws(() => parseStrictJson('"' + 'é'.repeat(2048) + '"'), { code: 'RECEIVED_SIZE_LIMIT' });
  assert.equal(canonicalize(parseStrictJson('"' + 'a'.repeat(2046) + '"')).length, 2048);
  assert.throws(() => parseStrictJson('"' + 'a'.repeat(2047) + '"'), { code: 'CANONICAL_SIZE_LIMIT' });
  assert.equal(canonicalize(parseStrictJson('{"a":[[[[[1]]]]]}')), '{"a":[[[[[1]]]]]}');
  assert.throws(() => parseStrictJson('{"a":[[[[[[1]]]]]]}'), { code: 'DEPTH_LIMIT' });
});

test('key order, legal whitespace and equivalent escapes preserve canonical bytes and ID', () => {
  const parts = vector.event;
  const reverseKeys = (_key: string, value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).reverse());
  };
  const reordered = JSON.stringify(parts, reverseKeys, '\t')
    .replaceAll('\n', '\r\n').replace('iotbt-demo', '\\u0069otbt-demo');
  const normal = parseEvent(transport);
  const alternate = parseEvent('\r\n' + reordered + '\t ');
  assert.equal(canonicalize(alternate), canonicalize(normal));
  assert.deepEqual(eventSigningBytes(alternate), eventSigningBytes(normal));
  assert.equal(nodeCrypto.sha256(eventIdBytes(alternate.body)), normal.event_id);
  assert.equal(verifyEvent(alternate, vector.public_key_hex), 'VALID');
  assert.equal(canonicalize({ Z: 0, _: 1, a: 2, '10': 3, '2': 4 }), '{"10":3,"2":4,"Z":0,"_":1,"a":2}');
});
