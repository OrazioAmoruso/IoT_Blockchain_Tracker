/**
 * Scenari deterministici per il profilo `hc_echo_us` (P06): durata grezza
 * dell'eco in microsecondi, interi 0–30000, 0 = timeout / nessun eco completo.
 *
 * Gli intervalli riproducono le misure H1 registrate in
 * firmware/prove_p06/decisione_hardware_p06.md. Il simulatore produce solo
 * valori grezzi: non decide se il contenitore è aperto (P02/P06).
 */
export const hcEchoProfile = {
  id: 'hc_echo_us',
  min: 0,
  max: 30000,
  timeoutValue: 0,
} as const;

export type ReadingKind = 'closed' | 'open' | 'timeout';

const ranges: Record<Exclude<ReadingKind, 'timeout'>, readonly (readonly [number, number])[]> = {
  closed: [[876, 985]],
  open: [[3121, 3121], [8138, 8289]],
};

/** Generatore pseudo-casuale deterministico (mulberry32): stessi semi, stessi valori. */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function valueFor(kind: ReadingKind, random: () => number): number {
  if (kind === 'timeout') return hcEchoProfile.timeoutValue;
  const options = ranges[kind];
  const [min, max] = options[Math.floor(random() * options.length)] ?? options[0]!;
  return min + Math.floor(random() * (max - min + 1));
}

/** Scenario dimostrativo: chiuso, apertura prolungata, un timeout, di nuovo chiuso. */
export const demoScenario: readonly ReadingKind[] = [
  'closed', 'closed', 'closed', 'closed',
  'open', 'open', 'open',
  'timeout',
  'closed', 'closed',
];

/** Valori dello scenario, riproducibili a parità di seme. */
export function scenarioValues(kinds: readonly ReadingKind[], seed: number): number[] {
  const random = createRandom(seed);
  return kinds.map((kind) => valueFor(kind, random));
}
