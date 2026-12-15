import type { NodeEndpoint } from './delivery/node_client.ts';

/**
 * Configurazione del gateway, letta da un file JSON fuori dal repository
 * (contiene token). Gli errori riportano solo codici fissi, mai i valori.
 */
export type GatewayConfig = {
  readonly dbPath: string;
  readonly statusServer: { readonly host: string; readonly port: number };
  readonly readerToken: string;
  readonly nodes: readonly NodeEndpoint[];
  readonly simulator?: SimulatorSettings;
  readonly serial?: SerialSettings;
};

/** ESP32 su USB seriale (firmware/esp32_tracker). */
export type SerialSettings = {
  /** Es. `COM3` su Windows, `/dev/ttyUSB0` su Linux. */
  readonly path: string;
  readonly baudRate: number;
  /** Invia START all'avvio (#READY) per far partire il campionamento. */
  readonly autoStart: boolean;
};

export type SimulatorSettings = {
  readonly journalPath: string;
  readonly chainId: string;
  readonly shipmentId: string;
  readonly deviceId: string;
  readonly keyId: string;
  readonly sessionId: string;
  readonly seedHex: string;
  readonly scenarioSeed: number;
  readonly delayedSequences: readonly number[];
};

export class ConfigError extends Error {
  constructor(code: string) {
    super(code);
    this.name = 'ConfigError';
  }
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const tokenPattern = /^[!-~]{16,512}$/;

function object(value: unknown, fields: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ConfigError('INVALID_GATEWAY_CONFIG');
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (!fields.every((field) => keys.includes(field)) || !keys.every((key) => fields.includes(key) || optional.includes(key))) {
    throw new ConfigError('INVALID_GATEWAY_CONFIG_FIELDS');
  }
  return record;
}

function text(value: unknown, code: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new ConfigError(code);
  return value;
}

function id(value: unknown): string {
  if (typeof value !== 'string' || !idPattern.test(value)) throw new ConfigError('INVALID_GATEWAY_CONFIG_ID');
  return value;
}

function token(value: unknown): string {
  if (typeof value !== 'string' || !tokenPattern.test(value)) throw new ConfigError('INVALID_GATEWAY_CONFIG_TOKEN');
  return value;
}

export function parseGatewayConfig(input: unknown): GatewayConfig {
  const root = object(input, ['db_path', 'status_server', 'reader_token', 'nodes'], ['simulator', 'serial']);
  // Una sola sorgente per processo gateway: simulatore oppure dispositivo seriale.
  if (root['simulator'] !== undefined && root['serial'] !== undefined) throw new ConfigError('INVALID_GATEWAY_CONFIG_SOURCE');
  const server = object(root['status_server'], ['host', 'port']);
  const port = server['port'];
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError('INVALID_GATEWAY_CONFIG_PORT');
  }
  if (!Array.isArray(root['nodes']) || root['nodes'].length === 0) throw new ConfigError('INVALID_GATEWAY_CONFIG_NODES');
  const nodeIds = new Set<string>();
  const tokens = new Set<string>([token(root['reader_token'])]);
  const nodes = root['nodes'].map((entry: unknown): NodeEndpoint => {
    const node = object(entry, ['node_id', 'base_url', 'ingest_token']);
    const nodeId = id(node['node_id']);
    const baseUrl = text(node['base_url'], 'INVALID_GATEWAY_CONFIG_URL');
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      throw new ConfigError('INVALID_GATEWAY_CONFIG_URL');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ConfigError('INVALID_GATEWAY_CONFIG_URL');
    const ingestToken = token(node['ingest_token']);
    if (nodeIds.has(nodeId)) throw new ConfigError('INVALID_GATEWAY_CONFIG_NODES');
    nodeIds.add(nodeId);
    tokens.add(ingestToken);
    return { nodeId, baseUrl, ingestToken };
  });

  const config: GatewayConfig = {
    dbPath: text(root['db_path'], 'INVALID_GATEWAY_CONFIG_DB'),
    statusServer: { host: text(server['host'], 'INVALID_GATEWAY_CONFIG_HOST'), port },
    readerToken: token(root['reader_token']),
    nodes,
  };
  if (root['serial'] !== undefined) {
    const serial = object(root['serial'], ['path'], ['baud_rate', 'auto_start']);
    const portPath = serial['path'];
    if (typeof portPath !== 'string' || !/^[A-Za-z0-9_.\/\\:-]{1,128}$/.test(portPath)) {
      throw new ConfigError('INVALID_GATEWAY_CONFIG_SERIAL');
    }
    const baudRate = serial['baud_rate'] ?? 115_200;
    const autoStart = serial['auto_start'] ?? true;
    if (typeof baudRate !== 'number' || !Number.isInteger(baudRate) || baudRate < 1_200 || baudRate > 2_000_000
        || typeof autoStart !== 'boolean') {
      throw new ConfigError('INVALID_GATEWAY_CONFIG_SERIAL');
    }
    return { ...config, serial: { path: portPath, baudRate, autoStart } };
  }
  if (root['simulator'] === undefined) return config;

  const simulator = object(root['simulator'], [
    'journal_path', 'chain_id', 'shipment_id', 'device_id', 'key_id', 'session_id', 'seed_hex', 'scenario_seed',
  ], ['delayed_sequences']);
  const seedHex = simulator['seed_hex'];
  if (typeof seedHex !== 'string' || !/^[0-9a-f]{64}$/.test(seedHex)) throw new ConfigError('INVALID_GATEWAY_CONFIG_SEED');
  const scenarioSeed = simulator['scenario_seed'];
  if (typeof scenarioSeed !== 'number' || !Number.isSafeInteger(scenarioSeed)) throw new ConfigError('INVALID_GATEWAY_CONFIG_SEED');
  const delayed = simulator['delayed_sequences'] ?? [];
  if (!Array.isArray(delayed) || !delayed.every((n) => Number.isSafeInteger(n) && (n as number) > 0)) {
    throw new ConfigError('INVALID_GATEWAY_CONFIG_SIMULATOR');
  }
  return {
    ...config,
    simulator: {
      journalPath: text(simulator['journal_path'], 'INVALID_GATEWAY_CONFIG_JOURNAL'),
      chainId: id(simulator['chain_id']),
      shipmentId: id(simulator['shipment_id']),
      deviceId: id(simulator['device_id']),
      keyId: id(simulator['key_id']),
      sessionId: id(simulator['session_id']),
      seedHex,
      scenarioSeed,
      delayedSequences: delayed as number[],
    },
  };
}
