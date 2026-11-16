# P02 — Caso dimostrativo, eventi e stati della spedizione

**Referente:** Orazio Amoruso. **Revisore:** Giovanni Natilla.
**Stato:** specifica di riferimento integrata in `main`; comportamento da implementare e verificare.

Questo documento sviluppa la [bozza della demo](../BOZZA_DEMO.md) e delimita
il comportamento applicativo. L'architettura approvata dai tutor resta il
riferimento; le regole applicative introdotte qui costituiscono il riferimento P02.
Non sono descritti componenti già implementati o test già eseguiti.

## 1. Obiettivo e confini

Seguire una spedizione dall'inserimento da parte del produttore alla ricezione
in magazzino, registrando nel frattempo le letture di un dispositivo associato
al contenitore. Le letture permettono di segnalare una possibile apertura.

Il caso minimo usa una spedizione, un contenitore, un dispositivo e una sessione
di acquisizione. L'identità dei partecipanti e la chiave del dispositivo sono
autorizzate nella configurazione iniziale condivisa. La creazione della spedizione
associa un dispositivo già autorizzato: non registra arbitrariamente nuove chiavi.

La demo deve rendere osservabili attribuzione degli eventi, ordinamento del
flusso, finalizzazione con almeno tre firme e verifica indipendente dei nodi.
Non certifica la verità fisica delle misure né garantisce l'inclusione degli eventi.

## 2. Attori e responsabilità

| Attore/componente | Responsabilità nel caso d'uso |
| --- | --- |
| Produttore | Crea la spedizione e associa il dispositivo e la sessione autorizzata |
| Trasportatore | Registra la presa in carico della spedizione assegnata |
| Magazzino destinatario | Registra la ricezione della spedizione assegnata |
| Ente Ispettore | Propone i blocchi; consulta lo storico e gli eventuali ritardi |
| Dispositivo | Produce le letture firmate della sessione associata |
| Gateway | Conserva e inoltra i contenuti firmati a tutti i nodi, con retry |
| Quattro validatori | Controllano autonomamente eventi e proposte e verificano i certificati |
| Dashboard | Mostra stati logistici, letture, anomalie e stato osservato dei nodi |

Le quattro organizzazioni sono anche validatori. Questo ruolo non le autorizza
a produrre qualsiasi evento applicativo. Il proponente non firma al posto del
dispositivo, del trasportatore o del magazzino. Per ora sono previste consultazioni
tramite dashboard, senza introdurre ulteriori ruoli utente o un sistema completo
di autenticazione delle persone.

## 3. Contenuto degli eventi

Ogni evento vincola almeno versione dello schema, rete, ID dell'evento,
ID della spedizione, identità dell'autore, tipo, timestamp e payload alla firma.
Per le letture sono obbligatori anche dispositivo, sessione e progressivo.
Nomi dei campi, codifiche, costruzione dell'ID e byte firmati sono definiti in
[P04](eventi_firme.md): questa sezione ne descrive il significato applicativo.

| Tipo | Autore autorizzato | Payload applicativo minimo |
| --- | --- | --- |
| `SHIPMENT_CREATED` | Produttore configurato | ID contenitore, produttore, trasportatore, magazzino, dispositivo e sessione associati |
| `SHIPMENT_COLLECTED` | Trasportatore assegnato nella creazione | Riferimento alla spedizione; nessun cambio dei soggetti assegnati |
| `SENSOR_READING` | Dispositivo associato | Sessione, progressivo e valore della misura secondo il sensore scelto |
| `SHIPMENT_RECEIVED` | Magazzino assegnato nella creazione | Sessione e ultimo progressivo atteso per la chiusura del flusso |

Gli identificativi devono essere presenti e validi; una spedizione già creata
non può essere ricreata o riassegnata attraverso una seconda creazione.
Il tipo della misura, l'unità e la regola che la interpreta come possibile
apertura sono descritti nel [piano P06](piano_hardware.md): HC-SR04 con profilo
`hc_echo_us`, durata grezza dell'eco e 0 per timeout. Non è una misura diretta
“aperto/chiuso”; montaggio e interpretazione devono essere verificati.

La firma sulla sorgente è l'obiettivo. Se la prova hardware imponesse la firma
sul gateway, sarà necessaria una revisione esplicita del confine di fiducia:
l'attribuzione sarebbe al gateway e non al dispositivo.

## 4. Stati e transizioni logistiche

Lo stato applicativo cambia solo dopo la finalizzazione dell'evento pertinente.
Ricevere una richiesta HTTP non modifica lo stato logistico confermato.

```mermaid
stateDiagram-v2
    [*] --> CREATA: SHIPMENT_CREATED
    CREATA --> IN_TRASPORTO: SHIPMENT_COLLECTED
    IN_TRASPORTO --> RICEVUTA: SHIPMENT_RECEIVED
    RICEVUTA --> [*]
```

| Evento | Precondizioni sullo stato confermato | Effetto dopo finalizzazione |
| --- | --- | --- |
| Creazione | ID spedizione non esistente; soggetti e dispositivo autorizzati; associazione non in conflitto | Crea la spedizione in `CREATA` e ne fissa le associazioni |
| Presa in carico | Spedizione `CREATA`; firma del trasportatore assegnato | Passa a `IN_TRASPORTO` |
| Lettura | Spedizione `IN_TRASPORTO`; dispositivo/sessione corretti; progressivo successivo a quello confermato | Aggiunge la lettura; mantiene `IN_TRASPORTO` |
| Ricezione | Spedizione `IN_TRASPORTO`; firma del magazzino assegnato; flusso completo fino al progressivo finale dichiarato | Passa a `RICEVUTA` e chiude il flusso applicativo |

Le transazioni nello stesso blocco si valutano nell'ordine su uno stato
temporaneo. Una presa in carico può precedere letture nello stesso blocco;
l'ordine inverso non soddisfa le precondizioni. Un blocco invalido non deve
produrre applicazioni parziali.

Il timestamp dichiarato non sostituisce queste regole e non determina da solo
l'ammissibilità di una transizione. La storia applicativa segue l'ordine finalizzato.

## 5. Sessione, letture tardive e chiusura

Per delimitare la demo è prevista una sola sessione autorizzata, associata alla
spedizione durante la creazione, con progressivi a partire da 1. Le letture
iniziano dopo la presa in carico finalizzata. Le regole di autorizzazione
della sessione e persistenza del contatore sono specificate in P04 e pianificate
per la verifica sul dispositivo in P06.
Un riavvio non autorizza a ripartire da 1 o ad aprire una sessione arbitraria.

Alla fine dell'acquisizione, il magazzino prepara la ricezione indicando il
progressivo finale N, maggiore o uguale a 1. Prima della finalizzazione della
ricezione devono risultare confermate tutte le letture da 1 a N. Se mancano
letture, la ricezione resta in attesa. Se sono già confermate letture oltre N,
la richiesta non è coerente con lo stato e non può essere finalizzata.

Questo consente a letture consegnate in ritardo di arrivare prima della chiusura
logica senza dichiararle invalide solo per il ritardo di rete. Dopo la chiusura:

- il reinvio identico di un evento già finalizzato è idempotente;
- una nuova lettura non può estendere il flusso chiuso;
- un evento non accettato non viene eliminato silenziosamente: lo stato e la
  motivazione devono essere osservabili dal mittente.

Il valore N è una dichiarazione del magazzino, non una prova crittografica
dell'assenza di altre misure. Il ledger non può rilevare una coda mai consegnata
che venga omessa da tale dichiarazione. Non si introduce in P02 una firma di
chiusura del dispositivo: un'eventuale garanzia più forte richiederebbe una
decisione esplicita e un'estensione del protocollo applicativo.

## 6. Letture, anomalie e stato di elaborazione

Questi tre concetti devono essere mostrati separatamente:

- **Stato logistico:** `CREATA`, `IN_TRASPORTO`, `RICEVUTA`.
- **Lettura/anomalia:** la lettura è un dato firmato; la possibile apertura è
  un risultato dell'interpretazione. Non cambia lo stato logistico e non richiede
  un quinto evento minimo nel ledger. La politica di analisi è documentata e
  può cambiare senza invalidare le letture storiche.
- **Elaborazione dell'evento:** ricevuto e conservato localmente, pendente,
  in attesa di un predecessore, finalizzato oppure rifiutato con motivazione.
  P05 distingue `RECEIVED`, `WAITING_PREDECESSOR`, `WAITING_DEPENDENCY`,
  `FINALIZED` e `REJECTED`; questi stati sono locali al nodo.

Una lettura futura rispetto al progressivo atteso può essere conservata in
attesa. Una firma alterata non diventa invece valida aspettando un predecessore.
Anche le transizioni ricevute prima delle proprie dipendenze possono essere
conservate in attesa, ma non votate finché le precondizioni non sono soddisfatte.
Una transizione definitivamente incompatibile con lo stato non viene applicata.

Tutte le letture previste dal campionamento vengono inoltrate, comprese quelle
non anomale. Un allarme su dati solo pendenti deve essere presentato come
provvisorio, distinto dall'analisi dello storico finalizzato. Ritardo di inclusione
e possibile apertura sono segnalazioni differenti.

## 7. Percorso dimostrativo completo

1. Avviare i quattro nodi con lo stesso genesis e mostrare lo storico verificato.
2. Il produttore firma la creazione di `SPED-001` e la invia ai quattro nodi.
3. Mostrare la finalizzazione e la spedizione in stato `CREATA`.
4. Il trasportatore assegnato firma la presa in carico; dopo finalizzazione
   la spedizione risulta `IN_TRASPORTO`.
5. Il simulatore o il dispositivo produce letture numerate. Il gateway conserva
   e invia ogni evento, distinguendo ricezione locale e finalizzazione.
6. Simulare o provocare un'apertura e mostrare la relativa misura e segnalazione.
7. Consultare un blocco finalizzato, il collegamento al precedente e le almeno
   tre identità firmatarie. Mostrare la convergenza dei nodi raggiungibili.
8. Terminare l'acquisizione; il magazzino dichiara il progressivo finale e firma
   la ricezione. Attendere il recupero delle eventuali letture mancanti.
9. Finalizzare la ricezione e mostrare `RICEVUTA`, storico e certificati.

Questo è il percorso atteso, subordinato a proponente collaborativo e quorum
disponibile. Non promette un termine massimo garantito per la finalizzazione.

## 8. Esempi per la verifica

Ogni scenario parte da una configurazione coerente e specifica i prerequisiti.
Gli esiti sono attesi, non risultati di esecuzioni già effettuate.

| Caso | Input e prerequisiti | Esito atteso |
| --- | --- | --- |
| V1 — percorso completo | Creazione, presa in carico, letture 1–3 e ricezione con N=3; firme corrette | `CREATA → IN_TRASPORTO → RICEVUTA`, storico verificabile |
| V2 — consegna fuori ordine | In trasporto, lettura 1 confermata; arrivano 3 e poi 2 | 3 attende; 2 e 3 possono essere finalizzate nell'ordine |
| V3 — reinvio | Stesso identico evento inviato due volte | Una sola applicazione, stato coerente restituito al mittente |
| V4 — ricezione anticipata in rete | In trasporto, confermata 1; ricezione N=3 prima di 2 e 3 | Ricezione in attesa; finalizzabile dopo 2 e 3 |
| I1 — autore errato | Produttore firma una presa in carico | Rifiuto per ruolo non autorizzato |
| I2 — contenuto alterato | Modifica del valore dopo la firma | Rifiuto della firma non valida |
| I3 — creazione duplicata | Nuovo evento di creazione per un ID già esistente | Rifiuto della nuova creazione; distinto dal reinvio identico |
| I4 — transizione incompatibile | Nuova presa in carico per spedizione già `RICEVUTA` | Nessuna regressione di stato; rifiuto |
| I5 — predecessore saltato nel blocco | Proposta include lettura 3 quando l'ultima confermata è 1 e manca 2 | Proposta non votabile; 3 può restare pendente |
| I6 — dispositivo/sessione errati | Lettura firmata da una chiave nota ma non associata alla spedizione/sessione | Rifiuto per associazione non autorizzata |
| I7 — chiusura incoerente | Già confermate letture fino a 4; ricezione con N=3 | Ricezione non valida sullo stato confermato |
| I8 — estensione dopo chiusura | Ricezione N=3 finalizzata; nuova lettura 4 | Rifiuto dell'estensione; reinvio delle letture storiche resta idempotente |

Le verifiche di voto persistente, certificati, guasti, censura e rotazione delle
chiavi restano obblighi del piano generale; P02 non ne rispecifica il protocollo.

## 9. Primo incremento ed esclusioni

Il primo incremento applicativo usa dati simulati e verifica il contratto degli
eventi e le regole locali di stato. Non va presentato come sistema distribuito
completo finché rete, voti e certificati non sono implementati e verificati.

Non rientrano in tale primo incremento:

- integrazione fisica e dashboard completa, sviluppate negli incrementi successivi;
- replica sui quattro nodi e rotazione delle chiavi, pianificate nel percorso
  del progetto e non eliminate dallo scope finale;
- spedizioni multiple concorrenti, riassegnazioni, resi, annullamenti e riaperture;
- sessioni sostitutive o recupero automatico dopo perdita del contatore;
- GPS, pagamenti, applicazioni mobili e gestione completa di utenti finali;
- blockchain pubbliche, token, broker esterni ed elezione automatica del proponente.

La prova hardware va avviata presto in parallelo al primo incremento software:
escludere l'integrazione completa dall'incremento non significa rinviare la verifica
di fattibilità della firma.

## 10. Revisione e dipendenze

Le scelte di riferimento da mantenere coerenti nelle revisioni sono:

- i quattro eventi, le tre fasi logistiche e le autorizzazioni;
- il monitoraggio limitato al trasporto e la chiusura con progressivo finale N;
- il limite della dichiarazione del magazzino sulle letture finali non osservate;
- il trattamento delle dipendenze mancanti e delle richieste tardive;
- il perimetro del primo incremento e le esclusioni.

P04 definisce schema firmato e regole di sessione; P05 definisce gli stati
e i contratti HTTP; P06 identifica il sensore e pianifica la verifica hardware. L'eventuale
modifica di queste scelte deve mantenere coerenti gli esempi e il percorso demo.

**Tracciamento delle revisioni:** cronologia Git e pull request; l'integrazione
documentale non equivale a prova dell'implementazione o approvazione specifica dei tutor.
