import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ProxyConfigError, parseProxyConfig } from './config.ts';
import { buildProxy } from './proxy.ts';

/**
 * Avvio del proxy di lettura con la dashboard compilata.
 * DASHBOARD_PROXY_CONFIG punta a un JSON fuori dal repository
 * (vedere proxy.config.example.json). Prima: npm.cmd run build -w @iotbt/dashboard
 */
async function main(): Promise<void> {
  const path = process.env['DASHBOARD_PROXY_CONFIG'];
  if (!path) throw new ProxyConfigError('DASHBOARD_PROXY_CONFIG_REQUIRED');
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
  } catch {
    throw new ProxyConfigError('DASHBOARD_PROXY_CONFIG_UNREADABLE');
  }
  const config = parseProxyConfig(input);
  const staticDir = fileURLToPath(new URL('../dist/', import.meta.url));
  const server = buildProxy({ config, staticDir });
  const bindHost = process.env['DASHBOARD_BIND_HOST'] === '0.0.0.0' ? '0.0.0.0' : config.listen.host;
  const address = await server.listen({ host: bindHost, port: config.listen.port });
  console.log(`Dashboard e proxy di lettura su ${address} (nodi: ${[...config.nodes.keys()].join(', ')})`);

  const stop = (): void => {
    void server.close().catch(() => {
      console.error('PROXY_SHUTDOWN_FAILED');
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
  console.error(/^[A-Z_]+$/.test(message) ? message : 'PROXY_STARTUP_FAILED');
  process.exitCode = 1;
}
