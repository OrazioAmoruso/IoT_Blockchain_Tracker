import { readFileSync } from 'node:fs';
import { FileJournal, SimulatedDevice, SimulatorAdapter, demoScenario, scenarioValues } from '@iotbt/simulator';
import type { DeviceSource } from '@iotbt/shared/device_source';
import { SerialAdapter } from './acquisition/serial_adapter.ts';
import { openSerialLink } from './acquisition/serial_link.ts';
import { GatewayBuffer } from './buffer/sqlite_buffer.ts';
import { ConfigError, parseGatewayConfig } from './config.ts';
import { NodeClient } from './delivery/node_client.ts';
import { unavailableVerifier } from './finalization/verifier.ts';
import { Gateway } from './gateway.ts';
import { buildStatusServer } from './http/status_server.ts';

/**
 * Avvio del gateway con il simulatore oppure con l'ESP32 su porta seriale.
 * GATEWAY_CONFIG_PATH punta a un JSON fuori dal repository: vedere
 * gateway.config.example.json e gateway.serial.example.json.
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
  let source: DeviceSource;
  let description: string;
  if (config.serial !== undefined) {
    const { path: portPath, baudRate, autoStart } = config.serial;
    let link;
    try {
      link = await openSerialLink(portPath, baudRate);
    } catch {
      throw new ConfigError('SERIAL_PORT_UNAVAILABLE');
    }
    source = new SerialAdapter(link, { sourceId: `serial:${portPath}`, autoStart, log: (message) => console.log(message) });
    description = `dispositivo seriale su ${portPath} (${baudRate} baud${autoStart ? ', START automatico' : ''})`;
  } else if (config.simulator !== undefined) {
    const sim = config.simulator;
    const device = new SimulatedDevice({
      chainId: sim.chainId, shipmentId: sim.shipmentId, deviceId: sim.deviceId,
      keyId: sim.keyId, sessionId: sim.sessionId, seedHex: sim.seedHex,
    }, new FileJournal(sim.journalPath));
    source = new SimulatorAdapter(device, {
      values: scenarioValues(demoScenario, sim.scenarioSeed),
      delayedSequences: sim.delayedSequences,
    });
    description = `simulatore; chiave pubblica del dispositivo simulato: ${device.signer.publicKeyHex}`;
  } else {
    throw new ConfigError('GATEWAY_CONFIG_SOURCE_REQUIRED');
  }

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
  console.log(`Gateway in ascolto su ${address}; sorgente: ${description}`);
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
