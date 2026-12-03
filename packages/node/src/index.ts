import { readFileSync } from 'node:fs';
import { EventService } from './app/event-service.ts';
import { parseLocalConfiguration } from './app/local-config.ts';
import { SqliteRepository } from './persistence/sqlite-repository.ts';
import { buildHttpServer } from './transport/http-server.ts';

async function main(): Promise<void> {
  const { NODE_CONFIG_PATH, DB_PATH = './node.sqlite', HOST = '127.0.0.1', PORT = '4001' } = process.env;
  if (!NODE_CONFIG_PATH) throw new Error('NODE_CONFIG_PATH_REQUIRED');
  if (!/^[0-9]{1,5}$/.test(PORT) || Number(PORT) > 65535 || Number(PORT) < 1) {
    throw new Error('INVALID_PORT');
  }
  // Report only a fixed error on invalid JSON, which may contain a token.
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(NODE_CONFIG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('NODE_CONFIG_UNREADABLE');
  }
  const { chainId, validatorId, configuration, credentials } = parseLocalConfiguration(input);
  const repository = new SqliteRepository(DB_PATH, chainId);
  const service = new EventService(repository, configuration);
  const server = buildHttpServer({ service, credentials, validatorId, isOpen: () => repository.isOpen() });
  server.addHook('onClose', async () => repository.close());
  try {
    const address = await server.listen({ host: HOST, port: Number(PORT) });
    console.log(`Local validator ${validatorId} listening at ${address}`);
  } catch (error) {
    await server.close();
    throw error;
  }

  function stop(): void {
    void server.close().catch(() => {
      console.error('NODE_SHUTDOWN_FAILED');
      process.exitCode = 1;
    });
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : '';
  const safe = /^(?:NODE_CONFIG_[A-Z_]+|INVALID_[A-Z_]+|SNAPSHOT_CHAIN_MISMATCH)$/.test(message);
  console.error(safe ? message : 'NODE_STARTUP_FAILED');
  process.exitCode = 1;
}
