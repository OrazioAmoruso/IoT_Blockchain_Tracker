import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

function parseArgs(argv) {
  const args = {
    mode: 'esp32', // 'esp32' (gateway su Windows host) | 'sim' (gateway-sim in Docker)
    comPort: 'COM5',
    chainId: 'iotbt-demo',
    shipmentId: 'SPED-001',
    esp32PubKey: null,
    force: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--force') { args.force = true; continue; }
    const v = argv[++i];
    if (!v) throw new Error(`Valore mancante per ${k}`);
    if (k === '--mode') args.mode = v;
    else if (k === '--port') args.comPort = v;
    else if (k === '--chain') args.chainId = v;
    else if (k === '--shipment') args.shipmentId = v;
    else if (k === '--esp32-pubkey') args.esp32PubKey = v.toLowerCase();
    else throw new Error(`Argomento sconosciuto: ${k}`);
  }
  if (args.mode !== 'esp32' && args.mode !== 'sim') {
    throw new Error('--mode deve essere "esp32" oppure "sim"');
  }
  if (args.esp32PubKey !== null && !/^[0-9a-f]{64}$/.test(args.esp32PubKey)) {
    throw new Error('--esp32-pubkey deve essere una chiave esadecimale di 64 caratteri');
  }
  return args;
}

function genEd25519() {
  const seed = crypto.randomBytes(32);
  const priv = crypto.createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  });
  const spki = crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' });
  return {
    seed_hex: seed.toString('hex'),
    public_key: spki.subarray(spki.length - 32).toString('hex'),
  };
}

function genToken(prefix) {
  return `${prefix}-${crypto.randomBytes(20).toString('hex')}`;
}

function writeJson(filePath, obj) {
  fs.writeFileSync(filePath, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
}

const args = parseArgs(process.argv);
const runtimeDir = path.resolve('.demo-runtime');
const configDir = path.join(runtimeDir, 'config');
const hostDataDir = path.join(runtimeDir, 'host-data');

if (fs.existsSync(configDir) && !args.force) {
  console.error('Errore: .demo-runtime/config esiste già. Passa --force per rigenerare chiavi e token.');
  process.exit(1);
}

fs.mkdirSync(configDir, { recursive: true });
fs.mkdirSync(hostDataDir, { recursive: true });

// 1. Identità dei 4 validatori/attori (V1..V4) + dispositivo simulato + ESP32 reale
const orgDefs = [
  { id: 'V1', role: 'PRODUCER',  port: 4001, service: 'node-v1' },
  { id: 'V2', role: 'CARRIER',   port: 4002, service: 'node-v2' },
  { id: 'V3', role: 'WAREHOUSE', port: 4003, service: 'node-v3' },
  { id: 'V4', role: 'INSPECTOR', port: 4004, service: 'node-v4' },
];

const orgIdentities = orgDefs.map((d) => ({
  ...d,
  key_id: `${d.id}-K1`,
  ...genEd25519(),
  tokens: {
    ingest: genToken(`${d.id.toLowerCase()}-ingest`),
    reader: genToken(`${d.id.toLowerCase()}-reader`),
    peer:   genToken(`${d.id.toLowerCase()}-peer`),
  },
}));

const simDevice = {
  author_id: 'DEV-SIM',
  key_id: 'DEV-SIM-K1',
  session_id: 'SESSION-SIM-001',
  ...genEd25519(),
};

const authors = [
  ...orgIdentities.map((o) => ({
    author_id: o.id,
    key_id: o.key_id,
    role: o.role,
    public_key: o.public_key,
  })),
  {
    author_id: simDevice.author_id,
    key_id: simDevice.key_id,
    role: 'DEVICE',
    public_key: simDevice.public_key,
  },
];

if (args.esp32PubKey) {
  authors.push({
    author_id: 'DEV-ESP32',
    key_id: 'DEV-ESP32-K1',
    role: 'DEVICE',
    public_key: args.esp32PubKey,
  });
}

const measurement_profiles = [
  { measurement_profile_id: 'hc_echo_us', min_value: 0, max_value: 30000 },
];

// 2. Configurazioni dei 4 nodi validatori
for (const node of orgIdentities) {
  writeJson(path.join(configDir, `node-${node.id.toLowerCase()}.json`), {
    chain_id: args.chainId,
    validator_id: node.id,
    authors,
    measurement_profiles,
    tokens: [
      { role: 'ingest', token: node.tokens.ingest },
      { role: 'reader', token: node.tokens.reader },
      { role: 'peer',   token: node.tokens.peer },
    ],
  });
}

// 3. Configurazioni Gateway (host Windows per ESP32 + container per Piano B sim)
const gatewayReaderToken = genToken('gw-reader');

writeJson(path.join(configDir, 'gateway-host.json'), {
  db_path: path.join(hostDataDir, 'gateway-host.sqlite'),
  status_server: { host: '127.0.0.1', port: 4100 },
  reader_token: gatewayReaderToken,
  nodes: orgIdentities.map((n) => ({
    node_id: n.id,
    base_url: `http://127.0.0.1:${n.port}`,
    ingest_token: n.tokens.ingest,
  })),
  serial: { path: args.comPort, baud_rate: 115200, auto_start: true },
});

writeJson(path.join(configDir, 'gateway-sim.json'), {
  db_path: '/data/gateway-sim.sqlite',
  status_server: { host: '0.0.0.0', port: 4100 },
  reader_token: gatewayReaderToken,
  nodes: orgIdentities.map((n) => ({
    node_id: n.id,
    base_url: `http://${n.service}:${n.port}`,
    ingest_token: n.tokens.ingest,
  })),
  simulator: {
    journal_path: '/data/sim-journal.json',
    chain_id: args.chainId,
    shipment_id: args.shipmentId,
    device_id: simDevice.author_id,
    key_id: simDevice.key_id,
    session_id: simDevice.session_id,
    seed_hex: simDevice.seed_hex,
    scenario_seed: 42,
    delayed_sequences: [],
  },
});

// 4. Configurazione Proxy Dashboard
const gatewayUpstreamUrl = args.mode === 'sim'
  ? 'http://gateway-sim:4100'
  : 'http://host.docker.internal:4100';

writeJson(path.join(configDir, 'dashboard-proxy.json'), {
  listen: { host: '127.0.0.1', port: 3000 },
  nodes: orgIdentities.map((n) => ({
    node_id: n.id,
    base_url: `http://${n.service}:${n.port}`,
    reader_token: n.tokens.reader,
  })),
  gateway: { base_url: gatewayUpstreamUrl, reader_token: gatewayReaderToken },
});

// 5. Chiavi private attori (per il client lifecycle di Giovanni)
writeJson(path.join(runtimeDir, 'actors.private.json'), {
  chain_id: args.chainId,
  shipment_id: args.shipmentId,
  nodes: orgIdentities.map((n) => ({
    node_id: n.id,
    base_url: `http://127.0.0.1:${n.port}`,
    ingest_token: n.tokens.ingest,
    reader_token: n.tokens.reader,
  })),
  actors: orgIdentities.map((n) => ({
    author_id: n.id,
    key_id: n.key_id,
    role: n.role,
    public_key: n.public_key,
    seed_hex: n.seed_hex,
  })),
});

console.log(`Configurazioni demo generate in .demo-runtime/ (mode=${args.mode})`);
console.log(`- Nodi validatori : V1..V4 su 127.0.0.1:4001..4004`);
console.log(`- Dashboard       : http://127.0.0.1:3000`);
console.log(`- ESP32 registrato: ${args.esp32PubKey ? 'SÌ (DEV-ESP32)' : 'NO (passa --esp32-pubkey <hex>)'}`);