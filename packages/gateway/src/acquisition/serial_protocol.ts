import { messageLimits } from '@iotbt/shared/strict_json';

/**
 * Protocollo seriale ESP32 ↔ gateway (firmware/esp32_tracker, P06).
 *
 * Porta 115200 8N1, righe ASCII/UTF-8 terminate da LF.
 * Dispositivo → gateway:
 *   - `{...}`  evento P04 completo in JSON canonico (l'unica riga da consegnare);
 *   - `#...`   riga di controllo: #READY, #OK, #ERR, #BACKPRESSURE, #STATUS…;
 *   - altro    rumore, per esempio le righe della boot ROM al reset: da ignorare.
 * Gateway → dispositivo: `START`, `STOP`, `ACK <event_id>`.
 *
 * Il LF di trasporto non fa parte dei byte firmati (P06); un eventuale CR
 * finale viene tolto prima di classificare la riga.
 */

export const serialDefaults = { baudRate: 115_200 } as const;

const eventIdPattern = /^[0-9a-f]{64}$/;

export type ClassifiedLine =
  | { readonly kind: 'event'; readonly line: string }
  | { readonly kind: 'control'; readonly name: string; readonly args: readonly string[]; readonly line: string }
  | { readonly kind: 'noise'; readonly reason: 'EMPTY' | 'TOO_LONG' | 'NOT_PROTOCOL' };

export function classifyLine(raw: string): ClassifiedLine {
  const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
  if (line.length === 0) return { kind: 'noise', reason: 'EMPTY' };
  // P04: un evento ricevuto non supera 4096 byte. Oltre, non è un evento valido.
  if (Buffer.byteLength(line, 'utf8') > messageLimits.event.received) return { kind: 'noise', reason: 'TOO_LONG' };
  if (line.startsWith('{')) return { kind: 'event', line };
  if (line.startsWith('#')) {
    const [name = '', ...args] = line.slice(1).split(' ').filter((part) => part.length > 0);
    return { kind: 'control', name: name.toUpperCase(), args, line };
  }
  return { kind: 'noise', reason: 'NOT_PROTOCOL' };
}

export function ackCommand(eventId: string): string {
  if (!eventIdPattern.test(eventId)) throw new TypeError('INVALID_EVENT_ID');
  return `ACK ${eventId}\n`;
}

export const startCommand = 'START\n';
export const stopCommand = 'STOP\n';
