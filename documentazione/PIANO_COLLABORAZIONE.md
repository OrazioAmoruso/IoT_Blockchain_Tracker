# Divisione del lavoro e prime issue

Proposta da discutere con Giovanni prima di considerare definitive le assegnazioni.
Le disponibilità settimanali e la scadenza finale devono ancora essere confermate.

## Responsabilità

| Ambito | Referente proposto | Revisore |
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

## Primo traguardo

Concordare responsabilità e specifiche minime per iniziare il prototipo.
Le prime sei issue producono documenti e accordi, senza codice applicativo.
La verifica pratica della firma sull'hardware deve iniziare subito dopo questa
breve preparazione, insieme al primo incremento software.

I codici P01–P06 sono riferimenti di pianificazione, non numeri GitHub.
Creare le issue copiando titolo e contenuto qui sotto; dopo la creazione
sostituire i riferimenti alle dipendenze con i numeri effettivi delle issue.
Il responsabile indicato è proposto: assegnarlo su GitHub dopo l'accordo.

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

**Risultato:** `documentazione/specifiche/caso_uso.md`, approvato da entrambi.

## P03 — Scegliere stack e organizzazione dei componenti

**Referente:** Giovanni. **Revisore:** Orazio. **Dipendenze:** P01.

**Obiettivo:** scegliere strumenti che entrambi possano usare e spiegare.

- [ ] Confrontate brevemente le alternative compatibili con le competenze del team.
- [ ] Scelti linguaggio e framework per nodo e gateway, librerie crittografiche,
  strumenti di test e versioni degli strumenti principali.
- [ ] Definiti confini tra dominio, persistenza, trasporto, acquisizione e dashboard.
- [ ] Concordati struttura delle directory e requisiti di esecuzione locale.
- [ ] Motivata la scelta senza aggiungere broker o un protocollo BFT completo.

**Risultato:** `documentazione/specifiche/stack_architettura.md`.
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

**Risultato:** `documentazione/specifiche/eventi_firme.md`.
Gli esempi sono specifiche; la verifica crittografica eseguibile segue nel primo incremento.

## P05 — Definire contratti HTTP e stati visibili ai client

**Referente:** Giovanni. **Revisore:** Orazio. **Dipendenze:** P02 e P04.

**Obiettivo:** consentire lo sviluppo separato di core, gateway e dashboard.

- [ ] Descritte richieste e risposte per invio/stato evento e stato nodo.
- [ ] Descritte interfacce tra nodi per proposta, voto, certificato e recupero blocchi.
- [ ] Distinti ricezione durevole, attesa del predecessore, finalizzazione e rifiuto.
- [ ] Definiti comportamento dei duplicati, retry, timeout e nodo irraggiungibile.
- [ ] Definiti requisiti minimi di autorizzazione degli endpoint e limiti degli input.
- [ ] Inclusi esempi sufficienti a progettare gateway e dashboard senza un backend attivo.

**Risultato:** `documentazione/specifiche/api.md` oppure specifica OpenAPI concordata.

## P06 — Preparare la verifica di fattibilità hardware

**Referente:** Orazio. **Revisore:** Giovanni. **Dipendenze:** P01;
allineamento con P03 e P04 prima delle prove di firma.

**Obiettivo:** individuare presto il rischio legato alla firma sul microcontrollore.

- [ ] Identificati scheda, sensore disponibile e collegamento per la demo.
- [ ] Individuata una libreria candidata e annotati vincoli di memoria della scheda.
- [ ] Definite prove di acquisizione e firma del messaggio concordato.
- [ ] Definite misure da raccogliere: memoria occupata, tempo di firma e verifica esterna.
- [ ] Definito come decidere se mantenere UNO R3 o valutare una scheda alternativa.

**Risultato:** `documentazione/specifiche/piano_hardware.md`.
Non dichiarare la fattibilità prima della prova. Aprire subito dopo una issue
dedicata all'esperimento con firmware minimo e misure riproducibili.

## Incremento successivo, da pianificare dopo le specifiche

Primo evento simulato firmato e verificato, insieme alla prova hardware.
Seguono core locale, voto persistente, quattro nodi e certificati, integrazione
gateway/dashboard e rotazione delle chiavi. Creare le issue implementative
quando le rispettive interfacce sono sufficientemente definite.
