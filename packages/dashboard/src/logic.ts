/**
 * Logica di presentazione pura, senza React né rete: testabile con node:test.
 * Nessuna di queste funzioni decide validità o finalità degli eventi.
 */

/** P05 §6.3: segnalare attese oltre 30 s (configurabile). */
export const waitingAlertMs = 30_000;

/**
 * Strategy di lettura per il profilo `hc_echo_us` (P06): durata grezza dell'eco
 * in µs, 0 = timeout. La soglia è provvisoria, ricavata dalle misure H1
 * (chiuso 876–985 µs, aperto ≥ 3121 µs) e va ricalibrata sull'ESP32. Una
 * "possibile apertura" è una segnalazione, non una prova (P02/P06).
 */
export const provisionalOpeningThresholdUs = 2_000;

export type ReadingAssessment =
  | { readonly kind: 'timeout'; readonly label: string }
  | { readonly kind: 'possible_opening'; readonly label: string; readonly indicativeCm: number }
  | { readonly kind: 'normal'; readonly label: string; readonly indicativeCm: number };

export function assessEcho(valueUs: number, thresholdUs = provisionalOpeningThresholdUs): ReadingAssessment {
  if (valueUs === 0) return { kind: 'timeout', label: 'Timeout: misura non disponibile' };
  const indicativeCm = Math.round(valueUs / 58);
  return valueUs > thresholdUs
    ? { kind: 'possible_opening', label: 'Possibile apertura', indicativeCm }
    : { kind: 'normal', label: 'Nella norma', indicativeCm };
}

export type EventStatus = 'RECEIVED' | 'WAITING_PREDECESSOR' | 'WAITING_DEPENDENCY' | 'REJECTED' | 'FINALIZED';

export const statusLabels: Record<EventStatus, string> = {
  RECEIVED: 'Ricevuto',
  WAITING_PREDECESSOR: 'In attesa del predecessore',
  WAITING_DEPENDENCY: 'In attesa di dipendenza',
  REJECTED: 'Rifiutato',
  FINALIZED: 'Finalizzato',
};

const reasonLabels: Record<string, string> = {
  MISSING_SEQUENCE: 'manca una lettura precedente',
  SHIPMENT_NOT_FINALIZED: 'creazione della spedizione non ancora confermata',
  COLLECTION_NOT_FINALIZED: 'presa in carico non ancora confermata',
  READINGS_NOT_FINALIZED: 'letture mancanti fino al progressivo finale',
};

export function waitingText(waiting: { reason: string; first_missing_sequence?: number } | null): string | null {
  if (waiting === null) return null;
  const base = reasonLabels[waiting.reason] ?? waiting.reason;
  return waiting.first_missing_sequence === undefined ? base : `${base} (n. ${waiting.first_missing_sequence})`;
}

export function isPendingStatus(status: string): boolean {
  return status === 'RECEIVED' || status === 'WAITING_PREDECESSOR' || status === 'WAITING_DEPENDENCY';
}

/** Età in ms di un evento ancora non terminale, oppure `null`. */
export function pendingAge(status: string, receivedAt: string | null, now: number): number | null {
  if (!isPendingStatus(status) || receivedAt === null) return null;
  const at = Date.parse(receivedAt);
  return Number.isNaN(at) ? null : Math.max(0, now - at);
}

export function formatAge(ms: number): string {
  // Un dato appena arrivato può risultare "nel futuro" rispetto all'orologio
  // della pagina, che si aggiorna una volta al secondo: si mostra 0 s.
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ${seconds % 60} s`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min`;
}

export function shortId(id: string): string {
  return id.length > 12 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}
