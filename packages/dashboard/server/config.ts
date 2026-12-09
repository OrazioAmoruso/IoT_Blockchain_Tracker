/**
 * Configurazione del proxy di sola lettura (P05 §1.3), letta da un file JSON
 * fuori dal repository perché contiene i token `reader`. Gli errori riportano
 * solo codici fissi, mai i valori.
 */
export type Upstream = { readonly baseUrl: string; readonly readerToken: string };

export type ProxyConfig = {
  readonly listen: { readonly host: string; readonly port: number };
  readonly nodes: ReadonlyMap<string, Upstream>;
  readonly gateway: Upstream | null;
};

export class ProxyConfigError extends Error {
  constructor(code: string) {
    super(code);
    this.name = 'ProxyConfigError';
  }
}

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const tokenPattern = /^[!-~]{16,512}$/;
const loopbackHosts = new Set(['127.0.0.1', '::1', 'localhost']);

function object(value: unknown, fields: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new ProxyConfigError('INVALID_PROXY_CONFIG');
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (!fields.every((f) => keys.includes(f)) || !keys.every((k) => fields.includes(k) || optional.includes(k))) {
    throw new ProxyConfigError('INVALID_PROXY_CONFIG_FIELDS');
  }
  return record;
}

function upstream(value: unknown): Upstream {
  const entry = object(value, ['base_url', 'reader_token'], ['node_id']);
  const baseUrl = entry['base_url'];
  const readerToken = entry['reader_token'];
  if (typeof baseUrl !== 'string') throw new ProxyConfigError('INVALID_PROXY_CONFIG_URL');
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new ProxyConfigError('INVALID_PROXY_CONFIG_URL');
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.search !== '' || url.hash !== '') {
    throw new ProxyConfigError('INVALID_PROXY_CONFIG_URL');
  }
  if (typeof readerToken !== 'string' || !tokenPattern.test(readerToken)) throw new ProxyConfigError('INVALID_PROXY_CONFIG_TOKEN');
  return { baseUrl: baseUrl.replace(/\/+$/, ''), readerToken };
}

export function parseProxyConfig(input: unknown): ProxyConfig {
  const root = object(input, ['listen', 'nodes'], ['gateway']);
  const listen = object(root['listen'], ['host', 'port']);
  const host = listen['host'];
  const port = listen['port'];
  // La demo resta locale (P05 §1.3): niente esposizione su interfacce di rete.
  if (typeof host !== 'string' || !loopbackHosts.has(host)) throw new ProxyConfigError('INVALID_PROXY_CONFIG_HOST');
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ProxyConfigError('INVALID_PROXY_CONFIG_PORT');
  }
  if (!Array.isArray(root['nodes']) || root['nodes'].length === 0 || root['nodes'].length > 16) {
    throw new ProxyConfigError('INVALID_PROXY_CONFIG_NODES');
  }
  const nodes = new Map<string, Upstream>();
  for (const value of root['nodes']) {
    const id = (value as { node_id?: unknown } | null)?.node_id;
    if (typeof id !== 'string' || !idPattern.test(id) || nodes.has(id)) throw new ProxyConfigError('INVALID_PROXY_CONFIG_NODES');
    nodes.set(id, upstream(value));
  }
  return {
    listen: { host, port },
    nodes,
    gateway: root['gateway'] === undefined ? null : upstream(root['gateway']),
  };
}
