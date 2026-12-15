import crypto from 'node:crypto';
import fs from 'node:fs';
import { SerialPort } from 'serialport';
import { ReadlineParser } from '@serialport/parser-readline';

// Prefissi DER RFC 8410 per Ed25519 (seed 32 B -> PKCS#8, pubkey 32 B -> SPKI)
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const P04_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;

function parseArgs(argv) {
  const args = {
    port: null,
    baud: 115200,
    chain: 'iotbt-demo',
    shipment: 'SPED-001',
    device: 'DEV-ESP32',
    keyId: 'DEV-ESP32-K1',
    session: 'SESSION-001',
    wipe: false,
    dryRun: false,
    out: null,
  };

  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--wipe') { args.wipe = true; continue; }
    if (k === '--dry-run') { args.dryRun = true; continue; }
    const v = argv[++i];
    if (!v) throw new Error(`Valore mancante per ${k}`);
    switch (k) {
      case '--port':     args.port = v; break;
      case '--baud':     args.baud = Number(v); break;
      case '--chain':    args.chain = v; break;
      case '--shipment': args.shipment = v; break;
      case '--device':   args.device = v; break;
      case '--key-id':   args.keyId = v; break;
      case '--session':  args.session = v; break;
      case '--out':      args.out = v; break;
      default: throw new Error(`Argomento sconosciuto: ${k}`);
    }
  }
  return args;
}

function validateIds(args) {
  const fields = {
    chain_id: args.chain,
    shipment_id: args.shipment,
    device_id: args.device,
    key_id: args.keyId,
    session_id: args.session,
  };
  for (const [name, val] of Object.entries(fields)) {
    if (!P04_ID_RE.test(val)) {
      throw new Error(`ID non conforme a P04 per ${name}: "${val}"`);
    }
  }
}

function deriveEd25519PublicKeyHex(seedBuf) {
  const pkcs8 = Buffer.concat([ED25519_PKCS8_PREFIX, seedBuf]);
  const privKey = crypto.createPrivateKey({ key: pkcs8, format: 'der', type: 'pkcs8' });
  const pubKey = crypto.createPublicKey(privKey);
  const spki = pubKey.export({ format: 'der', type: 'spki' });
  return spki.subarray(spki.length - 32).toString('hex');
}

function createSerialSession(portPath, baudRate) {
  const port = new SerialPort({ path: portPath, baudRate, autoOpen: false });
  const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));

  const ctrlQueue = [];
  const waiters = [];

  parser.on('data', (rawLine) => {
    const line = rawLine.replace(/\r$/, '');
    if (!line.startsWith('#')) return; // Ignora righe di boot ROM ed eventuali '{...}'
    const idx = waiters.findIndex((w) => w.predicate(line));
    if (idx >= 0) {
      const [w] = waiters.splice(idx, 1);
      clearTimeout(w.timer);
      w.resolve(line);
    } else {
      ctrlQueue.push(line);
    }
  });

  function waitCtrl(predicate, label, timeoutMs = 6000) {
    const qIdx = ctrlQueue.findIndex(predicate);
    if (qIdx >= 0) {
      return Promise.resolve(ctrlQueue.splice(qIdx, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = waiters.indexOf(entry);
        if (i >= 0) waiters.splice(i, 1);
        reject(new Error(`Timeout (${timeoutMs} ms) in attesa di: ${label}`));
      }, timeoutMs);
      const entry = { predicate, resolve, reject, timer };
      waiters.push(entry);
    });
  }

  async function open() {
    await new Promise((resolve, reject) => port.open((err) => (err ? reject(err) : resolve())));
  }

  async function send(cmd) {
    await new Promise((resolve, reject) => {
      port.write(`${cmd}\n`, (err) => (err ? reject(err) : port.drain((dErr) => (dErr ? reject(dErr) : resolve()))));
    });
  }

  async function syncReady() {
    try {
      return await waitCtrl((l) => l.startsWith('#READY ') || l.startsWith('#ERR '), '#READY', 2500);
    } catch {
      // Se l'apertura della COM non ha resettato la scheda, interroga lo stato corrente
      await send('STATUS');
      return await waitCtrl((l) => l.startsWith('#STATUS '), '#STATUS', 3000);
    }
  }

  async function close() {
    if (port.isOpen) {
      await new Promise((resolve) => port.close(() => resolve()));
    }
  }

  return { open, send, waitCtrl, syncReady, close };
}

async function main() {
  const args = parseArgs(process.argv);
  validateIds(args);

  const seedBuf = crypto.randomBytes(32);
  const seedHex = seedBuf.toString('hex');
  const expectedPubHex = deriveEd25519PublicKeyHex(seedBuf);

  const genesisDeviceEntry = {
    chain_id: args.chain,
    shipment_id: args.shipment,
    device_id: args.device,
    key_id: args.keyId,
    session_id: args.session,
    measurement_profile_id: 'hc_echo_us',
    public_key_hex: expectedPubHex,
  };

  if (args.dryRun || !args.port) {
    console.log('=== DRY-RUN (nessuna porta COM aperta) ===');
    console.log('ATTENZIONE: non salvare o committare mai la riga PROVISION seguente!\n');
    console.log(`PROVISION ${args.chain} ${args.shipment} ${args.device} ${args.keyId} ${args.session} ${seedHex}\n`);
    console.log('Blocco pubblico per genesis/configurazione validatori:');
    console.log(JSON.stringify(genesisDeviceEntry, null, 2));
    return;
  }

  const serial = createSerialSession(args.port, args.baud);
  try {
    console.log(`[1/4] Apertura ${args.port} a ${args.baud} baud...`);
    await serial.open();
    const bootLine = await serial.syncReady();
    console.log(`      Dispositivo connesso: ${bootLine}`);

    if (bootLine.startsWith('#ERR ')) {
      throw new Error(`Dispositivo in errore al boot: ${bootLine}`);
    }

    if (args.wipe) {
      console.log('[2/4] Pulizia NVS di laboratorio (WIPE_LAB CONFIRM)...');
      await serial.send('WIPE_LAB CONFIRM');
      const wipeResp = await serial.waitCtrl((l) => l === '#OK WIPE_LAB' || l.startsWith('#ERR '), '#OK WIPE_LAB');
      if (wipeResp !== '#OK WIPE_LAB') {
        throw new Error(`WIPE_LAB fallito: ${wipeResp}`);
      }
      console.log(`      ${wipeResp}`);
    } else {
      console.log('[2/4] Skip WIPE_LAB (usa --wipe se la scheda contiene dati di un test precedente)');
    }

    console.log('[3/4] Invio PROVISION su seriale (seed privato NON stampato in console)...');
    await serial.send(`PROVISION ${args.chain} ${args.shipment} ${args.device} ${args.keyId} ${args.session} ${seedHex}`);
    const provResp = await serial.waitCtrl(
      (l) => l.startsWith('#OK PROVISION pubkey=') || l.startsWith('#ERR '),
      '#OK PROVISION'
    );

    if (!provResp.startsWith('#OK PROVISION pubkey=')) {
      throw new Error(`Provisioning rifiutato dall'ESP32: ${provResp}`);
    }

    const espPubHex = provResp.slice('#OK PROVISION pubkey='.length).trim();
    if (espPubHex !== expectedPubHex) {
      throw new Error(`MISMATCH chiave pubblica!\n  Attesa Node: ${expectedPubHex}\n  ESP32      : ${espPubHex}`);
    }

    console.log(`[4/4] Verifica chiave pubblica ESP32 vs Node: PASS`);
    console.log('\n=== PROVISIONING COMPLETATO (blocco pubblico per genesis) ===');
    console.log(JSON.stringify(genesisDeviceEntry, null, 2));

    if (args.out) {
      fs.writeFileSync(args.out, `${JSON.stringify(genesisDeviceEntry, null, 2)}\n`, 'utf8');
      console.log(`\nMetadati pubblici (senza seed) salvati in: ${args.out}`);
    }
  } finally {
    seedBuf.fill(0);
    await serial.close();
  }
}

main().catch((err) => {
  console.error(`\nERRORE PROVISIONING: ${err.message}`);
  process.exit(1);
});