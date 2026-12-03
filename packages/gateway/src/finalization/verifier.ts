import type { SignedEvent } from '@iotbt/shared/events';
import type { FinalizationRef, NodeClient } from '../delivery/node_client.ts';

/**
 * Verifica di una prova di finalizzazione (P05 §3.3, §6.1.4–5): recuperare
 * blocco e certificato, verificare firme e chiavi attive a quell'altezza
 * ricostruite dal genesis, e controllare che l'evento sia nella posizione indicata.
 *
 * Solo un esito `VERIFIED` autorizza il gateway a liberare il payload.
 */
export type VerificationResult =
  | { readonly kind: 'VERIFIED' }
  | { readonly kind: 'NOT_VERIFIED'; readonly reason: string };

export interface FinalizationVerifier {
  verify(input: {
    readonly event: SignedEvent;
    readonly reference: FinalizationRef;
    readonly source: NodeClient;
  }): Promise<VerificationResult>;
}

/**
 * Verificatore predefinito della fase 2A: non conferma mai.
 *
 * Le funzioni di verifica di blocchi, certificati e storico delle chiavi sono
 * previste in @iotbt/shared (W03-A). Fino ad allora il gateway conserva ogni
 * evento: conservare troppo a lungo è ammesso, cancellare senza prova no.
 */
export const unavailableVerifier: FinalizationVerifier = {
  async verify() {
    return { kind: 'NOT_VERIFIED', reason: 'VERIFIER_NOT_AVAILABLE' };
  },
};
