/**
 * Backoff di consegna P05 §6.2: 1 s iniziale, raddoppio, tetto base 60 s,
 * jitter ±20% (attesa effettiva fino a 72 s). Un `Retry-After` valido che
 * richiede un'attesa maggiore viene rispettato. Nessun numero massimo di
 * tentativi: un evento non viene mai abbandonato in silenzio.
 */
export const retryDefaults = {
  initialMs: 1_000,
  capMs: 60_000,
  jitter: 0.2,
} as const;

export function backoffDelay(failures: number, random: () => number, retryAfterMs?: number): number {
  const exponent = Math.max(0, failures - 1);
  const base = Math.min(retryDefaults.capMs, retryDefaults.initialMs * 2 ** Math.min(exponent, 16));
  const jittered = Math.round(base * (1 - retryDefaults.jitter + 2 * retryDefaults.jitter * random()));
  return retryAfterMs !== undefined && retryAfterMs > jittered ? retryAfterMs : jittered;
}

/** `Retry-After` in secondi interi oppure come data HTTP; altrimenti `undefined`. */
export function parseRetryAfter(header: string | null, now: number): number | undefined {
  if (header === null) return undefined;
  const value = header.trim();
  if (/^[0-9]{1,6}$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, date - now);
}
