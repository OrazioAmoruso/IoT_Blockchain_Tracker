// Fixture documentali: chiavi PUBBLICHE di test, mai identità operative.
// Non è un parser di input non fidato né un validatore del protocollo.
import assert from 'node:assert/strict';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('./vettori_blocchi.json', import.meta.url);
const chain = 'iotbt-block-test';
const seedPrefix = 'IOTBT/BLOCKS/PUBLIC-TEST-SEED/';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const clone = (value) => structuredClone(value);
const keys = new Map();

// Solo valori di fixture già costruiti: non sostituisce i controlli lessicali P04.
function canonical(value) {
  if (typeof value === 'string') {
    assert.match(value, /^[A-Za-z0-9_-]+$/);
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    assert.ok(Number.isSafeInteger(value) && !Object.is(value, -0));
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  assert.ok(value && typeof value === 'object');
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
}
const message = (prefix, value) => Buffer.from(`${prefix}\n${canonical(value)}`, 'ascii');
function key(label) {
  if (!keys.has(label)) {
    const seed = createHash('sha256').update(seedPrefix + label, 'utf8').digest();
    const privateKey = createPrivateKey({
      key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
      format: 'der', type: 'pkcs8',
    });
    const publicKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex');
    keys.set(label, { privateKey, publicKey });
  }
  return keys.get(label);
}
const signature = (label, bytes) => sign(null, bytes, key(label).privateKey).toString('hex');
const valid = (publicHex, bytes, sig) => verify(null, bytes, createPublicKey({
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicHex, 'hex')]),
  type: 'spki', format: 'der',
}), Buffer.from(sig, 'hex'));

function event(type, author, payload, keyId = `${author}-K1`) {
  const body = {
    schema_version: 1, chain_id: chain, event_type: type, shipment_id: 'SPED-001',
    author_id: author, key_id: keyId, timestamp_ms: 0, payload,
  };
  const event_id = sha(message('IOTBT/EVENT-ID/V1', body));
  return { body, event_id, signature: signature(keyId, message('IOTBT/EVENT-SIGN/V1', { body, event_id })) };
}
function rotation() {
  const body = {
    schema_version: 1, chain_id: chain, transaction_type: 'VALIDATOR_KEY_ROTATION',
    validator_id: 'V4', old_key_id: 'V4-K1', new_key_id: 'V4-K2',
    new_public_key: key('V4-K2').publicKey, expected_config_version: 0,
  };
  const rotation_id = sha(message('IOTBT/ROTATION-ID/V1', body));
  const request = { body, rotation_id };
  return {
    ...request, new_key_proof: signature('V4-K2', message('IOTBT/ROTATION-POP/V1', request)),
    approvals: ['V1', 'V2', 'V3'].map((validator_id) => {
      const key_id = `${validator_id}-K1`;
      return { validator_id, key_id, signature: signature(key_id,
        message('IOTBT/ROTATION-APPROVAL/V1', { request, validator_id, key_id })) };
    }),
  };
}

function buildFixture() {
  const genesis = {
    schema_version: 1, chain_id: chain, config_version: 0, proposer_id: 'V4',
    validators: ['PRODUCER', 'CARRIER', 'WAREHOUSE', 'INSPECTOR'].map((role, i) => ({
      validator_id: `V${i + 1}`, role, key_id: `V${i + 1}-K1`, public_key: key(`V${i + 1}-K1`).publicKey,
    })),
    devices: [{ device_id: 'DEV-001', key_id: 'DEV-001-K1', public_key: key('DEV-001-K1').publicKey }],
    measurement_profiles: [{ measurement_profile_id: 'hc_echo_us', unit: 'microseconds', scale: 1, min_value: 0, max_value: 30000 }],
  };
  const genesis_hash = sha(message('IOTBT/GENESIS-ID/V1', genesis));
  const wrap = (ev) => ({ kind: 'EVENT', event: ev });
  const reading = (sequence_number, value) => wrap(event('SENSOR_READING', 'DEV-001', {
    device_id: 'DEV-001', session_id: 'SESSION-001', sequence_number,
    measurement_profile_id: 'hc_echo_us', value,
  }));
  const batches = [
    [wrap(event('SHIPMENT_CREATED', 'V1', {
      container_id: 'CONT-001', producer_id: 'V1', carrier_id: 'V2', warehouse_id: 'V3',
      device_id: 'DEV-001', session_id: 'SESSION-001', measurement_profile_id: 'hc_echo_us',
    }))],
    [wrap(event('SHIPMENT_COLLECTED', 'V2', {}))],
    [reading(1, 580), reading(2, 0), { kind: 'ROTATION', rotation: rotation() }],
    [reading(3, 1160), wrap(event('SHIPMENT_RECEIVED', 'V3', { session_id: 'SESSION-001', final_sequence_number: 3 }))],
  ];
  let previous = genesis_hash;
  const blocks = batches.map((transactions, index) => {
    const height = index + 1;
    const config_version = height <= 3 ? 0 : 1;
    const proposer_key_id = height <= 3 ? 'V4-K1' : 'V4-K2';
    const body = {
      schema_version: 1, chain_id: chain, height, previous_block_hash: previous,
      config_version, proposer_id: 'V4', proposer_key_id, transactions,
    };
    const idBytes = message('IOTBT/BLOCK-ID/V1', body);
    const block_hash = sha(idBytes);
    const proposalBytes = message('IOTBT/PROPOSAL-SIGN/V1', { body, block_hash });
    const block = { body, block_hash, proposer_signature: signature(proposer_key_id, proposalBytes) };
    const certificate = { votes: ['V1', 'V2', 'V4'].map((validator_id) => {
      const key_id = validator_id === 'V4' ? proposer_key_id : `${validator_id}-K1`;
      const voteBody = { schema_version: 1, chain_id: chain, height, block_hash, validator_id, key_id, config_version };
      return { body: voteBody, signature: signature(key_id, message('IOTBT/VOTE-SIGN/V1', voteBody)) };
    }) };
    previous = block_hash;
    return { canonical_body: canonical(body), id_input_hex: idBytes.toString('hex'),
      proposal_signing_bytes_hex: proposalBytes.toString('hex'), block, certificate };
  });
  return {
    status: 'PUBLIC TEST FIXTURES ONLY - NOT RUNTIME IDENTITIES OR EXECUTED CONSENSUS',
    public_seed_derivation: `SHA-256(UTF-8(${seedPrefix} + key_id)); all seed labels are public`,
    genesis, genesis_hash, canonical_genesis: canonical(genesis),
    genesis_id_input_hex: message('IOTBT/GENESIS-ID/V1', genesis).toString('hex'),
    additional_public_keys: [{ validator_id: 'V4', key_id: 'V4-K2', public_key: key('V4-K2').publicKey }],
    blocks,
    negative_cases: [
      { id: 'N01', base_height: 3, mutation: 'Reverse transactions without changing hash or signature', expected: 'BLOCK_HASH_MISMATCH' },
      { id: 'N02', base_height: 3, mutation: 'Change reading value and recompute block hash, retain proposer signature', expected: 'PROPOSAL_SIGNATURE_INVALID' },
      { id: 'N03', base_height: 4, mutation: 'Sign proposal with V4-K1 instead of active V4-K2', expected: 'PROPOSAL_SIGNATURE_INVALID' },
      { id: 'N04', base_height: 3, mutation: 'Sign proposal with future V4-K2 instead of V4-K1', expected: 'PROPOSAL_SIGNATURE_INVALID' },
      { id: 'N05', base_height: 3, mutation: 'Retain only two certificate votes', expected: 'CERTIFICATE_INVALID' },
      { id: 'N06', base_height: 3, mutation: 'Repeat V1 vote to reach length three', expected: 'CERTIFICATE_INVALID' },
      { id: 'N07', base_height: 3, mutation: 'Reorder readings as 2 then 1, recompute hash and create valid proposer signature', expected: 'APPLICATION_TRANSITION_INVALID - future core test' },
      { id: 'N08', base_height: 3, mutation: 'Include the same rotation twice with valid proposer signature', expected: 'TRANSACTION_LIMIT_OR_DUPLICATE - future core test' },
    ],
  };
}

const args = process.argv.slice(2);
assert.ok(args.length === 0 || (args.length === 1 && args[0] === '--write'), 'Usage: node verifica_blocchi.mjs [--write]');
const expected = buildFixture();
if (args[0] === '--write') writeFileSync(file, `${JSON.stringify(expected, null, 2)}\n`);
const fixture = JSON.parse(readFileSync(file, 'utf8'));
assert.deepEqual(fixture, expected, 'Fixture differs: review the contract before explicitly regenerating it');

const byKey = new Map([...fixture.genesis.validators, ...fixture.genesis.devices,
  ...fixture.additional_public_keys].map((record) => [record.key_id, record.public_key]));
assert.equal(new Set(byKey.values()).size, 6, 'Test identities must use distinct keys');
assert.equal(canonical(fixture.genesis), fixture.canonical_genesis);
assert.equal(message('IOTBT/GENESIS-ID/V1', fixture.genesis).toString('hex'), fixture.genesis_id_input_hex);
assert.equal(sha(Buffer.from(fixture.genesis_id_input_hex, 'hex')), fixture.genesis_hash);

let previous = fixture.genesis_hash;
let voteCount = 0, eventCount = 0;
function verifyCertificate(block, certificate) {
  const votes = certificate.votes;
  if (votes.length < 3 || votes.length > 4) return false;
  const ids = votes.map((v) => v.body.validator_id);
  if (new Set(ids).size !== votes.length || ids.join(',') !== [...ids].sort().join(',')) return false;
  return votes.every((vote) => {
    const b = vote.body;
    const keyId = b.validator_id === 'V4' && block.body.height >= 4 ? 'V4-K2' : `${b.validator_id}-K1`;
    return fixture.genesis.validators.some((v) => v.validator_id === b.validator_id)
      && b.key_id === keyId && b.block_hash === block.block_hash && b.height === block.body.height
      && b.chain_id === chain && b.config_version === block.body.config_version
      && valid(byKey.get(keyId), message('IOTBT/VOTE-SIGN/V1', b), vote.signature);
  });
}
for (const vector of fixture.blocks) {
  const { block, certificate } = vector;
  const { body, block_hash } = block;
  assert.equal(body.previous_block_hash, previous);
  assert.equal(vector.canonical_body, canonical(body));
  assert.equal(vector.id_input_hex, message('IOTBT/BLOCK-ID/V1', body).toString('hex'));
  assert.equal(block_hash, sha(Buffer.from(vector.id_input_hex, 'hex')));
  const bytes = message('IOTBT/PROPOSAL-SIGN/V1', { body, block_hash });
  assert.equal(vector.proposal_signing_bytes_hex, bytes.toString('hex'));
  assert.ok(valid(byKey.get(body.proposer_key_id), bytes, block.proposer_signature));
  assert.ok(verifyCertificate(block, certificate));
  assert.ok(Buffer.byteLength(canonical(block)) <= 256 * 1024);
  assert.ok(Buffer.byteLength(canonical({ block, certificate })) <= 512 * 1024);
  voteCount += certificate.votes.length;
  for (const tx of body.transactions) {
    if (tx.kind === 'EVENT') {
      const ev = tx.event;
      assert.equal(ev.event_id, sha(message('IOTBT/EVENT-ID/V1', ev.body)));
      assert.ok(valid(byKey.get(ev.body.key_id), message('IOTBT/EVENT-SIGN/V1', { body: ev.body, event_id: ev.event_id }), ev.signature));
      assert.ok(Buffer.byteLength(canonical(ev)) <= 2048);
      eventCount++;
    } else {
      const r = tx.rotation;
      assert.equal(r.rotation_id, sha(message('IOTBT/ROTATION-ID/V1', r.body)));
      const request = { body: r.body, rotation_id: r.rotation_id };
      assert.ok(valid(byKey.get('V4-K2'), message('IOTBT/ROTATION-POP/V1', request), r.new_key_proof));
      for (const a of r.approvals) assert.ok(valid(byKey.get(a.key_id),
        message('IOTBT/ROTATION-APPROVAL/V1', { request, validator_id: a.validator_id, key_id: a.key_id }), a.signature));
      assert.ok(Buffer.byteLength(canonical(r)) <= 4096);
    }
  }
  previous = block_hash;
}

// Controlli negativi crittografici/strutturali N01-N06, non l'oracolo del dominio.
const h3 = fixture.blocks[2].block, h4 = fixture.blocks[3].block;
const reversed = clone(h3.body); reversed.transactions.reverse();
assert.notEqual(sha(message('IOTBT/BLOCK-ID/V1', reversed)), h3.block_hash);
const changed = clone(h3.body); changed.transactions[0].event.body.payload.value++;
const changedHash = sha(message('IOTBT/BLOCK-ID/V1', changed));
assert.ok(!valid(byKey.get('V4-K1'), message('IOTBT/PROPOSAL-SIGN/V1', { body: changed, block_hash: changedHash }), h3.proposer_signature));
for (const [block, inactive] of [[h3, 'V4-K2'], [h4, 'V4-K1']]) {
  const bytes = message('IOTBT/PROPOSAL-SIGN/V1', { body: block.body, block_hash: block.block_hash });
  assert.ok(!valid(byKey.get(block.body.proposer_key_id), bytes, signature(inactive, bytes)));
}
assert.ok(!verifyCertificate(h3, { votes: fixture.blocks[2].certificate.votes.slice(0, 2) }));
assert.ok(!verifyCertificate(h3, { votes: Array(3).fill(fixture.blocks[2].certificate.votes[0]) }));
assert.ok(!valid(byKey.get('V4-K1'), message('IOTBT/VOTE-SIGN/V1', h3.body), h3.proposer_signature));

console.log(`OK documentale: genesis, ${fixture.blocks.length} blocchi, ${eventCount} eventi, ${voteCount} voti e rotazione V4 verificati.`);
console.log('OK: byte/hash/firme congelati, limiti, N01-N06 e separazione contesto proposta/voto.');
console.log('NON eseguiti: parser di rete, validatore applicativo, SQLite/crash, consenso o hardware.');
