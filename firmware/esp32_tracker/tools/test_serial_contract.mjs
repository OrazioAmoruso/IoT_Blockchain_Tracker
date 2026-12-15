import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { SerialPort } from 'serialport';
import { ReadlineParser } from '@serialport/parser-readline';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

function parseArgs(argv) {
  const args = { port: 'COM5', baud: 115200, intervalMs: 6000 };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[++i];
    if (!v) throw new Error(`Valore mancante per ${k}`);
    if (k === '--port') args.port = v;
    else if (k === '--baud') args.baud = Number(v);
    else if (k === '--interval') args.intervalMs = Number(v);
    else throw new Error(`Argomento sconosciuto: ${k}`);
  }
  return args;
}

// Serializzazione canonica P04 (chiavi ordinate per codice ASCII crescente, no spazi)
function canonicalizeP04(value) {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    assert(Number.isSafeInteger(value), `Numero non intero sicuro: ${value}`);
    return String(value);
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeP04(value[k])}`).join(',')}}`;
  }
  throw new Error(`Tipo non ammesso in P04: ${typeof value}`);
}

function parseKeyValueLine(line) {
  const out = {};
  for (const token of line.split(' ').slice(1)) {
    const eq = token.indexOf('=');
    if (eq > 0) out[token.slice(0, eq)] = token.slice(eq + 1);
  }
  return out;
}

function verifySignedEventP04(rawLine, pubKeyHex, expectedMeta, expectedSeq) {
  assert(rawLine.startsWith('{'), 'La riga evento deve iniziare con {');
  assert(Buffer.byteLength(rawLine, 'utf8') <= 2048, 'Evento oltre il limite P04 di 2048 B');

  const obj = JSON.parse(rawLine);
  assert.deepEqual(Object.keys(obj), ['body', 'event_id', 'signature'], 'Chiavi root non canoniche');
  assert.equal(rawLine, canonicalizeP04(obj), 'La riga ricevuta non coincide con il JSON canonico P04');

  const { body, event_id: eventId, signature } = obj;
  const { payload } = body;

  assert.equal(body.schema_version, 1);
  assert.equal(body.event_type, 'SENSOR_READING');
  assert.equal(body.timestamp_ms, 0, 'timestamp_ms deve essere 0 su ESP32 senza RTC/NTP');
  assert.equal(body.author_id, expectedMeta.device_id);
  assert.equal(body.chain_id, expectedMeta.chain_id);
  assert.equal(body.key_id, expectedMeta.key_id);
  assert.equal(body.shipment_id, expectedMeta.shipment_id);

  assert.equal(payload.device_id, expectedMeta.device_id);
  assert.equal(payload.measurement_profile_id, 'hc_echo_us');
  assert.equal(payload.session_id, expectedMeta.session_id);
  assert.equal(payload.sequence_number, expectedSeq, `Atteso seq=${expectedSeq}, ricevuto ${payload.sequence_number}`);
  assert(Number.isInteger(payload.value) && payload.value >= 0 && payload.value <= 30000,
    `Valore hc_echo_us fuori range [0..30000]: ${payload.value}`);

  assert(/^[0-9a-f]{64}$/.test(eventId), 'Formato event_id non valido');
  assert(/^[0-9a-f]{128}$/.test(signature), 'Formato signature non valido');

  // 1. Verifica SHA-256 event_id
  const idInput = Buffer.concat([
    Buffer.from('IOTBT/EVENT-ID/V1\n', 'ascii'),
    Buffer.from(canonicalizeP04(body), 'utf8'),
  ]);
  const calcEventId = crypto.createHash('sha256').update(idInput).digest('hex');
  assert.equal(eventId, calcEventId, 'event_id SHA-256 non corrisponde');

  // 2. Verifica firma Ed25519 RFC 8032
  const unsignedCanonical = canonicalizeP04({ body, event_id: eventId });
  const signingBytes = Buffer.concat([
    Buffer.from('IOTBT/EVENT-SIGN/V1\n', 'ascii'),
    Buffer.from(unsignedCanonical, 'utf8'),
  ]);
  const pubKeyObj = crypto.createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(pubKeyHex, 'hex')]),
    format: 'der',
    type: 'spki',
  });
  const sigValid = crypto.verify(null, signingBytes, pubKeyObj, Buffer.from(signature, 'hex'));
  assert.equal(sigValid, true, 'Firma Ed25519 NON valida');

  return obj;
}

// Router a due canali (stesso modello consigliato per SerialAdapter):
// - eventQueue: righe '{...}'
// - ctrlQueue : righe '#...'
// - ignored   : righe di boot ROM ESP32
function createTwoChannelSerial(portPath, baudRate) {
  const port = new SerialPort({ path: portPath, baudRate, autoOpen: false });
  const parser = port.pipe(new ReadlineParser({ delimiter: '\n' }));

  const queues = { event: [], ctrl: [] };
  const waiters = { event: [], ctrl: [] };
  let ignoredBootLines = 0;

  function push(channel, line) {
    const wList = waiters[channel];
    const idx = wList.findIndex((w) => w.predicate(line));
    if (idx >= 0) {
      const [w] = wList.splice(idx, 1);
      clearTimeout(w.timer);
      w.resolve(line);
    } else {
      queues[channel].push(line);
    }
  }

  parser.on('data', (raw) => {
    const line = raw.replace(/\r$/, '');
    if (line.startsWith('{')) push('event', line);
    else if (line.startsWith('#')) push('ctrl', line);
    else if (line.length > 0) ignoredBootLines++;
  });

  function wait(channel, predicate, label, timeoutMs = 8000) {
    const q = queues[channel];
    const idx = q.findIndex(predicate);
    if (idx >= 0) return Promise.resolve(q.splice(idx, 1)[0]);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const i = waiters[channel].indexOf(entry);
        if (i >= 0) waiters[channel].splice(i, 1);
        reject(new Error(`Timeout (${timeoutMs} ms) su [${channel}] in attesa di: ${label}`));
      }, timeoutMs);
      const entry = { predicate, resolve, reject, timer };
      waiters[channel].push(entry);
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

  async function close() {
    if (port.isOpen) await new Promise((resolve) => port.close(() => resolve()));
  }

  return {
    open,
    send,
    close,
    waitCtrl: (pred, label, ms) => wait('ctrl', pred, label, ms),
    waitEvent: (label, ms) => wait('event', () => true, label, ms),
    getIgnoredBootLines: () => ignoredBootLines,
  };
}

async function main() {
  const args = parseArgs(process.argv);
  const serial = createTwoChannelSerial(args.port, args.baud);
  const results = [];
  const pass = (name, detail) => {
    results.push({ name, detail });
    console.log(`[PASS] ${name} — ${detail}`);
  };

  try {
    await serial.open();

    // 1. Sync avvio + STATUS
    try {
      await serial.waitCtrl((l) => l.startsWith('#READY '), '#READY', 2500);
    } catch {
      // Nessun reset DTR/RTS: procediamo comunque con STATUS
    }

    await serial.send('STATUS');
    const statusLine = await serial.waitCtrl((l) => l.startsWith('#STATUS '), '#STATUS', 3000);
    const st = parseKeyValueLine(statusLine);
    assert.notEqual(st.state, 'UNPROVISIONED', 'Scheda non provisionata: lancia prima provision_esp32.mjs');
    assert.notEqual(st.state, 'HALTED', 'Scheda in stato HALTED');
    assert(/^[0-9a-f]{64}$/.test(st.pubkey), 'pubkey mancante in STATUS');
    pass('1. Connessione & STATUS', `state=${st.state}, device=${st.device_id}, last_seq=${st.last_seq}, boot_lines_filtrate=${serial.getIgnoredBootLines()}`);

    // 2. SELFTEST P04
    await serial.send('SELFTEST');
    const selfLine = await serial.waitCtrl((l) => l === '#OK SELFTEST' || l.startsWith('#ERR '), '#OK SELFTEST', 3000);
    assert.equal(selfLine, '#OK SELFTEST');
    pass('2. SELFTEST P04', 'vettore RFC 8032 / vettori_p04.json confermato');

    // 3. INTERVAL rapido per il test
    await serial.send(`INTERVAL ${args.intervalMs}`);
    const intLine = await serial.waitCtrl((l) => l.startsWith('#OK INTERVAL ') || l.startsWith('#ERR '), '#OK INTERVAL', 3000);
    assert.equal(intLine, `#OK INTERVAL ${args.intervalMs}`);
    pass('3. Configurazione INTERVAL', `${args.intervalMs} ms`);

    // 4. START + primo evento P04
    const initialSeq = Number(st.last_seq);
    const expectedSeq1 = st.pending !== 'none' ? initialSeq : initialSeq + 1;

    await serial.send('START');
    const startLine = await serial.waitCtrl((l) => l === '#OK START' || l.startsWith('#ERR '), '#OK START', 3000);
    assert.equal(startLine, '#OK START');

    const rawEv1 = await serial.waitEvent('evento 1', 5000);
    const ev1 = verifySignedEventP04(rawEv1, st.pubkey, st, expectedSeq1);
    pass('4. Evento 1 + Verifica P04/Ed25519', `seq=${ev1.body.payload.sequence_number}, value=${ev1.body.payload.value} us, ${Buffer.byteLength(rawEv1)} B`);

    // 5. Backpressure e ritrasmissione bit-identica (tratteniamo ACK > 3 s)
    const bpLine = await serial.waitCtrl((l) => l === `#BACKPRESSURE ${ev1.event_id}`, '#BACKPRESSURE', 5000);
    const rawEv1Retry = await serial.waitEvent('ritrasmissione evento 1', 2000);
    assert.equal(rawEv1Retry, rawEv1, 'La ritrasmissione NON è identica byte per byte all’evento originale!');
    pass('5. Backpressure & Ritrasmissione identica', `${bpLine} (byte identici al 100%)`);

    // 6. ACK idempotente (prima volta #OK ACK, seconda volta #OK ACK_DUP)
    await serial.send(`ACK ${ev1.event_id}`);
    const ack1 = await serial.waitCtrl((l) => l === `#OK ACK ${ev1.event_id}` || l.startsWith('#ERR '), '#OK ACK', 3000);
    assert.equal(ack1, `#OK ACK ${ev1.event_id}`);

    await serial.send(`ACK ${ev1.event_id}`);
    const ackDup = await serial.waitCtrl((l) => l === `#OK ACK_DUP ${ev1.event_id}` || l.startsWith('#ERR '), '#OK ACK_DUP', 3000);
    assert.equal(ackDup, `#OK ACK_DUP ${ev1.event_id}`);
    pass('6. ACK idempotente', '#OK ACK seguito da #OK ACK_DUP senza errori');

    // 7. Secondo evento contiguo (seq + 1) + ACK
    const expectedSeq2 = expectedSeq1 + 1;
    const rawEv2 = await serial.waitEvent('evento 2', args.intervalMs + 4000);
    const ev2 = verifySignedEventP04(rawEv2, st.pubkey, st, expectedSeq2);

    await serial.send(`ACK ${ev2.event_id}`);
    const ack2 = await serial.waitCtrl((l) => l === `#OK ACK ${ev2.event_id}` || l.startsWith('#ERR '), '#OK ACK evento 2', 3000);
    assert.equal(ack2, `#OK ACK ${ev2.event_id}`);
    pass('7. Avanzamento contiguo Evento 2 + ACK', `seq=${ev2.body.payload.sequence_number}, value=${ev2.body.payload.value} us, firma Ed25519 valida`);

    // 8. STOP pulito
    await serial.send('STOP');
    const stopLine = await serial.waitCtrl((l) => l === '#OK STOP' || l.startsWith('#ERR '), '#OK STOP', 3000);
    assert.equal(stopLine, '#OK STOP');
    pass('8. STOP pulito', '#OK STOP confermato');

    console.log(`\n>>> CONTRATTO SERIALE W02-C: ${results.length}/${results.length} PASS <<<`);
  } finally {
    await serial.close();
  }
}

main().catch((err) => {
  console.error(`\n[FAIL] ${err.message}`);
  process.exit(1);
});