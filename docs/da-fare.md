# Cose da fare

*Lista nata il 18/11/2026 confrontando il gioco con quello di riferimento. Prima finiamo l'aspetto grafico della mappa, poi
si prendono le altre una alla volta. Quando una è fatta si toglie da qui (e si scrive nel game design o nel CLAUDE.md).*

## 0. Mondo: cose aperte

- [x] **Strade, approdi, coste, riquadri delle unità, guarnigioni delle isole, linee delle flotte, aerei** (13/12).
- [x] **Bandiere secondo la data della partita** (13/12): Germania dal 15/9/1935, Spagna dal 1/4/1939; disegnate anche
  quelle dei 24 stati minori del mondo.
- [x] **Diplomazia**: nell'elenco solo le nazioni che partecipano (`activeNations`): 30 in Europa 1933, 71 nel mondo 1939
  (Cecoslovacchia, Albania ed Etiopia sono occupate e tornano se riprendono una provincia) (13/12).
- [x] **Tannu Tuva** stato a sé nel mondo del 1939, alleato dell'URSS (13/12).
- [ ] Da decidere: pedine delle navi per Germania e Italia (mancano: la flotta resta un gettone anche da vicino).
- [ ] Ferrovie, grandi fiumi e ponti, zone di mare con nome, porte dei convogli, edifici dello scenario (Maginot…), liste di
  città a mano per URSS, USA, Giappone e Cina, eventi storici.

- [x] **Approdi sulla costa** (13/12): il puntino d'imbarco sta sulla riga della costa in tutte le mappe, e le armate salgono e
  scendono proprio lì (prima il puntino era al largo e l'imbarco vero altrove). Un test lo controlla.
- [x] **Segnalini da lontano e bandierine** (13/12): da lontano ogni segnalino sta sul suo punto (prima si scostava di pochi pixel,
  centinaia di km sul mondo) e quelli vicini della stessa nazione diventano uno con il totale; toccandolo ci si avvicina. Bandiera
  della nazione accanto a ogni cartellino, come nel gioco di riferimento.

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
- [x] **Punti vittoria e soglia** (19/11): 10 per città, soglia scelta da chi crea la partita (35% di partenza), nazioni giocabili scelte in "Nuova partita"; vincono solo le giocabili.

- [x] **Confini delle province e degli stati** (19/11): lati in comune tra province vicine (da una griglia fine,
  semplificati a ~2 km), confini tra stati spessi e scuri, tra province sottili e scuri, in tutte le modalità.
- [x] **Nomi delle nazioni** in grande quando si guarda da lontano, e livelli di dettaglio per zoom (18/11).
- [ ] **Colori.** Decidere se la mappa di partenza colora per nazione o per rapporto con te (tu chiaro, nemici rossi, gli
  altri verdi, come nell'originale; da noi è la modalità Diplomazia).
- [x] **Giro in Norvegia e Svezia** (5/12): isolette bianche fuori dalle province tolte (diventano mare anche per le navi),
  niente più alone verdognolo lungo le coste, strada Drammen–Oslo (e via Drammen–Østlandet che attraversava il fiordo),
  fiordi di Oslo e Drammen navigabili con gli approdi sotto le città, approdo di Uppland a Östhammar passando da Uppsala.
- [x] **Isole perse** (5/12): Lofoten e Vesterålen, Åland, Bornholm, Isola di Man, Wight, Dodecaneso non stanno in nessuna
  provincia e restano mare: deciso di lasciarle così.
- [ ] **Strade:** controllare a occhio le linee dritte su tutta la mappa (gomiti strani, linee che si incrociano, approdi in
  posti scomodi) e correggerle a mano dove serve.

## 2. Mare

- [x] **Rete del mare** (5/12): approdi, incroci al largo, stretti e porte, con rotte dritte tra i punti; ci vanno flotte,
  trasporti e convogli, e si fermano anche a metà rotta. Imbarco e sbarco negli approdi, che sono punti della rete.
- [ ] **Rete del mare da controllare a occhio** (come le strade): rotte strane da togliere o aggiungere a mano in
  `sea.config.json` (`network.remove`/`add`); i traghetti a terra restano quelli della rete delle strade.
- [x] **Convogli mercantili** rifatti (1/12): arrivo in giornata, partenza subito, rotta con nolo, pedaggi e rischio,
  stretti con pedaggio e sequestro, intercettazione lungo il tratto percorso.
- [x] **Opinione tra nazioni e bot**: discusso il 5/12; fatto lo strato 1 (diplomazia con carattere, opinione e paura).
- [x] **Bot, strato 2: difesa** (5/12): guarnigioni secondo il pericolo, arruolamento con riserva, contrattacco o rinforzo,
  riparazioni, con la nebbia di guerra.
- [x] **Bot, strato 3: economia** (5/12): contratti, costruzioni secondo il bisogno, borsa.
- [x] **Bot, strato 4: attacco** (5/12): città nemiche più convenienti, superiorità 1,5, guerre dei bot accese.
- [ ] **Bot da rifinire giocando:** investono molto in industria (200 livelli in 10 giorni); puntano solo le città (le
  campagne nemiche restano); non usano ancora navi, aerei, sbarchi né il treno di proposito; con forze pari le guerre si
  spengono in tregua; nessuna "ambizione": i bot aggressivi dichiarano guerra solo se l'opinione è già scesa.
- [ ] **Traghetti:** una flotta nemica che arriva mentre un'armata attraversa oggi non la ferma (si controlla solo all'ordine).
- [x] **Manica senza traghetto** (per la Gran Bretagna serve uno sbarco) e **isole lontane** (Baleari, Creta, Egeo, Ionie,
  Gotland, Orcadi, Shetland, Ebridi) raggiungibili solo con i trasporti: confermato il 5/12.

## 3. Strade e marcia

- [ ] **Sterrati:** dal 30/11 (ferrovie fino al grado 8 di Natural Earth, che contano anche come strade) sono scesi da 301
  a 176 collegamenti per lo più fuori strada (erano un quarto: Spagna, Francia del sud, Finlandia, Unione Sovietica). Tenerli più lenti o aggiungere a mano le strade principali che mancano.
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

- [ ] **Mappa del mondo per la partita storica** (deciso il 6/12, piano in `docs/mappa-mondo.md`): la storica si gioca
  su tutto il mondo, la fiction resta sulla mappa Europa 1933. Geometria semplificata come nel riferimento, città =
  provincia intera, solo i grandi fiumi (con i ponti), mappa che si srotola. Le città della storica (per popolazione)
  si scelgono lì; la lista europea proposta il 5/12 (URSS +7, Germania +6...) non serve più.
- [ ] **Vocazione nella fiction**: oggi calcolata dai dati (la Germania esce "cibo"); decidere se fissarla a mano.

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
- [x] **Danno a più armate** entro 5 km dal bersaglio (19/11), come nel wiki.
- [x] **Pattuglia e combattimento tra aerei** (19/11): intercettazione nel cerchio, attacco alla prima armata nemica, riparazione a terra a pagamento.
- [x] **Spostamento oltre la portata** (19/11): scali nelle basi, poi a terra come convoglio indifeso.
- [ ] **Aviazione, il resto:** unire le squadriglie, controllo del fuoco per gli aerei.
- [ ] **Morale dell'armata** (legato ai generali).
- [x] **Valori mancanti nelle schede** (19/11): ogni unità ha ora un valore contro navi, sottomarini, edifici (e le navi
  contro la costa), 0 dove non fa danno; anticarro 0,5 contro le navi, edifici: anticarro 0,25, corazzata 3, incrociatore
  1,5, cacciatorpediniere 0,5.
- [x] **Danni agli edifici** (19/11): combattimento, artiglieria, aerei e navi vicino al centro di una provincia nemica;
  artiglieria e navi bombardano anche una provincia vuota; prima le fortificazioni, poi gli altri; condizione che riduce
  l'effetto, a zero un livello in meno; tasto Ripara a pagamento.
- [x] **Attacco aereo a una provincia** (19/11): con Attacca si tocca una provincia nemica, anche vuota; contraerea delle armate vicine al centro, poi edifici e morale.
- [x] **Difesa in casa e difensori sommati** (19/11), come nel wiki.
- [x] **Barra dei comandi**: Aggiungi tappa, Muovi, Attacca, Treno, Distruggi i ponti, Dividi e Ritarda in finestrelle a
  parte, Fermati. Promozione dopo la ricerca.
- [x] **Marcia forzata** (19/11): velocità doppia, −5% della vita all'ora (non sotto il 10%), tasto solo in marcia.
- [x] **Controllo del fuoco** per l'artiglieria (19/11): non sparare, rispondi al fuoco, fuoco a volontà, offensiva. Poi per
  gli aerei.
- [x] **Velocità ×6** (19/11): spostamenti due volte più veloci; le schede mostrano le velocità vere.

