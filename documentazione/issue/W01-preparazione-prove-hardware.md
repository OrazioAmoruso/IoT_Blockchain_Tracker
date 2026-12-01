# Preparare le prove hardware P06 e verificare P04 su PC

**Responsabile:** Orazio Amoruso. **Revisore:** Giovanni Natilla.
**Collegamento:** [W01, punto 3](W01-23-29-novembre.md#3-evidenze-hardware-iniziali--orazio-revisione-giovanni), [piano P06](../specifiche/piano_hardware.md), [vettori P04](../specifiche/vettori_p04.json).

## Attività da completare

- [ ] Preparare lo sketch diagnostico H1 con TRIG su D9, ECHO su D10, timeout di 30.000 µs e intervallo tra misure superiore a 60 ms. Predisporre il CSV per 10 cicli chiuso/aperto e per la prova con bersaglio assente o inclinato. Registrare la condizione osservata e l'esito della misura in colonne distinte. Conservare i timeout come `echo_us=0, esito=timeout`.
- [ ] Verificare su PC il vettore pubblico `event_vector` di P04 con `node:crypto`. Ricostruire il body canonico, confrontare SHA-256 e ID evento, confrontare i byte da firmare e verificare la firma attesa. Salvare comando, versione Node ed esito.
- [ ] Preparare lo sketch minimo H2–H3 per ricostruire ID e byte da firmare e calcolare la firma Ed25519 sul target. Registrare versioni di toolchain, core AVR e libreria. Tentare la compilazione per Arduino Uno e salvare il log con flash e SRAM statica oppure l'errore osservato. La prova su PC e la compilazione valgono come evidenze preparatorie. Il margine di stack durante la firma richiede una misura sul dispositivo.
- [ ] Al confronto del **27 novembre**, registrare con Giovanni gli esiti e la decisione motivata tra continuare le prove su UNO R3 e valutare un'altra scheda. Se le evidenze sono insufficienti, indicare il primo esperimento mancante e assegnarlo a Orazio. Mantenere la fattibilità del firmware integrato da verificare.

## Prossimo esperimento su banco

Orazio esegue H0–H1, verifica scheda e cablaggio e acquisisce le letture HC-SR04. Poi carica lo sketch H2–H3, cattura l'output seriale e confronta ID, byte firmati e firma con P04. Giovanni rivede misure grezze, log di compilazione e verifica della firma su PC. I timeout indicano una misura indisponibile. La valutazione dell'apertura usa le condizioni annotate e il confronto delle letture valide.

Questa issue si chiude con gli sketch, il CSV predisposto, i risultati delle verifiche su PC, il log di compilazione o l'impedimento osservato e la decisione del 27 novembre. Le caselle hardware di W01 si aggiornano quando sono disponibili le rispettive evidenze sul dispositivo.
