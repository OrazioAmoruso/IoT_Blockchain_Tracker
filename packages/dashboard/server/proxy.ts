import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import Fastify from 'fastify';
import type { FastifyReply } from 'fastify';
import type { ProxyConfig, Upstream } from './config.ts';

/**
 * Proxy di sola lettura della dashboard (P05 §1.3, P03).
 *
 * - Serve gli asset statici della build Vite.
 * - Inoltra solo GET verso un elenco fisso di percorsi dei nodi e del gateway.
 *   L'URL a monte è ricostruito da base configurata + percorso fisso +
 *   parametri validati: il browser non sceglie destinazioni né percorsi.
 * - Aggiunge il token `reader` lato server; nessun header del browser
 *   (Authorization compreso) viene inoltrato.
 * - Non ha autorità sugli eventi: non scrive, non firma, non interpreta.
 */

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const hexPattern = /^[0-9a-f]{64}$/;
const limitPattern = /^[1-9][0-9]{0,2}$/;
const cursorPattern = /^[A-Za-z0-9._-]{1,128}$/;
const statusValues = new Set(['RECEIVED', 'WAITING_PREDECESSOR', 'WAITING_DEPENDENCY', 'REJECTED', 'FINALIZED']);
const typeValues = new Set(['SHIPMENT_CREATED', 'SHIPMENT_COLLECTED', 'SENSOR_READING', 'SHIPMENT_RECEIVED']);

type QueryRule = (value: string) => boolean;

const eventListQuery: Record<string, QueryRule> = {
  status: (v) => statusValues.has(v),
  event_type: (v) => typeValues.has(v),
  shipment_id: (v) => idPattern.test(v),
  device_id: (v) => idPattern.test(v),
  session_id: (v) => idPattern.test(v),
  limit: (v) => limitPattern.test(v) && Number(v) <= 200,
  after: (v) => cursorPattern.test(v),
};
const eventQuery: Record<string, QueryRule> = { include: (v) => v === 'event' };
const shipmentQuery: Record<string, QueryRule> = {
  view: (v) => v === 'local', limit: (v) => limitPattern.test(v) && Number(v) <= 200, after: (v) => cursorPattern.test(v),
};
const blocksQuery: Record<string, QueryRule> = {
  from_height: (v) => /^[1-9][0-9]{0,9}$/.test(v), limit: (v) => limitPattern.test(v) && Number(v) <= 50,
};

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

export const upstreamTimeoutMs = 3_000;
const maxUpstreamBytes = 1024 * 1024;

export type ProxyOptions = {
  readonly config: ProxyConfig;
  /** Cartella della build Vite (index.html e assets/). Se assente, solo API. */
  readonly staticDir?: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
};

const messages: Record<string, string> = {
  UPSTREAM_UNAVAILABLE: 'Servizio a monte non raggiungibile',
  UPSTREAM_TIMEOUT: 'Servizio a monte senza risposta entro il tempo limite',
  UPSTREAM_CREDENTIALS_REJECTED: 'Credenziale del proxy rifiutata: controllare la configurazione',
  UPSTREAM_RESPONSE_TOO_LARGE: 'Risposta a monte troppo grande',
  UPSTREAM_INVALID_RESPONSE: 'Risposta a monte non JSON',
  GATEWAY_NOT_CONFIGURED: 'Gateway non configurato nel proxy',
  NOT_FOUND: 'Risorsa non trovata',
};

function failure(reply: FastifyReply, status: number, code: string) {
  return reply.code(status).header('cache-control', 'no-store')
    .send({ error: { code, message: messages[code] ?? 'Richiesta non ammessa dal proxy di lettura' } });
}

/** Restituisce la query a monte validata, oppure `null` se un parametro non è ammesso. */
function cleanQuery(raw: unknown, rules: Record<string, QueryRule>): URLSearchParams | null {
  const query = new URLSearchParams();
  if (raw === null || typeof raw !== 'object') return query;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const rule = rules[key];
    if (rule === undefined || typeof value !== 'string' || !rule(value)) return null;
    query.set(key, value);
  }
  return query;
}

export function buildProxy(options: ProxyOptions) {
  const { config } = options;
  const fetchUpstream = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? upstreamTimeoutMs;
  const server = Fastify({ logger: false, exposeHeadRoutes: false, bodyLimit: 1024, routerOptions: { maxParamLength: 128 } });

  server.addHook('onSend', async (_request, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    reply.header('content-security-policy',
      "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  });

  async function forward(reply: FastifyReply, target: Upstream, path: string, query: URLSearchParams) {
    const search = query.toString();
    const url = target.baseUrl + path + (search ? `?${search}` : '');
    let response: Response;
    try {
      response = await fetchUpstream(url, {
        method: 'GET',
        headers: { authorization: `Bearer ${target.readerToken}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error: unknown) {
      const timeout = error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
      return failure(reply, timeout ? 504 : 502, timeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE');
    }
    if (response.status === 401 || response.status === 403) {
      // Credenziale del proxy rifiutata: problema di configurazione, non del browser.
      return failure(reply, 502, 'UPSTREAM_CREDENTIALS_REJECTED');
    }
    const body = Buffer.from(await response.arrayBuffer());
    if (body.byteLength > maxUpstreamBytes) return failure(reply, 502, 'UPSTREAM_RESPONSE_TOO_LARGE');
    const type = response.headers.get('content-type') ?? '';
    if (body.byteLength > 0 && !/^application\/json\b/i.test(type)) return failure(reply, 502, 'UPSTREAM_INVALID_RESPONSE');
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter !== null && /^[0-9]{1,6}$/.test(retryAfter)) reply.header('retry-after', retryAfter);
    return reply.code(response.status).header('cache-control', 'no-store')
      .header('content-type', 'application/json; charset=utf-8').send(body);
  }

  function nodeOf(nodeId: string): Upstream | undefined {
    return idPattern.test(nodeId) ? config.nodes.get(nodeId) : undefined;
  }

  // Elenco dei nodi e del gateway configurati: solo identificativi, nessun indirizzo o token.
  server.get('/api/config', async (_request, reply) => reply.header('cache-control', 'no-store').send({
    nodes: [...config.nodes.keys()],
    gateway: config.gateway !== null,
  }));

  server.get<{ Params: { node: string } }>('/api/nodes/:node/v1/node/status', async (request, reply) => {
    const target = nodeOf(request.params.node);
    if (target === undefined) return failure(reply, 404, 'UNKNOWN_NODE');
    const query = cleanQuery(request.query, {});
    if (query === null) return failure(reply, 400, 'QUERY_NOT_ALLOWED');
    return forward(reply, target, '/v1/node/status', query);
  });

  server.get<{ Params: { node: string } }>('/api/nodes/:node/v1/events', async (request, reply) => {
    const target = nodeOf(request.params.node);
    if (target === undefined) return failure(reply, 404, 'UNKNOWN_NODE');
    const query = cleanQuery(request.query, eventListQuery);
    if (query === null) return failure(reply, 400, 'QUERY_NOT_ALLOWED');
    return forward(reply, target, '/v1/events', query);
  });

  server.get<{ Params: { node: string; id: string } }>('/api/nodes/:node/v1/events/:id', async (request, reply) => {
    const target = nodeOf(request.params.node);
    if (target === undefined) return failure(reply, 404, 'UNKNOWN_NODE');
    if (!hexPattern.test(request.params.id)) return failure(reply, 400, 'INVALID_EVENT_ID');
    const query = cleanQuery(request.query, eventQuery);
    if (query === null) return failure(reply, 400, 'QUERY_NOT_ALLOWED');
    return forward(reply, target, `/v1/events/${request.params.id}`, query);
  });

  server.get<{ Params: { node: string; id: string } }>('/api/nodes/:node/v1/shipments/:id', async (request, reply) => {
    const target = nodeOf(request.params.node);
    if (target === undefined) return failure(reply, 404, 'UNKNOWN_NODE');
    if (!idPattern.test(request.params.id)) return failure(reply, 400, 'INVALID_SHIPMENT_ID');
    const query = cleanQuery(request.query, shipmentQuery);
    if (query === null) return failure(reply, 400, 'QUERY_NOT_ALLOWED');
    return forward(reply, target, `/v1/shipments/${request.params.id}`, query);
  });

  server.get<{ Params: { node: string } }>('/api/nodes/:node/v1/blocks', async (request, reply) => {
    const target = nodeOf(request.params.node);
    if (target === undefined) return failure(reply, 404, 'UNKNOWN_NODE');
    const query = cleanQuery(request.query, blocksQuery);
    if (query === null) return failure(reply, 400, 'QUERY_NOT_ALLOWED');
    return forward(reply, target, '/v1/blocks', query);
  });

  server.get<{ Params: { node: string; height: string } }>('/api/nodes/:node/v1/blocks/:height', async (request, reply) => {
    const target = nodeOf(request.params.node);
    if (target === undefined) return failure(reply, 404, 'UNKNOWN_NODE');
    if (!/^[1-9][0-9]{0,9}$/.test(request.params.height) || Number(request.params.height) > 0xffffffff) {
      return failure(reply, 400, 'INVALID_HEIGHT');
    }
    const query = cleanQuery(request.query, {});
    if (query === null) return failure(reply, 400, 'QUERY_NOT_ALLOWED');
    return forward(reply, target, `/v1/blocks/${request.params.height}`, query);
  });

  server.get('/api/gateway/v1/gateway/status', async (request, reply) => {
    if (config.gateway === null) return failure(reply, 404, 'GATEWAY_NOT_CONFIGURED');
    const query = cleanQuery(request.query, {});
    if (query === null) return failure(reply, 400, 'QUERY_NOT_ALLOWED');
    return forward(reply, config.gateway, '/v1/gateway/status', query);
  });

  // Qualsiasi altro metodo o percorso sotto /api: nessuna scrittura passa dal proxy.
  server.all('/api/*', async (request, reply) =>
    failure(reply, request.method === 'GET' ? 404 : 405, request.method === 'GET' ? 'PATH_NOT_ALLOWED' : 'METHOD_NOT_ALLOWED'));

  const staticDir = options.staticDir;
  if (staticDir !== undefined) {
    const root = resolve(staticDir);
    const sendFile = async (reply: FastifyReply, relative: string, cache: string) => {
      const path = normalize(join(root, relative));
      if (!path.startsWith(root + sep)) return failure(reply, 404, 'NOT_FOUND');
      try {
        if (!(await stat(path)).isFile()) return failure(reply, 404, 'NOT_FOUND');
        const type = contentTypes[extname(path)] ?? 'application/octet-stream';
        return reply.header('content-type', type).header('cache-control', cache).send(await readFile(path));
      } catch {
        return failure(reply, 404, 'NOT_FOUND');
      }
    };
    server.get('/', async (_request, reply) => sendFile(reply, 'index.html', 'no-cache'));
    // Solo index.html e assets/ con nome fisso: il resto di dist non è servito.
    server.get<{ Params: { '*': string } }>('/assets/*', async (request, reply) => {
      const name = request.params['*'];
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(name)) return failure(reply, 404, 'NOT_FOUND');
      return sendFile(reply, join('assets', name), 'public, max-age=31536000, immutable');
    });
  }

  server.setNotFoundHandler(async (request, reply) =>
    failure(reply, request.method === 'GET' ? 404 : 405, request.method === 'GET' ? 'NOT_FOUND' : 'METHOD_NOT_ALLOWED'));
  return server;
}
