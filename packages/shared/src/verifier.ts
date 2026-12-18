import { createHash, createPublicKey, verify as nodeVerify } from 'node:crypto';
import { canonicalize } from './canonical.ts';
import { eventIdBytes, eventSigningBytes, validateEvent } from './events.ts';
import type { SignedEvent } from './events.ts';
import {
  blockIdBytes,
  genesisIdBytes,
  proposalSigningBytes,
  rotationApprovalBytes,
  rotationIdBytes,
  rotationProofBytes,
  validateBlock,
  validateCertificate,
  validateFinalizedBlock,
  validateGenesis,
  validateRotation,
  voteSigningBytes,
} from './blocks.ts';
import type {
  FinalityCertificate,
  FinalizedBlock,
  GenesisConfig,
  MeasurementProfile,
  SignedBlock,
  SignedRotation,
  ValidatorRole,
} from './blocks.ts';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function isHex(value: string, bytes: number): boolean {
  return typeof value === 'string' && value.length === bytes * 2 && !/[^0-9a-f]/.test(value);
}

export interface CryptoVerifier {
  sha256(bytes: Uint8Array): string;
  verify(bytes: Uint8Array, signatureHex: string, publicKeyHex: string): boolean;
}

export const nodeCryptoVerifier: CryptoVerifier = {
  sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
  },
  verify(bytes, signatureHex, publicKeyHex) {
    if (!isHex(signatureHex, 64) || !isHex(publicKeyHex, 32)) return false;
    try {
      const key = createPublicKey({
        key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyHex, 'hex')]),
        format: 'der',
        type: 'spki',
      });
      return nodeVerify(null, bytes, key, Buffer.from(signatureHex, 'hex'));
    } catch {
      return false;
    }
  },
};

export type ActiveValidator = {
  readonly validator_id: string;
  readonly role: ValidatorRole;
  readonly key_id: string;
  readonly public_key: string;
};

export type ActiveDevice = {
  readonly device_id: string;
  readonly key_id: string;
  readonly public_key: string;
};

export type TrustState = {
  readonly chainId: string;
  readonly genesisHash: string;
  readonly proposerId: string;
  readonly height: number;
  readonly headHash: string;
  readonly configVersion: number;
  readonly validators: ReadonlyMap<string, ActiveValidator>;
  readonly devices: ReadonlyMap<string, ActiveDevice>;
  readonly profiles: ReadonlyMap<string, MeasurementProfile>;
  readonly usedKeyIds: ReadonlySet<string>;
  readonly usedPublicKeys: ReadonlySet<string>;
  readonly seenTxIds: ReadonlySet<string>;
};

export type VerifyErrorCode =
  | 'INVALID_SCHEMA'
  | 'GENESIS_HASH_MISMATCH'
  | 'GENESIS_DUPLICATE_IDENTITY'
  | 'GENESIS_DUPLICATE_KEY'
  | 'CHAIN_ID_MISMATCH'
  | 'HEIGHT_MISMATCH'
  | 'PREVIOUS_HASH_MISMATCH'
  | 'CONFIG_VERSION_MISMATCH'
  | 'UNAUTHORIZED_PROPOSER'
  | 'INACTIVE_PROPOSER_KEY'
  | 'BLOCK_HASH_MISMATCH'
  | 'PROPOSAL_SIGNATURE_INVALID'
  | 'DUPLICATE_TRANSACTION_ID'
  | 'EVENT_CHAIN_MISMATCH'
  | 'EVENT_UNAUTHORIZED_AUTHOR'
  | 'EVENT_ID_MISMATCH'
  | 'EVENT_SIGNATURE_INVALID'
  | 'ROTATION_INVALID'
  | 'CERTIFICATE_INVALID'
  | 'EVENT_NOT_INCLUDED';

export type VerifyResult<T = void> =
  | ({ readonly ok: true } & (T extends void ? Record<never, never> : { readonly value: T }))
  | { readonly ok: false; readonly code: VerifyErrorCode; readonly reason: string };

function fail(code: VerifyErrorCode, reason: string): { readonly ok: false; readonly code: VerifyErrorCode; readonly reason: string } {
  return { ok: false, code, reason };
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function initTrustState(
  rawGenesis: unknown,
  expectedGenesisHash?: string,
  crypto: CryptoVerifier = nodeCryptoVerifier,
): VerifyResult<TrustState> {
  let genesis: GenesisConfig;
  try {
    genesis = validateGenesis(rawGenesis);
  } catch (err) {
    return fail('INVALID_SCHEMA', errorMessage(err));
  }

  const genesisHash = crypto.sha256(genesisIdBytes(genesis));
  if (expectedGenesisHash !== undefined && genesisHash !== expectedGenesisHash) {
    return fail('GENESIS_HASH_MISMATCH', `Expected ${expectedGenesisHash}, got ${genesisHash}`);
  }

  const validators = new Map<string, ActiveValidator>();
  const devices = new Map<string, ActiveDevice>();
  const profiles = new Map<string, MeasurementProfile>();
  const identities = new Set<string>();
  const usedKeyIds = new Set<string>();
  const usedPublicKeys = new Set<string>();

  for (const v of genesis.validators) {
    if (identities.has(v.validator_id)) {
      return fail('GENESIS_DUPLICATE_IDENTITY', `Duplicate identity ${v.validator_id}`);
    }
    if (usedKeyIds.has(v.key_id) || usedPublicKeys.has(v.public_key)) {
      return fail('GENESIS_DUPLICATE_KEY', `Duplicate key for ${v.validator_id}`);
    }
    identities.add(v.validator_id);
    usedKeyIds.add(v.key_id);
    usedPublicKeys.add(v.public_key);
    validators.set(v.validator_id, { ...v });
  }

  for (const d of genesis.devices) {
    if (identities.has(d.device_id)) {
      return fail('GENESIS_DUPLICATE_IDENTITY', `Duplicate identity ${d.device_id}`);
    }
    if (usedKeyIds.has(d.key_id) || usedPublicKeys.has(d.public_key)) {
      return fail('GENESIS_DUPLICATE_KEY', `Duplicate key for ${d.device_id}`);
    }
    identities.add(d.device_id);
    usedKeyIds.add(d.key_id);
    usedPublicKeys.add(d.public_key);
    devices.set(d.device_id, { ...d });
  }

  for (const p of genesis.measurement_profiles) {
    profiles.set(p.measurement_profile_id, { ...p });
  }

  return {
    ok: true,
    value: {
      chainId: genesis.chain_id,
      genesisHash,
      proposerId: genesis.proposer_id,
      height: 0,
      headHash: genesisHash,
      configVersion: 0,
      validators,
      devices,
      profiles,
      usedKeyIds,
      usedPublicKeys,
      seenTxIds: new Set<string>(),
    },
  };
}

function resolveEventPublicKey(event: SignedEvent, state: TrustState): string | null {
  const { body } = event;
  if (body.event_type === 'SENSOR_READING') {
    const device = state.devices.get(body.author_id);
    if (!device || device.key_id !== body.key_id || body.payload.device_id !== device.device_id) {
      return null;
    }
    if (!state.profiles.has(body.payload.measurement_profile_id)) {
      return null;
    }
    return device.public_key;
  }

  const validator = state.validators.get(body.author_id);
  if (!validator || validator.key_id !== body.key_id) return null;

  const expectedRole: Record<'SHIPMENT_CREATED' | 'SHIPMENT_COLLECTED' | 'SHIPMENT_RECEIVED', ValidatorRole> = {
    SHIPMENT_CREATED: 'PRODUCER',
    SHIPMENT_COLLECTED: 'CARRIER',
    SHIPMENT_RECEIVED: 'WAREHOUSE',
  };
  if (validator.role !== expectedRole[body.event_type]) return null;
  return validator.public_key;
}

export function verifySignedEventAgainstState(
  rawEvent: unknown,
  state: TrustState,
  crypto: CryptoVerifier = nodeCryptoVerifier,
): VerifyResult<SignedEvent> {
  let event: SignedEvent;
  try {
    event = validateEvent(rawEvent);
  } catch (err) {
    return fail('INVALID_SCHEMA', errorMessage(err));
  }

  if (event.body.chain_id !== state.chainId) {
    return fail('EVENT_CHAIN_MISMATCH', `Event chain_id ${event.body.chain_id} !== ${state.chainId}`);
  }

  const publicKey = resolveEventPublicKey(event, state);
  if (publicKey === null) {
    return fail('EVENT_UNAUTHORIZED_AUTHOR', `Unauthorized author/key ${event.body.author_id}/${event.body.key_id}`);
  }

  const computedId = crypto.sha256(eventIdBytes(event.body));
  if (computedId !== event.event_id) {
    return fail('EVENT_ID_MISMATCH', `Event ID mismatch for ${event.event_id}`);
  }

  if (!crypto.verify(eventSigningBytes(event), event.signature, publicKey)) {
    return fail('EVENT_SIGNATURE_INVALID', `Invalid Ed25519 signature for event ${event.event_id}`);
  }

  return { ok: true, value: event };
}

export function verifyRotation(
  rawRotation: unknown,
  state: TrustState,
  crypto: CryptoVerifier = nodeCryptoVerifier,
): VerifyResult<SignedRotation> {
  let rotation: SignedRotation;
  try {
    rotation = validateRotation(rawRotation);
  } catch (err) {
    return fail('INVALID_SCHEMA', errorMessage(err));
  }

  const { body } = rotation;
  if (body.chain_id !== state.chainId) {
    return fail('ROTATION_INVALID', `Rotation chain_id ${body.chain_id} !== ${state.chainId}`);
  }
  if (body.expected_config_version !== state.configVersion) {
    return fail('ROTATION_INVALID', `Expected config_version ${state.configVersion}, got ${body.expected_config_version}`);
  }

  const target = state.validators.get(body.validator_id);
  if (!target || target.key_id !== body.old_key_id) {
    return fail('ROTATION_INVALID', `Target validator/key ${body.validator_id}/${body.old_key_id} is not active`);
  }
  if (state.usedKeyIds.has(body.new_key_id)) {
    return fail('ROTATION_INVALID', `Key ID ${body.new_key_id} was already used`);
  }
  if (state.usedPublicKeys.has(body.new_public_key)) {
    return fail('ROTATION_INVALID', 'Public key reuse is forbidden');
  }

  const computedId = crypto.sha256(rotationIdBytes(body));
  if (computedId !== rotation.rotation_id) {
    return fail('ROTATION_INVALID', 'Rotation ID mismatch');
  }

  const request = { body, rotation_id: rotation.rotation_id };
  if (!crypto.verify(rotationProofBytes(request), rotation.new_key_proof, body.new_public_key)) {
    return fail('ROTATION_INVALID', 'Invalid proof of possession for new key');
  }

  const seenApprovers = new Set<string>();
  for (const approval of rotation.approvals) {
    if (approval.validator_id === body.validator_id) {
      return fail('ROTATION_INVALID', 'Rotating validator cannot self-approve');
    }
    if (seenApprovers.has(approval.validator_id)) {
      return fail('ROTATION_INVALID', `Duplicate rotation approver ${approval.validator_id}`);
    }
    const approver = state.validators.get(approval.validator_id);
    if (!approver || approver.key_id !== approval.key_id) {
      return fail('ROTATION_INVALID', `Inactive approver ${approval.validator_id}/${approval.key_id}`);
    }
    const bytes = rotationApprovalBytes({
      request,
      validator_id: approval.validator_id,
      key_id: approval.key_id,
    });
    if (!crypto.verify(bytes, approval.signature, approver.public_key)) {
      return fail('ROTATION_INVALID', `Invalid approval signature from ${approval.validator_id}`);
    }
    seenApprovers.add(approval.validator_id);
  }

  return { ok: true, value: rotation };
}

export function verifyBlock(
  rawBlock: unknown,
  state: TrustState,
  crypto: CryptoVerifier = nodeCryptoVerifier,
): VerifyResult<TrustState> {
  let block: SignedBlock;
  try {
    block = validateBlock(rawBlock);
  } catch (err) {
    return fail('INVALID_SCHEMA', errorMessage(err));
  }

  const { body } = block;
  if (body.chain_id !== state.chainId) {
    return fail('CHAIN_ID_MISMATCH', `Block chain_id ${body.chain_id} !== ${state.chainId}`);
  }
  if (body.height !== state.height + 1) {
    return fail('HEIGHT_MISMATCH', `Expected height ${state.height + 1}, got ${body.height}`);
  }
  if (body.previous_block_hash !== state.headHash) {
    return fail('PREVIOUS_HASH_MISMATCH', `Expected previous_block_hash ${state.headHash}`);
  }
  if (body.config_version !== state.configVersion) {
    return fail('CONFIG_VERSION_MISMATCH', `Expected config_version ${state.configVersion}, got ${body.config_version}`);
  }

  const proposer = state.validators.get(body.proposer_id);
  if (!proposer || body.proposer_id !== state.proposerId || proposer.role !== 'INSPECTOR') {
    return fail('UNAUTHORIZED_PROPOSER', `Proposer ${body.proposer_id} is not the trusted INSPECTOR`);
  }
  if (body.proposer_key_id !== proposer.key_id) {
    return fail('INACTIVE_PROPOSER_KEY', `Expected active proposer key ${proposer.key_id}, got ${body.proposer_key_id}`);
  }

  const computedHash = crypto.sha256(blockIdBytes(body));
  if (computedHash !== block.block_hash) {
    return fail('BLOCK_HASH_MISMATCH', `Expected block_hash ${computedHash}, got ${block.block_hash}`);
  }

  if (!crypto.verify(proposalSigningBytes(block), block.proposer_signature, proposer.public_key)) {
    return fail('PROPOSAL_SIGNATURE_INVALID', 'Invalid proposer Ed25519 signature');
  }

  const nextSeenTxIds = new Set<string>(state.seenTxIds);
  let appliedRotation: SignedRotation | undefined;

  // All transactions in block H are verified against the configuration active at the start of H.
  for (const tx of body.transactions) {
    if (tx.kind === 'EVENT') {
      if (nextSeenTxIds.has(tx.event.event_id)) {
        return fail('DUPLICATE_TRANSACTION_ID', `Duplicate event_id ${tx.event.event_id}`);
      }
      const evCheck = verifySignedEventAgainstState(tx.event, state, crypto);
      if (!evCheck.ok) return evCheck;
      nextSeenTxIds.add(tx.event.event_id);
    } else {
      if (nextSeenTxIds.has(tx.rotation.rotation_id)) {
        return fail('DUPLICATE_TRANSACTION_ID', `Duplicate rotation_id ${tx.rotation.rotation_id}`);
      }
      const rotCheck = verifyRotation(tx.rotation, state, crypto);
      if (!rotCheck.ok) return rotCheck;
      nextSeenTxIds.add(tx.rotation.rotation_id);
      appliedRotation = tx.rotation;
    }
  }

  const nextValidators = new Map<string, ActiveValidator>(state.validators);
  const nextUsedKeyIds = new Set<string>(state.usedKeyIds);
  const nextUsedPublicKeys = new Set<string>(state.usedPublicKeys);
  let nextConfigVersion = state.configVersion;

  // A rotation included in H takes effect starting at H+1.
  if (appliedRotation !== undefined) {
    const { validator_id, new_key_id, new_public_key } = appliedRotation.body;
    const current = nextValidators.get(validator_id);
    if (current !== undefined) {
      nextValidators.set(validator_id, {
        ...current,
        key_id: new_key_id,
        public_key: new_public_key,
      });
      nextUsedKeyIds.add(new_key_id);
      nextUsedPublicKeys.add(new_public_key);
      nextConfigVersion = state.configVersion + 1;
    }
  }

  return {
    ok: true,
    value: {
      ...state,
      height: body.height,
      headHash: block.block_hash,
      configVersion: nextConfigVersion,
      validators: nextValidators,
      usedKeyIds: nextUsedKeyIds,
      usedPublicKeys: nextUsedPublicKeys,
      seenTxIds: nextSeenTxIds,
    },
  };
}

export function verifyCertificate(
  block: SignedBlock,
  rawCertificate: unknown,
  stateAtBlockStart: TrustState,
  crypto: CryptoVerifier = nodeCryptoVerifier,
): VerifyResult {
  let certificate: FinalityCertificate;
  try {
    certificate = validateCertificate(rawCertificate);
  } catch (err) {
    return fail('CERTIFICATE_INVALID', errorMessage(err));
  }

  for (const vote of certificate.votes) {
    const vb = vote.body;
    if (vb.chain_id !== block.body.chain_id
        || vb.height !== block.body.height
        || vb.block_hash !== block.block_hash
        || vb.config_version !== block.body.config_version) {
      return fail('CERTIFICATE_INVALID', `Vote metadata mismatch from ${vb.validator_id}`);
    }
    const validator = stateAtBlockStart.validators.get(vb.validator_id);
    if (!validator || validator.key_id !== vb.key_id) {
      return fail('CERTIFICATE_INVALID', `Inactive voter key ${vb.validator_id}/${vb.key_id}`);
    }
    if (!crypto.verify(voteSigningBytes(vb), vote.signature, validator.public_key)) {
      return fail('CERTIFICATE_INVALID', `Invalid Ed25519 vote signature from ${vb.validator_id}`);
    }
  }

  return { ok: true };
}

export function verifyFinalizedBlock(
  rawFinalized: unknown,
  stateBeforeBlock: TrustState,
  crypto: CryptoVerifier = nodeCryptoVerifier,
): VerifyResult<TrustState> {
  let finalized: FinalizedBlock;
  try {
    finalized = validateFinalizedBlock(rawFinalized);
  } catch (err) {
    const msg = errorMessage(err);
    if (msg.includes('certificate.votes') || msg.includes('vote.')) {
      return fail('CERTIFICATE_INVALID', msg);
    }
    return fail('INVALID_SCHEMA', msg);
  }

  const blockCheck = verifyBlock(finalized.block, stateBeforeBlock, crypto);
  if (!blockCheck.ok) return blockCheck;

  const certCheck = verifyCertificate(finalized.block, finalized.certificate, stateBeforeBlock, crypto);
  if (!certCheck.ok) return certCheck;

  return blockCheck;
}

export function verifyChain(
  rawGenesis: unknown,
  finalizedBlocks: readonly unknown[],
  expectedGenesisHash?: string,
  crypto: CryptoVerifier = nodeCryptoVerifier,
): VerifyResult<TrustState> {
  const init = initTrustState(rawGenesis, expectedGenesisHash, crypto);
  if (!init.ok) return init;

  let currentState = init.value;
  for (const item of finalizedBlocks) {
    const step = verifyFinalizedBlock(item, currentState, crypto);
    if (!step.ok) return step;
    currentState = step.value;
  }
  return { ok: true, value: currentState };
}

export function verifyEventInclusion(input: {
  readonly event: SignedEvent;
  readonly txIndex: number;
  readonly finalizedBlock: unknown;
  readonly stateBeforeBlock: TrustState;
  readonly crypto?: CryptoVerifier;
}): VerifyResult<TrustState> {
  const check = verifyFinalizedBlock(
    input.finalizedBlock,
    input.stateBeforeBlock,
    input.crypto ?? nodeCryptoVerifier,
  );
  if (!check.ok) return check;

  const finalized = input.finalizedBlock as FinalizedBlock;
  const tx = finalized.block.body.transactions[input.txIndex];
  if (tx === undefined || tx.kind !== 'EVENT') {
    return fail('EVENT_NOT_INCLUDED', `No EVENT transaction at index ${input.txIndex}`);
  }
  if (tx.event.event_id !== input.event.event_id
      || canonicalize(tx.event) !== canonicalize(input.event)) {
    return fail('EVENT_NOT_INCLUDED', `Event at index ${input.txIndex} does not match expected event`);
  }
  return check;
}