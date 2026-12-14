# Mappa del mondo per la partita storica (piano del 6/12/2026)

La **partita storica** si gioca su tutto il mondo (con le colonie) e parte dal **1° giugno 1939** (decisione del
6/12/2026, prima era il 1933: così Anschluss, Monaco, Etiopia, Spagna e Albania sono già fatti e restano da decidere solo
le scelte che contano, il patto Molotov-Ribbentrop, la Polonia, l'entrata in guerra di Italia, Giappone e Stati Uniti).
Ogni nazione ha i suoi equilibri veri:
impero britannico e francese, Stati Uniti, Giappone, petrolio di Persia e Iraq, Suez. La **fiction** resta sulla mappa
Europa 1933 di adesso, che è già pronta: con quella si prova il gioco nel frattempo.

La mappa europea ci ha insegnato che le correzioni a mano, provincia per provincia, non scalano (la sola Norvegia ha
preso giorni). Per il mondo si cambia metodo, guardando come fa il gioco di riferimento: **geometria volutamente
semplice e regole automatiche**.

## Decisioni (6/12/2026)

1. **Geometria semplificata.** Coste e confini con pochi tratti dritti (tolleranza 5–10 km, come la costa dalmata del
   riferimento); niente fiordi; le isole piccole (sotto 1.000–2.000 km²) spariscono.
2. **La terra è l'unione delle province.** Oggi il disegno usa le coste dettagliate di Natural Earth e le province hanno
   i loro confini, un po' diversi: da lì vengono terra sparsa, aloni, isolette fuori provincia e approdi in fondo ai
   fiordi. Nel mondo la costa *è* il bordo delle province semplificate: quello che si vede, dove marciano le armate e
   dove finisce il mare per le navi coincidono, e la regola degli approdi funziona da sola.
3. **Province con un budget automatico.** Dalle regioni amministrative di Natural Earth, fuse da sole fino a una
   dimensione obiettivo che dipende dalla popolazione: fitte in Europa, India, Cina orientale, costa est americana;
   enormi in Siberia, Sahara, Amazzonia, Canada del nord. Obiettivo indicativo 1.500–2.000 province.
4. **Città = provincia intera** (come nel riferimento): la provincia ha il segno di città, non c'è una provincia
   piccola ritagliata. Quali città: per popolazione nel 1933 (regola del 6/12), con un minimo per nazione. La mappa
   europea della fiction resta con le province-città ritagliate; si deciderà dopo una partita se cambiarla.
5. **Strade come linee sul reticolato**, come in Europa: le truppe si muovono solo sulla rete. Ogni provincia è
   collegata alle confinanti con una linea centro → confine in comune → centro; tempi dalla distanza e dal terreno;
   ferrovia sì/no con una regola semplice. Niente strade vere da seguire e niente `links.config.json` da curare: se una
   linea viene brutta si sposta il centro della provincia.
6. **Solo i grandi fiumi**, ma con tutta la meccanica dei ponti, così il genio conta: una lista di fiumi (Reno, Danubio,
   Vistola, Dnepr, Don, Volga, Nilo, Eufrate, Indo, Gange, Yangtze, Fiume Giallo, Mississippi, Missouri, San Lorenzo,
   Paraná… da fissare). Ogni linea della rete che passa un grande fiume ha un ponte storico (le linee sono le strade
   principali); i ponti si fanno saltare, il genio costruisce ponti di barche, si guada dove il ponte non c'è più.
7. **Mare quasi tutto automatico.** Griglia di 0,25° (in Europa 0,1°); zone di mare dai poligoni dei mari con nome di
   Natural Earth; a mano solo gli stretti chiave (Gibilterra, Suez, Panama, Bosforo e Dardanelli, Stretti danesi,
   Manica, Otranto, Messina, Malacca, Sonda, Bab el-Mandeb, Hormuz, Tsushima, Bering…); la rete del mare
   (`seaNetwork.ts`) è già automatica.
8. **Terreno dipinto più grossolano**: stesso programma (`build-terrain-tiles.ts`), livello più fine a 400 m per pixel
   (in Europa 100): circa 16 volte meno dati per area, su una terra circa 15 volte più grande.
9. **Economia dai dati per stato**: popolazione e PIL 1933–38 per nazione (serie di Maddison) divisi tra le province in
   base alla popolazione; a mano solo i giacimenti di petrolio veri (Texas, California, Venezuela, Messico, Persia,
   Iraq, Baku, Grozny, Romania, Indie olandesi, Birmania).
10. **Mappa che si srotola**: il mondo si ripete a destra e a sinistra, come nel riferimento (trascinando si gira il
    mappamondo senza bordi). Proiezione cilindrica (tipo Miller), senza Antartide, latitudini più o meno da 56° S a 83° N.
11. **Regola di lavoro**: tutto si costruisce da regole e si guarda il risultato da lontano. A mano solo i casi che
    contano per il gioco (uno stretto, una capitale, il centro di una provincia); quando una regola sbaglia si corregge
    la regola, non il caso.

## Fasi

0. **Preparazione.** Script delle mappe per più mappe (`world-1939`, allora `world-1933`, accanto a `europe-1933`, librerie in comune);
   la longitudine che si ripete in `shared/src/nav/` (distanze, griglia, percorsi che passano il bordo) e nel client
   (camera, disegno ripetuto, ricerca della provincia sotto il puntatore). Va fatto per primo, perché tocca tutto.
   **Fatto il 6/12/2026**: longitudini per la via più corta (`lngDelta`, `lerpLngLat` in `shared/src/geo.ts`), griglia
   con `wrap` (`neighborCell`, `colDelta`), proiezione scelta dalla mappa (`MapData.projection`, `projectionFor`,
   Miller per il mondo), più mappe nel client (`loadMap(mapId)`, per le prove `?map=world-1939`), camera senza bordi
   e disegno ripetuto nelle copie del mondo in vista (`MapRenderer.renderWrapped`), tocchi ed etichette in tutte le
   copie, frecce e rotte senza salti al bordo (`projectPath`, `projectNear`). Banco di prova: `npm run build:world -w
   data` (`build-world-1933.ts`: uno stato o colonia del 1933 = una provincia, file fuori da git).
1. **Province e confini.** Stati del 1933 con le colonie da CShapes 2.0 (la fonte che usiamo già, copre il mondo);
   regioni fuse al budget; semplificazione che tiene i lati in comune (`lib/topology.ts`), così due province
   confinanti restano attaccate; isole piccole tolte.
   **Fatto il 6/12/2026** (`build-world-1933.ts`, tabella in `data/maps/world-1933/config.json`): 170 territori CShapes
   assegnati al padrone del 1933 (`units`), terre scoperte per paese di Natural Earth (`adm0Fallback`), territori
   ritagliati (`overrides`: Manciukuò, Hong Kong, Macao), capitali del 1933 (Nanchino); le regioni si fondono dentro il
   loro territorio fino a peso 1 (superficie / 50.000 km² + abitanti / 2 milioni; sotto 12.000 km² sempre), quelle
   pesanti per la gente si tagliano a metà del peso (al massimo 3 tagli, mai una parte sotto un terzo) e le parti
   prendono il nome della loro città principale; frammenti staccati alla confinante. Risultato: circa 1.540 province,
   73 nazioni. Gli abitanti usati per il peso sono quelli di oggi (Natural Earth): con quelli del 1933 (fase 2) Cina,
   India e Africa avranno meno tagli.
2. **Città ed economia.** **Fatto il 6/12/2026** (`config.json`: `economy`, `cityRenames`, `modernTowns`): per ogni
   territorio abitanti del 1933, quota urbana e PIL pro capite di fine anni '30 (stime vicine a Maddison; le metropoli
   europee come nella mappa europea, l'Unione Sovietica e la Turchia per intero). Dentro il territorio la parte urbana
   segue le città di oggi di Natural Earth, quella rurale la superficie, più fitta dove ci sono più città e meno a nord;
   questi abitanti decidono anche fusioni e tagli. Città per territorio: round(√milioni di abitanti), al massimo 22, nessuna
   sotto 1 milione (la capitale sempre), mai due a meno di 60 km; la provincia prende il nome della città (nomi del 1933:
   Leningrado, Saigon, Batavia, Keijō…; le città fondate dopo, come Abuja o Islamabad, non contano). Risorse come in
   Europa; petrolio dai 44 giacimenti veri del 1938. Risultato: circa 1.480 province, 337 città (Regno Unito 51 con
   l'impero, Francia 36, Cina 22, Stati Uniti 16, Giappone 15, Unione Sovietica 13, Germania 8, Italia 7).
   **Spostata al 1° giugno 1939** (6/12/2026, `world-1939`, `build-world-1939.ts`): Austria, Sudeti e Memel tedeschi
   (territorio di casa), Danzica città libera, Slovacchia a sé, Rutenia subcarpatica ungherese, Dodecaneso italiano
   (CShapes lo dà alla Grecia), Birmania e Aden separati dall'India, capitale cinese a Chungking; Boemia-Moravia,
   Albania ed Etiopia restano nazioni a sé sulla mappa (il padrone di partenza, Germania o Italia, lo dirà lo scenario:
   vedi "Condizioni di partenza"). Abitanti del 1939 (grandi nazioni a mano, le altre +6% fuori dall'Europa e +3% in
   Europa). **Città scritte a mano** per Italia, Germania, Regno Unito, Francia e le loro colonie
   (`economy.cities.lists`, per territorio; la capitale c'è sempre; `[]` = nessuna) con capitali, porti e basi che
   contano (Tripoli, Bengasi, Tobruch, Asmara, Rodi, Malta, Singapore, Aden, Gibuti, Biserta…); gli altri territori
   seguono ancora la regola. **Tutte le città valgono 10 punti**, colonie comprese (decisione del 6/12/2026).
   Corretti: gli abitanti dei frammenti staccati andavano persi (al Giappone mancavano 15 milioni), le città sulla costa
   semplificata cadevano in mare (Venezia, Bengasi, Marsiglia), Singapore e Malta sparivano (`keep`).
   Risultato: circa 1.510 province, 347 città (Regno Unito 47, Francia 34, Cina 22, Italia 17, Germania 17, Stati
   Uniti 16, Giappone 15, Unione Sovietica 13). **Da fare**: liste a mano anche per Unione Sovietica, Stati Uniti,
   Giappone, Cina e le altre (nomi del 1939: Char'kov, non Charkiv).
3. **Rete**: linee tra le province, grandi fiumi e ponti, ferrovie. **Strade fatte il 13/12/2026** (`lib/worldRoads.ts`):
   ogni strada va dal centro al confine in comune e all'altro centro per la via più corta dentro le due province (mai in mare
   né in paesi terzi); quelle doppie si tolgono (giro da una provincia della stessa nazione entro 1,22 volte); traghetti negli
   stretti sotto i 24 km; un approdo per ogni provincia costiera, con il puntino sulla riga della costa. Circa 3.100 strade (prima 4.041), nessun incrocio.
   **Strade affiancate** (14/12/2026, `mergeSideBySide`): due strade dallo stesso centro che restano a meno di 14 km (+18%
   della distanza dal centro) per almeno 40 km confluiscono: la più corta resta, l'altra la segue fino al bivio, solo se resta
   nelle sue due province (erano 125 coppie: Tibet e Sinkiang, Canada, Sahara, Groenlandia…; dopo restano gli stessi 3 problemi di `check:world` e nessun incrocio). Il client disegna una volta
   sola il tratto in comune (`ownPieces` in `LinkLayer.ts`), altrimenti due tratteggi sfasati sembrano una linea piena. Griglia
   a 0,125° (era 0,25°), e le celle dove passa una strada vanno a una delle sue due province. Controllo con `npm run
   check:world -w data`. Mancano fiumi, ponti e ferrovie.
4. **Mare** (rotte e stretti fatti il 13/12/2026: 10 stretti che si chiudono a chi è in guerra con le rive, Suez e Panama
   compresi, e la rete fissa delle rotte con maglie da oceano): zone, stretti, approdi, rete del mare, porte e convogli (nel mondo il "resto del mondo" del mercato estero
   è in gran parte sulla mappa: da rivedere quali porte restano).
5. **Terreno dipinto.** **Fatto il 12/12/2026** (`npm run fetch:world -w data` una volta, poi `npm run build:terrain:world -w
   data`, circa un'ora, o con `-- --cities` solo i pezzi con le città, 10 minuti; tessere in `client/public/terrain-world-1939/`, fuori da git): stesso programma dell'Europa
   (`build-terrain-tiles.ts --map world-1939`), 407 m per pixel, 192 tessere esatte per un giro del mondo. Idea "modulare":
   dove stanno le catene e quanto sono alte viene da dati leggeri (altitudine a 1 km, 230 MB invece di 1,1 GB), le creste
   piccole si ripetono da un campione vero delle Alpi, forti dove c'è rilievo e assenti in pianura (`lib/mountains.ts`).
   Tipi di terreno dalla copertura MODIS letta secondo la latitudine, con deserto, giungla e savana in più
   (`lib/worldPaint.ts`). **Province con la città**: una pianta presa dalla libreria delle 88 europee, ingrandita e
   ritagliata dentro la provincia, con i tetti della regione (`lib/worldCities.ts`). **La costa è quella delle province** (13/12/2026, idea di Lorenzo):
   l'acqua dei satelliti collegata al mare dentro la sagoma di una provincia diventa terra, restano solo i laghi (`fillCoasts`;
   `-- --coasts` ridipinge solo quei pezzi). Nel gioco i colori delle nazioni si
   schiariscono avvicinandosi, così da vicino si vede il terreno (`fillAlpha` in `client/src/map/mapModes.ts`).
6. **Nazioni**: circa 65 stati indipendenti nel 1933 più le colonie; capi, bandiere, dottrine, carattere dei bot,
   nazioni giocabili.
7. **Condizioni di partenza** (scenario del 1° giugno 1939, proposta del 6/12/2026, da discutere): eserciti, flotte e
   aviazioni rappresentativi di quelli veri (composizione dagli ordini di battaglia, scala da decidere), territori
   occupati (Boemia-Moravia, Albania, Etiopia, la Cina orientale ai giapponesi), morale per provincia (rivolta araba in
   Palestina, resistenza etiope, Spagna dopo la guerra civile), economia (scorte, riserve di petrolio, edifici:
   fortificazioni come Maginot e Vallo occidentale, basi navali, industria), rapporti (guerra Cina–Giappone, Patto
   d'acciaio, garanzia anglo-francese alla Polonia), calendario e capi del 1939. Il mantenimento dell'esercito di
   partenza deve stare dentro l'economia del 1938, come la spesa militare vera.
   **Regola delle terre prese prima del 1939** (decisione del 6/12/2026): si simulano le condizioni vere, zona
   irrequieta = occupata, zona tranquilla = di casa. Austria, Sudeti, Memel e Ungheria meridionale di casa;
   Boemia-Moravia, Albania, Etiopia e Cina orientale occupate (morale basso, la rivolta le restituisce alla nazione
   d'origine). Dove non c'è una nazione a cui tornare (colonie: Palestina, Rutenia subcarpatica) l'irrequietezza è solo
   morale di partenza basso. Fortificazioni ed economie si fanno con gli edifici che ci sono già (fortificazioni,
   industria, fabbriche, cantieri, porti, aeroporti), messi dallo scenario provincia per provincia.
   **Scala** (decisione del 6/12/2026): un'unità di fanteria = una divisione vera.
   **Fatto il 6/12/2026**: il livello scenario (`shared/src/game/scenario.ts`, applicato da `createGame` nelle partite
   storiche su una mappa che ha `scenario.json` accanto; province scelte per nome, nazione d'origine o area, così lo
   scenario regge quando si rigenera la mappa): data del calendario (`GameState.startDate`), terre occupate, morale,
   rapporti, edifici, armate (sostituiscono quelle di regola della nazione), scorte. `data/maps/world-1939/scenario.json`
   ha per ora occupazioni (Boemia-Moravia, Albania, Etiopia, 60 province cinesi al Giappone: Pechino, Shanghai,
   Nanchino, Wuhan, Canton, Hainan), morale (Spagna, Palestina, Rutenia) e rapporti (guerra Cina–Giappone, Patto
   d'acciaio, Germania–Slovacchia, Giappone–Manciukuò, Francia–Regno Unito, Francia–Polonia, Unione Sovietica–Mongolia).
   **Forze del 6/12/2026** (`scenario.json`: `armies`, `fleets`, `squadrons`, `scale`, `garrisons`, note in `forces`):
   armate di terra di tutte le nazioni principali (Germania 51 divisioni di pace, Italia, Francia, impero britannico,
   Unione Sovietica, Giappone, Cina a due divisioni per unità, Polonia, Stati Uniti, l'Europa minore), flotte e
   aviazioni con le navi e gli aerei veri, ridotti da una scala provvisoria (corazzate e portaerei 2:1, incrociatori
   5:1, cacciatorpediniere 12:1, sommergibili 8:1, aerei 60:1); le nazioni non elencate hanno un presidio nella capitale
   pagato col 30% del denaro; le nazioni occupate per intero (Cecoslovacchia, Albania, Etiopia) senza esercito.
   **Marina e aviazione sostenibili** (pacchetto approvato il 6/12/2026): navi in porto e aerei a terra costano metà
   denaro e un quarto del petrolio (`IDLE_UPKEEP` in `data/economy.ts`); riserve di petrolio vere a metà 1939
   (`oilReserveMt`, milioni di tonnellate con la scala della produzione: Giappone 4,5, Regno Unito 7, Francia 3,
   Germania 2,3, Italia 1,4); aerei 100 per unità; divisioni italiane a tre quarti (`armyScale`). Con tutto in porto e a
   terra il denaro speso va dal 10% (Stati Uniti) al 79% (Italia) e al 90% (Romania, Jugoslavia); il petrolio basta per
   anni al Giappone, circa 500 giorni all'Italia.
   **Risorse per bacini veri** (6/12/2026, `config.json` → `resources.regions`): circa 150 bacini industriali (beni:
   Ruhr-Renania, Sassonia, Midlands, Parigi, Milano, Kantō, Detroit…) e minerari (metallo: Kiruna, Lorena, Alta Slesia,
   Donbass, Urali, Katanga, Chuquicamata, stagno malese e boliviano…); le miniere in zone vuote hanno una produzione
   minima (`Province.mainMinimum`: Kiruna 5.000 al giorno); fuori dai bacini la capitale fa beni e le prime città
   beni, cibo, metallo; ogni nazione ha almeno una provincia per risorsa. Germania 58.700 beni e 20.700 metallo (prima
   9.800 e 6.500), Svezia 5.000 metallo (prima 600). Presidi delle nazioni che non pagano neanche una fanteria: nessuno.
   Tolto il pezzetto sovietico sulla costa della Prussia Orientale (le terre scoperte non fanno territorio a sé).
   **Restano** (accettati): le nazioni di una provincia sola fanno una risorsa sola (Lussemburgo, Estonia, Danzica,
   Slovacchia, America centrale: cibo o beni in rosso); la Cina non produce beni (li dava l'aiuto estero).
   **Province grandi tagliate anche per superficie** (6/12/2026, `MAX_PROVINCE_KM2` 300.000 km²: le terre vuote come
   Australia Occidentale, Siberia, Canada del nord, Sahara si dividono a metà della superficie, fino a 3 tagli; le parti
   prendono il nome della loro città principale anche se piccola, `TOWN_NAME_MIN` 5.000 abitanti: Kalgoorlie, Alice
   Springs; con lo stesso nome un numero nella parentesi, "Territorio del Nord (sud-ovest 2)"): 1.658 province.
   Australia con 40 province e 6 città (Canberra capitale nel Territorio della capitale, ritagliato con `overrides`,
   Sydney, Melbourne, Brisbane, Adelaide, Perth: giocabile come le grandi), Nuova Zelanda con 4 province e 3 città
   (Wellington, Auckland ritagliata con Northland e Waikato, Christchurch).
   **Da fare**: edifici dello scenario.
8. **Storia**: eventi e scenari (§13 del game design), dopo.

Dopo la fase 1 la mappa è già guardabile; dopo la 3 è giocabile via terra.

## Da decidere strada facendo

- Dimensione delle province e numero delle città (si prova e si guarda).
- Quali colonie sono province del padrone e quali stati a sé (Egitto, Iraq, Manciukuò…).
- Velocità di movimento: con province molto più grandi forse serve un fattore diverso da `MOVEMENT.speedFactor`.

## Rete di movimento: cose emerse (10/12/2026, risolte il 13/12)

- Il centro di ogni provincia ora sta in una cella della provincia (`centersInTheirCells` in `build-world-1939.ts`):
  prima 197 città (Brisbane, Pechino, Recife…) avevano il centro in una cella di mare o della provincia accanto e non si
  raggiungevano via terra.
- Da fare con la rete vera (fase 3): le enclavi (Canberra dentro la provincia di Sydney) hanno una sola strada, quindi da
  Canberra verso Melbourne o Perth si passa da Sydney e si torna indietro; le linee dritte tra centri a volte tagliano un
  paese vicino lungo i confini frastagliati (Vilnius–Grodno passa in Lituania: la Polonia non raggiunge Vilnius); isole e
  colonie oltremare aspettano gli approdi e il mare (fase 4).
