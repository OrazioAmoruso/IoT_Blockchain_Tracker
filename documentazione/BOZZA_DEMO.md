# Demo minima — bozza per il confronto del team

**Stato: bozza storica preparatoria, superata dalle specifiche P02–P06.**
Per le regole correnti consultare [caso_uso.md](specifiche/caso_uso.md),
[eventi_firme.md](specifiche/eventi_firme.md), [api.md](specifiche/api.md)
e [piano_hardware.md](specifiche/piano_hardware.md). Le domande e i riferimenti
al futuro sotto conservano il contesto iniziale; non costituiscono un secondo
elenco di decisioni ancora da prendere. Nessuna funzionalità è dichiarata implementata.

## Storia da mostrare

Un produttore prepara una spedizione e associa un dispositivo al contenitore.
Il trasportatore prende in carico la spedizione. Durante il trasporto il
dispositivo registra letture che consentono di rilevare una possibile apertura.
Il magazzino registra la ricezione. I quattro partecipanti condividono gli
eventi finalizzati e possono verificarne firme e certificati.

Il caso minimo riguarda una spedizione e un dispositivo. Più spedizioni,
geolocalizzazione e sensori aggiuntivi non sono necessari alla prima demo.

## Eventi applicativi candidati

| Evento proposto | Origine | Effetto proposto |
| --- | --- | --- |
| Creazione spedizione | Produttore | Registra la spedizione e l'associazione al dispositivo |
| Presa in carico | Trasportatore | Avvia la fase di trasporto |
| Lettura del sensore | Dispositivo | Aggiunge una misura al flusso, senza cambiare lo stato logistico |
| Ricezione | Magazzino | Conclude il percorso logistico dimostrativo |

L'Ente Ispettore propone i blocchi ma non firma al posto dell'autore degli eventi.
Le autorizzazioni effettive dovranno essere specificate insieme al team.

## Stati logistici candidati

`CREATA → IN_TRASPORTO → RICEVUTA`

L'apertura del contenitore è un'osservazione/anomalia separata dallo stato
logistico: un allarme non implica da solo che la spedizione sia terminata.
Le letture non devono essere filtrate dal gateway in base alla loro gravità.

## Scenario ordinario

1. Mostrare i quattro nodi sullo stesso storico iniziale.
2. Registrare creazione e presa in carico della spedizione.
3. Produrre letture numerate da simulatore, poi dal dispositivo quando verificato.
4. Mostrare ricezione locale, attesa e finalizzazione come condizioni distinte.
5. Aprire il contenitore e osservare le letture e l'eventuale segnalazione.
6. Mostrare un blocco con almeno tre firme valide distinte e la replica sui nodi.
7. Registrare la ricezione e consultare lo storico della spedizione.

La firma autentica il messaggio rispetto alla chiave, non dimostra l'apertura
fisica. La modalità di rilevamento dipenderà dal sensore realmente disponibile.

## Scenari da aggiungere per incrementi

| Esperimento | Comportamento atteso |
| --- | --- |
| Reinvio dello stesso evento | Nessuna doppia applicazione |
| Modifica del payload dopo la firma | Rifiuto dell'evento alterato |
| Invio di 1 e 3, poi di 2 nella stessa sessione | 3 attende il predecessore; finalizzazione contigua |
| Riavvio dopo un voto | Rifiuto di un hash diverso alla stessa rete e altezza |
| Arresto di un non proponente | Possibile avanzamento con gli altri tre, se collaborano e i voti lo consentono |
| Arresto del proponente | Nessuna nuova proposta; nessuna sostituzione automatica |
| Omissione di un flusso osservato | Segnalazione del ritardo, senza inclusione forzata |
| Rotazione nel blocco H | Vecchia chiave per H, nuova da H+1, verifica storica preservata |

Questa tabella aiuta a costruire la demo; il piano completo di validazione
approvato resta il riferimento e include ulteriori casi di guasto e abuso.

## Decisioni da prendere con Giovanni

- Accettare o modificare i tre stati e i quattro tipi di evento proposti.
- Stabilire chi associa il dispositivo e quando possono iniziare/terminare le letture.
- Definire il comportamento per letture ricevute dopo la ricezione della spedizione:
  il ritardo di consegna non rende automaticamente falsa o invalida una lettura.
- Identificare il sensore del kit e il significato fisico della misura.
- Distinguere il flusso numerato del dispositivo dagli eventi firmati dagli attori;
  definire separatamente le regole di replay e ordinamento di questi ultimi.
- Definire apertura autorizzata delle sessioni, persistenza del contatore e riavvio.
- Decidere quali parti mostrare nel primo incremento e quali aggiungere dopo.

## Quando chiudere la issue sul caso d'uso

Dopo l'accordo, consolidare la specifica in `specifiche/caso_uso.md`, includendo
permessi, condizioni delle transizioni ed esempi validi e invalidi. Una discussione
o questa bozza, da sole, non completano la issue.
