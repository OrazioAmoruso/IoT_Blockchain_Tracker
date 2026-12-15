import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createEd25519Signer } from '../signer.ts';

/**
 * Identità degli attori organizzativi e indirizzi dei nodi, generati da
 * scripts/init-demo.mjs in `.demo-runtime/actors.private.json` (gitignorato).
 * Contiene semi privati di demo: non va mai versionato né stampato.
 */
export type Role = 'PRODUCER' | 'CARRIER' | 'WAREHOUSE' | 'INSPECTOR';

export type Actor = {
  readonly authorId: string;
  readonly keyId: string;
  readonly role: Role;
  readonly publicKey: string;
  readonly seedHex: string;
};

export type NodeTarget = {
  readonly nodeId: string;
  readonly baseUrl: string;
  readonly ingestToken: string;
  readonly readerToken: string;
};

export type ActorsFile = {
  readonly chainId: string;
  readonly shipmentId: string;
  readonly nodes: readonly NodeTarget[];
  readonly actors: readonly Actor[];
};

export class ActorsFileError extends Error {
  constructor(code: string) {
    super(code);
    this.name = 'ActorsFileError';
  }
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const roles = new Set<string>(['PRODUCER', 'CARRIER', 'WAREHOUSE', 'INSPECTOR']);
export const defaultActorsPath = join('.demo-runtime', 'actors.private.json');

function record(value: unknown, code: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ActorsFileError(code);
  return value as Record<string, unknown>;
}

function id(value: unknown, code: string): string {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new ActorsFileError(code);
  return value;
}

function text(value: unknown, code: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) throw new ActorsFileError(code);
  return value;
}

export function parseActorsFile(input: unknown): ActorsFile {
  const root = record(input, 'ACTORS_FILE_INVALID');
  if (!Array.isArray(root['nodes']) || root['nodes'].length === 0) throw new ActorsFileError('ACTORS_FILE_NODES');
  if (!Array.isArray(root['actors']) || root['actors'].length === 0) throw new ActorsFileError('ACTORS_FILE_ACTORS');

  const nodes = root['nodes'].map((value: unknown): NodeTarget => {
    const node = record(value, 'ACTORS_FILE_NODES');
    const baseUrl = text(node['base_url'], 'ACTORS_FILE_NODE_URL');
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      throw new ActorsFileError('ACTORS_FILE_NODE_URL');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ActorsFileError('ACTORS_FILE_NODE_URL');
    return {
      nodeId: id(node['node_id'], 'ACTORS_FILE_NODE_ID'),
      baseUrl: baseUrl.replace(/\/+$/, ''),
      ingestToken: text(node['ingest_token'], 'ACTORS_FILE_TOKEN'),
      readerToken: text(node['reader_token'], 'ACTORS_FILE_TOKEN'),
    };
  });

  const actors = root['actors'].map((value: unknown): Actor => {
    const actor = record(value, 'ACTORS_FILE_ACTORS');
    const role = actor['role'];
    if (typeof role !== 'string' || !roles.has(role)) throw new ActorsFileError('ACTORS_FILE_ROLE');
    const seedHex = actor['seed_hex'];
    const publicKey = actor['public_key'];
    if (typeof seedHex !== 'string' || !/^[0-9a-f]{64}$/.test(seedHex)
        || typeof publicKey !== 'string' || !/^[0-9a-f]{64}$/.test(publicKey)) {
      throw new ActorsFileError('ACTORS_FILE_KEY');
    }
    // Il seme deve corrispondere alla chiave pubblica registrata nei nodi.
    if (createEd25519Signer(seedHex).publicKeyHex !== publicKey) throw new ActorsFileError('ACTORS_FILE_KEY_MISMATCH');
    return {
      authorId: id(actor['author_id'], 'ACTORS_FILE_ACTOR_ID'),
      keyId: id(actor['key_id'], 'ACTORS_FILE_ACTOR_ID'),
      role: role as Role,
      publicKey,
      seedHex,
    };
  });

  return {
    chainId: id(root['chain_id'], 'ACTORS_FILE_CHAIN'),
    shipmentId: id(root['shipment_id'], 'ACTORS_FILE_SHIPMENT'),
    nodes,
    actors,
  };
}

export function actorFor(file: ActorsFile, role: Role): Actor {
  const actor = file.actors.find((candidate) => candidate.role === role);
  if (actor === undefined) throw new ActorsFileError(`ACTORS_FILE_MISSING_${role}`);
  return actor;
}

/** Cerca `.demo-runtime/actors.private.json` risalendo dalle cartelle indicate. */
export function findActorsFile(startDirectories: readonly string[]): string | undefined {
  for (const start of startDirectories) {
    let directory = resolve(start);
    for (;;) {
      const candidate = join(directory, defaultActorsPath);
      if (existsSync(candidate)) return candidate;
      const parent = dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
  }
  return undefined;
}

export function loadActorsFile(path: string): ActorsFile {
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
  } catch {
    throw new ActorsFileError('ACTORS_FILE_UNREADABLE');
  }
  return parseActorsFile(input);
}
