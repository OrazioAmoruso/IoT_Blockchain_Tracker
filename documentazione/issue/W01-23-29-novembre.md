# W01 — Preparare ambiente eseguibile e prerequisiti del prototipo (23–29 novembre)

## Obiettivo

Passare dalle specifiche a una base eseguibile e verificata, completando i
prerequisiti per sviluppare core e acquisizione in parallelo. È il primo
incremento del piano che punta al prototipo pronto entro il **20 dicembre 2026**.
La possibile consegna del 30 dicembre deve ancora essere confermata.

## Responsabile e dipendenze

**Coordinamento:** Orazio. **Partecipanti:** Orazio e Giovanni, con revisione reciproca.
**Periodo:** 23–29 novembre 2026. **Riferimenti:** specifiche P02–P06.

Ripartizione proposta da confermare con Giovanni:

- **Giovanni:** ambiente monorepo, strumenti e verifiche d'installazione.
- **Orazio:** completamento del contratto blocco/proposta e prime prove hardware.
- **Entrambi:** revisione dei contratti, verifica dell'ambiente e decisioni sui blocchi.

Il riordino delle cartelle è già preparato localmente ma va ancora integrato su
GitHub. Questa issue coordina la settimana: i tre risultati possono avere PR
separate e, se utile, sotto-issue collegate senza introdurre dipendenze circolari.

## Criteri di completamento

### 1. Ambiente eseguibile — Giovanni, revisione Orazio

- [ ] Integrato il riordino di documentazione e cartelle del codice.
- [ ] Scelte e registrate versioni realmente disponibili e compatibili con Node;
  creati manifest npm workspaces, configurazione TypeScript strict e lockfile.
- [ ] `npm.cmd ci` su PowerShell e controlli di tipi/build eseguiti sul PC di Orazio;
  il secondo membro registra gli stessi controlli sul proprio ambiente, indicando OS.
- [ ] Disponibile un comando per le verifiche d'ambiente che eserciti realmente
  SQLite, HTTP in-process e primitive crittografiche con dati pubblici di prova.
- [ ] Build minima React/Vite verificata, senza dati di spedizione fittizi
  presentati come stato reale e senza credenziali nel bundle.
- [ ] Docker/Compose verificati e problemi del daemon registrati; il percorso di
  sviluppo locale resta utilizzabile anche prima della demo containerizzata.
- [ ] Guida di avvio e risultati dei controlli aggiornati. Nessun test è dichiarato
  superato se non è stato eseguito; gli ambienti non disponibili sono espliciti.

### 2. Contratto blocco e proposta — Orazio, revisione Giovanni

- [ ] Definiti body esatto, versione, limiti, ordinamento degli elementi e
  rappresentazione delle operazioni ammesse da P04, senza una nuova semantica implicita.
- [ ] Definiti byte canonici, calcolo hash, collegamento al blocco precedente,
  altezza, chain ID e configurazione valida all'inizio dell'altezza.
- [ ] Definita autenticazione delle proposte del solo Ente Ispettore, distinguendo
  contenuto firmato e token di trasporto; certificate e vote bindings coerenti con P04.
- [ ] Esplicitate regole di verifica, confini atomici e voto unico persistente per
  identità/rete/altezza; nessuno sblocco per timeout o cambio chiave.
- [ ] Aggiunti esempi deterministici validi/invalidi e verificato il calcolo dei byte
  e dell'hash con una procedura riproducibile; P04 e P05 aggiornate insieme.

### 3. Evidenze hardware iniziali — Orazio, revisione Giovanni

- [ ] Verificati scheda, sensore, ambiente Arduino e collegamento secondo P06.
- [ ] Registrate letture HC-SR04 con coperchio chiuso/aperto e timeout distinti,
  senza classificare un timeout come prova certa di apertura.
- [ ] Avviata la verifica di firma e memoria sul target con vettori pubblici P04;
  documentati risultati, errori o impedimenti effettivamente osservati.
- [ ] Entro il confronto del 27 novembre documentata la decisione: continuare le
  prove UNO R3 oppure valutare un'altra scheda. Se le prove non bastano, indicare
  l'esperimento successivo e il responsabile, senza dichiarare fattibilità acquisita.

## Verifica prevista

PR piccole con revisione dell'altro membro; log di installazione, typecheck,
build e test d'ambiente; esempi riproducibili del contratto; registro P06 delle
prove realmente svolte. Mai pubblicare chiavi operative o database runtime.

## Checkpoint e conclusione

- 25 novembre: mostrare primi risultati e identificare blocchi.
- 27 novembre: integrare ciò che è verificato e decidere il prossimo passo hardware.
- 29 novembre: controllare le caselle ed esplicitare gli eventuali rinvii, senza
  chiudere l'issue come completata se mancano criteri.

Risultato atteso: la settimana successiva si può iniziare la validazione locale,
il simulatore e il gateway sui contratti concordati. Questa issue non richiede
di implementare già consenso distribuito, rotazione o una dashboard completa.
