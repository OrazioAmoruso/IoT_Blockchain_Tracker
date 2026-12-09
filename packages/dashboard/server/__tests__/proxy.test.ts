import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ProxyConfigError, parseProxyConfig } from '../config.ts';
import { buildProxy } from '../proxy.ts';

const nodeToken = 'reader-token-node-0123456789';
const gatewayToken = 'reader-token-gateway-0123456789';
const cleanup: (() => Promise<void> | void)[] = [];
after(async () => {
  for (const step of cleanup.reverse()) await step();
});

type Seen = { method: string; url: string; headers: IncomingMessage['headers'] };

async function upstream(reply: (seen: Seen) => { status: number; body?: unknown; type?: string; delayMs?: number }) {
  const requests: Seen[] = [];
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const seen = { method: request.method ?? '', url: request.url ?? '', headers: request.headers };
    requests.push(seen);
    const r = reply(seen);
    const send = () => {
      response.writeHead(r.status, { 'content-type': r.type ?? 'application/json' });
      response.end(r.body === undefined ? '' : typeof r.body === 'string' ? r.body : JSON.stringify(r.body));
    };
    if (r.delayMs) setTimeout(send, r.delayMs); else send();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanup.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, requests };
}

async function setup(options: { timeoutMs?: number; nodeReply?: Parameters<typeof upstream>[0] } = {}) {
  const node = await upstream(options.nodeReply ?? ((seen) => ({ status: 200, body: { path: seen.url } })));
  const gateway = await upstream(() => ({ status: 200, body: { retained_events: 0 } }));
  const staticDir = mkdtempSync(join(tmpdir(), 'iotbt-proxy-'));
  cleanup.push(() => rmSync(staticDir, { recursive: true, force: true }));
  mkdirSync(join(staticDir, 'assets'));
  mkdirSync(join(staticDir, 'server'));
  writeFileSync(join(staticDir, 'index.html'), '<!doctype html><title>t</title>');
  writeFileSync(join(staticDir, 'assets', 'index-abc.js'), 'console.log(1)');
  writeFileSync(join(staticDir, 'server', 'main.js'), 'segreto');
  const config = parseProxyConfig({
    listen: { host: '127.0.0.1', port: 3000 },
    nodes: [
      { node_id: 'V1', base_url: node.url, reader_token: nodeToken },
      { node_id: 'V2', base_url: 'http://127.0.0.1:9', reader_token: 'reader-token-down-0123456789' },
    ],
    gateway: { base_url: gateway.url, reader_token: gatewayToken },
  });
  const proxy = buildProxy({ config, staticDir, ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}) });
  cleanup.push(() => proxy.close());
  return { proxy, node, gateway };
}

test('inoltra solo le GET ammesse aggiungendo il token reader e scartando gli header del browser', async () => {
  const { proxy, node } = await setup();
  const response = await proxy.inject({
    url: '/api/nodes/V1/v1/events?status=WAITING_DEPENDENCY&limit=200',
    headers: { authorization: 'Bearer token-del-browser', cookie: 'a=b', 'x-forwarded-for': '1.2.3.4' },
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { path: '/v1/events?status=WAITING_DEPENDENCY&limit=200' });
  const [seen] = node.requests;
  assert.equal(seen?.method, 'GET');
  assert.equal(seen?.headers.authorization, `Bearer ${nodeToken}`);
  assert.equal(seen?.headers.cookie, undefined);
  assert.equal(seen?.headers['x-forwarded-for'], undefined);
  assert.ok(!response.body.includes(nodeToken));
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
});

test('percorsi fissi per stato nodo, evento, spedizione, blocchi e gateway', async () => {
  const { proxy, node, gateway } = await setup();
  const id = 'ab'.repeat(32);
  const cases: [string, string][] = [
    ['/api/nodes/V1/v1/node/status', '/v1/node/status'],
    [`/api/nodes/V1/v1/events/${id}?include=event`, `/v1/events/${id}?include=event`],
    ['/api/nodes/V1/v1/shipments/SPED-001?view=local', '/v1/shipments/SPED-001?view=local'],
    ['/api/nodes/V1/v1/blocks?from_height=1&limit=20', '/v1/blocks?from_height=1&limit=20'],
    ['/api/nodes/V1/v1/blocks/3', '/v1/blocks/3'],
  ];
  for (const [path, expected] of cases) {
    const response = await proxy.inject({ url: path });
    assert.equal(response.statusCode, 200, path);
    assert.equal((response.json() as { path: string }).path, expected);
  }
  const status = await proxy.inject({ url: '/api/gateway/v1/gateway/status' });
  assert.equal(status.statusCode, 200);
  assert.equal(gateway.requests[0]?.headers.authorization, `Bearer ${gatewayToken}`);
  assert.equal(node.requests.length, cases.length);
  const config = await proxy.inject({ url: '/api/config' });
  assert.deepEqual(config.json(), { nodes: ['V1', 'V2'], gateway: true });
  assert.ok(!config.body.includes('127.0.0.1') && !config.body.includes('token'));
});

test('rifiuta scritture, nodi sconosciuti, parametri e percorsi non in elenco senza contattare i nodi', async () => {
  const { proxy, node } = await setup();
  const denied: [string, string, number][] = [
    ['POST', '/api/nodes/V1/v1/events', 405],
    ['DELETE', '/api/nodes/V1/v1/events', 405],
    ['PUT', '/api/gateway/v1/gateway/status', 405],
    ['GET', '/api/nodes/V9/v1/node/status', 404],
    ['GET', '/api/nodes/V1/v1/consensus/proposals', 404],
    ['GET', '/api/nodes/V1/v1/events/changes', 400],
    ['GET', '/api/nodes/V1/v1/events/../../etc', 404],
    ['GET', '/api/nodes/V1/v1/events?status=QUALSIASI', 400],
    ['GET', '/api/nodes/V1/v1/events?url=http://evil', 400],
    ['GET', '/api/nodes/V1/v1/events?limit=201', 400],
    ['GET', '/api/nodes/V1/v1/events?status=RECEIVED&status=REJECTED', 400],
    ['GET', '/api/nodes/V1/v1/shipments/SPED-001?view=global', 400],
    ['GET', '/api/nodes/V1/v1/node/status?x=1', 400],
    ['GET', '/api/nodes/V1/v1/blocks/0', 400],
  ];
  for (const [method, url, status] of denied) {
    const response = await proxy.inject({ method: method as 'GET', url });
    assert.equal(response.statusCode, status, `${method} ${url}`);
  }
  assert.equal(node.requests.length, 0);
});

test('nodo spento, lento o con credenziale rifiutata: errore del proxy, non del browser', async () => {
  const slow = await setup({ timeoutMs: 100, nodeReply: () => ({ status: 200, body: {}, delayMs: 500 }) });
  assert.equal((await slow.proxy.inject({ url: '/api/nodes/V1/v1/node/status' })).statusCode, 504);
  const down = await slow.proxy.inject({ url: '/api/nodes/V2/v1/node/status' });
  assert.equal(down.statusCode, 502);
  assert.equal((down.json() as { error: { code: string } }).error.code, 'UPSTREAM_UNAVAILABLE');

  const denied = await setup({ nodeReply: () => ({ status: 401, body: { error: { code: 'UNAUTHENTICATED' } } }) });
  const response = await denied.proxy.inject({ url: '/api/nodes/V1/v1/node/status' });
  assert.equal(response.statusCode, 502);
  assert.equal((response.json() as { error: { code: string } }).error.code, 'UPSTREAM_CREDENTIALS_REJECTED');

  const html = await setup({ nodeReply: () => ({ status: 200, body: '<html>', type: 'text/html' }) });
  assert.equal((await html.proxy.inject({ url: '/api/nodes/V1/v1/node/status' })).statusCode, 502);

  const notFound = await setup({ nodeReply: () => ({ status: 404, body: { error: { code: 'NOT_FOUND' } } }) });
  const missing = await notFound.proxy.inject({ url: '/api/nodes/V1/v1/shipments/SPED-001?view=local' });
  assert.equal(missing.statusCode, 404, 'gli errori applicativi del nodo passano invariati');
});

test('serve index.html e assets, ma nient\'altro della cartella di build', async () => {
  const { proxy } = await setup();
  const index = await proxy.inject({ url: '/' });
  assert.equal(index.statusCode, 200);
  assert.match(String(index.headers['content-type']), /text\/html/);
  assert.match(String(index.headers['content-security-policy']), /default-src 'self'/);
  assert.equal((await proxy.inject({ url: '/assets/index-abc.js' })).statusCode, 200);
  for (const url of ['/server/main.js', '/assets/../server/main.js', '/assets/%2e%2e%2fserver%2fmain.js', '/index.html/x', '/assets/']) {
    const response = await proxy.inject({ url });
    assert.equal(response.statusCode, 404, url);
    assert.ok(!response.body.includes('segreto'), url);
  }
  // `/assets/..` viene normalizzato in `/`: si ottiene solo index.html, mai altri file.
  const dotdot = await proxy.inject({ url: '/assets/..' });
  assert.ok(!dotdot.body.includes('segreto'));
});

test('configurazione: solo loopback, token robusti, nodi univoci, errori senza segreti', () => {
  const base = {
    listen: { host: '127.0.0.1', port: 3000 },
    nodes: [{ node_id: 'V1', base_url: 'http://127.0.0.1:4001', reader_token: nodeToken }],
  };
  assert.equal(parseProxyConfig(base).nodes.get('V1')?.baseUrl, 'http://127.0.0.1:4001');
  const broken = [
    { ...base, listen: { host: '0.0.0.0', port: 3000 } },
    { ...base, nodes: [{ ...base.nodes[0], reader_token: 'corto' }] },
    { ...base, nodes: [...base.nodes, ...base.nodes] },
    { ...base, nodes: [{ ...base.nodes[0], base_url: 'http://127.0.0.1:4001/?x=1' }] },
    { ...base, extra: true },
  ];
  for (const input of broken) {
    assert.throws(() => parseProxyConfig(input), (error: unknown) =>
      error instanceof ProxyConfigError && !error.message.includes('reader-token'));
  }
});
