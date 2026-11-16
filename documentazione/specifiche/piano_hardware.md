# P06 — Piano di verifica della fattibilità hardware

**Referente:** Orazio Amoruso. **Revisore:** Giovanni Natilla.
**Dipendenze:** P01; allineamento a P03/P04 prima delle prove di firma.
**Stato:** piano di riferimento integrato in `main`; nessuna prova hardware eseguita.

L'obiettivo di P06 è preparare un esperimento riproducibile e i criteri di
decisione. La fattibilità della firma e della persistenza sul dispositivo sarà
valutata in una issue sperimentale successiva, distinta dalla preparazione.

## 1. Inventario e misura dimostrativa

| Elemento | Stato |
| --- | --- |
| ELEGOO Super Starter Kit UNO R3 Project | Disponibilità confermata da Orazio |
| Scheda compatibile UNO R3, atteso ATmega328P | Verificare sigla sul componente e target di compilazione effettivo |
| Sensore a ultrasuoni HC-SR04 | Presenza e sigla confermate da Orazio; funzionamento da provare |
| Breadboard, jumper e cavo USB dati | Da identificare nell'inventario del kit e verificare al collegamento |
| PC con seriale, ambiente Arduino e runtime Node | Identificare porta, sistema operativo, versioni e riconoscimento USB |
| Contenitore apribile con coperchio riflettente agli ultrasuoni | Da predisporre per la prova, senza assumere prestazioni industriali |

La fotoresistenza non è presente nel kit posseduto. Si usa quindi l'HC-SR04
disponibile, montato all'interno e rivolto verso il coperchio: aprendolo possono
cambiare distanza, inclinazione e presenza dell'eco. La misura non dipende dalla
luce, ma pareti, contenuto e riflessioni possono impedirne l'interpretazione.
Non occorre acquistare la fotoresistenza per questa proposta.

L'HC-SR04 misura il tempo di ritorno di un impulso ultrasonico. Il riferimento
tecnico indica alimentazione 5 V, portata nominale 2–400 cm, trigger di almeno
10 µs e intervallo tra misure superiore a 60 ms. Sono limiti nominali del modulo,
non accuratezza garantita nel nostro contenitore. Verificare disposizione e
variante effettiva. Non montarlo a contatto o sotto la distanza minima dal
coperchio. [S5]

Collegamento proposto, a scheda scollegata dall'alimentazione:

```text
HC-SR04 VCC  ---- UNO 5V
HC-SR04 GND  ---- UNO GND
HC-SR04 TRIG ---- UNO D9  (uscita)
HC-SR04 ECHO ---- UNO D10 (ingresso)

UNO USB <---- cavo dati ----> PC/gateway
```

Controllare le etichette dei pin sul modulo senza dedurne l'ordine dalla foto.
Il collegamento diretto ECHO qui proposto riguarda UNO R3 a logica 5 V: una
scheda alternativa a 3,3 V richiede verifica dei livelli e adattamento adeguato,
non il riuso automatico del cablaggio. Il progetto non richiede Wi-Fi:
la firma deve avvenire prima della seriale.

Profilo di misura proposto, da concordare nel genesis prima delle prove applicative:
`hc_echo_us`, durata intera dell'impulso ECHO, unità `us`, scala 1, intervallo
del payload 0–30000. Timeout di acquisizione proposto: 30000 µs; `value=0`
indica esplicitamente timeout/nessun impulso completo misurato, NON distanza zero
e NON apertura certa. Anche questi esiti producono letture firmate numerate:
non si cancellano tentativi falliti o si ritenta fino a ottenere solo valori buoni.

I valori positivi sono misure grezze, non necessariamente distanze valide nella
portata nominale. La conversione indicativa `distanza_cm = durata_us / 58` e le
soglie sono applicate fuori dal firmware di firma; calibrazione e condizioni
ambientali restano rilevanti. Il riferimento tecnico fornisce tale conversione. [S5]
La politica applicativa distingue variazione di distanza, timeout e valori fuori
portata: l'assenza di eco segnala misura indisponibile o possibile anomalia,
non dimostra da sola l'apertura. Definire le soglie dopo la calibrazione.

Il profilo resta nei campi già previsti da P04, senza cambiare lo schema o
introdurre float/null. Il profilo `door_raw` dei vettori P04 resta una fixture
crittografica distinta e non è il profilo reale del nuovo sensore.

## 2. Vincoli della scheda e della libreria

Per UNO Rev3 con ATmega328P, la documentazione Arduino riporta 32 KB flash,
2 KB SRAM, 1 KB EEPROM e clock 16 MHz. Parte della flash è occupata dal
bootloader: il limite caricabile va ricavato dal target selezionato e dal report
del compilatore, non assunto uguale alla capacità nominale. Questi dati sono
di riferimento per la scheda compatibile, da confrontare con il kit reale. [S1]

Libreria candidata: **Arduino Cryptography Library di Rhys Weatherley**,
componente `Crypto`, classi `Ed25519` e `SHA256`. La documentazione espone
firma Ed25519 con chiavi di 32 byte e firma di 64 byte e raccomanda circa
1,5 KB di stack libero per le operazioni della classe. Con 2 KB totali di SRAM,
messaggio, buffer seriali e stack possono quindi non coesistere. È un rischio
da misurare, non prova preventiva di impossibilità. [S2, S3]

Prima dell'installazione registrare repository, revisione/tag esatto, licenza,
toolchain, Arduino AVR core e opzioni di compilazione. Non si presume che una
versione generica “latest” sia riproducibile o compatibile con P04. Verificare
l'interoperabilità con i vettori P04, senza implementare algoritmi alternativi.

Sul PC usare come verificatore indipendente `node:crypto` per Ed25519 e SHA-256,
già usato per i vettori documentali. Il verificatore deve controllare anche ID
e byte canonici; la sola firma valida su byte diversi dal contratto non basta.

Non cambiare Ed25519 puro in firma del digest SHA-256 o Ed25519ph per risparmiare
memoria: sarebbe un diverso contratto. Non spostare silenziosamente la firma sul PC.

## 3. Configurazione e confine di fiducia

- Usare esclusivamente chiavi pubbliche di test P04 nelle prove crittografiche;
  non riutilizzarle per identità operative. Non mettere chiavi reali nel firmware
  versionato, nei log o nelle catture seriali condivise.
- Configurare identità, rete, spedizione, sessione, key_id e profilo concordati.
  `timestamp_ms=0` è ammesso da P04 quando manca una sorgente Unix affidabile;
  non riempirlo con `millis()` fingendo un'ora Unix.
- L'autorizzazione della sessione deriva dalla creazione finalizzata; l'avvio
  avviene solo dopo presa in carico finalizzata verificata dal client di controllo.
- Per la demo si propone un comando START sulla seriale locale da tale client,
  associato alla sessione configurata. È controllo locale fidato, non un nuovo
  messaggio firmato del ledger né un canale autenticato contro un host compromesso.
  Documentare formato, ACK e comportamento a comandi errati nell'esperimento.
- Riavvio: inizialmente nessuna nuova acquisizione. Recuperare prima sessione,
  contatore e eventuale lettura pendente; non azzerare o aprire un'altra sessione.

Nella prima prova del solo sensore si possono produrre valori diagnostici non
firmati, esplicitamente separati dagli eventi da usare nel prototipo.

## 4. Sequenza delle prove

Ogni fase ha un esito proprio. Un successo iniziale non equivale alla fattibilità
del firmware completo. Conservare report anche in caso di arresto anticipato.

| Fase | Procedura | Evidenza e criterio |
| --- | --- | --- |
| H0 — Inventario | Identificare componenti, scheda, target e collegamento USB | Foto/schema e inventario completati; nessuna misura inventata |
| H1 — Acquisizione | Leggere ECHO senza crittografia, 10 cicli chiuso/aperto, più bersaglio assente o inclinato; annotare montaggio e intervallo di misura | Durate grezze e timeout, confronto con distanze note e sovrapposizione delle condizioni; determinare se l'apertura è osservabile |
| H2 — Compilazione minima | Compilare libreria e vettore Ed25519 con toolchain fissata | Log completo, flash e dati statici; arrestare se non compila o non entra |
| H3 — Interoperabilità | Ricostruire body, ID, messaggio e firma della lettura di `vettori_p04.json` sul dispositivo | Byte e ID identici, firma verificata sul PC e confrontata con il vettore |
| H4 — Firmware integrato | Acquisire valore reale, canonizzare, calcolare ID, firmare, conservare e inviare | Stessa istanza di firmware per sensore, seriale, memoria e firma; misure di tempo e RAM |
| H5 — Serializzazione ai limiti | Provare ID di lunghezza massima, progressivo U32 massimo e valori ammessi | Misurare lunghezze reali e RAM di picco; niente troncamenti, overflow o float impliciti |
| H6 — Persistenza/restart | Interrompere in momenti diversi attorno a scrittura, invio e ACK | Recupero dello stesso evento oppure sospensione esplicita; mai nuova lettura che salta un evento emesso |
| H7 — Carico dimostrativo | Eseguire almeno 30 eventi integrati e prove di reset | Riepilogo dei risultati, nessun reset inatteso e verifica esterna di ogni firma |

Per H3 non confrontare solo il testo visualizzato: salvare l'hex dei byte firmati
e confrontarlo byte per byte sul PC. Verificare le conversioni degli interi
TIME/U32 su AVR, dove non si può presumere che `int` rappresenti i range P04.
I vettori voto/governance non richiedono una firma sul dispositivo: riguardano i nodi.

Casi negativi esterni: alterare un valore dopo la firma, usare altra chiave,
modificare chain_id/sessione o prefisso, ripetere lo stesso evento, saltare un
progressivo. Firma, autorizzazione e ordine sono controlli distinti: per esempio
una lettura 3 validamente firmata può essere conservata in attesa di 2.

## 5. Seriale, tempi e campionamento

Configurazione iniziale proposta: 115200 baud, 8N1, da confermare con la prova USB.
Per gli eventi, una riga ASCII/UTF-8 contiene un evento JSON completo P04 seguita
da LF come delimitatore di trasporto. Quel LF finale non entra nei byte canonici
né nella firma. Nessuna stampa diagnostica mescolata alle righe degli eventi;
per le misure usare una modalità diagnostica separata chiaramente riconoscibile.

Profilo iniziale proposto: un campione ogni 15 s, sessione di 30 eventi; sono
parametri sperimentali, non prestazioni misurate. Il tempo complessivo deve
lasciare almeno il 20% del periodo come margine nelle condizioni provate.
Se il lavoro sfora il periodo, segnalare esplicitamente l'overrun: non scartare
letture dichiarando di aver rispettato il campionamento. Ridurre la frequenza
richiede documentazione e revisione del profilo, non una selezione di soli eventi critici.

Una lettura periodica può non osservare aperture più brevi del periodo: per la
demo tenere aperto abbastanza a lungo e dichiarare il limite. Se il requisito
diventa rilevare aperture più rapide, rivedere acquisizione/buffer o hardware.

Il PC misura separatamente ricezione seriale e verifica esterna. Sul dispositivo
misurare, senza includere stampe nella regione temporizzata: acquisizione,
serializzazione, SHA-256, Ed25519, persistenza e invio/ACK. Usare una misura
temporale adeguata alla durata, gestendo l'overflow del contatore temporale.
Riportare minimo, mediana e massimo sui 30 eventi; non confondere firma con
latenza di finalizzazione blockchain, che appartiene a un'altra verifica.

## 6. Memoria e persistenza

Misurare flash e SRAM statica dal report di compilazione; aggiungere stima
o misura del picco dinamico/stack nel firmware integrato, inclusa la firma.
La sola scritta “memoria globale utilizzata” non include tutto lo stack.
Documentare metodo, overhead dell'instrumentazione e margine residuo osservato;
non presentare una misura di stack come prova formale di assenza di overflow.

P04 richiede recuperabilità dell'evento e del contatore prima dell'emissione.
Prevedere un journal con record versionati, validazione e commit riconoscibile,
senza assumere atomicità di una scrittura EEPROM multibyte. Provare almeno
10 interruzioni per ciascuno dei punti: durante la scrittura, dopo commit/prima
dell'invio, dopo invio/prima dell'ACK, dopo ACK/prima della pulizia.
Un checksum rileva errori accidentali, non autentica contro manomissioni fisiche.

Un record compatto può contenere dati sufficienti a ricostruire esattamente
l'evento firmato invece del JSON completo solo se la ricostruzione è senza perdita,
include configurazione e timestamp originali e produce stesso ID e firma dopo
restart. Nessun affidamento su dati volatili persi o su un gateway che debba
inventare il messaggio mancante. Contatore e stato non devono regredire quando
si libera il record dopo ACK durevole del gateway.

Quantificare dimensione dei record, numero di slot e scritture per campione,
spazio per configurazione e contatore e usura stimata rispetto alla specifica
del componente effettivo. Non usare un valore di endurance non verificato né
eseguire test distruttivi di usura per questa demo. Non presumere che 1 KB EEPROM
contenga più copie complete del messaggio P04, configurazione e metadati.

Per il primo esperimento si può limitare il buffer a un evento pendente:
se il gateway non conferma ricezione durevole, ritrasmettere senza consumare
altri progressivi e dichiarare l'acquisizione sospesa/backpressure. Le letture
fisiche durante la sospensione non sono ricostruibili. Se questo comportamento
non soddisfa la demo, occorre più buffer o altro hardware, non omissioni silenziose.

## 7. Criteri di decisione

| Decisione | Condizioni |
| --- | --- |
| Mantenere UNO R3 per il profilo provato | Compilazione entro il limite del target; memoria integrata documentata con margine e senza reset; tutti i vettori/eventi verificati; tempi entro il budget; sensore utile nelle condizioni demo; recupero o sospensione corretti nei crash test |
| Rivalutare configurazione/frequenza | Sensore non distinguibile o budget temporale insufficiente, senza cambiare byte firmati o filtrare letture; ogni modifica va documentata e riprovata |
| Valutare una scheda più capace, per esempio ESP32 | Memoria, libreria, buffer o persistenza non compatibili con il contratto; confrontare un modello concreto e ripetere le prove prima di acquistare o dichiarare fattibilità |
| Valutare firma solo sul gateway | Solo con revisione esplicita del confine di fiducia: attribuzione al gateway, non autenticazione dell'origine del sensore |

La raccomandazione di stack della libreria è un primo campanello d'allarme.
Se non è possibile dimostrare un margine di memoria credibile nel firmware
completo, non scegliere UNO solo perché un esempio minimo ha prodotto una firma.
Una prova fallita è un risultato utile: documentare motivo e alternativa.

## 8. Evidenze da produrre nell'esperimento successivo

Creare una cartella risultati con firmware minimo, identificativo del commit,
versioni, schema e inventario, log compilazione, catture seriali di test,
confronti dei byte, script di verifica e tabella delle misure. Nessuna chiave
operativa o credenziale nei file. Risultati mancanti indicati come non eseguiti.

| Misura | Esito attuale |
| --- | --- |
| Sensore disponibile | HC-SR04 confermato da Orazio; fotoresistenza assente |
| Connessione e acquisizione reale | Non eseguita |
| Build firmware completo e memoria | Non eseguita |
| Firma Ed25519 sul messaggio P04 e verifica esterna | Non eseguita |
| Timing integrato e campionamento | Non eseguiti |
| EEPROM, contatore e riavvii | Non verificati |
| Decisione finale sulla scheda | Aperta |

## 9. Issue successiva pronta da aprire

**Titolo:** Esperimento hardware — acquisizione, firma P04 e recupero su UNO R3

**Referente:** Orazio. **Revisore:** Giovanni. **Dipendenze:** piano P06 revisionato,
formato P04 concordato e componenti identificati.

- [ ] Confermare inventario, collegamento e ambiente con versioni fissate.
- [ ] Eseguire H0–H3, registrando anche gli eventuali blocchi preliminari.
- [ ] Eseguire H4–H7 se le fasi precedenti lo consentono.
- [ ] Allegare memoria, tempi, verifiche dei byte/firme e comportamento ai reset.
- [ ] Documentare limiti, esiti falliti e prove non eseguite.
- [ ] Proporre mantenimento UNO o alternativa con motivazione e revisione Giovanni.

La issue sperimentale può chiudersi anche con esito negativo motivato e piano
alternativo. P06 si chiude dopo approvazione del piano e identificazione effettiva
dei componenti; non richiede di dichiarare riuscito l'esperimento.

## 10. Fonti consultate il 16 novembre 2026

- **S1 — Arduino UNO Rev3:** [specifiche e memoria](https://store-usa.arduino.cc/products/arduino-uno-rev3/documentation/).
- **S2 — Arduino Cryptography Library:** [algoritmi e organizzazione](https://rweather.github.io/arduinolibs/crypto.html).
- **S3 — Ed25519:** [API e requisito indicativo di stack](https://rweather.github.io/arduinolibs/classEd25519.html).
- **S4 — ELEGOO:** [identificazione commerciale del kit](https://www.elegoo.com/products/elegoo-uno-r3-super-starter-kit).
- **S5 — HC-SR04:** [scheda tecnica del modulo distribuita da SparkFun](https://cdn.sparkfun.com/datasheets/Sensors/Proximity/HCSR04.pdf).

Le fonti descrivono hardware e libreria; non attestano prestazioni del nostro
firmware, completezza del kit posseduto o fattibilità dell'intero contratto P04.

**Tracciamento delle revisioni:** cronologia Git e pull request. L'integrazione
del piano non attesta riuscita delle prove, identificazione completa dei componenti
o creazione della successiva issue sperimentale.
