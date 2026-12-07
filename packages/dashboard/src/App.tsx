import { useCallback, useState } from 'react';
import { api } from './api';
import { EventsPanel, GatewayPanel, NodesPanel, ShipmentPanel } from './panels';
import { useNow, usePolling } from './usePolling';

export function App() {
  const now = useNow();
  const config = usePolling((signal) => api.config(signal), 10_000, 'config');
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [shipments, setShipments] = useState<string[]>([]);
  const [selectedShipment, setSelectedShipment] = useState<string | null>(null);
  const onShipments = useCallback((ids: string[]) => {
    setShipments(ids);
    setSelectedShipment((current) => (current !== null && ids.includes(current) ? current : ids[0] ?? null));
  }, []);

  const nodes = config.data?.nodes ?? [];
  const node = selectedNode ?? nodes[0] ?? null;

  return (
    <div className="page">
      <header className="top">
        <div>
          <h1>IoT-Blockchain Tracker</h1>
          <p className="muted">Dashboard di sola lettura · aggiornamento ogni 2 s</p>
        </div>
        {shipments.length > 1 && (
          <label className="picker">
            Spedizione
            <select value={selectedShipment ?? ''} onChange={(e) => setSelectedShipment(e.target.value)}>
              {shipments.map((id) => <option key={id} value={id}>{id}</option>)}
            </select>
          </label>
        )}
      </header>

      <div className="banner" role="note">
        Il consenso tra i quattro validatori non è ancora attivo: nessun evento risulta finalizzato. Gli stati mostrati
        sono le viste locali di ciascun nodo e possono differire tra loro.
      </div>

      {config.data === null && (
        <p className="error">{config.error ? `Proxy di lettura non raggiungibile (${config.error}).` : 'Caricamento configurazione…'}</p>
      )}

      {node !== null && (
        <>
          <NodesPanel nodes={nodes} now={now} />
          <div className="two-columns">
            <ShipmentPanel node={node} shipmentId={selectedShipment} now={now} />
            {config.data?.gateway ? <GatewayPanel now={now} /> : <section><h2>Gateway</h2><p className="muted">Non configurato nel proxy.</p></section>}
          </div>
          <EventsPanel nodes={nodes} node={node} onNode={setSelectedNode} now={now} onShipments={onShipments} />
        </>
      )}
    </div>
  );
}
