import type { Role } from '../domain/model.ts';
import type { Credential, TransportRole } from '../transport/http-server.ts';
import type { EventConfiguration } from './event-service.ts';

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const organizationRoles = new Set<string>(['PRODUCER', 'CARRIER', 'WAREHOUSE', 'INSPECTOR']);
const transportRoles = new Set<string>(['ingest', 'reader', 'peer']);

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('INVALID_NODE_CONFIG');
  return value as Record<string, unknown>;
}

function list(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('INVALID_NODE_CONFIG');
  return value;
}

function identity(value: unknown): string {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new Error('INVALID_NODE_CONFIG_ID');
  return value;
}

export function parseLocalConfiguration(value: unknown) {
  const input = object(value);
  const chainId = identity(input.chain_id);
  const validatorId = identity(input.validator_id);
  const roles = new Map<string, Role>();
  const devices = new Set<string>();
  const keys = new Map<string, ReadonlyMap<string, string>>();
  const publicKeys = new Set<string>();
  const keyIds = new Set<string>();
  for (const entry of list(input.authors)) {
    const author = object(entry);
    const id = identity(author.author_id);
    const keyId = identity(author.key_id);
    const role = author.role;
    const key = author.public_key;
    if (keys.has(id) || keyIds.has(keyId) || typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key)
        || publicKeys.has(key)) throw new Error('INVALID_NODE_CONFIG_KEY');
    if (role === 'DEVICE') devices.add(id);
    else if (typeof role === 'string' && organizationRoles.has(role)) roles.set(id, role as Role);
    else throw new Error('INVALID_NODE_CONFIG_ROLE');
    keys.set(id, new Map([[keyId, key]]));
    publicKeys.add(key);
    keyIds.add(keyId);
  }
  if (!roles.has(validatorId)) throw new Error('INVALID_NODE_CONFIG_VALIDATOR');

  const measurementProfiles = new Map<string, { min_value: number; max_value: number }>();
  for (const entry of list(input.measurement_profiles)) {
    const profile = object(entry);
    const id = identity(profile.measurement_profile_id);
    const { min_value, max_value } = profile;
    if (measurementProfiles.has(id) || typeof min_value !== 'number' || typeof max_value !== 'number'
        || !Number.isInteger(min_value) || !Number.isInteger(max_value)
        || min_value < -0x80000000 || max_value > 0x7fffffff || min_value > max_value) {
      throw new Error('INVALID_NODE_CONFIG_PROFILE');
    }
    measurementProfiles.set(id, { min_value, max_value });
  }

  const seenTokens = new Set<string>();
  const credentials: Credential[] = list(input.tokens).map((entry) => {
    const { role, token } = object(entry);
    if (typeof role !== 'string' || !transportRoles.has(role) || typeof token !== 'string'
        || !/^[!-~]{1,512}$/.test(token) || seenTokens.has(token)) throw new Error('INVALID_NODE_CONFIG_TOKEN');
    seenTokens.add(token);
    return { role: role as TransportRole, token };
  });
  const configuration: EventConfiguration = { roles, devices, keys, measurementProfiles };
  return { chainId, validatorId, configuration, credentials };
}
