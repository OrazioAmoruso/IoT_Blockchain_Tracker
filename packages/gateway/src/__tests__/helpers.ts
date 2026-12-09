import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MemoryJournal, SimulatedDevice, SimulatorAdapter, sha256Hex } from '@iotbt/simulator';
import type { DeviceSource } from '@iotbt/shared/device_source';
import { GatewayBuffer } from '../buffer/sqlite_buffer.ts';
import { NodeClient } from '../delivery/node_client.ts';
import type { FinalizationVerifier } from '../finalization/verifier.ts';
import { unavailableVerifier } from '../finalization/verifier.ts';
import { Gateway } from '../gateway.ts';

export const testSeed = sha256Hex(Buffer.from('IOTBT/GATEWAY-TEST/PUBLIC-TEST-SEED/DEV-001', 'utf8'));
export const ingestToken = 'test-ingest-token-0123456789';
export const readerToken = 'test-reader-token-0123456789';

export type Request = { method: string; url: string; authorization: string | undefined; body: string };
export type Reply = { status: number; body?: unknown; headers?: Record<string, string>; delayMs?: number };

/** Validatore finto su loopback: risponde secondo lo script del test e registra le richieste. */
export async function mockNode(handler: (request: Request) => Reply) {
  const requests: Request[] = [];
  const server = createServer((incoming: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      const request: Request = {
        method: incoming.method ?? '', url: incoming.url ?? '',
        authorization: incoming.headers.authorization, body: Buffer.concat(chunks).toString('utf8'),
      };
      requests.push(request);
      const reply = handler(request);
      const send = () => {
        if (response.destroyed) return;
        response.writeHead(reply.status, { 'content-type': 'application/json', ...reply.headers });
        response.end(reply.body === undefined ? '' : JSON.stringify(reply.body));
      };
      if (reply.delayMs) setTimeout(send, reply.delayMs); else send();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

export const received = (request: Request): Reply => ({
  status: 202,
  body: { event_id: JSON.parse(request.body || '{}').event_id ?? null, status: 'RECEIVED', duplicate: false },
});

export function device(journal = new MemoryJournal()): SimulatedDevice {
  let now = 1_765_000_000_000;
  return new SimulatedDevice({
    chainId: 'iotbt-demo', shipmentId: 'SPED-001', deviceId: 'DEV-001', keyId: 'DEV-001-K1',
    sessionId: 'SESSION-001', seedHex: testSeed, clock: () => (now += 15_000),
  }, journal);
}

export type Harness = {
  gateway: Gateway;
  buffer: GatewayBuffer;
  clock: { now: number };
  source: DeviceSource;
};

export function harness(options: {
  nodes: Record<string, string>;
  values?: number[];
  source?: DeviceSource;
  verifier?: FinalizationVerifier;
  dbPath?: string;
  timeouts?: { postMs: number; getMs: number };
}): Harness {
  const clock = { now: 1_000_000 };
  const buffer = new GatewayBuffer(options.dbPath ?? ':memory:', Object.keys(options.nodes));
  const source = options.source ?? new SimulatorAdapter(device(), { values: options.values ?? [900] });
  const nodes = Object.entries(options.nodes).map(([nodeId, baseUrl]) => new NodeClient(
    { nodeId, baseUrl, ingestToken },
    { clock: () => clock.now, ...(options.timeouts ? { timeouts: options.timeouts } : {}) },
  ));
  const gateway = new Gateway({
    buffer, nodes, source, verifier: options.verifier ?? unavailableVerifier,
    clock: () => clock.now, random: () => 0.5,
  });
  return { gateway, buffer, clock, source };
}
