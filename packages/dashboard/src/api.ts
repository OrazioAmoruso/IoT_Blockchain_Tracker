/**
 * Letture della dashboard: solo GET same-origin verso il proxy (/api/...).
 * Nessun token nel browser: il proxy aggiunge le credenziali lato server.
 */
import type { EventStatus } from './logic';

export type DashboardConfig = { nodes: string[]; gateway: boolean };

export type NodeStatus = {
  chain_id: string;
  validator_id: string;
  mode?: string;
  finalized_height: number | null;
  last_block_hash: string | null;
  voting: { state: string; reason: string | null } | null;
  event_counts: Partial<Record<EventStatus, number>>;
  server_time: string;
};

export type EventView = {
  event_id: string;
  shipment_id: string;
  event_type: string;
  status: EventStatus;
  local_applied?: boolean;
  sequence_conflict: boolean;
  waiting: { reason: string; first_missing_sequence?: number } | null;
  rejection: { reason: string; height: number | null } | null;
  finalization: { height: number; block_hash: string; position: number } | null;
  received_at: string | null;
  updated_at?: string | null;
};

export type SignedEventBody = {
  event_type: string;
  author_id: string;
  timestamp_ms: number;
  payload: Record<string, string | number>;
};

export type ShipmentLocal = {
  shipment_id: string;
  view: 'local';
  local_logistic_state: string;
  last_locally_applied_sequence: number | null;
  device_id?: string;
  session_id?: string;
  container_id?: string;
  measurement_profile_id?: string;
};

export type GatewayStatus = {
  server_time: string;
  retained_events: number;
  quarantined_events: number;
  released_events?: number;
  oldest_retained_age_ms: number | null;
  ingest_diagnostics?: number;
  nodes: {
    node_id: string;
    pending_delivery: number;
    rejected_events?: number;
    last_durable_ack_at: string | null;
    consecutive_failures: number;
    reachable: boolean;
    paused?: boolean;
    last_error?: string | null;
  }[];
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`${status} ${code}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { headers: { accept: 'application/json' }, ...(signal ? { signal } : {}) });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
    throw new ApiError(response.status, typeof code === 'string' ? code : `HTTP_${response.status}`);
  }
  return body as T;
}

const node = (id: string) => `/api/nodes/${encodeURIComponent(id)}/v1`;

export const api = {
  config: (signal?: AbortSignal) => getJson<DashboardConfig>('/api/config', signal),
  nodeStatus: (id: string, signal?: AbortSignal) => getJson<NodeStatus>(`${node(id)}/node/status`, signal),
  gatewayStatus: (signal?: AbortSignal) => getJson<GatewayStatus>('/api/gateway/v1/gateway/status', signal),

  /** Tutte le pagine di uno snapshot (P05 §3.4), con un tetto di sicurezza. */
  async events(id: string, signal?: AbortSignal): Promise<EventView[]> {
    const events: EventView[] = [];
    let after: string | null = null;
    for (let page = 0; page < 10; page++) {
      const query = new URLSearchParams({ limit: '200' });
      if (after !== null) query.set('after', after);
      const result: { events: EventView[]; next_cursor: string | null; has_more: boolean } =
        await getJson(`${node(id)}/events?${query.toString()}`, signal);
      events.push(...result.events);
      if (!result.has_more || result.next_cursor === null) break;
      after = result.next_cursor;
    }
    return events;
  },

  eventBody: async (id: string, eventId: string, signal?: AbortSignal) =>
    (await getJson<{ event?: { body: SignedEventBody } }>(`${node(id)}/events/${eventId}?include=event`, signal)).event?.body ?? null,

  shipmentLocal: (id: string, shipmentId: string, signal?: AbortSignal) =>
    getJson<ShipmentLocal>(`${node(id)}/shipments/${encodeURIComponent(shipmentId)}?view=local`, signal),
};
