# Piano di sviluppo: 23 novembre – 20 dicembre 2026

**Aggiornamento:** 23 novembre 2026. **Obiettivo interno indicato da Orazio:**
prototipo, dimostrazione e documentazione pronti entro il 20 dicembre.
La possibile consegna del 30 dicembre è un'ipotesi da confermare, non una
scadenza ufficiale. Il piano sostituisce l'ipotesi di consegna a metà dicembre
per lo sviluppo futuro; il report e il Gantt del 22 novembre restano documenti
storici e non vengono riscritti retroattivamente.

Le date sono obiettivi di pianificazione, non attestazioni di lavoro completato.
Il carico va confermato con Giovanni in base alle disponibilità effettive.

## Stato di partenza

- P02–P06 disponibili come specifiche di riferimento.
- Relazione architetturale bilingue preparata; invio della consegna non verificato.
- Cartelle del codice predisposte con `.gitkeep`; nessun ambiente npm installato.
- Formato completo del blocco, calcolo del suo hash e autenticazione della
  proposta ancora da specificare prima del protocollo tra nodi.
- UNO R3 e HC-SR04 individuati; acquisizione, firma, memoria e recupero non provati.

## Incrementi settimanali

| Periodo | Orazio | Giovanni | Risultato verificabile condiviso |
| --- | --- | --- | --- |
| 23–29 novembre | Completa il contratto blocco/proposta con revisione reciproca; avvia prove hardware e registra i limiti | Prepara monorepo e strumenti concordati, con revisione di Orazio; definisce i primi test d'ambiente | Installazione riproducibile e verifiche di base; contratto revisionato; evidenze hardware e decisione sul passo successivo |
| 30 novembre – 6 dicembre | Validazione locale P04, sequenze, stati, persistenza di eventi e transazioni | Simulatore conforme e primo gateway con buffer/reinvii; dashboard su mock coerenti P05 | Un evento firmato attraversa simulatore, gateway e nodo locale; duplicati e input alterati gestiti; la ricezione non è presentata come finalizzazione |
| 7–13 dicembre | Quattro nodi, proponente fisso, voto durevole, certificati, recupero e rotazione delle chiavi | Integra gateway e dashboard con stati reali; avvio demo Compose e osservabilità | Percorso completo su quattro nodi, certificati verificabili e visualizzazione reale; prime prove di guasto e rotazione |
| 14–20 dicembre | Con Giovanni: corregge difetti, verifica invarianti e integra l'hardware secondo la decisione documentata | Con Orazio: consolida integrazione, test, guida e dimostrazione | Demo ripetibile, evidenze dei test, limiti aggiornati e relazione pronta; blocco delle nuove funzionalità entro il 20 |
| 21–30 dicembre, se la scadenza è confermata | Correzioni mirate e verifica della consegna | Correzioni mirate e verifica della consegna | Margine per problemi residui e invio finale; nessuna nuova funzionalità pianificata |

Gateway e dashboard possono usare mock dei contratti pubblici durante lo sviluppo
del core. La finalizzazione locale non deve essere simulata come garanzia del
protocollo distribuito. Firmware e percorso simulato rimangono distinguibili
nelle evidenze della demo.

## Ritmo di lavoro proposto

- All'inizio della settimana: scegliere un risultato principale a testa,
  dipendenze e criteri di completamento; evitare issue che mescolano più PR enormi.
- A metà settimana: mostrare l'incremento, controllare blocchi e redistribuire il
  carico. Nella prima settimana: verifica mercoledì 25 novembre.
- Venerdì: integrare quanto pronto con revisione reciproca e verifiche pertinenti.
  Il 27 novembre decidere, sulle evidenze disponibili, se continuare con UNO R3
  o pianificare una scheda alternativa; una firma spostata sul gateway richiede
  una revisione esplicita del confine di fiducia.
- Entro domenica: breve dimostrazione dell'incremento, aggiornamento di issue e
  piano. Primo controllo conclusivo: 29 novembre.
- Registrare subito i blocchi. Se un'attività critica slitta, ridurre la portata
  della settimana o spostare lavoro tra i due, preservando validazione, voto
  persistente e distinzione fra ricezione e finalizzazione.

## Criteri per essere pronti il 20 dicembre

- [ ] Installazione e avvio documentati e ripetibili dagli ambienti verificati.
- [ ] Caso P02 completo con quattro nodi, firme e storico verificabile.
- [ ] Voti persistenti, commit atomici e progressivi contigui verificati.
- [ ] Duplicati, alterazioni, riordino, riavvii, quorum insufficiente e indisponibilità
  del proponente verificati con esiti documentati.
- [ ] Rotazione delle chiavi e verifica storica dimostrate secondo P04.
- [ ] Gateway e dashboard mostrano stati reali, attese e limiti del sistema.
- [ ] Percorso hardware provato oppure alternativa e limiti concordati e dichiarati.
- [ ] Demo, relazione, istruzioni e materiali finali revisionati da entrambi.

L'[issue della prima settimana](issue/W01-23-29-novembre.md) è un testo pronto
da copiare su GitHub; il file non implica che l'issue remota sia già stata aperta.
