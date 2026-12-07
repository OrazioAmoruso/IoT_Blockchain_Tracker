import { useEffect, useRef, useState } from 'react';

export type Polled<T> = {
  /** Ultimo dato ricevuto con successo: resta visibile anche se le richieste successive falliscono. */
  data: T | null;
  /** Istante locale dell'ultimo successo, per mostrare l'età del dato. */
  updatedAt: number | null;
  error: string | null;
};

/**
 * Polling senza sovrapposizioni (P05 §6.3, ogni 2 s): la richiesta successiva
 * parte solo dopo la fine della precedente. `key` riavvia il polling da zero.
 */
export function usePolling<T>(load: (signal: AbortSignal) => Promise<T>, intervalMs: number, key: string): Polled<T> {
  const [state, setState] = useState<Polled<T>>({ data: null, updatedAt: null, error: null });
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    setState({ data: null, updatedAt: null, error: null });

    const tick = async () => {
      controller = new AbortController();
      try {
        const data = await loadRef.current(controller.signal);
        if (active) setState({ data, updatedAt: Date.now(), error: null });
      } catch (error: unknown) {
        if (active) {
          const message = error instanceof Error ? error.message : 'Errore sconosciuto';
          setState((previous) => ({ ...previous, error: message }));
        }
      }
      if (active) timer = setTimeout(() => void tick(), intervalMs);
    };
    void tick();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
      controller?.abort();
    };
  }, [intervalMs, key]);

  return state;
}

/** Orologio locale per aggiornare età e attese tra un polling e l'altro. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
