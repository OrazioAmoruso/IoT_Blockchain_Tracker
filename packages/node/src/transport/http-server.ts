import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import Fastify from 'fastify';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { messageLimits } from '@iotbt/shared/strict_json';
import { ApiError, eventView } from '../app/event-service.ts';
import type { EventService } from '../app/event-service.ts';

export type TransportRole = 'ingest' | 'reader' | 'peer';
export interface Credential { readonly role: TransportRole; readonly token: string }

interface Options {
  readonly service: EventService;
  readonly credentials: readonly Credential[];
  readonly validatorId: string;
  readonly isOpen: () => boolean;
}

const allRoles = ['ingest', 'reader', 'peer'] as const;
const eventId = /^[a-f0-9]{64}$/;
const identity = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
const eventTypes = new Set(['SHIPMENT_CREATED', 'SHIPMENT_COLLECTED', 'SENSOR_READING', 'SHIPMENT_RECEIVED']);
const statuses = new Set(['RECEIVED', 'WAITING_PREDECESSOR', 'WAITING_DEPENDENCY', 'REJECTED', 'FINALIZED']);
const digest = (token: string) => createHash('sha256').update(token).digest();
const utc = () => new Date().toISOString();
type EventView = ReturnType<typeof eventView>;
type Query = Record<string, unknown>;

function queryFields(query: Query, allowed: readonly string[]): void {
  if (Object.keys(query).some((key) => !allowed.includes(key) || typeof query[key] !== 'string')) {
    throw new ApiError(400, 'MALFORMED_REQUEST');
  }
}

function pageLimit(value: unknown): number {
  if (value === undefined) return 50;
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > 200) {
    throw new ApiError(400, 'MALFORMED_REQUEST');
  }
  return Number(value);
}

export function buildHttpServer({ service, credentials, validatorId, isOpen }: Options) {
  const tokens = credentials.map(({ token, role }) => ({
    hash: digest(token), role, window: 0, requests: 0,
  }));
  const server = Fastify({
    bodyLimit: messageLimits.event.received,
    requestTimeout: 10_000,
    exposeHeadRoutes: false,
    genReqId: (request) => {
      const header = request.headers['x-request-id'];
      return typeof header === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(header) ? header : randomUUID();
    },
  });
  server.removeAllContentTypeParsers();
  server.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_request, body, done) => {
    done(null, body);
  });

  function authorize(...allowed: readonly TransportRole[]) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      const match = /^Bearer ([!-~]+)$/i.exec(request.headers.authorization ?? '');
      const hash = match?.[1] ? digest(match[1]) : undefined;
      let credential: (typeof tokens)[number] | undefined;
      if (hash) {
        for (const candidate of tokens) {
          if (timingSafeEqual(hash, candidate.hash)) credential = candidate;
        }
      }
      if (!credential) {
        reply.header('WWW-Authenticate', 'Bearer');
        throw new ApiError(401, 'UNAUTHENTICATED');
      }
      if (!allowed.includes(credential.role)) throw new ApiError(403, 'FORBIDDEN');

      const window = Math.floor(Date.now() / 1000);
      if (credential.window !== window) {
        credential.window = window;
        credential.requests = 0;
      }
      if (++credential.requests > (credential.role === 'reader' ? 20 : 50)) {
        reply.header('Retry-After', '1');
        throw new ApiError(429, 'RATE_LIMITED');
      }
      if (!isOpen()) throw new ApiError(503, 'NODE_NOT_READY');
    };
  }

  server.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Resource not found' } });
  });

  server.setErrorHandler((error: Error & { code?: string; statusCode?: number }, request, reply) => {
    let failure: ApiError;
    if (error instanceof ApiError) failure = error;
    else if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') failure = new ApiError(413, 'PAYLOAD_TOO_LARGE');
    else if (error.statusCode === 415) failure = new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE');
    else if (error.statusCode === 400) failure = new ApiError(400, 'MALFORMED_REQUEST');
    else if (error.code?.startsWith('SQLITE_')) {
      failure = new ApiError(503, request.method === 'POST' ? 'BUFFER_UNAVAILABLE' : 'NODE_NOT_READY');
    } else failure = new ApiError(500, 'INTERNAL_ERROR');
    return reply.code(failure.statusCode).send({
      error: {
        code: failure.code,
        message: failure.code.toLowerCase().replaceAll('_', ' '),
        ...(failure.reason === undefined ? {} : { details: { reason: failure.reason } }),
      },
    });
  });

  server.get('/v1/health', async (_request, reply) => {
    if (!isOpen()) throw new ApiError(503, 'NODE_NOT_READY');
    return reply.send({ status: 'ok' });
  });

  server.post('/v1/events', { onRequest: authorize('ingest') }, async (request, reply) => {
    const mediaType = request.headers['content-type'] ?? '';
    if (!/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?\s*$/i.test(mediaType)
        || (request.headers['content-encoding'] ?? 'identity').toLowerCase() !== 'identity') {
      throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE');
    }
    if (!Buffer.isBuffer(request.body)) throw new ApiError(400, 'MALFORMED_REQUEST');
    const result = service.ingest(request.body);
    return reply.code(result.statusCode).send(result.body);
  });

  server.get<{ Params: { event_id: string }; Querystring: Query }>(
    '/v1/events/:event_id', { onRequest: authorize(...allRoles) }, async ({ params, query }) => {
      if (!eventId.test(params.event_id)) {
        throw new ApiError(params.event_id === 'changes' ? 404 : 400,
          params.event_id === 'changes' ? 'NOT_FOUND' : 'MALFORMED_REQUEST');
      }
      queryFields(query, ['include']);
      if (query.include !== undefined && query.include !== 'event') throw new ApiError(400, 'MALFORMED_REQUEST');
      const state = service.read();
      const record = state.events.get(params.event_id);
      if (!record) throw new ApiError(404, 'NOT_FOUND');
      return {
        ...eventView(state, record),
        ...(query.include === 'event' ? { event: record.event } : {}),
        server_time: utc(),
      };
    },
  );

  const snapshots = new Map<string, { expires: number; filter: string; events: EventView[] }>();
  server.get<{ Querystring: Query }>('/v1/events', { onRequest: authorize('reader') }, async ({ query }) => {
    queryFields(query, ['status', 'event_type', 'shipment_id', 'device_id', 'session_id', 'limit', 'after']);
    const { status, event_type, shipment_id, device_id, session_id, after } = query;
    if ((status !== undefined && !statuses.has(String(status)))
        || (event_type !== undefined && !eventTypes.has(String(event_type)))
        || [shipment_id, device_id, session_id].some((id) => id !== undefined && !identity.test(String(id)))) {
      throw new ApiError(400, 'MALFORMED_REQUEST');
    }
    const limit = pageLimit(query.limit);
    const filter = JSON.stringify([status, event_type, shipment_id, device_id, session_id]);
    const now = Date.now();
    for (const [id, snapshot] of snapshots) {
      if (snapshot.expires <= now) snapshots.delete(id);
    }

    let id: string;
    let offset = 0;
    let events: EventView[];
    if (typeof after === 'string') {
      const match = /^([a-f0-9-]{36})\.([1-9][0-9]*)$/.exec(after);
      if (!match?.[1]) throw new ApiError(400, 'INVALID_CURSOR');
      id = match[1];
      offset = Number(match[2]);
      const snapshot = snapshots.get(id);
      if (!snapshot) throw new ApiError(410, 'CURSOR_EXPIRED');
      if (snapshot.filter !== filter || !Number.isSafeInteger(offset) || offset >= snapshot.events.length) {
        throw new ApiError(400, 'INVALID_CURSOR');
      }
      events = snapshot.events;
    } else {
      const state = service.read();
      events = [];
      for (const record of state.events.values()) {
        const { body } = record.event;
        const association = state.snapshot.shipments.get(body.shipment_id)?.association;
        const device = 'device_id' in body.payload ? body.payload.device_id : association?.device_id;
        const session = 'session_id' in body.payload ? body.payload.session_id : association?.session_id;
        const view = eventView(state, record);
        if ((status === undefined || view.status === status)
            && (event_type === undefined || body.event_type === event_type)
            && (shipment_id === undefined || body.shipment_id === shipment_id)
            && (device_id === undefined || device === device_id)
            && (session_id === undefined || session === session_id)) events.push(view);
      }
      id = randomUUID();
      if (events.length > limit) {
        if (snapshots.size >= 64) {
          const oldest = snapshots.keys().next().value;
          if (oldest !== undefined) snapshots.delete(oldest);
        }
        snapshots.set(id, { expires: now + 60_000, filter, events });
      }
    }
    const end = offset + limit;
    return {
      events: events.slice(offset, end), next_cursor: end < events.length ? id + '.' + end : null,
      has_more: end < events.length, snapshot_cursor: id, server_time: utc(),
    };
  });

  server.get<{ Params: { shipment_id: string }; Querystring: Query }>(
    '/v1/shipments/:shipment_id', { onRequest: authorize('reader') }, async ({ params, query }) => {
      if (!identity.test(params.shipment_id)) throw new ApiError(400, 'MALFORMED_REQUEST');
      queryFields(query, ['view', 'limit', 'after']);
      pageLimit(query.limit);
      if (query.view !== undefined && query.view !== 'local') throw new ApiError(400, 'MALFORMED_REQUEST');
      if (query.view !== 'local') throw new ApiError(404, 'NOT_FOUND');
      if (query.after !== undefined) throw new ApiError(400, 'INVALID_CURSOR');
      const shipment = service.read().snapshot.shipments.get(params.shipment_id);
      if (!shipment) throw new ApiError(404, 'NOT_FOUND');
      return {
        shipment_id: params.shipment_id,
        ...shipment.association,
        view: 'local',
        local_logistic_state: shipment.status,
        last_locally_applied_sequence: shipment.lastSequence,
        finalization: null,
        server_time: utc(),
      };
    },
  );

  server.get('/v1/node/status', { onRequest: authorize(...allRoles) }, async () => {
    const state = service.read();
    const counts = { RECEIVED: 0, WAITING_PREDECESSOR: 0, WAITING_DEPENDENCY: 0, REJECTED: 0, FINALIZED: 0 };
    for (const record of state.events.values()) counts[eventView(state, record).status]++;
    return {
      chain_id: state.snapshot.chainId, validator_id: validatorId, mode: 'LOCAL_VALIDATION',
      genesis_hash: null, is_proposer: null, finalized_height: null, last_block_hash: null,
      config_version: null, active_key_id: null, voting: { state: 'SUSPENDED', reason: 'ADMIN_HOLD' },
      event_counts: counts, peers: [], server_time: utc(),
    };
  });
  return server;
}
