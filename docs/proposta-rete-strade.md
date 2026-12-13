# Proposta: rete di strade fisse e tempi di marcia

*17/11/2026. Fatti: il fattore di velocità ×3 (B), "Aggiungi tappa", il passo 1 della rete (disegno, pulsante "Rete") il passo 2 (le armate marciano sulla rete) e il passo 3 (genio e traghetti negli stretti), 18/11/2026.*

## Il problema

Oggi un'armata può andare **in qualsiasi punto** della mappa. Il percorso si calcola ogni volta su:
- una griglia di 273.600 celle da circa 10 km (fuori strada, a metà velocità);
- 61.144 nodi e 59.872 tratti di strade e ferrovie vere;
- 582 ponti.

È realistico, ma per giocare crea tre problemi:

1. **I percorsi non si prevedono.** Un'armata nemica può passare quasi ovunque, attraverso i campi, e non si capisce dove arriverà.
2. **Il fronte non si legge.** Gli scontri avvengono in punti casuali della campagna. Non ci sono "strade da tenere" né passaggi obbligati, a parte i ponti sui grandi fiumi.
3. **I tempi sono lunghi.** Misurati oggi sulla mappa, alla velocità x1:

| Percorso | km di strada | Fanteria (20 km/h) | Carri (30 km/h) |
|---|---|---|---|
| Londra–Birmingham | 186 | 10,5 h | 7 h |
| Parigi–Lione | 437 | 22 h | 15 h |
| Berlino–Varsavia | 564 | 29 h | 19 h |
| Roma–Milano | 561 | 29 h | 20 h |
| Parigi–Berlino | 1.034 | 54 h | 36 h |
| Berlino–Mosca | 1.799 | 91 h | 60 h |

Le velocità delle unità sono già "da gioco": la fanteria vera marciava a 4–5 km/h, la nostra va a 20. Il problema è che l'Europa è grande.

Sono **due problemi diversi**, con due soluzioni indipendenti: si possono fare tutte e due, una sola, o una dopo l'altra.

---

## A. Una rete fissa di strade tra le province

### Com'è fatta

- **Nodi.** Ci sono due tipi di nodi:
  - il **centro di ogni provincia** (361), dove stanno città e guarnigioni;
  - i **passaggi obbligati** che contano per la guerra: i ponti sui grandi fiumi, e più avanti i valichi di montagna.
- **Collegamenti.** Ogni provincia è collegata alle sue vicine; in media ne ha 4,7, quindi circa 850 collegamenti in tutto. Ogni collegamento:
  - segue la **strada vera** tra le due province, calcolata una volta sola quando si genera la mappa con il percorso di oggi;
  - ha la sua **lunghezza reale** in km, quindi le distanze restano realistiche;
  - sa quale **terreno** attraversa (pianura, collina, foresta, montagna), che ne decide la velocità;
  - sa se c'è una **ferrovia**, che permette il treno, e quali **ponti** attraversa.
- Dove tra due province non c'è una strada vera, il collegamento è uno **sterrato**: più lento, come oggi il fuori strada.
- **La rete si vede sulla mappa**, come linee sottili sopra le province: si sa sempre da dove si può passare.

### Come si gioca

- **Ordine:** tocchi una provincia e l'armata segue la rete fino al suo centro, per la via più rapida. Muovi, Attacca, Ritarda e Treno funzionano come oggi.
- **Fermarsi:** "Fermati qui" la ferma nel punto del collegamento dove si trova. Dividere funziona allo stesso modo.
- **Combattimento:**
  - Due armate nemiche si incontrano sullo stesso collegamento o nello stesso nodo, e chi vuole passare deve sconfiggere chi tiene la strada.
  - Le **linee del fronte** diventano chiare: una provincia con tre strade d'ingresso si difende presidiando tre punti.
- **Ponti e genio:** un ponte distrutto **interrompe il collegamento**, finché il genio non ripara il ponte o ne costruisce uno di barche. Oggi lo stesso fiume si può aggirare per la campagna, invece con la rete il ponte diventa un vero punto da difendere.
- **Treno:** si prende solo sui collegamenti con la ferrovia. Le velocità e le regole di salita e discesa restano quelle di oggi.
- **Cosa resta libero:**
  - il **mare**: le flotte navigano come oggi, e i porti sono i nodi dove la rete di terra incontra il mare;
  - il **cielo**: gli aerei volano in linea retta, come oggi.

### Pro e contro

| Pro | Contro |
|---|---|
| Percorsi prevedibili: vedi la strada che prenderà il nemico | Meno libertà: niente aggiramenti attraverso i campi |
| Fronte leggibile, passaggi obbligati da difendere | Dove una provincia ha poche strade, si passa da lì e basta |
| Ponti e (più avanti) valichi diventano strategici | Va scelto bene quali passaggi mettere come nodi |
| Calcoli molto più leggeri per il server e per i bot (circa 1.000 nodi invece di 300.000) | È un cambiamento grosso al motore |
| Più semplice spiegare il gioco agli amici | |

### Cosa cambia nel codice

La buona notizia è che la marcia di un'armata è **già** una sequenza di punti con l'orario di passaggio. Con la rete, quei punti sono semplicemente quelli della strada del collegamento. Movimento, posizione durante la marcia, vista e attacchi aerei restano come sono.

Cambiano:
1. **La generazione della mappa** (`data/scripts/build-nav.ts`): calcola i collegamenti tra province vicine e li salva in `nav.json`.
2. **Il calcolo del percorso** (`shared/src/nav/route.ts`, `shared/src/game/routing.ts`): un percorso su circa 1.000 nodi al posto della griglia. È più semplice di quello di oggi.
3. **Ponti, ponti di barche e lavori del genio** (`works.ts`): lavorano sui collegamenti invece che sui passaggi tra celle.
4. **Sbarchi** (`amphibious.ts`): il punto di sbarco diventa il nodo del porto o della provincia costiera.
5. **Interfaccia**: si tocca una provincia invece di un punto qualsiasi; la rete si disegna sulla mappa; il percorso dell'armata selezionata la segue.
6. **Test**: vanno rifatti quelli del percorso, del treno e dei lavori. Restano validi quelli di combattimento, economia, marina e aviazione.

### A passi giocabili

1. **Disegnare la rete** sulla mappa, senza cambiare il gioco. Serve a guardarla e a correggerla: collegamenti mancanti, valichi, ponti.
2. **Muovere le armate sulla rete.** Il percorso nuovo prende il posto di quello di oggi; ponti e treno funzionano sui collegamenti.
3. **Genio e sbarchi** sulla rete.
4. **Pulizia**: via la griglia del fuori strada, che non serve più per le armate (la tiene solo il terreno).

Ogni passo si chiude con test e prova nel browser, come sempre. È il lavoro più grosso fatto finora sul movimento, ma il motore è già diviso bene, quindi non va riscritto da capo.

### Passo 1 fatto: la prima bozza

`npm run build:links -w data` (`data/scripts/build-links.ts`) genera `data/maps/europe-1933/links.json`; sulla mappa si accende col pulsante **Rete**. Il movimento non la usa ancora.

![Anteprima della rete](screenshots/proposta-rete-anteprima.jpg)

Numeri della prima bozza:
- **839 collegamenti** tra 347 province, in media 4,8 vicini ciascuna.
- **256** sono per lo più fuori strada (le strade di Natural Earth sono poche in Spagna, Francia del sud, Finlandia, Unione Sovietica): sono gli "sterrati".
- **36** per passare escono dalle due province (un fiume senza ponte, una costa frastagliata): in arancione.
- **14 province** non hanno collegamenti perché ci si arriva solo per mare: Copenaghen (Selandia), Baleari, Hiiumaa e Saaremaa, Corsica, Ebridi, Orcadi, Shetland, Creta, Egeo settentrionale e meridionale, Isole Ionie, Sardegna, Gotland. La Sicilia ha il suo collegamento interno (Palermo–Catania) ma non è unita al continente: lo stretto di Messina andrà aggiunto a mano, come gli altri stretti.
- Confini più corti di due celle (~20 km) non danno un collegamento: due province che si toccano solo in un angolo.

### Passo 2 fatto: le armate marciano sulla rete

- Tra una provincia e l'altra si passa **solo lungo i collegamenti** (`shared/src/nav/network.ts`). Toccando una provincia si va al suo centro; toccando una strada della rete ci si ferma su quel punto.
- **Fuori rete** ci si muove solo dentro la provincia dove si è e in quella d'arrivo: per raggiungere un ponte, un punto di sbarco, un'armata nemica fuori strada.
- Chi si ferma a metà collegamento (per "Fermati qui" o per una battaglia) riparte lungo la stessa strada.
- **Ponti:** 319 collegamenti attraversano un ponte. Se è distrutto il collegamento è interrotto, finché non c'è un ponte di barche entro 15 km.
- **Treno:** 293 collegamenti hanno la ferrovia. Si sale e si scende nei centri delle province.
- Le tappe funzionano come prima, ma ogni tappa diventa un centro o un punto della rete.
- Calcolo veloce: meno di un millisecondo per un percorso (la griglia ne chiede alcuni).
- Le distanze crescono un po', perché si passa dai centri: Parigi–Lione 583 km invece di 437.
- Restano per il passo 3: lavori del genio legati ai collegamenti (oggi il ponte di barche va costruito vicino al ponte distrutto), gli stretti e le isole.

### Passo 3 fatto: genio e traghetti

- **Ponte di barche:** sulla rete il genio lo costruisce accanto al ponte distrutto più vicino (entro 8 km), così il collegamento si riapre. Lontano da un ponte distrutto resta come prima: serve solo per muoversi dentro la provincia.
- **Traghetti:** sette collegamenti con un tratto di mare (tratteggiati in blu sulla mappa): Stretto di Messina, Øresund, Grande Belt, Stretto di Kerč (dagli stretti delle zone di mare), Bocche di Bonifacio, Soela e Stretto di Muhu (a mano in `data/maps/europe-1933/links.config.json`).
  - Una sosta di 20 minuti per imbarcarsi (60 diviso il fattore ×3), poi la traversata a 75 km/h, come i trasporti.
  - Chiuso se lo stretto è chiuso (guerra con chi ne tiene una riva) o se navi da guerra nemiche sono entro 25 km dalla traversata. Si controlla quando si dà l'ordine: una flotta che arriva dopo non ferma chi sta già attraversando.
- **Sbarchi:** non serve cambiare niente. Dal punto di sbarco l'armata raggiunge fuori rete il centro della provincia e da lì prosegue sulla rete.
- Restano senza collegamenti, raggiungibili solo con i trasporti: Baleari, Creta, Egeo, Isole Ionie, Gotland, Orcadi, Shetland, Ebridi. La Manica non ha traghetti: per la Gran Bretagna serve uno sbarco.

### Linee dritte e approdi (18/11/2026)

- Come nel gioco di riferimento le strade sono **linee dritte** tra i centri, sottili e tratteggiate, con un pallino su ogni centro. Dal percorso vero restano solo i **ponti** (un gomito sul ponte) e i gomiti che servono a non uscire dalle due province o a non passare per il mare (`straighten` in `shared/src/nav/links.ts`). 363 collegamenti su 839 sono una linea sola; in media 4 punti per collegamento.
- I **tempi** restano quelli della strada vera: ogni collegamento ha il suo `stretch` (km veri / km della linea).
- Ogni provincia sulla costa ha il suo **approdo** (167): una linea dal centro alla costa e un puntino in mare (dal 13/12/2026 sulla riga della costa). Sulla rete si sbarca solo lì.
- Le cose ancora da fare sono in `docs/da-fare.md`.

### Una via di mezzo, se la rete sembra troppo

Si tiene il motore di oggi, ma:
- gli ordini di marcia vanno solo ai **centri delle province**;
- sulla mappa si disegnano le strade principali.

Si ottiene un po' di leggibilità con poco lavoro, ma il fronte resta sfumato e si può ancora passare per i campi.

---

## B. Un fattore di velocità della marcia

- Un numero nei dati di bilanciamento (`shared/src/data/movement.ts`), per esempio `marchSpeedFactor: 3`, che moltiplica la velocità di tutte le marce: a piedi, su strada, sterrato e treno.
- Le **distanze restano vere** e le **proporzioni anche**: il carro resta più veloce della fanteria, la montagna più lenta della pianura, il treno più veloce di tutti.
- Con ×3, Parigi–Berlino per la fanteria passa da 54 a 18 ore, Londra–Birmingham da 10,5 a 3,5 ore.
- Va deciso se vale anche per le **navi** e per gli **aerei**. Il mio consiglio è sì, con lo stesso numero, così i tempi restano coerenti tra terra, mare e cielo; altrimenti uno sbarco arriverebbe "lento" rispetto alle armate.
- È diverso dalla **velocità della partita** (x1, x4, x10), che accelera *tutto*: produzione, costruzioni, morale. Il fattore di marcia accorcia solo gli spostamenti.

È un cambiamento piccolo: un numero, il suo uso nel calcolo dei tempi, i test aggiornati. Si può fare subito e si può regolare in qualsiasi momento.

---

## Cosa ti consiglio

1. **Subito il fattore di velocità (B)**, con un valore di prova (×3), così si sente la differenza giocando.
2. **Poi il passo 1 della rete (A)**: disegnarla sulla mappa senza cambiare il gioco. Vedendola si capisce se convince, e si decide se proseguire con la rete vera o fermarsi alla via di mezzo.

## Da decidere

- Il **fattore di velocità**: ×2, ×3, ×4? E vale anche per navi e aerei?
- **Sterrati** dove non c'è una strada vera tra due province vicine: sì (più lenti) o no (solo strade vere)?
- Quali **passaggi obbligati** mettere come nodi oltre ai ponti: valichi alpini e dei Pirenei, stretti come il Bosforo? Si possono aggiungere a mano, come le zone di mare.
- **Fuori strada**: con la rete si toglie del tutto, o si tiene solo per brevi tratti dentro la stessa provincia (per esempio per raggiungere un ponte da distruggere)?
