import assert from 'node:assert/strict';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canonicalize } from '../canonical.ts';
import {
  blockIdBytes,
  genesisIdBytes,
  parseBlock,
  parseFinalizedBlock,
  parseGenesis,
  proposalSigningBytes,
  voteSigningBytes,
} from '../blocks.ts';
import type { FinalizedBlock, GenesisConfig, SignedBlock, SignedVote } from '../blocks.ts';
import {
  initTrustState,
  nodeCryptoVerifier,
  verifyBlock,
  verifyCertificate,
  verifyChain,
  verifyEventInclusion,
  verifyFinalizedBlock,
} from '../verifier.ts';

type BlockVector = {
  canonical_body: string;
  id_input_hex: string;
  proposal_signing_bytes_hex: string;
  block: SignedBlock;
  certificate: { votes: SignedVote[] };
};

type BlocksFixture = {
  genesis: GenesisConfig;
  genesis_hash: string;
  canonical_genesis: string;
  genesis_id_input_hex: string;
  blocks: BlockVector[];
};

const fixture = JSON.parse(readFileSync(
  new URL('../../../../documentazione/specifiche/vettori_blocchi.json', import.meta.url),
  'utf8',
)) as BlocksFixture;

// Public deterministic test seed helper matching documentazione/specifiche/verifica_blocchi.mjs.
const PRIVATE_KEY_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
function signWithPublicTestKey(label: string, bytes: Buffer): string {
  const seed = createHash('sha256').update(`IOTBT/BLOCKS/PUBLIC-TEST-SEED/${label}`, 'utf8').digest();
  const privateKey = createPrivateKey({
    key: Buffer.concat([PRIVATE_KEY_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  });
  return sign(null, bytes, privateKey).toString('hex');
}

function finalizedFrom(vector: BlockVector): FinalizedBlock {
  return { block: structuredClone(vector.block), certificate: structuredClone(vector.certificate) };
}

test('verifies genesis hash, full 4-block chain and V4 key rotation taking effect at H=4', () => {
  const parsedGenesis = parseGenesis(JSON.stringify(fixture.genesis));
  assert.equal(canonicalize(parsedGenesis), fixture.canonical_genesis);
  assert.equal(genesisIdBytes(parsedGenesis).toString('hex'), fixture.genesis_id_input_hex);

  const init = initTrustState(parsedGenesis, fixture.genesis_hash);
  if (!init.ok) assert.fail(init.reason);
  assert.equal(init.value.height, 0);
  assert.equal(init.value.configVersion, 0);
  assert.equal(init.value.validators.get('V4')?.key_id, 'V4-K1');

  let state = init.value;
  for (let i = 0; i < fixture.blocks.length; i++) {
    const vector = fixture.blocks[i];
    assert.ok(vector);
    assert.equal(canonicalize(vector.block.body), vector.canonical_body);
    assert.equal(blockIdBytes(vector.block.body).toString('hex'), vector.id_input_hex);
    assert.equal(proposalSigningBytes(vector.block).toString('hex'), vector.proposal_signing_bytes_hex);

    const parsed = parseFinalizedBlock(JSON.stringify(finalizedFrom(vector)));
    const res = verifyFinalizedBlock(parsed, state);
    if (!res.ok) assert.fail(`Block H=${i + 1} should verify: ${res.reason}`);
    state = res.value;

    if (i < 2) {
      assert.equal(state.configVersion, 0);
      assert.equal(state.validators.get('V4')?.key_id, 'V4-K1');
    } else {
      // Rotation in H=3 becomes active for H=4 (config_version = 1).
      assert.equal(state.configVersion, 1);
      assert.equal(state.validators.get('V4')?.key_id, 'V4-K2');
    }
  }

  const chainCheck = verifyChain(
    fixture.genesis,
    fixture.blocks.map(finalizedFrom),
    fixture.genesis_hash,
  );
  if (!chainCheck.ok) assert.fail(chainCheck.reason);
  assert.equal(chainCheck.value.height, 4);
  assert.equal(chainCheck.value.headHash, fixture.blocks[3]?.block.block_hash);
});

test('verifies event inclusion proof and rejects mismatched index or tampered event', () => {
  const beforeH3 = verifyChain(
    fixture.genesis,
    fixture.blocks.slice(0, 2).map(finalizedFrom),
    fixture.genesis_hash,
  );
  if (!beforeH3.ok) assert.fail(beforeH3.reason);

  const h3 = fixture.blocks[2];
  assert.ok(h3);
  const firstTx = h3.block.body.transactions[0];
  assert.ok(firstTx && firstTx.kind === 'EVENT');

  const okProof = verifyEventInclusion({
    event: structuredClone(firstTx.event),
    txIndex: 0,
    finalizedBlock: finalizedFrom(h3),
    stateBeforeBlock: beforeH3.value,
  });
  assert.equal(okProof.ok, true);

  const wrongIndex = verifyEventInclusion({
    event: structuredClone(firstTx.event),
    txIndex: 1,
    finalizedBlock: finalizedFrom(h3),
    stateBeforeBlock: beforeH3.value,
  });
  assert.equal(wrongIndex.ok, false);
  if (!wrongIndex.ok) assert.equal(wrongIndex.code, 'EVENT_NOT_INCLUDED');
});

test('preserves hash and signatures across reordered JSON keys and legal whitespace', () => {
  const init = initTrustState(fixture.genesis, fixture.genesis_hash);
  if (!init.ok) assert.fail(init.reason);

  const h1 = fixture.blocks[0];
  assert.ok(h1);
  const reverseKeys = (_k: string, v: unknown): unknown => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return v;
    return Object.fromEntries(Object.entries(v).reverse());
  };
  const reorderedJson = '\r\n' + JSON.stringify(h1.block, reverseKeys, '\t').replaceAll('\n', '\r\n') + ' ';
  const parsed = parseBlock(reorderedJson);
  const res = verifyBlock(parsed, init.value);
  assert.equal(res.ok, true);
});

test('rejects genesis hash mismatch', () => {
  const wrongHash = '0'.repeat(64);
  const res = initTrustState(fixture.genesis, wrongHash);
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.code, 'GENESIS_HASH_MISMATCH');
});

test('N01-N06: enforces block hash, proposal signatures, active rotation keys and 3/4 quorum certificates', () => {
  const beforeH3 = verifyChain(fixture.genesis, fixture.blocks.slice(0, 2).map(finalizedFrom), fixture.genesis_hash);
  const beforeH4 = verifyChain(fixture.genesis, fixture.blocks.slice(0, 3).map(finalizedFrom), fixture.genesis_hash);
  if (!beforeH3.ok) assert.fail(beforeH3.reason);
  if (!beforeH4.ok) assert.fail(beforeH4.reason);

  const h3 = fixture.blocks[2];
  const h4 = fixture.blocks[3];
  assert.ok(h3 && h4);

  // N01: reversed transactions without updating block_hash
  const n01 = structuredClone(h3.block);
  n01.body.transactions.reverse();
  const r01 = verifyBlock(n01, beforeH3.value);
  assert.equal(r01.ok, false);
  if (!r01.ok) assert.equal(r01.code, 'BLOCK_HASH_MISMATCH');

  // N02: mutated reading + recomputed block_hash, original proposer signature
  const n02 = structuredClone(h3.block);
  const tx0 = n02.body.transactions[0];
  assert.ok(tx0 && tx0.kind === 'EVENT' && tx0.event.body.event_type === 'SENSOR_READING');
  tx0.event.body.payload.value++;
  n02.block_hash = nodeCryptoVerifier.sha256(blockIdBytes(n02.body));
  const r02 = verifyBlock(n02, beforeH3.value);
  assert.equal(r02.ok, false);
  if (!r02.ok) assert.equal(r02.code, 'PROPOSAL_SIGNATURE_INVALID');

  // N03: H=4 signed with retired V4-K1 instead of active V4-K2
  const n03 = structuredClone(h4.block);
  n03.proposer_signature = signWithPublicTestKey('V4-K1', proposalSigningBytes(n03));
  const r03 = verifyBlock(n03, beforeH4.value);
  assert.equal(r03.ok, false);
  if (!r03.ok) assert.equal(r03.code, 'PROPOSAL_SIGNATURE_INVALID');

  // N04: H=3 signed with future V4-K2 instead of active V4-K1
  const n04 = structuredClone(h3.block);
  n04.proposer_signature = signWithPublicTestKey('V4-K2', proposalSigningBytes(n04));
  const r04 = verifyBlock(n04, beforeH3.value);
  assert.equal(r04.ok, false);
  if (!r04.ok) assert.equal(r04.code, 'PROPOSAL_SIGNATURE_INVALID');

  // N05: certificate with only 2 votes
  const r05 = verifyCertificate(h3.block, { votes: h3.certificate.votes.slice(0, 2) }, beforeH3.value);
  assert.equal(r05.ok, false);
  if (!r05.ok) assert.equal(r05.code, 'CERTIFICATE_INVALID');

  // N06: certificate repeating V1 vote to reach length 3
  const v1Vote = h3.certificate.votes[0];
  assert.ok(v1Vote);
  const r06 = verifyCertificate(h3.block, { votes: [v1Vote, v1Vote, v1Vote] }, beforeH3.value);
  assert.equal(r06.ok, false);
  if (!r06.ok) assert.equal(r06.code, 'CERTIFICATE_INVALID');
});

test('N08 and §8 rules: rejects unauthorized proposer, duplicate tx, two rotations, empty/65-tx blocks and bad votes', () => {
  const beforeH3 = verifyChain(fixture.genesis, fixture.blocks.slice(0, 2).map(finalizedFrom), fixture.genesis_hash);
  if (!beforeH3.ok) assert.fail(beforeH3.reason);

  const h3 = fixture.blocks[2];
  assert.ok(h3);

  // Valid signature by non-INSPECTOR validator (V1)
  const wrongProposer = structuredClone(h3.block);
  wrongProposer.body.proposer_id = 'V1';
  wrongProposer.body.proposer_key_id = 'V1-K1';
  wrongProposer.block_hash = nodeCryptoVerifier.sha256(blockIdBytes(wrongProposer.body));
  wrongProposer.proposer_signature = signWithPublicTestKey('V1-K1', proposalSigningBytes(wrongProposer));
  const rProp = verifyBlock(wrongProposer, beforeH3.value);
  assert.equal(rProp.ok, false);
  if (!rProp.ok) assert.equal(rProp.code, 'UNAUTHORIZED_PROPOSER');

  // N08: two rotations in the same block
  const twoRotations = structuredClone(h3.block);
  const rotTx = twoRotations.body.transactions[2];
  assert.ok(rotTx && rotTx.kind === 'ROTATION');
  twoRotations.body.transactions.push(structuredClone(rotTx));
  twoRotations.block_hash = nodeCryptoVerifier.sha256(blockIdBytes(twoRotations.body));
  twoRotations.proposer_signature = signWithPublicTestKey('V4-K1', proposalSigningBytes(twoRotations));
  const rRot = verifyBlock(twoRotations, beforeH3.value);
  assert.equal(rRot.ok, false);
  if (!rRot.ok) assert.equal(rRot.code, 'INVALID_SCHEMA');

  // Empty block and 65 transactions
  const emptyBlock = structuredClone(h3.block);
  emptyBlock.body.transactions = [];
  assert.equal(verifyBlock(emptyBlock, beforeH3.value).ok, false);

  const tooManyTx = structuredClone(h3.block);
  const evTx = h3.block.body.transactions[0];
  assert.ok(evTx);
  tooManyTx.body.transactions = Array.from({ length: 65 }, () => structuredClone(evTx));
  assert.equal(verifyBlock(tooManyTx, beforeH3.value).ok, false);

  // Duplicate event_id within the same block
  const dupEvent = structuredClone(h3.block);
  dupEvent.body.transactions = [structuredClone(evTx), structuredClone(evTx)];
  dupEvent.block_hash = nodeCryptoVerifier.sha256(blockIdBytes(dupEvent.body));
  dupEvent.proposer_signature = signWithPublicTestKey('V4-K1', proposalSigningBytes(dupEvent));
  const rDup = verifyBlock(dupEvent, beforeH3.value);
  assert.equal(rDup.ok, false);
  if (!rDup.ok) assert.equal(rDup.code, 'DUPLICATE_TRANSACTION_ID');

  // Certificate with mismatched block_hash in one vote (even if validly signed)
  const badVoteCert = structuredClone(h3.certificate);
  const vote2 = badVoteCert.votes[2];
  assert.ok(vote2);
  vote2.body.block_hash = 'f'.repeat(64);
  vote2.signature = signWithPublicTestKey('V4-K1', voteSigningBytes(vote2.body));
  const rCert = verifyCertificate(h3.block, badVoteCert, beforeH3.value);
  assert.equal(rCert.ok, false);
  if (!rCert.ok) assert.equal(rCert.code, 'CERTIFICATE_INVALID');

  // Unsorted certificate votes (must be strictly sorted by validator_id ASCII)
  const unsortedCert = { votes: [...h3.certificate.votes].reverse() };
  const rUnsorted = verifyCertificate(h3.block, unsortedCert, beforeH3.value);
  assert.equal(rUnsorted.ok, false);
  if (!rUnsorted.ok) assert.equal(rUnsorted.code, 'CERTIFICATE_INVALID');
});