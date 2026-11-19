# Cose da fare

*Lista nata il 18/11/2026 confrontando il gioco con quello di riferimento. Prima finiamo l'aspetto grafico della mappa, poi
si prendono le altre una alla volta. Quando una è fatta si toglie da qui (e si scrive nel game design o nel CLAUDE.md).*

## 1. Aspetto della mappa (adesso)

- [x] **Province-città** ritagliate (18/11, `docs/province-citta.md`).
- [x] **Conquista dal nodo** (19/11): una provincia si conquista passando dal suo nodo, anche se ci sono nemici altrove
  dentro; la difende solo un nemico sul nodo.
- [x] **Strade rifatte** (19/11): ogni provincia collegata a tutte le confinanti (966 strade), dritte o con un gomito sul
  confine in comune; approdi dritti dal centro al punto in mare.
- [x] **Province in un pezzo solo** (19/11): i pezzi staccati passano alla confinante principale (le isole restano);
  con le città di passaggio, la rete non ha più incroci.
- [x] **Città senza stemma** (19/11): il padrone lo dice il colore della provincia, le capitali hanno il nome più grande
  con una stella dorata davanti; le armate posano i piedi sul nodo, le squadriglie a terra a sinistra.
- [x] **Quinta città** per Regno Unito (Bristol) e Jugoslavia (Lubiana) (18/11).
- [ ] **Punti vittoria e soglia** nella partita (10 per città, 35% di default) e **scelta delle nazioni giocabili** nella
  "Nuova partita" (poi nella lobby).

- [x] **Confini delle province e degli stati** (19/11): lati in comune tra province vicine (da una griglia fine,
  semplificati a ~2 km), confini tra stati spessi e scuri, tra province sottili e scuri, in tutte le modalità.
- [x] **Nomi delle nazioni** in grande quando si guarda da lontano, e livelli di dettaglio per zoom (18/11).
- [ ] **Colori.** Decidere se la mappa di partenza colora per nazione o per rapporto con te (tu chiaro, nemici rossi, gli
  altri verdi, come nell'originale; da noi è la modalità Diplomazia).
- [ ] **Strade:** controllare a occhio le linee dritte su tutta la mappa (gomiti strani, linee che si incrociano, approdi in
  posti scomodi) e correggerle a mano dove serve.

## 2. Mare

- [ ] **Rete del mare**, come le strade a terra: punti fissi e rotte tra i punti, invece di navigare ovunque. I combattimenti
  in mare avvengono sulle rotte e nei punti, così si capisce dove difendersi. Gli approdi delle province (già disegnati)
  diventano i punti dove la rete del mare tocca la costa.
- [ ] **Imbarco e sbarco** solo negli approdi: lo sbarco già (sulla rete); l'imbarco avviene già all'approdo del porto, da
  legare alla rete del mare.
- [ ] **Convogli mercantili** da rifare (lo avevi chiesto il 17/11). Difetto noto: col fattore ×3 un convoglio fa circa 30 km
  tra un turno di combattimento e l'altro, quindi su rotte brevi può sfuggire alle navi nemiche. Prima mi dici cosa non ti
  piace.
- [ ] **Traghetti:** una flotta nemica che arriva mentre un'armata attraversa oggi non la ferma (si controlla solo all'ordine).
- [ ] **Manica senza traghetto** (per la Gran Bretagna serve uno sbarco) e **isole lontane** (Baleari, Creta, Egeo, Ionie,
  Gotland, Orcadi, Shetland, Ebridi) raggiungibili solo con i trasporti: confermare.

## 3. Strade e marcia

- [ ] **Sterrati:** un quarto dei collegamenti è per lo più fuori strada (Spagna, Francia del sud, Finlandia, Unione
  Sovietica). Tenerli più lenti o aggiungere a mano le strade principali che mancano.
- [ ] **Valichi** alpini e dei Pirenei come passaggi obbligati.
- [x] **Fuori rete dentro la provincia** (19/11): tolto, le armate stanno sempre su una linea o su un nodo.
- [x] **Città come nodo di passaggio** e **ponti solo sulle linee** (19/11).
- [x] **Guado o giro** e **distruggi i ponti dopo il passaggio** (19/11). Tutti gli attraversamenti della mappa avevano un
  ponte storico (la strada vera lo passava su un ponte): il guado serve dove un ponte è stato distrutto.
- [x] **Costruisci** nella scelta guado/giro quando l'armata ha il genio (19/11): la marcia si ferma sulla riva il tempo
  del ponte di barche (6 h diviso il genio), che poi resta; si propone solo se conviene rispetto al giro.
- [x] **Cantiere navale** in ogni provincia sul mare, con l'approdo anche in fondo ai fiordi (19/11).
- [x] **Anteprima della marcia** che segue il cursore lungo le strade (19/11).
- [x] **Strade sul mare** (19/11): Estonia occidentale – Zemgale sostituita a mano da Estonia occidentale – Riga lungo la
  costa (`add` in `links.config.json`). Restano solo tratti di 2–8 km su estuari e coste (Drammen – Østlandet, Grecia,
  foce del Pärnu).
- [ ] **Tempi da bilanciare:** guado 2 h (6 h ÷ ×3 di velocità), ponte di barche 6 h ÷ unità del genio (non accorciato dal
  ×3): oggi costruire è quasi sempre più lento del guado; il guado non ha altri svantaggi.
- [ ] Una marcia interrotta da un combattimento proprio durante la sosta del guado la ricomincia da capo.
- [ ] **Passo 4 della rete:** togliere la griglia del fuori strada per le armate (resta solo per il terreno).
- [ ] **Togliere una tappa** già aggiunta (oggi si può solo dare un ordine nuovo).

## 4. Armate e interfaccia

- [ ] **Frecce delle armate altrui:** oggi rosse per tutte quelle che vedi. Tenerle o mostrare solo le tue?
- [ ] **Inseguimento** di un'armata nemica in movimento.
- [ ] **Generali** (l'unica casualità ammessa in battaglia).

## 5. Più avanti (dalla roadmap)

- [ ] Server multiplayer, login, partite condivise.
- [ ] Ricerca.
- [ ] Bot per le nazioni senza giocatore.
- [ ] Partite storiche con eventi e scenari.

## Pannello dell'armata e combattimento (19/11, dalle foto del gioco di riferimento)

- [x] **Pannello in basso** con le foto delle unità, la salute totale, dove/meta/arrivo; "i" apre Info armata, una foto la
  scheda dell'unità.
- [x] **Ripartizione del danno come nel wiki del riferimento** (19/11) (pagina COMBAT): per classe in base al numero di unità,
  dentro la classe per tipo di unità in base al numero, dentro il tipo divisa in parti uguali; le unità di un tipo muoiono
  solo quando la vita del tipo scende sotto il 50%. Il fuoco mirato è una regola nostra (lì non c'è): da decidere dopo.
- [x] **Navi e aerei come il wiki** (19/11): le navi (`applyShipDamage`) e gli aerei colpiti dalla contraerea (`damageAircraft`)
  usano ancora "prima il più malconcio"; da allineare alla ripartizione delle armate (per tipo, parti uguali sopra metà).
- [ ] **Danno a più armate** (wiki: chi attacca colpisce anche le altre armate nemiche entro 5 km dal bersaglio, diviso
  in base al numero di unità).
- [ ] **Aviazione da finire:** pattuglia con intercettazione tra caccia (combattimento aria-aria), spostamento oltre la
  portata come convoglio a terra, riparazione degli aerei, controllo del fuoco per gli aerei.
- [ ] **Morale dell'armata** (legato ai generali).
- [x] **Valori mancanti nelle schede** (19/11): ogni unità ha ora un valore contro navi, sottomarini, edifici (e le navi
  contro la costa), 0 dove non fa danno; anticarro 0,5 contro le navi, edifici: anticarro 0,25, corazzata 3, incrociatore
  1,5, cacciatorpediniere 0,5.
- [x] **Danni agli edifici** (19/11): combattimento, artiglieria, aerei e navi vicino al centro di una provincia nemica;
  artiglieria e navi bombardano anche una provincia vuota; prima le fortificazioni, poi gli altri; condizione che riduce
  l'effetto, a zero un livello in meno; tasto Ripara a pagamento.
- [ ] **Attacco aereo a una provincia** (anche vuota) per colpirne gli edifici: serve un bersaglio "provincia" negli
  ordini della squadriglia (oggi gli aerei colpiscono gli edifici solo attaccando un'armata vicino al centro).
- [ ] **Combattimento aria-aria:** i valori `vsAir` ci sono ma non si usano (serve la pattuglia).
- [ ] **Bonus di difesa in casa** (wiki: +15% di danno e −15% di danno subito nelle province core) e **difensori sommati**
  nella stessa zona (limite di 10 unità per classe sul gruppo intero).
- [x] **Barra dei comandi**: Aggiungi tappa, Muovi, Attacca, Treno, Distruggi i ponti, Dividi e Ritarda in finestrelle a
  parte, Fermati. Promozione dopo la ricerca.
- [x] **Marcia forzata** (19/11): velocità doppia, −5% della vita all'ora (non sotto il 10%), tasto solo in marcia.
- [x] **Controllo del fuoco** per l'artiglieria (19/11): non sparare, rispondi al fuoco, fuoco a volontà, offensiva. Poi per
  gli aerei.
- [x] **Velocità ×6** (19/11): spostamenti due volte più veloci; le schede mostrano le velocità vere.

