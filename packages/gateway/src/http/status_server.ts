import { createHash, timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';
import type { GatewayBuffer } from '../buffer/sqlite_buffer.ts';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** P05 §4.2: tre fallimenti consecutivi rendono il nodo non raggiungibile. */
const unreachableAfter = 3;

/**
 * Diagnostica del gateway (P05 §4.3): GET /v1/gateway/status con token
 * `reader`, GET /v1/health senza token. Nessuna rotta di scrittura, nessuna
 * credenziale o chiave nelle risposte.
 */
export function buildStatusServer(options: { buffer: GatewayBuffer; readerToken: string; clock?: () => number }) {
  const clock = options.clock ?? Date.now;
  const expected = digest(options.readerToken);
  const server = Fastify({ logger: false, exposeHeadRoutes: false, bodyLimit: 1024 });

  server.get('/v1/health', async () => ({ status: 'ok' }));

  server.get('/v1/gateway/status', async (request, reply) => {
    const header = request.headers.authorization ?? '';
    const match = /^Bearer ([!-~]{1,512})$/.exec(header);
    if (match === null || !timingSafeEqual(digest(match[1]!), expected)) {
      return reply.code(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Missing or invalid token' } });
    }
    const now = clock();
    const status = options.buffer.status(now);
    return {
      server_time: new Date(now).toISOString(),
      retained_events: status.retained_events,
      quarantined_events: status.quarantined_events,
      released_events: status.released_events,
      oldest_retained_age_ms: status.oldest_retained_age_ms,
      ingest_diagnostics: status.ingest_diagnostics,
      nodes: status.nodes.map((node) => ({
        node_id: node.node_id,
        pending_delivery: node.pending_delivery,
        rejected_events: node.rejected,
        last_durable_ack_at: node.last_durable_ack_at === null ? null : new Date(node.last_durable_ack_at).toISOString(),
        consecutive_failures: node.consecutive_failures,
        reachable: node.consecutive_failures < unreachableAfter,
        paused: node.paused_reason !== null,
        last_error: node.last_error,
      })),
    };
  });

  server.setNotFoundHandler(async (_request, reply) =>
    reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found' } }));
  return server;
}
