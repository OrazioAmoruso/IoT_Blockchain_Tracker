import type { NodeTarget } from './actors.ts';

/** Esito dell'invio a un nodo, nei termini di P05 §3.2. */
export type SendResult = {
  readonly nodeId: string;
  readonly outcome: 'RECEIVED' | 'DUPLICATE' | 'REJECTED' | 'UNAVAILABLE';
  readonly httpStatus: number | null;
  /** Stato locale riportato dal nodo (RECEIVED, WAITING_DEPENDENCY…) oppure codice/motivo d'errore. */
  readonly detail: string;
};

type SendOptions = {
  readonly fetch?: typeof fetch;
  readonly attempts?: number;
  readonly timeoutMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
};

const permanent = new Set([400, 401, 403, 409, 413, 415, 422]);

async function postOnce(node: NodeTarget, line: string, options: Required<SendOptions>): Promise<SendResult & { retry: boolean }> {
  let response: Response;
  try {
    response = await options.fetch(`${node.baseUrl}/v1/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${node.ingestToken}`, 'content-type': 'application/json' },
      body: line,
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch {
    return { nodeId: node.nodeId, outcome: 'UNAVAILABLE', httpStatus: null, detail: 'NETWORK_ERROR', retry: true };
  }
  const body = (await response.json().catch(() => null)) as
    | { status?: unknown; duplicate?: unknown; waiting?: { reason?: unknown } | null; error?: { code?: unknown; details?: { reason?: unknown } } }
    | null;
  if (response.status === 200 || response.status === 202) {
    const status = typeof body?.status === 'string' ? body.status : 'UNKNOWN';
    const waiting = typeof body?.waiting?.reason === 'string' ? ` (${body.waiting.reason})` : '';
    return {
      nodeId: node.nodeId,
      outcome: status === 'REJECTED' ? 'REJECTED' : body?.duplicate === true ? 'DUPLICATE' : 'RECEIVED',
      httpStatus: response.status,
      detail: status + waiting,
      retry: false,
    };
  }
  const code = typeof body?.error?.code === 'string' ? body.error.code : `HTTP_${response.status}`;
  const reason = typeof body?.error?.details?.reason === 'string' ? ` (${body.error.details.reason})` : '';
  return {
    nodeId: node.nodeId,
    outcome: permanent.has(response.status) ? 'REJECTED' : 'UNAVAILABLE',
    httpStatus: response.status,
    detail: code + reason,
    retry: !permanent.has(response.status),
  };
}

/**
 * Invia lo stesso evento a tutti i nodi, con tentativi indipendenti per nodo
 * sugli errori temporanei. Il rifiuto di un nodo non ferma gli altri.
 */
export async function sendToAllNodes(nodes: readonly NodeTarget[], line: string, options: SendOptions = {}): Promise<SendResult[]> {
  const resolved: Required<SendOptions> = {
    fetch: options.fetch ?? fetch,
    attempts: options.attempts ?? 3,
    timeoutMs: options.timeoutMs ?? 5_000,
    sleep: options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms))),
  };
  return Promise.all(nodes.map(async (node) => {
    let result = await postOnce(node, line, resolved);
    for (let attempt = 1; result.retry && attempt < resolved.attempts; attempt++) {
      await resolved.sleep(1_000 * 2 ** (attempt - 1));
      result = await postOnce(node, line, resolved);
    }
    const { retry: _retry, ...final } = result;
    return final;
  }));
}

/** Vista locale della spedizione su un nodo (P05 §3.5, `?view=local`). */
export async function readShipment(node: NodeTarget, shipmentId: string, fetcher: typeof fetch = fetch) {
  try {
    const response = await fetcher(`${node.baseUrl}/v1/shipments/${encodeURIComponent(shipmentId)}?view=local`, {
      headers: { authorization: `Bearer ${node.readerToken}` },
      signal: AbortSignal.timeout(3_000),
    });
    if (response.status === 404) return { nodeId: node.nodeId, state: 'NON_CREATA', lastSequence: null } as const;
    if (!response.ok) return { nodeId: node.nodeId, state: `HTTP_${response.status}`, lastSequence: null } as const;
    const body = (await response.json()) as { local_logistic_state?: unknown; last_locally_applied_sequence?: unknown };
    return {
      nodeId: node.nodeId,
      state: typeof body.local_logistic_state === 'string' ? body.local_logistic_state : 'SCONOSCIUTO',
      lastSequence: typeof body.last_locally_applied_sequence === 'number' ? body.last_locally_applied_sequence : null,
    } as const;
  } catch {
    return { nodeId: node.nodeId, state: 'NON_RAGGIUNGIBILE', lastSequence: null } as const;
  }
}
