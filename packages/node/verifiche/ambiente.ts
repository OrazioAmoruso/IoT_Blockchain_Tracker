/**
 * Verifiche d'ambiente W01.
 *
 * Esercitano davvero le dipendenze native e di runtime scelte in P03:
 * SQLite tramite better-sqlite3, HTTP in-process tramite Fastify e fetch,
 * Ed25519/SHA-256 tramite @noble e node:crypto sui vettori pubblici P04.
 *
 * Non implementano regole di dominio, canonicalizzazione o validazione P04:
 * confrontano soltanto i byte già pubblicati nei vettori di prova.
 * Nessun file viene scritto nel repository: il database temporaneo vive in os.tmpdir().
 */
import { createPublicKey, verify as nodeVerify, createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import Fastify from 'fastify';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

export interface EsitoVerifica {
  readonly nome: string;
  readonly superata: boolean;
  readonly dettaglio: string;
}

interface VettoriP04 {
  readonly status: string;
  readonly event_vector: {
    readonly public_key_hex: string;
    readonly id_input_hex: string;
    readonly signing_bytes_hex: string;
    readonly event: { readonly event_id: string; readonly signature: string };
  };
  readonly vote_vector: {
    readonly public_key_hex: string;
    readonly signing_bytes_hex: string;
    readonly vote: { readonly signature: string };
  };
}

/** RFC 8032, sezione 7.1, TEST 1: materiale pubblico, mai un'identità operativa. */
const RFC8032_TEST1 = {
  secretKeyHex: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
  publicKeyHex: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
  signatureEmptyMessageHex:
    'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155' +
    '5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
} as const;

/** Prefisso DER SubjectPublicKeyInfo per una chiave pubblica Ed25519 grezza di 32 byte. */
const ED25519_SPKI_PREFIX = hexToBytes('302a300506032b6570032100');

const VETTORI_RELATIVI = join('documentazione', 'specifiche', 'vettori_p04.json');

function esito(nome: string, superata: boolean, dettaglio: string): EsitoVerifica {
  return { nome, superata, dettaglio };
}

async function protetta(nome: string, prova: () => Promise<string> | string): Promise<EsitoVerifica> {
  try {
    return esito(nome, true, await prova());
  } catch (errore: unknown) {
    const messaggio = errore instanceof Error ? errore.message : String(errore);
    return esito(nome, false, messaggio);
  }
}

function richiedi(condizione: boolean, messaggio: string): asserts condizione {
  if (!condizione) throw new Error(messaggio);
}

/** Risale dalle cartelle del modulo fino alla radice del repository (funziona da sorgente e da dist). */
function trovaVettori(): string {
  let cartella = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidato = join(cartella, VETTORI_RELATIVI);
    if (existsSync(candidato)) return candidato;
    const superiore = dirname(cartella);
    if (superiore === cartella) throw new Error(`${VETTORI_RELATIVI} non trovato risalendo dal modulo`);
    cartella = superiore;
  }
}

function caricaVettori(): VettoriP04 {
  return JSON.parse(readFileSync(trovaVettori(), 'utf8')) as VettoriP04;
}

function verificaNodeCrypto(firma: Uint8Array, messaggio: Uint8Array, chiavePubblica: Uint8Array): boolean {
  const spki = new Uint8Array(ED25519_SPKI_PREFIX.length + chiavePubblica.length);
  spki.set(ED25519_SPKI_PREFIX, 0);
  spki.set(chiavePubblica, ED25519_SPKI_PREFIX.length);
  const chiave = createPublicKey({ key: Buffer.from(spki), format: 'der', type: 'spki' });
  return nodeVerify(null, messaggio, chiave, firma);
}

function alteraUnByte(byte: Uint8Array): Uint8Array {
  const copia = byte.slice();
  const ultimo = copia.length - 1;
  copia[ultimo] = (copia[ultimo] ?? 0) ^ 0x01;
  return copia;
}

export function verificaRuntime(): Promise<EsitoVerifica> {
  return protetta('Runtime Node.js', () => {
    const [maggiore] = process.versions.node.split('.');
    richiedi(maggiore === '24', `attesa linea 24, trovata ${process.versions.node}`);
    return `node ${process.versions.node}, ${process.platform}/${process.arch}`;
  });
}

export function verificaSqlite(): Promise<EsitoVerifica> {
  return protetta('SQLite (better-sqlite3)', () => {
    const cartella = mkdtempSync(join(tmpdir(), 'iotbt-verifica-'));
    const file = join(cartella, 'verifica.sqlite');
    try {
      const db = new Database(file);
      const versione = db.prepare('SELECT sqlite_version() AS v').get() as { v: string };
      const modalita = db.pragma('journal_mode = WAL', { simple: true });
      richiedi(String(modalita).toLowerCase() === 'wal', `journal_mode atteso wal, ottenuto ${String(modalita)}`);
      db.exec('CREATE TABLE prova (id INTEGER PRIMARY KEY, valore TEXT NOT NULL)');
      const inserisci = db.prepare('INSERT INTO prova (valore) VALUES (?)');

      db.transaction(() => {
        inserisci.run('primo');
        inserisci.run('secondo');
      })();

      // Una transazione che fallisce deve lasciare invariato lo stato (confine atomico).
      let annullata = false;
      try {
        db.transaction(() => {
          inserisci.run('da annullare');
          throw new Error('errore simulato');
        })();
      } catch {
        annullata = true;
      }
      richiedi(annullata, 'la transazione con errore non è stata interrotta');
      db.close();

      // Riapertura: i dati confermati devono essere persistiti su file.
      const riaperto = new Database(file, { readonly: true });
      const righe = riaperto.prepare('SELECT COUNT(*) AS n FROM prova').get() as { n: number };
      riaperto.close();
      richiedi(righe.n === 2, `attese 2 righe dopo rollback e riapertura, trovate ${righe.n}`);
      return `sqlite ${versione.v}, WAL attivo, commit persistito e rollback verificato su file temporaneo`;
    } finally {
      rmSync(cartella, { recursive: true, force: true });
    }
  });
}

export function verificaHttp(): Promise<EsitoVerifica> {
  return protetta('HTTP in-process (Fastify + fetch)', async () => {
    const app = Fastify({ logger: false });
    app.get('/verifica', () => ({ stato: 'ok' }));
    try {
      const iniettata = await app.inject({ method: 'GET', url: '/verifica' });
      richiedi(iniettata.statusCode === 200, `inject: stato ${iniettata.statusCode}`);

      const indirizzo = await app.listen({ host: '127.0.0.1', port: 0 });
      const risposta = await fetch(`${indirizzo}/verifica`);
      const corpo = (await risposta.json()) as { stato?: string };
      richiedi(risposta.status === 200 && corpo.stato === 'ok', `fetch: stato ${risposta.status}`);

      const assente = await fetch(`${indirizzo}/non-esiste`);
      richiedi(assente.status === 404, `percorso assente: atteso 404, ottenuto ${assente.status}`);
      return `inject e richiesta reale su ${indirizzo} (porta effimera, solo loopback)`;
    } finally {
      await app.close();
    }
  });
}

export function verificaCrittografia(): Promise<EsitoVerifica> {
  return protetta('Ed25519 e SHA-256 su vettori pubblici', () => {
    const vettori = caricaVettori();
    richiedi(vettori.status.startsWith('public test fixtures'), 'vettori non marcati come fixture pubbliche');

    // RFC 8032 TEST 1: firma deterministica con noble, verifica con entrambe le librerie.
    const segreta = hexToBytes(RFC8032_TEST1.secretKeyHex);
    const pubblica = ed25519.getPublicKey(segreta);
    richiedi(bytesToHex(pubblica) === RFC8032_TEST1.publicKeyHex, 'RFC 8032: chiave pubblica derivata diversa');
    const firmaRfc = ed25519.sign(new Uint8Array(0), segreta);
    richiedi(bytesToHex(firmaRfc) === RFC8032_TEST1.signatureEmptyMessageHex, 'RFC 8032: firma diversa');
    richiedi(verificaNodeCrypto(firmaRfc, new Uint8Array(0), pubblica), 'RFC 8032: node:crypto rifiuta la firma');

    // Vettore evento P04: ID = SHA-256 dei byte pubblicati, firma Ed25519 sui byte pubblicati.
    const ev = vettori.event_vector;
    const idInput = hexToBytes(ev.id_input_hex);
    const idNoble = bytesToHex(sha256(idInput));
    const idNode = createHash('sha256').update(idInput).digest('hex');
    richiedi(idNoble === ev.event.event_id && idNode === ev.event.event_id, 'evento P04: event_id non corrisponde');

    const chiaveEvento = hexToBytes(ev.public_key_hex);
    const firmaEvento = hexToBytes(ev.event.signature);
    const byteEvento = hexToBytes(ev.signing_bytes_hex);
    richiedi(ed25519.verify(firmaEvento, byteEvento, chiaveEvento), 'evento P04: noble rifiuta la firma');
    richiedi(verificaNodeCrypto(firmaEvento, byteEvento, chiaveEvento), 'evento P04: node:crypto rifiuta la firma');
    richiedi(!ed25519.verify(firmaEvento, alteraUnByte(byteEvento), chiaveEvento), 'evento P04: firma accettata su byte alterati');
    richiedi(!verificaNodeCrypto(firmaEvento, alteraUnByte(byteEvento), chiaveEvento), 'evento P04: node:crypto accetta byte alterati');

    // Vettore voto P04.
    const vo = vettori.vote_vector;
    const byteVoto = hexToBytes(vo.signing_bytes_hex);
    const firmaVoto = hexToBytes(vo.vote.signature);
    const chiaveVoto = hexToBytes(vo.public_key_hex);
    richiedi(ed25519.verify(firmaVoto, byteVoto, chiaveVoto), 'voto P04: noble rifiuta la firma');
    richiedi(verificaNodeCrypto(firmaVoto, byteVoto, chiaveVoto), 'voto P04: node:crypto rifiuta la firma');
    richiedi(!ed25519.verify(firmaVoto, alteraUnByte(byteVoto), chiaveVoto), 'voto P04: firma accettata su byte alterati');

    return 'RFC 8032 TEST 1, event_id e firme di evento/voto P04 coerenti in @noble e node:crypto; alterazioni rifiutate';
  });
}

export async function eseguiVerificheAmbiente(): Promise<readonly EsitoVerifica[]> {
  return [
    await verificaRuntime(),
    await verificaSqlite(),
    await verificaHttp(),
    await verificaCrittografia(),
  ];
}
