import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { canonicalize } from '@iotbt/shared/canonical';
import { parseEvent } from '@iotbt/shared/events';
import { ActorsFileError, actorFor, defaultActorsPath, findActorsFile, loadActorsFile } from './actors.ts';
import type { ActorsFile } from './actors.ts';
import { shipmentCollected, shipmentCreated, shipmentReceived } from './events.ts';
import { Outbox } from './outbox.ts';
import { readShipment, sendToAllNodes } from './send.ts';
import type { SendResult } from './send.ts';

/**
 * Client degli attori organizzativi (Produttore, Trasportatore, Magazzino):
 * firma creazione, presa in carico e ricezione della spedizione e le invia ai
 * quattro nodi (P02, P04 §4, P05 §3.2).
 *
 * Uso dalla radice del repository:
 *   npm.cmd run lifecycle -w @iotbt/simulator -- create --device DEV-ESP32 --session SESSION-001
 *   npm.cmd run lifecycle -w @iotbt/simulator -- collect
 *   npm.cmd run lifecycle -w @iotbt/simulator -- receive --final auto
 *   npm.cmd run lifecycle -w @iotbt/simulator -- status
 */

const usage = `Uso: lifecycle <create|collect|receive|status> [opzioni]

  create   --device <id> --session <id> [--container CONT-001] [--profile hc_echo_us]
  collect
  receive  --final <N|auto> [--session <id>]
  status

Opzioni comuni:
  --actors <file>     default: ${defaultActorsPath} (cercato risalendo dalla cartella corrente)
  --shipment <id>     default: shipment_id del file attori
  --replace           firma un nuovo evento anche se ne esiste già uno diverso nell'outbox
`;

class UsageError extends Error {}

function print(results: readonly SendResult[]): boolean {
  for (const result of results) {
    const http = result.httpStatus === null ? '---' : String(result.httpStatus);
    console.log(`  ${result.nodeId.padEnd(4)} ${http}  ${result.outcome.padEnd(11)} ${result.detail}`);
  }
  return results.some((result) => result.outcome === 'RECEIVED' || result.outcome === 'DUPLICATE');
}

function payloadOf(line: string): Record<string, unknown> {
  return parseEvent(line).body.payload as Record<string, unknown>;
}

async function main(argv: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      actors: { type: 'string' },
      shipment: { type: 'string' },
      device: { type: 'string' },
      session: { type: 'string' },
      container: { type: 'string', default: 'CONT-001' },
      profile: { type: 'string', default: 'hc_echo_us' },
      final: { type: 'string' },
      replace: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const command = positionals[0];
  if (values.help || command === undefined) {
    console.log(usage);
    return command === undefined && !values.help ? 2 : 0;
  }

  // npm -w esegue nella cartella del pacchetto: si cerca anche da quella di partenza (INIT_CWD).
  const actorsPath = values.actors
    ?? findActorsFile([process.env['INIT_CWD'] ?? process.cwd(), process.cwd()]);
  if (actorsPath === undefined) {
    throw new UsageError(`File attori non trovato: esegui prima "node scripts/init-demo.mjs" oppure passa --actors <file>.`);
  }
  const file: ActorsFile = loadActorsFile(actorsPath);
  const shipmentId = values.shipment ?? file.shipmentId;
  const outbox = new Outbox(join(dirname(actorsPath), 'outbox'));
  const common = { chainId: file.chainId, shipmentId, timestampMs: Date.now() };

  if (command === 'status') {
    console.log(`Spedizione ${shipmentId} (vista locale dei nodi, non finalizzata):`);
    for (const node of file.nodes) {
      const view = await readShipment(node, shipmentId);
      console.log(`  ${node.nodeId.padEnd(4)} ${view.state.padEnd(18)} ultima lettura applicata: ${view.lastSequence ?? '-'}`);
    }
    return 0;
  }

  let eventType: string;
  let line: string;
  let existing: string | undefined;

  if (command === 'create') {
    if (values.device === undefined || values.session === undefined) throw new UsageError('create richiede --device e --session.');
    eventType = 'SHIPMENT_CREATED';
    const producer = actorFor(file, 'PRODUCER');
    const fresh = shipmentCreated(producer, common, {
      containerId: values.container,
      carrierId: actorFor(file, 'CARRIER').authorId,
      warehouseId: actorFor(file, 'WAREHOUSE').authorId,
      deviceId: values.device,
      sessionId: values.session,
      measurementProfileId: values.profile,
    });
    existing = outbox.load(shipmentId, eventType);
    const same = existing !== undefined && canonicalize(payloadOf(existing)) === canonicalize(fresh.event.body.payload);
    line = existing !== undefined && (same || !values.replace) ? existing : fresh.line;
    if (existing !== undefined && !same && !values.replace) {
      throw new UsageError('Esiste già una creazione diversa per questa spedizione nell\'outbox: usa --replace solo se è voluto.');
    }
  } else if (command === 'collect') {
    eventType = 'SHIPMENT_COLLECTED';
    existing = outbox.load(shipmentId, eventType);
    line = existing ?? shipmentCollected(actorFor(file, 'CARRIER'), common).line;
  } else if (command === 'receive') {
    eventType = 'SHIPMENT_RECEIVED';
    const warehouse = actorFor(file, 'WAREHOUSE');
    const created = outbox.load(shipmentId, 'SHIPMENT_CREATED');
    const sessionId = values.session ?? (created === undefined ? undefined : String(payloadOf(created)['session_id']));
    if (sessionId === undefined) throw new UsageError('receive richiede --session (creazione non presente nell\'outbox).');
    let finalSequence: number;
    if (values.final === 'auto') {
      // N lo dichiara il Magazzino: si parte dalla vista locale del suo nodo, o del primo raggiungibile.
      const preferred = [...file.nodes].sort((a, b) => Number(b.nodeId === warehouse.authorId) - Number(a.nodeId === warehouse.authorId));
      let found: number | null = null;
      for (const node of preferred) {
        const view = await readShipment(node, shipmentId);
        if (view.lastSequence !== null && view.lastSequence > 0) {
          found = view.lastSequence;
          console.log(`Progressivo finale letto da ${node.nodeId}: ${found}`);
          break;
        }
      }
      if (found === null) throw new UsageError('Nessun nodo riporta letture applicate: indica --final <N>.');
      finalSequence = found;
    } else if (values.final !== undefined && /^[1-9][0-9]{0,9}$/.test(values.final) && Number(values.final) <= 0xffffffff) {
      finalSequence = Number(values.final);
    } else {
      throw new UsageError('receive richiede --final <N> (intero ≥ 1) oppure --final auto.');
    }
    const fresh = shipmentReceived(warehouse, common, { sessionId, finalSequenceNumber: finalSequence });
    existing = outbox.load(shipmentId, eventType);
    const same = existing !== undefined && canonicalize(payloadOf(existing)) === canonicalize(fresh.event.body.payload);
    if (existing !== undefined && !same && !values.replace) {
      throw new UsageError(`Esiste già una ricezione con N=${String(payloadOf(existing)['final_sequence_number'])}: usa --replace solo se è voluto.`);
    }
    line = existing !== undefined && same ? existing : fresh.line;
  } else {
    throw new UsageError(`Comando sconosciuto: ${command}`);
  }

  if (line !== existing) outbox.save(shipmentId, eventType, line);
  const eventId = parseEvent(line).event_id;
  console.log(`${eventType} ${shipmentId} · event_id ${eventId.slice(0, 16)}…${existing === line ? ' (ritrasmissione dell\'evento già firmato)' : ''}`);
  const accepted = print(await sendToAllNodes(file.nodes, line));
  if (!accepted) console.log('Nessun nodo ha conservato l\'evento: è salvato nell\'outbox, rilancia lo stesso comando per ritrasmetterlo.');
  return accepted ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error: unknown) {
  if (error instanceof UsageError || error instanceof ActorsFileError) {
    console.error(error.message);
  } else {
    console.error(error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 2;
}
