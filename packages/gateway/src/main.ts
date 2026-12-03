import { readFileSync } from 'node:fs';
import { FileJournal, SimulatedDevice, SimulatorAdapter, demoScenario, scenarioValues } from '@iotbt/simulator';
import { GatewayBuffer } from './buffer/sqlite_buffer.ts';
import { ConfigError, parseGatewayConfig } from './config.ts';
import { NodeClient } from './delivery/node_client.ts';
import { unavailableVerifier } from './finalization/verifier.ts';
import { Gateway } from './gateway.ts';
import { buildStatusServer } from './http/status_server.ts';

/**
 * Avvio del gateway con il simulatore come sorgente (fase 2A).
 * GATEWAY_CONFIG_PATH punta a un JSON fuori dal repository: vedere
 * gateway.config.example.json.
 */
async function main(): Promise<void> {
  const path = process.env['GATEWAY_CONFIG_PATH'];
  if (!path) throw new ConfigError('GATEWAY_CONFIG_PATH_REQUIRED');
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new ConfigError('GATEWAY_CONFIG_UNREADABLE');
  }
  const config = parseGatewayConfig(input);
  if (config.simulator === undefined) throw new ConfigError('GATEWAY_CONFIG_SOURCE_REQUIRED');

  const sim = config.simulator;
  const device = new SimulatedDevice({
    chainId: sim.chainId, shipmentId: sim.shipmentId, deviceId: sim.deviceId,
    keyId: sim.keyId, sessionId: sim.sessionId, seedHex: sim.seedHex,
  }, new FileJournal(sim.journalPath));
  const source = new SimulatorAdapter(device, {
    values: scenarioValues(demoScenario, sim.scenarioSeed),
    delayedSequences: sim.delayedSequences,
  });

  const buffer = new GatewayBuffer(config.dbPath, config.nodes.map((node) => node.nodeId));
  const gateway = new Gateway({
    buffer,
    nodes: config.nodes.map((endpoint) => new NodeClient(endpoint)),
    source,
    verifier: unavailableVerifier,
    log: (message) => console.log(message),
  });
  const server = buildStatusServer({ buffer, readerToken: config.readerToken });
  const address = await server.listen({ host: config.statusServer.host, port: config.statusServer.port });
  console.log(`Gateway in ascolto su ${address}; chiave pubblica del dispositivo simulato: ${device.signer.publicKeyHex}`);
  gateway.start();

  const stop = (): void => {
    void (async () => {
      await gateway.stop();
      await server.close();
      buffer.close();
    })().catch(() => {
      console.error('GATEWAY_SHUTDOWN_FAILED');
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

try {
  await main();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : '';
  console.error(/^[A-Z_]+$/.test(message) ? message : 'GATEWAY_STARTUP_FAILED');
  process.exitCode = 1;
}
