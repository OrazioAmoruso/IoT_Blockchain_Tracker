import { parseRetryAfter } from './retry_policy.ts';

/**
 * Client HTTP verso un validatore secondo P05 (§3.2, §3.3, §6).
 * Traduce le risposte in esiti che il gateway sa gestire, senza interpretare
 * il testo dei messaggi: decidono codice HTTP ed `error.code`.
 */

export type NodeEndpoint = {
  readonly nodeId: string;
  readonly baseUrl: string;
  /** Token `ingest` del gateway per quel nodo. Mai registrato nei log o nello stato. */
  readonly ingestToken: string;
};

export type PostOutcome =
  | { readonly kind: 'accepted'; readonly httpStatus: number; readonly nodeStatus: string; readonly duplicate: boolean }
  | { readonly kind: 'rejected'; readonly httpStatus: number; readonly evidence: Evidence }
  | { readonly kind: 'transient'; readonly httpStatus: number | null; readonly error: string; readonly retryAfterMs?: number }
  | { readonly kind: 'config_error'; readonly httpStatus: number; readonly error: string };

export type FinalizationRef = { readonly height: number; readonly block_hash: string; readonly position: number };

export type StatusOutcome =
  | { readonly kind: 'status'; readonly nodeStatus: string; readonly finalization: FinalizationRef | null }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'transient'; readonly httpStatus: number | null; readonly error: string; readonly retryAfterMs?: number }
  | { readonly kind: 'config_error'; readonly httpStatus: number; readonly error: string };

export type Evidence = {
  readonly http_status: number;
  readonly code: string | null;
  readonly reason: string | null;
  readonly node_status: string | null;
};

export type HttpTimeouts = { readonly postMs: number; readonly getMs: number };

/** P05 §6.2: POST evento 5 s totali, GET 3 s. */
export const defaultTimeouts: HttpTimeouts = { postMs: 5_000, getMs: 3_000 };

const permanentStatuses = new Set([400, 409, 413, 415, 422]);
const eventIdPattern = /^[0-9a-f]{64}$/;

async function readJson(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await response.json();
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function errorFields(body: Record<string, unknown> | null): { code: string | null; reason: string | null } {
  const error = body?.['error'];
  if (error === null || typeof error !== 'object') return { code: null, reason: null };
  const { code, details } = error as { code?: unknown; details?: unknown };
  const reason = details !== null && typeof details === 'object' ? (details as { reason?: unknown }).reason : undefined;
  return {
    code: typeof code === 'string' ? code.slice(0, 64) : null,
    reason: typeof reason === 'string' ? reason.slice(0, 64) : null,
  };
}

function finalizationOf(body: Record<string, unknown>): FinalizationRef | null {
  const value = body['finalization'];
  if (value === null || typeof value !== 'object') return null;
  const { height, block_hash, position } = value as Record<string, unknown>;
  if (typeof height !== 'number' || !Number.isSafeInteger(height) || height < 1
      || typeof block_hash !== 'string' || !eventIdPattern.test(block_hash)
      || typeof position !== 'number' || !Number.isSafeInteger(position) || position < 0) return null;
  return { height, block_hash, position };
}

function networkError(error: unknown): string {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'TIMEOUT';
  return 'NETWORK_ERROR';
}

export class NodeClient {
  readonly endpoint: NodeEndpoint;
  readonly #fetch: typeof fetch;
  readonly #timeouts: HttpTimeouts;
  readonly #clock: () => number;

  constructor(endpoint: NodeEndpoint, options: { fetch?: typeof fetch; timeouts?: HttpTimeouts; clock?: () => number } = {}) {
    this.endpoint = endpoint;
    this.#fetch = options.fetch ?? fetch;
    this.#timeouts = options.timeouts ?? defaultTimeouts;
    this.#clock = options.clock ?? Date.now;
  }

  #url(path: string): string {
    return this.endpoint.baseUrl.replace(/\/+$/, '') + path;
  }

  #headers(): Record<string, string> {
    return { authorization: `Bearer ${this.endpoint.ingestToken}` };
  }

  /** POST /v1/events con il JSON originale dell'evento, senza modificarlo. */
  async postEvent(line: string): Promise<PostOutcome> {
    let response: Response;
    try {
      response = await this.#fetch(this.#url('/v1/events'), {
        method: 'POST',
        headers: { ...this.#headers(), 'content-type': 'application/json' },
        body: line,
        signal: AbortSignal.timeout(this.#timeouts.postMs),
      });
    } catch (error: unknown) {
      return { kind: 'transient', httpStatus: null, error: networkError(error) };
    }
    const body = await readJson(response);
    const status = response.status;

    if (status === 200 || status === 202) {
      const nodeStatus = typeof body?.['status'] === 'string' ? body['status'] : null;
      if (nodeStatus === null) return { kind: 'transient', httpStatus: status, error: 'UNEXPECTED_RESPONSE' };
      if (nodeStatus === 'REJECTED') {
        // Duplicato di un evento che quel nodo ha già rifiutato in modo definitivo.
        const rejection = body?.['rejection'] as { reason?: unknown } | null | undefined;
        return {
          kind: 'rejected',
          httpStatus: status,
          evidence: {
            http_status: status, code: 'EVENT_REJECTED', node_status: nodeStatus,
            reason: typeof rejection?.reason === 'string' ? rejection.reason.slice(0, 64) : null,
          },
        };
      }
      return { kind: 'accepted', httpStatus: status, nodeStatus, duplicate: body?.['duplicate'] === true };
    }
    const { code, reason } = errorFields(body);
    if (status === 401 || status === 403) return { kind: 'config_error', httpStatus: status, error: code ?? `HTTP_${status}` };
    if (permanentStatuses.has(status)) {
      return { kind: 'rejected', httpStatus: status, evidence: { http_status: status, code, reason, node_status: null } };
    }
    // 404, 429, 500, 503 e altri: nessun rifiuto definitivo, si ritenta.
    const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'), this.#clock());
    return {
      kind: 'transient', httpStatus: status, error: code ?? `HTTP_${status}`,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    };
  }

  /** GET /v1/events/{id}: stato locale del nodo e riferimento di finalizzazione. */
  async getEventStatus(eventId: string): Promise<StatusOutcome> {
    let response: Response;
    try {
      response = await this.#fetch(this.#url(`/v1/events/${eventId}`), {
        headers: this.#headers(),
        signal: AbortSignal.timeout(this.#timeouts.getMs),
      });
    } catch (error: unknown) {
      return { kind: 'transient', httpStatus: null, error: networkError(error) };
    }
    const body = await readJson(response);
    if (response.status === 200 && body !== null && typeof body['status'] === 'string') {
      return { kind: 'status', nodeStatus: body['status'], finalization: finalizationOf(body) };
    }
    if (response.status === 404) return { kind: 'unknown' };
    const { code } = errorFields(body);
    if (response.status === 401 || response.status === 403) {
      return { kind: 'config_error', httpStatus: response.status, error: code ?? `HTTP_${response.status}` };
    }
    const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'), this.#clock());
    return {
      kind: 'transient', httpStatus: response.status, error: code ?? `HTTP_${response.status}`,
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
    };
  }
}
