import { canonicalize, domainBytes, domains } from './canonical.ts';
import { validateEvent } from './events.ts';
import type { SignedEvent } from './events.ts';
import { messageLimits, parseStrictJson, StrictJsonError } from './strict_json.ts';

export type ValidatorRole = 'PRODUCER' | 'CARRIER' | 'WAREHOUSE' | 'INSPECTOR';

export type GenesisValidator = {
  validator_id: string;
  role: ValidatorRole;
  key_id: string;
  public_key: string;
};

export type GenesisDevice = {
  device_id: string;
  key_id: string;
  public_key: string;
};

export type MeasurementProfile = {
  measurement_profile_id: string;
  unit: string;
  scale: number;
  min_value: number;
  max_value: number;
};

export type GenesisConfig = {
  schema_version: 1;
  chain_id: string;
  config_version: 0;
  proposer_id: string;
  validators: GenesisValidator[];
  devices: GenesisDevice[];
  measurement_profiles: MeasurementProfile[];
};

export type VoteBody = {
  schema_version: 1;
  chain_id: string;
  height: number;
  block_hash: string;
  validator_id: string;
  key_id: string;
  config_version: number;
};

export type SignedVote = {
  body: VoteBody;
  signature: string;
};

export type RotationBody = {
  schema_version: 1;
  chain_id: string;
  transaction_type: 'VALIDATOR_KEY_ROTATION';
  validator_id: string;
  old_key_id: string;
  new_key_id: string;
  new_public_key: string;
  expected_config_version: number;
};

export type RotationApproval = {
  validator_id: string;
  key_id: string;
  signature: string;
};

export type SignedRotation = {
  body: RotationBody;
  rotation_id: string;
  new_key_proof: string;
  approvals: RotationApproval[];
};

export type BlockTransaction =
  | { kind: 'EVENT'; event: SignedEvent }
  | { kind: 'ROTATION'; rotation: SignedRotation };

export type BlockBody = {
  schema_version: 1;
  chain_id: string;
  height: number;
  previous_block_hash: string;
  config_version: number;
  proposer_id: string;
  proposer_key_id: string;
  transactions: BlockTransaction[];
};

export type SignedBlock = {
  body: BlockBody;
  block_hash: string;
  proposer_signature: string;
};

export type FinalityCertificate = {
  votes: SignedVote[];
};

export type FinalizedBlock = {
  block: SignedBlock;
  certificate: FinalityCertificate;
};

export type BlockErrorCode =
  | 'INVALID_FIELDS'
  | 'INVALID_FIELD'
  | 'INVALID_SCHEMA_VERSION'
  | 'INVALID_ORDER'
  | 'INVALID_TRANSACTION_LIMIT'
  | 'TOO_MANY_ROTATIONS'
  | 'INVALID_VOTE_COUNT';

export class BlockSchemaError extends Error {
  readonly code: BlockErrorCode;

  constructor(code: BlockErrorCode, path: string) {
    super(`${code} at ${path}`);
    this.name = 'BlockSchemaError';
    this.code = code;
  }
}

export const BLOCK_MIN_TRANSACTIONS = 1;
export const BLOCK_MAX_TRANSACTIONS = 64;
export const BLOCK_MAX_ROTATIONS = 1;
export const CERTIFICATE_MIN_VOTES = 3;
export const CERTIFICATE_MAX_VOTES = 4;

const VALIDATOR_ROLES: readonly ValidatorRole[] = [
  'PRODUCER',
  'CARRIER',
  'WAREHOUSE',
  'INSPECTOR',
];

function exactObject(value: unknown, fields: readonly string[], path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object') {
    throw new BlockSchemaError('INVALID_FIELDS', path);
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if ((prototype !== null && prototype !== Object.prototype)
      || Reflect.ownKeys(value).length !== fields.length
      || !fields.every((field) => {
        const descriptor = Object.getOwnPropertyDescriptor(value, field);
        return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
      })) {
    throw new BlockSchemaError('INVALID_FIELDS', path);
  }
  return value as Record<string, unknown>;
}

function checkId(value: unknown, path: string): string {
  if (typeof value !== 'string' || value.length > 32
      || !/^[A-Za-z0-9]/.test(value) || /[^A-Za-z0-9_-]/.test(value)) {
    throw new BlockSchemaError('INVALID_FIELD', path);
  }
  return value;
}

function checkHex(value: unknown, length: number, path: string): string {
  if (typeof value !== 'string' || value.length !== length || /[^0-9a-f]/.test(value)) {
    throw new BlockSchemaError('INVALID_FIELD', path);
  }
  return value;
}

function checkInteger(value: unknown, min: number, max: number, path: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || Object.is(value, -0)
      || value < min || value > max) {
    throw new BlockSchemaError('INVALID_FIELD', path);
  }
  return value;
}

function checkStrictlySortedAscii(values: readonly string[], path: string): void {
  for (let i = 1; i < values.length; i++) {
    const prev = values[i - 1];
    const curr = values[i];
    if (prev === undefined || curr === undefined || !(prev < curr)) {
      throw new BlockSchemaError('INVALID_ORDER', path);
    }
  }
}

export function validateGenesis(value: unknown): GenesisConfig {
  const genesis = exactObject(
    value,
    ['schema_version', 'chain_id', 'config_version', 'proposer_id', 'validators', 'devices', 'measurement_profiles'],
    'genesis',
  );
  if (genesis.schema_version !== 1) {
    throw new BlockSchemaError('INVALID_SCHEMA_VERSION', 'genesis.schema_version');
  }
  checkId(genesis.chain_id, 'genesis.chain_id');
  if (genesis.config_version !== 0) {
    throw new BlockSchemaError('INVALID_FIELD', 'genesis.config_version');
  }
  const proposerId = checkId(genesis.proposer_id, 'genesis.proposer_id');

  if (!Array.isArray(genesis.validators) || genesis.validators.length !== 4) {
    throw new BlockSchemaError('INVALID_FIELD', 'genesis.validators');
  }
  const validatorIds: string[] = [];
  const seenRoles = new Set<ValidatorRole>();
  let inspectorId: string | undefined;
  for (let i = 0; i < genesis.validators.length; i++) {
    const path = `genesis.validators[${i}]`;
    const item = exactObject(genesis.validators[i], ['validator_id', 'role', 'key_id', 'public_key'], path);
    const id = checkId(item.validator_id, `${path}.validator_id`);
    if (typeof item.role !== 'string' || !VALIDATOR_ROLES.includes(item.role as ValidatorRole)) {
      throw new BlockSchemaError('INVALID_FIELD', `${path}.role`);
    }
    const role = item.role as ValidatorRole;
    if (seenRoles.has(role)) {
      throw new BlockSchemaError('INVALID_FIELD', `${path}.role`);
    }
    seenRoles.add(role);
    if (role === 'INSPECTOR') inspectorId = id;
    checkId(item.key_id, `${path}.key_id`);
    checkHex(item.public_key, 64, `${path}.public_key`);
    validatorIds.push(id);
  }
  checkStrictlySortedAscii(validatorIds, 'genesis.validators');
  if (inspectorId !== proposerId) {
    throw new BlockSchemaError('INVALID_FIELD', 'genesis.proposer_id');
  }

  if (!Array.isArray(genesis.devices) || genesis.devices.length < 1) {
    throw new BlockSchemaError('INVALID_FIELD', 'genesis.devices');
  }
  const deviceIds: string[] = [];
  for (let i = 0; i < genesis.devices.length; i++) {
    const path = `genesis.devices[${i}]`;
    const item = exactObject(genesis.devices[i], ['device_id', 'key_id', 'public_key'], path);
    deviceIds.push(checkId(item.device_id, `${path}.device_id`));
    checkId(item.key_id, `${path}.key_id`);
    checkHex(item.public_key, 64, `${path}.public_key`);
  }
  checkStrictlySortedAscii(deviceIds, 'genesis.devices');

  if (!Array.isArray(genesis.measurement_profiles) || genesis.measurement_profiles.length < 1) {
    throw new BlockSchemaError('INVALID_FIELD', 'genesis.measurement_profiles');
  }
  const profileIds: string[] = [];
  for (let i = 0; i < genesis.measurement_profiles.length; i++) {
    const path = `genesis.measurement_profiles[${i}]`;
    const item = exactObject(
      genesis.measurement_profiles[i],
      ['measurement_profile_id', 'unit', 'scale', 'min_value', 'max_value'],
      path,
    );
    profileIds.push(checkId(item.measurement_profile_id, `${path}.measurement_profile_id`));
    checkId(item.unit, `${path}.unit`);
    checkInteger(item.scale, 1, 0xffffffff, `${path}.scale`);
    const min = checkInteger(item.min_value, -0x80000000, 0x7fffffff, `${path}.min_value`);
    const max = checkInteger(item.max_value, -0x80000000, 0x7fffffff, `${path}.max_value`);
    if (min > max) throw new BlockSchemaError('INVALID_FIELD', `${path}.min_value`);
  }
  checkStrictlySortedAscii(profileIds, 'genesis.measurement_profiles');

  if (Buffer.byteLength(canonicalize(genesis), 'utf8') > messageLimits.genesis.canonical) {
    throw new StrictJsonError('CANONICAL_SIZE_LIMIT');
  }
  return value as GenesisConfig;
}

export function parseGenesis(input: string | Uint8Array): GenesisConfig {
  return validateGenesis(parseStrictJson(input, 'genesis'));
}

export function validateVote(value: unknown): SignedVote {
  const vote = exactObject(value, ['body', 'signature'], 'vote');
  checkHex(vote.signature, 128, 'vote.signature');
  const body = exactObject(
    vote.body,
    ['schema_version', 'chain_id', 'height', 'block_hash', 'validator_id', 'key_id', 'config_version'],
    'vote.body',
  );
  if (body.schema_version !== 1) {
    throw new BlockSchemaError('INVALID_SCHEMA_VERSION', 'vote.body.schema_version');
  }
  checkId(body.chain_id, 'vote.body.chain_id');
  checkInteger(body.height, 1, 0xffffffff, 'vote.body.height');
  checkHex(body.block_hash, 64, 'vote.body.block_hash');
  checkId(body.validator_id, 'vote.body.validator_id');
  checkId(body.key_id, 'vote.body.key_id');
  checkInteger(body.config_version, 0, 0xffffffff, 'vote.body.config_version');

  if (Buffer.byteLength(canonicalize(vote), 'utf8') > messageLimits.vote.canonical) {
    throw new StrictJsonError('CANONICAL_SIZE_LIMIT');
  }
  return value as SignedVote;
}

export function parseVote(input: string | Uint8Array): SignedVote {
  return validateVote(parseStrictJson(input, 'vote'));
}

export function validateRotation(value: unknown): SignedRotation {
  const rotation = exactObject(value, ['body', 'rotation_id', 'new_key_proof', 'approvals'], 'rotation');
  checkHex(rotation.rotation_id, 64, 'rotation.rotation_id');
  checkHex(rotation.new_key_proof, 128, 'rotation.new_key_proof');

  const body = exactObject(
    rotation.body,
    [
      'schema_version',
      'chain_id',
      'transaction_type',
      'validator_id',
      'old_key_id',
      'new_key_id',
      'new_public_key',
      'expected_config_version',
    ],
    'rotation.body',
  );
  if (body.schema_version !== 1) {
    throw new BlockSchemaError('INVALID_SCHEMA_VERSION', 'rotation.body.schema_version');
  }
  checkId(body.chain_id, 'rotation.body.chain_id');
  if (body.transaction_type !== 'VALIDATOR_KEY_ROTATION') {
    throw new BlockSchemaError('INVALID_FIELD', 'rotation.body.transaction_type');
  }
  checkId(body.validator_id, 'rotation.body.validator_id');
  checkId(body.old_key_id, 'rotation.body.old_key_id');
  checkId(body.new_key_id, 'rotation.body.new_key_id');
  checkHex(body.new_public_key, 64, 'rotation.body.new_public_key');
  checkInteger(body.expected_config_version, 0, 0xffffffff, 'rotation.body.expected_config_version');

  if (!Array.isArray(rotation.approvals) || rotation.approvals.length !== 3) {
    throw new BlockSchemaError('INVALID_FIELD', 'rotation.approvals');
  }
  for (let i = 0; i < rotation.approvals.length; i++) {
    const path = `rotation.approvals[${i}]`;
    const approval = exactObject(rotation.approvals[i], ['validator_id', 'key_id', 'signature'], path);
    checkId(approval.validator_id, `${path}.validator_id`);
    checkId(approval.key_id, `${path}.key_id`);
    checkHex(approval.signature, 128, `${path}.signature`);
  }

  if (Buffer.byteLength(canonicalize(rotation), 'utf8') > messageLimits.rotation.canonical) {
    throw new StrictJsonError('CANONICAL_SIZE_LIMIT');
  }
  return value as SignedRotation;
}

export function parseRotation(input: string | Uint8Array): SignedRotation {
  return validateRotation(parseStrictJson(input, 'rotation'));
}

export function validateBlock(value: unknown): SignedBlock {
  const block = exactObject(value, ['body', 'block_hash', 'proposer_signature'], 'block');
  checkHex(block.block_hash, 64, 'block.block_hash');
  checkHex(block.proposer_signature, 128, 'block.proposer_signature');

  const body = exactObject(
    block.body,
    [
      'schema_version',
      'chain_id',
      'height',
      'previous_block_hash',
      'config_version',
      'proposer_id',
      'proposer_key_id',
      'transactions',
    ],
    'block.body',
  );
  if (body.schema_version !== 1) {
    throw new BlockSchemaError('INVALID_SCHEMA_VERSION', 'block.body.schema_version');
  }
  checkId(body.chain_id, 'block.body.chain_id');
  checkInteger(body.height, 1, 0xffffffff, 'block.body.height');
  checkHex(body.previous_block_hash, 64, 'block.body.previous_block_hash');
  checkInteger(body.config_version, 0, 0xffffffff, 'block.body.config_version');
  checkId(body.proposer_id, 'block.body.proposer_id');
  checkId(body.proposer_key_id, 'block.body.proposer_key_id');

  if (!Array.isArray(body.transactions)
      || body.transactions.length < BLOCK_MIN_TRANSACTIONS
      || body.transactions.length > BLOCK_MAX_TRANSACTIONS) {
    throw new BlockSchemaError('INVALID_TRANSACTION_LIMIT', 'block.body.transactions');
  }

  let rotationCount = 0;
  for (let i = 0; i < body.transactions.length; i++) {
    const path = `block.body.transactions[${i}]`;
    const rawTx = body.transactions[i];
    if (rawTx === null || typeof rawTx !== 'object') {
      throw new BlockSchemaError('INVALID_FIELDS', path);
    }
    const kind = (rawTx as Record<string, unknown>).kind;
    if (kind === 'EVENT') {
      const tx = exactObject(rawTx, ['kind', 'event'], path);
      validateEvent(tx.event);
    } else if (kind === 'ROTATION') {
      const tx = exactObject(rawTx, ['kind', 'rotation'], path);
      rotationCount++;
      if (rotationCount > BLOCK_MAX_ROTATIONS) {
        throw new BlockSchemaError('TOO_MANY_ROTATIONS', path);
      }
      validateRotation(tx.rotation);
    } else {
      throw new BlockSchemaError('INVALID_FIELD', `${path}.kind`);
    }
  }

  if (Buffer.byteLength(canonicalize(block), 'utf8') > messageLimits.block.canonical) {
    throw new StrictJsonError('CANONICAL_SIZE_LIMIT');
  }
  return value as SignedBlock;
}

export function parseBlock(input: string | Uint8Array): SignedBlock {
  return validateBlock(parseStrictJson(input, 'block'));
}

export function validateCertificate(value: unknown): FinalityCertificate {
  const certificate = exactObject(value, ['votes'], 'certificate');
  if (!Array.isArray(certificate.votes)
      || certificate.votes.length < CERTIFICATE_MIN_VOTES
      || certificate.votes.length > CERTIFICATE_MAX_VOTES) {
    throw new BlockSchemaError('INVALID_VOTE_COUNT', 'certificate.votes');
  }
  const validatorIds: string[] = [];
  for (let i = 0; i < certificate.votes.length; i++) {
    const vote = validateVote(certificate.votes[i]);
    validatorIds.push(vote.body.validator_id);
  }
  checkStrictlySortedAscii(validatorIds, 'certificate.votes');

  if (Buffer.byteLength(canonicalize(certificate), 'utf8') > messageLimits.certificate.canonical) {
    throw new StrictJsonError('CANONICAL_SIZE_LIMIT');
  }
  return value as FinalityCertificate;
}

export function parseCertificate(input: string | Uint8Array): FinalityCertificate {
  return validateCertificate(parseStrictJson(input, 'certificate'));
}

export function validateFinalizedBlock(value: unknown): FinalizedBlock {
  const finalized = exactObject(value, ['block', 'certificate'], 'finalized');
  validateBlock(finalized.block);
  validateCertificate(finalized.certificate);
  if (Buffer.byteLength(canonicalize(finalized), 'utf8') > messageLimits.finalizedBlock.canonical) {
    throw new StrictJsonError('CANONICAL_SIZE_LIMIT');
  }
  return value as FinalizedBlock;
}

export function parseFinalizedBlock(input: string | Uint8Array): FinalizedBlock {
  return validateFinalizedBlock(parseStrictJson(input, 'finalizedBlock'));
}

export function genesisIdBytes(genesis: GenesisConfig): Buffer {
  return domainBytes(domains.genesisId, genesis);
}

export function voteSigningBytes(body: VoteBody): Buffer {
  return domainBytes(domains.voteSign, body);
}

export function rotationIdBytes(body: RotationBody): Buffer {
  return domainBytes(domains.rotationId, body);
}

export function rotationProofBytes(request: Pick<SignedRotation, 'body' | 'rotation_id'>): Buffer {
  return domainBytes(domains.rotationProof, { body: request.body, rotation_id: request.rotation_id });
}

export function rotationApprovalBytes(input: {
  request: Pick<SignedRotation, 'body' | 'rotation_id'>;
  validator_id: string;
  key_id: string;
}): Buffer {
  return domainBytes(domains.rotationApproval, {
    request: { body: input.request.body, rotation_id: input.request.rotation_id },
    validator_id: input.validator_id,
    key_id: input.key_id,
  });
}

export function blockIdBytes(body: BlockBody): Buffer {
  return domainBytes(domains.blockId, body);
}

export function proposalSigningBytes(block: Pick<SignedBlock, 'body' | 'block_hash'>): Buffer {
  return domainBytes(domains.proposalSign, { body: block.body, block_hash: block.block_hash });
}