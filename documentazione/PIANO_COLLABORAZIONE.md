# Divisione del lavoro e prime issue

Il team ha organizzato il lavoro e integrato le specifiche P02–P06 in `main`.
Le responsabilità sotto costituiscono il riferimento per la collaborazione.
Le disponibilità settimanali restano da concordare. Dal 23 novembre l'obiettivo
interno indicato da Orazio è essere pronti entro il 20 dicembre; la possibile
consegna finale del 30 dicembre resta da confermare.

**Consegna architetturale prevista:** **22 novembre 2026, ore 23:59**.
La relazione è preparata in `consegna22/`; l'invio effettivo non è verificato.
Il [piano di sviluppo](PIANO_SVILUPPO.md) descrive le quattro settimane fino al
20 dicembre e il margine successivo. L'[issue W01](issue/W01-23-29-novembre.md)
è pronta da copiare su GitHub, non è una issue remota già creata.

## Responsabilità

| Ambito | Referente | Revisore |
| --- | --- | --- |
| Architettura, core blockchain e protocollo | Orazio | Giovanni |
| Persistenza dei nodi e rotazione delle chiavi | Orazio | Giovanni |
| Firmware, sensore e firma sul dispositivo | Orazio | Giovanni |
| Gateway, buffer persistente e reinvii HTTP | Giovanni | Orazio |
| Simulatore conforme al formato degli eventi | Giovanni | Orazio |
| Dashboard e monitoraggio dei nodi | Giovanni | Orazio |
| Integrazione, test dimostrativi, relazione e presentazione | Entrambi | Revisione reciproca |

Il referente coordina e realizza l'ambito; l'altro ne comprende le interfacce
e verifica le modifiche. La distribuzione è iniziale: il carico sul core e
sull'hardware va rivalutato a ogni incremento.

Il dispositivo produce gli eventi; il gateway ne conserva e trasporta i contenuti
firmati senza modificarli. Il simulatore segue lo stesso contratto. Il core
espone lo stato necessario a gateway e dashboard attraverso API concordate.

## Metodo di lavoro

- Una issue per risultato verificabile e una attività principale in corso a testa.
- Branch per attività e pull request verso `main`, revisionata dall'altro.
- Un breve confronto settimanale e confronto aggiuntivo quando cambiano i contratti.
- Specifiche condivise prima delle implementazioni dipendenti.
- Nessuna issue chiusa solo perché esiste codice: verifiche e documentazione
  pertinenti devono essere disponibili.

## Stato dei traguardi

Le specifiche iniziali sono raccolte nell'[indice corrente](specifiche/README.md).
P02–P06 sono integrate come base documentale; il codice applicativo e le prove
hardware non sono stati eseguiti. I criteri sotto descrivono le attività originarie:
le caselle non sono una copia sincronizzata dello stato delle issue GitHub.
L'integrazione di un documento non certifica ogni criterio sperimentale.

La progettazione architetturale è raccolta nella relazione del 22 novembre.
Dal 23 novembre si prepara l'ambiente eseguibile, si completano i contratti del
protocollo e si avviano le prove hardware, distinte dalla sola preparazione P06.


## P01 — Concordare responsabilità e disponibilità del team

**Referente:** Orazio. **Partecipazione:** Giovanni. **Dipendenze:** nessuna.

**Obiettivo:** concordare una divisione sostenibile e il primo traguardo.

- [ ] Entrambi confermano o correggono la tabella delle responsabilità.
- [ ] Registrate disponibilità settimanali e scadenza finale effettiva.
- [ ] Concordati momento di allineamento e modalità di revisione.
- [ ] Entrambi hanno accesso al repository e verificano il flusso di collaborazione.

**Risultato:** aggiornamento di questo piano tramite pull request condivisa.

## P02 — Definire caso dimostrativo, eventi e stati della spedizione

**Referente:** Orazio. **Revisore:** Giovanni. **Dipendenze:** P01.

**Obiettivo:** delimitare il comportamento applicativo minimo del prototipo.

- [ ] Descritto un percorso dimostrativo dall'avvio alla conclusione della spedizione.
- [ ] Elencati eventi minimi, contenuto e attori autorizzati a produrli.
- [ ] Definiti stati e transizioni ammesse, distinguendo letture e anomalie.
- [ ] Inclusi esempi validi e invalidi e funzionalità escluse dal primo incremento.

**Risultato disponibile:** [caso_uso.md](specifiche/caso_uso.md), integrato in `main`.

## P03 — Scegliere stack e organizzazione dei componenti

**Referente:** Giovanni. **Revisore:** Orazio. **Dipendenze:** P01.

**Obiettivo:** scegliere strumenti che entrambi possano usare e spiegare.

- [ ] Confrontate brevemente le alternative compatibili con le competenze del team.
- [ ] Scelti linguaggio e framework per nodo e gateway, librerie crittografiche,
  strumenti di test e versioni degli strumenti principali.
- [ ] Definiti confini tra dominio, persistenza, trasporto, acquisizione e dashboard.
- [ ] Concordati struttura delle directory e requisiti di esecuzione locale.
- [ ] Motivata la scelta senza aggiungere broker o un protocollo BFT completo.

**Risultato disponibile:** [stack_architettura.md](specifiche/stack_architettura.md), integrato in `main`.
Questa issue non comprende la creazione dello scheletro applicativo.

## P04 — Specificare eventi firmati, sequenze e sessioni

**Referente:** Orazio. **Revisore:** Giovanni. **Dipendenze:** P02 e P03.

**Obiettivo:** fissare un contratto unico per dispositivo, simulatore e validatori.

- [ ] Definiti campi, tipi, limiti e versione dello schema degli eventi.
- [ ] Definiti byte firmati, serializzazione canonica, codifiche e calcolo dell'ID
  senza dipendenze circolari; distinti i contesti evento, voto e governance.
- [ ] Definiti contatore iniziale, apertura delle sessioni e comportamento al riavvio.
- [ ] Specificato come conservare eventi fuori ordine senza saltare predecessori.
- [ ] Preparati esempi di messaggi e casi attesi per alterazione, replay e lacune.

**Risultato disponibile:** [eventi_firme.md](specifiche/eventi_firme.md) e
[vettori_p04.json](specifiche/vettori_p04.json), integrati in `main`.
I vettori hanno ricevuto controlli documentali; test dell'implementazione e
interoperabilità con il dispositivo restano da eseguire.

## P05 — Definire contratti HTTP e stati visibili ai client

**Referente:** Giovanni. **Revisore:** Orazio. **Dipendenze:** P02 e P04.

**Obiettivo:** consentire lo sviluppo separato di core, gateway e dashboard.

- [ ] Descritte richieste e risposte per invio/stato evento e stato nodo.
- [ ] Descritte interfacce tra nodi per proposta, voto, certificato e recupero blocchi.
- [ ] Distinti ricezione durevole, attesa del predecessore, finalizzazione e rifiuto.
- [ ] Definiti comportamento dei duplicati, retry, timeout e nodo irraggiungibile.
- [ ] Definiti requisiti minimi di autorizzazione degli endpoint e limiti degli input.
- [ ] Inclusi esempi sufficienti a progettare gateway e dashboard senza un backend attivo.

**Risultato disponibile:** [api.md](specifiche/api.md), integrato in `main`.
OpenAPI resta un'eventuale attività successiva, non un artefatto già prodotto.

## P06 — Preparare la verifica di fattibilità hardware

**Referente:** Orazio. **Revisore:** Giovanni. **Dipendenze:** P01;
allineamento con P03 e P04 prima delle prove di firma.

**Obiettivo:** individuare presto il rischio legato alla firma sul microcontrollore.

- [ ] Identificati scheda, sensore disponibile e collegamento per la demo.
- [ ] Individuata una libreria candidata e annotati vincoli di memoria della scheda.
- [ ] Definite prove di acquisizione e firma del messaggio concordato.
- [ ] Definite misure da raccogliere: memoria occupata, tempo di firma e verifica esterna.
- [ ] Definito come decidere se mantenere UNO R3 o valutare una scheda alternativa.

**Risultato disponibile:** [piano_hardware.md](specifiche/piano_hardware.md), integrato in `main`,
con UNO R3 e HC-SR04 disponibili e collegamento proposto.
Non dichiarare la fattibilità prima della prova. Aprire subito dopo una issue
dedicata all'esperimento con firmware minimo e misure riproducibili.

## Incremento software successivo alla preparazione architetturale

Completare prima il contratto canonico dei blocchi per lo sviluppo tra nodi.
Il primo incremento locale riguarda un evento simulato firmato e verificato,
con prova hardware pianificata in parallelo.
Seguono core locale, voto persistente, quattro nodi e certificati, integrazione
gateway/dashboard e rotazione delle chiavi. Creare le issue implementative
quando le rispettive interfacce sono sufficientemente definite.
