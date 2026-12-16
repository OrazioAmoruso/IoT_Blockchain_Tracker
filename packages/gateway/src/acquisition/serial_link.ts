import { ReadlineParser, SerialPort } from 'serialport';
import type { SerialLink } from './serial_adapter.ts';
import { serialDefaults } from './serial_protocol.ts';

/** Porta seriale minima usata dal collegamento: `SerialPort` reale o `SerialPortMock` nei test. */
export interface LineCapablePort {
  pipe<T extends NodeJS.WritableStream>(destination: T): T;
  write(data: string, encoding: BufferEncoding, callback: (error: Error | null | undefined) => void): boolean;
  drain(callback: (error: Error | null) => void): void;
  close(callback: (error?: Error | null) => void): void;
  on(event: 'close' | 'error', listener: (error: Error) => void): unknown;
  readonly isOpen: boolean;
}

/** Adatta una porta `serialport` già aperta all'interfaccia a righe `SerialLink`. */
export function linkFromPort(port: LineCapablePort): SerialLink {
  const parser = port.pipe(new ReadlineParser({ delimiter: '\n', encoding: 'utf8' }));
  return {
    onLine(listener) {
      parser.on('data', (line: string) => listener(line));
    },
    onClose(listener) {
      port.on('close', () => listener('CLOSED'));
      port.on('error', (error: Error) => listener(error.message || 'SERIAL_ERROR'));
    },
    write(text) {
      return new Promise((resolve, reject) => {
        port.write(text, 'ascii', (error) => {
          if (error) return reject(error);
          port.drain((drainError) => (drainError ? reject(drainError) : resolve()));
        });
      });
    },
    close() {
      return new Promise((resolve) => {
        if (!port.isOpen) return resolve();
        port.close(() => resolve());
      });
    },
  };
}

/** Apre la porta (es. `COM3` su Windows) a 115200 8N1 e restituisce il collegamento. */
export async function openSerialLink(path: string, baudRate: number = serialDefaults.baudRate): Promise<SerialLink> {
  const port = new SerialPort({ path, baudRate, dataBits: 8, parity: 'none', stopBits: 1, autoOpen: false });
  await new Promise<void>((resolve, reject) => port.open((error) => (error ? reject(error) : resolve())));
  return linkFromPort(port);
}
