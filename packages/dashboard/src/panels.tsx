import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from './api';
import type { EventView, GatewayStatus, NodeStatus, ShipmentLocal, SignedEventBody } from './api';
import { assessEcho, formatAge, pendingAge, shortId, statusLabels, waitingAlertMs, waitingText } from './logic';
import type { Polled } from './usePolling';
import { usePolling } from './usePolling';

const pollMs = 2_000;

const eventTypeLabels: Record<string, string> = {
  SHIPMENT_CREATED: 'Creazione',
  SHIPMENT_COLLECTED: 'Presa in carico',
  SENSOR_READING: 'Lettura',
  SHIPMENT_RECEIVED: 'Ricezione',
};

function Freshness({ polled, now }: { polled: Polled<unknown>; now: number }) {
  if (polled.updatedAt === null) {
    return <span className="muted">{polled.error ? `Non raggiungibile (${polled.error})` : 'In attesa del primo dato…'}</span>;
  }
  const age = formatAge(now - polled.updatedAt);
  return polled.error
    ? <span className="stale">Dato di {age} fa: ultima richiesta fallita ({polled.error})</span>
    : <span className="muted">Aggiornato {age} fa</span>;
}

/* ---------------------------------------------------------------- Nodi */

function NodeCard({ id, now }: { id: string; now: number }) {
  const polled = usePolling((signal) => api.nodeStatus(id, signal), pollMs, `node-${id}`);
  const status: NodeStatus | null = polled.data;
  const reachable = polled.updatedAt !== null && polled.error === null;
  const counts = status?.event_counts ?? {};
  return (
    <article className="card">
      <header className="card-head">
        <h3>{id}</h3>
        <span className={`dot ${reachable ? 'ok' : 'down'}`} aria-label={reachable ? 'raggiungibile' : 'non raggiungibile'} />
      </header>
      <p className="small"><Freshness polled={polled} now={now} /></p>
      {status && (
        <dl className="facts">
          <dt>Validatore</dt><dd>{status.validator_id}</dd>
          <dt>Modalità</dt>
          <dd>{status.mode === 'LOCAL_VALIDATION' ? 'Validazione locale' : (status.mode ?? 'Consenso')}</dd>
          <dt>Altezza finalizzata</dt>
          <dd>{status.finalized_height ?? <span className="muted">— (nessun blocco)</span>}</dd>
          <dt>Voto</dt>
          <dd>{status.voting ? `${status.voting.state === 'ACTIVE' ? 'Attivo' : 'Sospeso'}${status.voting.reason ? ` (${status.voting.reason})` : ''}` : '—'}</dd>
          <dt>Eventi</dt>
          <dd className="counts">
            <span>{counts.RECEIVED ?? 0} ricevuti</span>
            <span>{(counts.WAITING_PREDECESSOR ?? 0) + (counts.WAITING_DEPENDENCY ?? 0)} in attesa</span>
            <span>{counts.FINALIZED ?? 0} finalizzati</span>
            <span>{counts.REJECTED ?? 0} rifiutati</span>
          </dd>
        </dl>
      )}
    </article>
  );
}

export function NodesPanel({ nodes, now }: { nodes: string[]; now: number }) {
  return (
    <section aria-labelledby="nodes-title">
      <h2 id="nodes-title">Validatori</h2>
      <div className="grid">{nodes.map((id) => <NodeCard key={id} id={id} now={now} />)}</div>
    </section>
  );
}

/* ---------------------------------------------------------------- Gateway */

export function GatewayPanel({ now }: { now: number }) {
  const polled = usePolling((signal) => api.gatewayStatus(signal), pollMs, 'gateway');
  const status: GatewayStatus | null = polled.data;
  return (
    <section aria-labelledby="gateway-title">
      <h2 id="gateway-title">Gateway</h2>
      <article className="card">
        <p className="small"><Freshness polled={polled} now={now} /></p>
        {status && (
          <>
            <div className="metrics">
              <div><strong>{status.retained_events}</strong><span>conservati</span></div>
              <div><strong>{status.quarantined_events}</strong><span>in quarantena</span></div>
              <div><strong>{status.released_events ?? 0}</strong><span>liberati con prova</span></div>
              <div>
                <strong>{status.oldest_retained_age_ms === null ? '—' : formatAge(status.oldest_retained_age_ms)}</strong>
                <span>più vecchio conservato</span>
              </div>
            </div>
            <div className="table-scroll">
            <table>
              <thead>
                <tr><th>Nodo</th><th>Da consegnare</th><th>Rifiutati</th><th>Collegamento</th><th>Ultima conferma</th></tr>
              </thead>
              <tbody>
                {status.nodes.map((node) => (
                  <tr key={node.node_id}>
                    <td>{node.node_id}</td>
                    <td>{node.pending_delivery}</td>
                    <td>{node.rejected_events ?? 0}</td>
                    <td>
                      {node.paused ? <span className="chip bad">In pausa: {node.last_error}</span>
                        : node.reachable ? <span className="chip good">Raggiungibile</span>
                        : <span className="chip warn">Non raggiungibile ({node.consecutive_failures} errori)</span>}
                    </td>
                    <td>{node.last_durable_ack_at ? formatAge(now - Date.parse(node.last_durable_ack_at)) + ' fa' : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <p className="note">Consegnato a tutti i nodi non significa finalizzato: il gateway libera un evento solo con una prova di finalizzazione verificata.</p>
          </>
        )}
      </article>
    </section>
  );
}

/* ---------------------------------------------------------------- Spedizione */

export function ShipmentPanel({ node, shipmentId, now }: { node: string; shipmentId: string | null; now: number }) {
  const polled = usePolling<ShipmentLocal | null>(async (signal) => {
    if (shipmentId === null) return null;
    try {
      return await api.shipmentLocal(node, shipmentId, signal);
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }, pollMs, `shipment-${node}-${shipmentId ?? ''}`);
  const shipment = polled.data;
  return (
    <section aria-labelledby="shipment-title">
      <h2 id="shipment-title">Spedizione {shipmentId ?? ''}</h2>
      <article className="card">
        <p className="badge-local">Vista locale del nodo {node}: non è uno stato finalizzato</p>
        <p className="small"><Freshness polled={polled} now={now} /></p>
        {shipmentId === null && <p className="muted">Nessuna spedizione osservata finora.</p>}
        {shipmentId !== null && polled.updatedAt !== null && shipment === null && (
          <p className="muted">Il nodo {node} non ha ancora applicato la creazione di questa spedizione: le letture restano in attesa.</p>
        )}
        {shipment && (
          <dl className="facts">
            <dt>Stato logistico (locale)</dt><dd><strong>{shipment.local_logistic_state}</strong></dd>
            <dt>Ultima lettura applicata</dt><dd>{shipment.last_locally_applied_sequence ?? '—'}</dd>
            {shipment.device_id && <><dt>Dispositivo / sessione</dt><dd>{shipment.device_id} / {shipment.session_id}</dd></>}
            {shipment.container_id && <><dt>Contenitore</dt><dd>{shipment.container_id}</dd></>}
          </dl>
        )}
      </article>
    </section>
  );
}

/* ---------------------------------------------------------------- Eventi */

type Row = EventView & { body: SignedEventBody | null };

function useEventBodies(node: string, events: EventView[] | null): Map<string, SignedEventBody | null> {
  // Gli eventi firmati non cambiano: ogni corpo si scarica una volta e resta in cache.
  const cache = useRef(new Map<string, SignedEventBody | null>());
  const [, setVersion] = useState(0);
  useEffect(() => {
    cache.current = new Map();
    setVersion((v) => v + 1);
  }, [node]);
  useEffect(() => {
    if (events === null) return;
    const missing = events.map((e) => e.event_id).filter((id) => !cache.current.has(id)).slice(0, 25);
    if (missing.length === 0) return;
    const controller = new AbortController();
    void (async () => {
      for (let i = 0; i < missing.length; i += 5) {
        const batch = missing.slice(i, i + 5);
        const bodies = await Promise.all(batch.map((id) => api.eventBody(node, id, controller.signal).catch(() => undefined)));
        if (controller.signal.aborted) return;
        batch.forEach((id, index) => {
          const body = bodies[index];
          if (body !== undefined) cache.current.set(id, body);
        });
        setVersion((v) => v + 1);
      }
    })();
    return () => controller.abort();
  }, [node, events]);
  return cache.current;
}

function sequenceOf(row: Row): number | null {
  const value = row.body?.payload['sequence_number'];
  return typeof value === 'number' ? value : null;
}

export function EventsPanel(props: {
  nodes: string[];
  node: string;
  onNode: (id: string) => void;
  now: number;
  onShipments: (ids: string[]) => void;
}) {
  const { nodes, node, onNode, now, onShipments } = props;
  const polled = usePolling((signal) => api.events(node, signal), pollMs, `events-${node}`);
  const bodies = useEventBodies(node, polled.data);

  const rows: Row[] = useMemo(() => {
    const list = (polled.data ?? []).map((event) => ({ ...event, body: bodies.get(event.event_id) ?? null }));
    return list.sort((a, b) => {
      const sa = sequenceOf(a);
      const sb = sequenceOf(b);
      if (sa !== null && sb !== null && sa !== sb) return sb - sa;
      return Date.parse(b.received_at ?? '') - Date.parse(a.received_at ?? '');
    });
  }, [polled.data, bodies, bodies.size]);

  const shipmentKey = [...new Set((polled.data ?? []).map((e) => e.shipment_id))].sort().join(',');
  useEffect(() => {
    onShipments(shipmentKey === '' ? [] : shipmentKey.split(','));
  }, [shipmentKey, onShipments]);

  const delayed = rows.filter((row) => (pendingAge(row.status, row.received_at, now) ?? 0) > waitingAlertMs).length;

  return (
    <section aria-labelledby="events-title">
      <div className="section-head">
        <h2 id="events-title">Eventi visti dal nodo</h2>
        <div className="tabs" role="tablist" aria-label="Nodo da consultare">
          {nodes.map((id) => (
            <button key={id} role="tab" aria-selected={id === node} className={id === node ? 'active' : ''} onClick={() => onNode(id)}>
              {id}
            </button>
          ))}
        </div>
      </div>
      <article className="card">
        <p className="small">
          <Freshness polled={polled} now={now} />
          {delayed > 0 && <span className="chip warn spaced">{delayed} non finalizzati da oltre {waitingAlertMs / 1000} s</span>}
        </p>
        {polled.data !== null && rows.length === 0 && <p className="muted">Nessun evento ricevuto da {node}.</p>}
        {rows.length > 0 && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>N.</th><th>Tipo</th><th>Lettura (µs)</th><th>Interpretazione</th><th>Stato sul nodo</th><th>Attesa</th><th>Evento</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const value = row.body?.payload['value'];
                  const assessment = row.body?.payload['measurement_profile_id'] === 'hc_echo_us' && typeof value === 'number'
                    ? assessEcho(value) : null;
                  const age = pendingAge(row.status, row.received_at, now);
                  return (
                    <tr key={row.event_id}>
                      <td>{sequenceOf(row) ?? '—'}</td>
                      <td>{eventTypeLabels[row.event_type] ?? row.event_type}</td>
                      <td className="num">{typeof value === 'number' ? value : row.body === null && row.event_type === 'SENSOR_READING' ? '…' : '—'}</td>
                      <td>
                        {assessment && (
                          <span className={`chip ${assessment.kind === 'possible_opening' ? 'bad' : assessment.kind === 'timeout' ? 'warn' : 'neutral'}`}>
                            {assessment.label}{'indicativeCm' in assessment ? ` · ~${assessment.indicativeCm} cm` : ''}
                          </span>
                        )}
                      </td>
                      <td>
                        <span className={`chip status-${row.status.toLowerCase()}`}>{statusLabels[row.status] ?? row.status}</span>
                        {row.sequence_conflict && <span className="chip bad spaced">conflitto di progressivo</span>}
                        {waitingText(row.waiting) && <div className="small muted">{waitingText(row.waiting)}</div>}
                        {row.rejection && <div className="small">{row.rejection.reason}</div>}
                      </td>
                      <td className={age !== null && age > waitingAlertMs ? 'late' : ''}>{age === null ? '—' : formatAge(age)}</td>
                      <td><code title={row.event_id}>{shortId(row.event_id)}</code></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="note">
          Lettura: durata grezza dell'eco HC-SR04. 0 = timeout, cioè misura non disponibile, non prova di apertura.
          "Possibile apertura" usa una soglia provvisoria ricavata dalle prove H1, da ricalibrare sull'ESP32.
        </p>
      </article>
    </section>
  );
}
