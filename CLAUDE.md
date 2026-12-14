# 1940 World at War

Gioco di strategia multiplayer ambientato nella Seconda guerra mondiale, **ispirato** a Supremacy: Call of War 1942.
Lo scopo è avere una versione privata da giocare con un piccolo gruppo di amici: **niente acquisti in-game, niente pay-to-win**.

> Lingua: rispondi e commenta in **italiano**. Nomi di variabili, funzioni e file in **inglese**.

## Regole di progetto (importanti)

- **Codice, grafica, nomi e testi originali.** Prendiamo ispirazione dalle meccaniche, non dai contenuti.
- Il nome del gioco è "1940 World at War" (provvisorio). Non usare il marchio "Supremacy" o "Call of War" nel gioco.
- Il bilanciamento deve essere **equo**: nessuna valuta premium e nessun modo di accelerare pagando.

## Concetto di gioco

- Partite **persistenti in tempo reale**: durano giorni o settimane, i giocatori entrano qualche volta al giorno (come l'originale), ma con opzione di **velocità accelerata** per partite più brevi tra amici (es. x4, x10).
- Mappa del mondo (o dell'Europa) divisa in **province**. Ogni giocatore controlla una nazione.
- **Risorse**: cibo, beni (prodotti industriali), metallo, petrolio, denaro, manodopera. Prodotte dalle province, consumate da edifici e unità. I materiali rari sono stati tolti perché non servivano a niente. La produzione dipende dalla popolazione del 1933 e dallo sviluppo (PIL pro capite) della provincia; il petrolio solo dai giacimenti veri.
- **Edifici** nelle province: caserme, fabbriche, fortificazioni, ecc., con livelli.
- **Unità** con statistiche (attacco/difesa per tipo di bersaglio, velocità, vista, costo, mantenimento) e un **albero della ricerca** che sblocca unità e livelli.
- **Movimento** sulla mappa con tempi di percorrenza reali; **combattimento** automatico a tick quando eserciti si incontrano.
- **Diplomazia**: guerra, pace, tregua, mappa condivisa, diritto di passaggio, alleanza, embargo; chat tra nazioni. **Borsa degli scambi** tra nazioni.
- **Nebbia di guerra**.
- Fazioni/IA per nazioni non controllate da giocatori (fase successiva).

## Stack tecnico (proposta — da confermare con Lorenzo)

- **Linguaggio**: TypeScript ovunque (client, server, codice condiviso).
- **Client**: web app nel browser (Vite + React per l'interfaccia, PixiJS o Canvas per la mappa).
- **Server**: Node.js autoritativo; il server è l'unica fonte di verità sullo stato del gioco. Il client invia solo ordini.
- **Tempo reale**: WebSocket per aggiornamenti; simulazione a **tick** sul server.
- **Persistenza e account**: Supabase (Postgres + Auth) — il connettore Supabase è già disponibile.
- **Monorepo** suggerito:
  ```
  /client     # interfaccia e rendering mappa
  /server     # simulazione, API, WebSocket
  /shared     # tipi, regole di gioco, dati di bilanciamento (unità, edifici, ricerca)
  /data       # mappa e province (formato GeoJSON o JSON proprio)
  /docs       # game design, decisioni
  ```

## Principi di sviluppo

- **Logica di gioco deterministica e testabile** in `/shared`: funzioni pure che prendono stato + tempo trascorso e restituiscono il nuovo stato. Test unitari per combattimento, produzione e movimento.
- **Dati di bilanciamento in file di configurazione** (JSON/TS), non sparsi nel codice, così si possono ritoccare facilmente.
- Mai fidarsi del client: ogni ordine viene validato dal server.
- Procedere per **piccole milestone giocabili**, una alla volta.

## Roadmap iniziale

1. ✅ **Prototipo mappa**: rendering di una mappa con province cliccabili, zoom e spostamento (`client/`, PixiJS + React).
2. ✅ **Stato di gioco locale**: province con proprietario e risorse; produzione a tick (`shared/src/game/`, partita salvata nel browser).
3. ✅ **Unità e movimento**: creare un esercito, spostarlo tra province con tempo di viaggio (arruolamento nelle città, marcia nel proprio territorio).
4. ✅ **Combattimento** base e conquista delle province (dichiarazione di guerra, battaglie automatiche, ritirata, conquista passando dal nodo della provincia, morale e rivolte), genio e sanità (ponti distruggibili, ponti di barche, ospedali da campo), treno, partenze ritardate, pannello dell'armata con le azioni Muovi/Attacca, **edifici** (caserma, fabbriche, industria, ufficio di reclutamento; fortificazioni, aeroporto e porto costruiti dal genio).
5. **Server multiplayer**: ✅ partita condivisa e più giocatori via WebSocket (`server/`, `npm run server`, client con `?server=ws://…/ws`, 14/12/2026); da fare: login e salvataggi su Supabase, stato filtrato per nazione (nebbia e chat), lobby per creare la partita dal browser.
6. **Ricerca, diplomazia, nebbia di guerra** (✅ nebbia di guerra e modalità della mappa; edifici: danni con combattimenti e bombardamenti e tasto Ripara).
   **Marina** (in corso, 6 passi nel §8 del game design): ✅ il mare sulla mappa (zone, stretti, approdi, rotte); ✅ navi e flotte; ✅ combattimento navale (anche aerei contro navi e portaerei); ✅ sottomarini; ✅ trasporti e sbarchi; ✅ blocco navale e convogli mercantili.
7. Rifiniture: notifiche, velocità partita, IA per nazioni libere.
8. **Storia**: due tipi di partita scelti nella lobby, **storica** (eventi storici come opportunità con condizioni, forze fuori mappa come gli sbarchi americani) e **libera** (da un anno scelto decidono solo i giocatori); scenari con data di partenza, salto nel tempo nelle partite in solitaria (vedi `docs/game-design.md` §13). Prima servono patti di non aggressione nella diplomazia; gli sbarchi veri dopo la marina.

## Documentazione

- `docs/architettura.md` — mappa dettagliata del codice (client, motore, rete di movimento) e comandi in dettaglio.
- `docs/game-design.md` — meccaniche di gioco e valori di bilanciamento di partenza. Leggilo prima di lavorare sulla logica di gioco.
- `docs/da-fare.md` — lista delle cose emerse da fare (prima l'aspetto della mappa, poi le altre una alla volta).
- `docs/server-in-rete.md` — come mettere il server in linea (VPS o Mac di casa) e farci entrare gli amici.
- `docs/confronto-riferimento.md` — come il gioco di riferimento ha risolto comandi, pannelli e liste, i tempi osservati e le meccaniche che ci mancano (giro del 30/11/2026).

## Dove sta il codice

La mappa dettagliata di ogni file è in **`docs/architettura.md`**: leggila prima di lavorare su una parte del codice, e
quando aggiungi o cambi un modulo aggiorna lì la sua descrizione (non qui).

- `client/src/` — interfaccia React e mappa PixiJS: `map/` (disegno, camera, proiezioni, livelli della mappa), `ui/`
  (barre, pannelli, schede), `game/useLocalGame.ts` (partita locale salvata nel browser), `App.tsx` (ordini e scelte
  sulla mappa), pannelli di armate, flotte, squadriglie e province.
- `shared/src/game/` — motore di gioco puro e deterministico (`engine.ts` con `createGame` e `advance`, `orders.ts` con
  tutte le validazioni, combattimento, economia, morale, diplomazia, bot, marina, aviazione, scenario di partenza); test
  accanto ai file. Valori di bilanciamento in `shared/src/data/`.
- `server/src/` — server della partita in rete: `match.ts` (partita, ingresso delle nazioni, ordini), `server.ts` (WebSocket), `index.ts` (avvio e salvataggio su file); messaggi in `shared/src/net/protocol.ts`.
- `shared/src/nav/` — rete di movimento: griglia, rete fissa tra le province, mare, percorsi.
- `data/` — script che generano le mappe (`data/scripts/`) e mappe generate (`data/maps/europe-1933/`,
  `data/maps/world-1939/`); dati grezzi scaricati in `data/raw/` (fuori da git).
- Se cambia la forma di `GameState`, aumentare `VERSION` in `client/src/game/storage.ts` (i salvataggi vecchi vengono
  ignorati).

## Comandi

Monorepo con npm workspaces (`shared`, `data`, `client`, `server`), Node 24. Dettagli e opzioni in
`docs/architettura.md` ("Comandi in dettaglio").

- `./start.command` (o `npm start`) — avvia tutto; `--check` test e tipi, `--map` rigenera la mappa.
- `npm install`, `npm run dev` (client su http://localhost:5173), `npm test`, `npm run typecheck`.
- `npm run server` — server della partita in rete su ws://localhost:8790/ws (opzioni `--mode`, `--nations`, `--speed`, `--new`…); si gioca da http://localhost:5173/?server=ws://localhost:8790/ws.
- `npm run map:build` — mappa Europa 1933; `npm run build:world -w data` — mappa del mondo 1939 (fuori da git).
- `npm run build:links -w data`, `build:cities`, `build:terrain`, `build:tokens` — rete delle strade, città disegnate,
  terreno dipinto, pedine; `check:world` — controlla strade e approdi del mondo dopo `build:world`; `check:landings` — controlla che gli approdi di ogni mappa stiano sulla costa disegnata; `fetch:world` e `build:terrain:world` — dati e terreno dipinto del mondo (circa un'ora).

## Decisioni prese

- **Mappa**: prima versione solo **Europa**, con confini del **1933**. Le zone di mare si definiscono a mano sulla prima mappa (e così per le mappe future).
- **Caspio e Odessa** (5/12/2026): il Caspio è un lago (`lakes` in `config.json`: le province sulle rive non sono costiere, niente navi né porta della Persia); Odessa è la quinta città sovietica al posto di Baku (`urban.replace`), il petrolio di Baku sta nell'Azerbaigian orientale; la provincia rumena del sud della Bessarabia si chiama Budjak (`renameProvinces`, l'id resta `ROU_odessa`).
- **Province-città** (18/11/2026, `docs/province-citta.md`): ogni città è una provincia piccola a sé (forma irregolare di 12–24 km di raggio), ritagliata dalla provincia di prima; la campagna intorno prende il nome della regione storica e il nodo sul centro abitato più grande (`cityProvinces` in `config.json`). Ogni nazione giocabile in multiplayer ha **5 città** da 10 punti vittoria (soglia di default 35% dei punti della mappa, §10 del game design); le nazioni giocabili le sceglie chi crea la partita. Prossimo: conquista passando dal nodo della provincia.
- **Giocatori**: tutti gli stati sono selezionabili; massimo **8 giocatori umani**, la partita può partire anche con meno. Gli stati non scelti sono governati da **bot** (comportamento da definire).
- **Velocità**: si sceglie a inizio partita; per ora si sviluppa e si prova solo **x1**.
- **Niente casualità pura nel combattimento**: l'unica variabilità ammessa verrà dal **generale** al comando dell'armata (meccanica da definire). Fuori dal combattimento niente caso: anche le rivolte le decide la forza (dal 30/11/2026).
- **Gittate e distanze di ingaggio**: definite per singola unità. **Scala di gioco** (5/12/2026, come il compromesso del gioco di riferimento: la mappa è una plancia, i numeri sono in proporzione alle province): gittate, vista, scoperta dei sottomarini e distanza a cui si conosce la composizione ×3,5 (`SCALE.combatKm` in `data/scale.ts`, `gameKm`; tabelle `UNIT_TYPES` e `SHIP_TYPES` già allungate, valori veri in `realRangeKm`/`realSightKm` per le schede; aerei esclusi): l'artiglieria copre circa un terzo di provincia. Rallentamenti a piedi più leggeri: fuori strada 0,8, terreno al 60% (`TERRAIN_RULES.speedPenaltyShare`), e strada, terreno e territorio nemico insieme mai sotto metà velocità (`MOVEMENT.minLandShare`, `landShare`). Cerchi delle gittate e bersagli a tiro sulla mappa (`client/src/map/RangeLayer.ts`, `shared/src/game/ranges.ts`), "a tiro di / fuori tiro" nei pannelli dei nemici (`ui/ReachNote.tsx`).
- **Guerra**: si dichiara esplicitamente oppure scatta da sola quando si entra senza accordi nel territorio altrui (dichiara il padrone di casa). Accordi (passaggio, visione condivisa) evitano la guerra.
- **Combattimento**: ci si può ritirare; la provincia si conquista **passando dal suo nodo** (entro `COMBAT.nodeCaptureKm`, 1 km), anche se ci sono nemici altrove dentro; la difende solo un nemico sul nodo (entro `contactKm`). Le province senza nodo (isole senza strade) si conquistano attraversandole senza nemici dentro (`crossedProvinces` in `engine.ts`).
- **Conquista, morale e rivolte** (30/11/2026, §4 del game design): provincia conquistata al 25% di morale; ogni provincia va verso un obiettivo (base 100 in casa, 70 conquistata, più capitale, lontananza dalla capitale, vicini, armate nemiche, cibo, guarnigione, pace, ufficio di propaganda (+10 e −25% dei malus per livello); lontananza in ore di viaggio dalla capitale, in treno dove c'è la ferrovia, `capitalHours`); nelle conquistate sotto il 30% la milizia (forza dagli abitanti) affronta la guarnigione (forza delle truppe ferme del padrone) e, se vince, la provincia torna all'origine (edifici con un livello in meno). La caduta della capitale cambia il morale subito, una volta sola: −20 alle province di chi la perde, +10 a quelle che il conquistatore gli ha tolto; ogni città conquistata +3 alle province conquistate dal vincitore (`applyCityTaken`).
- **Scheda dell'unità** (§7 del game design): attacco e difesa contro non corazzati, armatura leggera, armatura pesante, aerei, navi, sottomarini, edifici; danno al morale della provincia (artiglieria e aerei, mai sotto il 20%); costi; effetti del terreno. Valori nel §9 del game design (anticarro specializzato in difesa, artiglieria con gittata di 12 km). Poi morale dell'armata (legato ai generali) e livelli con la ricerca.
- **Edifici**: militari solo nelle città (caserma, fabbrica di mezzi corazzati, fabbrica di artiglieria, fabbrica aeronautica); il cantiere navale in ogni provincia sul mare (`coastal`, tutte con un approdo, anche in fondo ai fiordi); industria (+25% per livello di tutto ciò che la provincia produce: risorsa principale, petrolio compreso, e denaro; la manodopera solo con l'ufficio di reclutamento), ufficio di reclutamento e ufficio di propaganda ovunque; fortificazioni, aeroporto e porto li costruisce il genio.
- **Petrolio**: solo dai giacimenti veri; chi non ne ha lo compra dal **mercato estero** (contratto al giorno, limitato da città costiere, porti e vicini in pace; concessioni scontate per Regno Unito, Paesi Bassi e Francia), lo produce col **carburante sintetico** (metallo → petrolio) o conquista i pozzi (che chi si ritira può sabotare). Riserve iniziali storiche. La parte via mare arriva con un convoglio al giorno, che il nemico può affondare; almeno 2 navi di superficie di chi è in guerra o ha messo l'embargo bloccano i porti di una zona di mare, finché non le si affonda o non si portano più navi (§8, passo 6).
- **Partita fiction** (5/12/2026, §13): `GameState.mode` "fiction" (scelta in `ui/NationPicker.tsx`, `createGame` con `mode`, `applyFiction` in `game/fiction.ts`): le giocabili hanno la stessa produzione di ogni risorsa e le stesse scorte; risorsa e produzione di base di ogni provincia in `ProvinceState.fiction` (usate da `provinceProductionPerDay`, `provinceResource`, `hasOilWells`; restano alla conquista). La fiction si gioca sulla mappa Europa 1933.
- **Mappa che si srotola** (6/12/2026, fase 0 di `docs/mappa-mondo.md`): nel motore ogni differenza di longitudine passa da `lngDelta`/`lerpLngLat` (`shared/src/geo.ts`) e le ricerche sulla griglia da `neighborCell`/`colDelta` (`nav/grid.ts`, `grid.wrap`); la proiezione la sceglie la mappa (`MapData.projection`, `projectionFor`; nel client `setProjection` in `loadMap`, `projectPath`/`projectNear` per le linee che passano il bordo); `MapRenderer` con `wrapW` disegna una copia del mondo per ogni giro in vista (`renderWrapped`) e cerca tocchi ed etichette in tutte (`inCopies`). Mappa del mondo `npm run build:world -w data` (`data/scripts/build-world-1939.ts`, padroni al 1° giugno 1939 in `data/maps/world-1939/config.json`, fasi 1 e 2 fatte: ~1.510 province da regioni fuse e tagliate per peso, abitanti e PIL del 1939 per territorio, ~350 città scritte a mano per le grandi nazioni (`economy.cities.lists`, rapporto in `cities-report.json`) e per √abitanti per le altre, isole chiave tenute (`keep`: Malta, Singapore, Rodi), petrolio del 1938), scelta nella Nuova partita (`ui/NationPicker.tsx`, selettore Mappa con `availableMaps`; l'ultima mappa giocata si ricorda, `initialMapId`/`rememberMap` in `loadMap.ts`; cambiando mappa si resta nella creazione della partita, `useLocalGame(map, { fresh })`) o con `?map=world-1939`; risorse per bacini industriali e minerari veri (`resources.regions`, miniere con `Province.mainMinimum`).
- **Mappa del mondo per la storica** (6/12/2026, piano in `docs/mappa-mondo.md`): la partita storica si gioca su tutto il mondo con le colonie e parte dal **1° giugno 1939** (decisione del 6/12/2026: annessioni degli anni '30 già fatte, patto Molotov-Ribbentrop e Polonia ancora da decidere); tutte le città valgono 10 punti, colonie comprese; geometria semplificata come nel gioco di riferimento (la terra è l'unione delle province), province con un budget automatico, città = provincia intera scelta per popolazione, strade come linee sul reticolato, solo i grandi fiumi (con ponti, guadi e ponti di barche), mare automatico tranne gli stretti chiave, mappa che si srotola (longitudine che si ripete). Correzioni a mano solo per i casi che contano per il gioco.
- **Tipi di partita** (§13): nella lobby si sceglie **storica** (eventi, forze fuori mappa: Stati Uniti con sbarchi e aiuti, solo con le loro condizioni) o **libera** (da un anno scelto, niente eventi). Scelta prima nella "Nuova partita" locale, lobby vera con il server.
- **Nuova partita** (12/12/2026): il tipo decide la mappa. **Storica** = mondo del 1° giugno 1939, giocabili di partenza le 8 grandi potenze (`playable` in `scenario.json`); **Fiction** = Europa alla pari anche nell'esercito di terra, bot senza caratteri storici (`ui/NationPicker.tsx`, `equalArmies` in `engine.ts`, `personalityOf(nation, mode)`). Le partite in corso sull'altra mappa si riprendono da lì.
- **Grafica del mondo modulare** (12/12/2026): forma vera da dati leggeri, dettaglio ripetuto (creste dalle Alpi, piante delle città europee); niente scaricamenti più pesanti senza chiedere.
- **Dottrine** (§9): Alleati, Nipponici, Nazisti, Comunisti, per nazione in `shared/src/data/doctrines.ts`; per ora decidono le foto delle unità (`client/src/ui/unitImages.tsx`, immagini in `client/src/assets/units/`); poi un vantaggio e uno svantaggio ciascuna. Cambiano solo con eventi della partita storica.
- **Eventi storici** (§13 del game design): non un copione ma **opportunità con condizioni** (finestra di date, nazioni coinvolte, condizioni, scelte con effetti, risposta predefinita a scadenza). Tra soli bot accadono da sole; con un umano diventano una scelta; senza condizioni saltano. Opzione storia fedele/libera per i bot. Capi per data o legati al loro evento.
- **Scenari e salto nel tempo**: si può partire da una data (confini, capi, guerre di quel giorno). In solitaria si può saltare avanti di x mesi: il salto si ferma a ogni scelta che riguarda il giocatore e a ogni minaccia (guerra dichiarata, provincia persa, rivolta, armata distrutta) e mostra un riepilogo di quanto è successo.
- **Diplomazia** (§11): guerra da soli; pace e tregua (7 giorni, poi la guerra riprende) su proposta; accordi su proposta e revocabili da soli: mappa condivisa, diritto di passaggio, alleanza; embargo da soli. Chat tra nazioni. I bot rispondono subito con regole provvisorie.
- **Borsa degli scambi** (§3): offerte e richieste di cibo, beni, metallo e petrolio; lo scambio avviene solo se qualcuno accetta il prezzo.
- **Interfaccia**: in alto capo, risorse e calendario; in basso la barra con Diplomazia, Commercio, Edifici, Produzione (poi Ricerca). Edifici e produzione: prima si sceglie cosa, poi dove (province evidenziate sulla mappa).
- **Aviazione** (§9 del game design, da realizzare): 5 tipi con portata uguale per tutti (dalla RAF, ~10% in meno), raggio d'azione = metà portata. Ordini: spostamento (oltre la portata atterra nell'aeroporto più vicino alla meta e prosegue come convoglio vulnerabile a 18 km/h, anche in treno, e ridecolla quando può), attacco (solo su ordine del giocatore), pattuglia (cerchio di 60 km per 25 minuti, attacca da sola solo chi è in guerra con te). Rifornimento gratuito 30–45 min; riparazione a scelta con costo. Aeroporti condivisi con gli alleati, senza limite di aerei; i livelli riducono i tempi a terra. Squadriglie miste: velocità del più lento, portata più corta.
- **Terreno** (§9 del game design, "Terreno"): città, pianura, collina, foresta, montagna; un solo terreno per provincia più la zona di città (10 km) nelle province urbane, calcolato da altitudine e copertura del suolo reali con correzioni a mano (`data/maps/europe-1933/terrain.config.json`). Effetti per unità su velocità (fuori strada per intero, su strada a metà, treno escluso) e forza (attacco e difesa); i mezzi corazzati sono penalizzati in città, foresta e montagna. Artiglieria, anticarro e antiaerea vanno tutti a 18 km/h.
- **Nebbia di guerra e mappa** (§9): si vedono le proprie province (non le confinanti), quello che è entro la vista delle proprie armate e aerei in volo, e con la mappa condivisa quello che vede l'altro; proprietari e morale sono sempre noti. Modalità della mappa: politica, rilievo, morale, diplomazia, sopra una mappa base del rilievo (solo grafica).
- **Interfaccia dell'armata**: barra dei comandi sopra il pannello in basso (`ui/ArmyOrderBar.tsx`, come nel gioco di riferimento): Aggiungi tappa (bandierina col più), Controllo del fuoco (solo con l'artiglieria, finestrella con le 4 modalità), Muovi (verde), Attacca (rosso), Marcia forzata, Distruggi i ponti (per il prossimo ordine), Dividi e Ritarda (finestrelle sopra la barra; Ritarda ferma l'armata e la fa ripartire verso la stessa meta dopo il ritardo), Fermati; Aggiungi tappa, Marcia forzata, Ritarda e Fermati compaiono solo con l'armata in marcia; prima si sceglie l'ordine, poi si tocca la mappa. Ogni armata in marcia ha la sua freccia fino alla meta, anche non selezionata. Velocità dell'armata = unità più lenta. Treno automatico (dal 19/11/2026): la marcia lo prende da sola dove conviene, senza tempi di salita e discesa; 55 km/h nel proprio territorio con morale ≥ 70%, altrimenti 35 km/h.

## Decisioni aperte

- Quante province per la mappa Europa? La prima bozza generata ne ha ~360 (vedi `data/maps/europe-1933/`).
- Hosting del server: MacBook Air 2013 di casa o VPS economico.
- Comportamento dei bot: fatti i quattro strati (diplomazia, difesa, economia, attacco) il 5/12/2026; da rifinire giocando.
- Meccanica dei generali.
