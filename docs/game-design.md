# Game Design — dinamiche base

Documento di riferimento per le meccaniche del gioco. Le meccaniche sono **ricavate da guide pubbliche della community** (vedi Fonti in fondo) e riscritte con parole e numeri nostri.
I numeri sono **valori di partenza per il bilanciamento**, da tenere in `/shared/data` e ritoccare giocando.

Escluso per scelta: negozio, valuta premium (Gold), acceleratori a pagamento, alleanze/coalizioni ufficiali, forum, eventi a premi, ricompense giornaliere. Gli eventi storici invece ci sono (§13).

---

## 1. Tempo

- **Giocatori**: tutti gli stati della mappa sono selezionabili, fino a **8 giocatori umani**; la partita può iniziare anche con meno. Gli stati non scelti sono governati da **bot**.
- Il gioco è **in tempo reale**. I combattimenti si risolvono a **tick ogni 30 minuti** (tempo di gioco); la produzione è continua (calcolata in base al tasso orario).
- **Cambio giorno** ogni 24 ore di gioco dall'inizio della partita: lì si applicano morale, rivolte e consumi giornalieri.
- **Velocità partita** configurabile (x1, x4, x10…): moltiplica tutti i tempi (movimento, costruzione, produzione, ricerca, tick).

## 2. Mappa e province

- La mappa è divisa in **province**, ognuna con: proprietario, tipo, terreno, risorsa principale, morale, edifici, punti vittoria, centro (dove stazionano le guarnigioni) e confini.
- **Tipi di provincia**
  - **Urbana (città)**: produce la maggior parte delle risorse principali (~75% del totale), dà **punti vittoria** (es. 10), è l'unico posto dove si costruiscono **edifici di produzione militare**. Ogni nazione ha poche città (es. 5), ciascuna con una risorsa principale diversa.
  - **Rurale**: produce soprattutto **manodopera e denaro**, a volte una risorsa principale in piccola quantità.
- **Core / non-core**: le province iniziali di una nazione sono *core*. Quelle conquistate sono *non-core* e producono molto meno (es. **-75%**, cioè 1/4).
- **Terreni**: città, pianura, collina, foresta, montagna (la costa e il mare arriveranno con la marina). Un solo terreno per provincia, più la zona di città nelle province urbane; bonus e penalità per tipo di unità: vedi §9, "Terreno".

## 3. Risorse

| Risorsa | Uso principale |
|---|---|
| Cibo | Fanteria, morale (carenza = calo morale) |
| Beni | Prodotti industriali (attrezzi, vestiario, tessuti, cemento, legname lavorato): edifici e quasi tutte le unità |
| Metallo | Carri, artiglieria, navi |
| Petrolio | Mezzi motorizzati, aerei, navi |
| Denaro | Tutto (unità, edifici, ricerca) |
| Manodopera | Tutte le unità |

- Produzione sommata dalle province, moltiplicata per **morale** ed **edifici industriali**. Viene **accreditata a ogni tick di 30 minuti** di gioco (1/48 della produzione giornaliera); chi è offline la ritrova al rientro.
- **Economia storica** (deciso il 23/10/2026): ogni provincia ha una **popolazione stimata del 1933** e uno **sviluppo** (PIL pro capite di fine anni '30, Maddison Project, dollari del 1990; la media è quella nazionale, con correzioni regionali come Nord e Sud Italia). Valori al giorno, provincia core al 100% di morale:
  - **manodopera**: 0,38 per migliaio di abitanti;
  - **denaro**: 0,085 per migliaio di abitanti per ogni 1.000 $ di PIL pro capite;
  - **beni e metallo** (se sono la risorsa principale): 0,27 per migliaio di abitanti per ogni 1.000 $;
  - **cibo** (se è la risorsa principale): 0,8 per migliaio di abitanti per la radice del PIL pro capite in migliaia (anche le campagne povere rendono);
  - **petrolio**: solo nei **giacimenti veri** (Baku, Grozny, Maikop, Baschiria, Ploiești, Galizia, Bassa Sassonia, Albania), 2.000 al giorno per ogni milione di tonnellate estratte nel 1938;
  - minimo di 600 per la risorsa principale anche nelle province quasi vuote.
  - Esempio: Baviera meridionale (3,7 milioni, sviluppo alto) ~1.550 di denaro e ~1.450 di manodopera; Orenburg ovest (1,4 milioni, sviluppo basso) ~235 e ~520.
- **Stima della popolazione** (`economy` in `data/maps/europe-1933/config.json`): per ogni nazione popolazione del 1933, quota urbana e PIL pro capite; la parte urbana si divide secondo le città, quella rurale secondo la superficie (meno a nord e a est); alcune province hanno valori fissati a mano.
- **Mantenimento**: le unità consumano risorse ogni giorno (proporzionale al costo). Carenze → morale in calo; per il cibo fino a -30.
- **Nessun limite di magazzino**: le scorte possono crescere senza tetto (deciso il 23/10/2026).
- **Mantenimento**: si scala a ogni tick come la produzione; le scorte non scendono sotto zero (le carenze agiranno sul morale).
- Le città di una nazione hanno risorse principali **diverse tra loro**; alcune province hanno risorse storiche (metallo nella Ruhr, in Slesia, nel Donbass e a Kiruna, grano in Ucraina…). Vedi `resources` in `data/maps/europe-1933/config.json`.

### Petrolio e mercato estero (deciso il 23/10/2026)

La mappa è solo l'Europa, ma nel 1938 quasi tutto il petrolio europeo veniva da fuori (Stati Uniti, Venezuela, Iran, Iraq). Il resto del mondo non si gioca: esiste come **mercato estero**. Valori in `shared/src/data/economy.ts` (`TRADE`), regole in `shared/src/game/trade.ts`.

- **Contratti di importazione** (deciso il 25/10/2026: per tutte le materie prime): il giocatore sceglie quanto comprare al giorno di cibo, beni, metallo e petrolio (pannello "Commercio" → "Mercato estero"). Si paga in denaro a ogni tick; senza denaro arriva solo la parte pagata. Prezzi per unità: cibo **0,6**, metallo **0,9**, beni **1**, petrolio **1,2**.
- Tutti i contratti insieme **non possono superare la capacità di importazione** al momento della firma. Se poi la capacità cala (una guerra chiude una via di terra), i contratti arrivano tutti ridotti nella stessa proporzione.
- **Capacità di importazione** al giorno: **2.500** per ogni città costiera posseduta, **1.500** per ogni porto costruito dal genio, **800** per ogni nazione confinante con cui non si è in guerra (via terra, al massimo **2.400**). Oltre la capacità il contratto non arriva.
- **Concessioni**: una quota al giorno a prezzo scontato (**0,5**) per le potenze con concessioni petrolifere all'estero: Regno Unito 8.000 (Iran e Iraq), Paesi Bassi 3.000 (Indie orientali), Francia 2.500 (Iraq). Arriva comunque attraverso la capacità di importazione.
- **Riserve iniziali**: chi non ha pozzi parte con scorte storiche di petrolio (Regno Unito 40.000, Germania e Francia 30.000, Italia 20.000…; `oilReserve` in `config.json`).
- **Carburante sintetico**: edificio nelle città (livelli 1–3); ogni livello trasforma **500 di metallo in 250 di petrolio** al giorno, fin dove basta il metallo. La strada della Germania storica (Leuna, Pölitz).
- **Sabotaggio dei pozzi**: in una propria provincia con giacimento, qualsiasi armata ferma può sabotare i pozzi (**6 ore**); non producono più, anche per chi conquista la provincia, finché il genio non li ripara (**3 giorni**, diviso per il numero di unità del genio).
- **Embargo**: chi mette un vicino sotto embargo (o lo subisce) non importa più via terra attraverso di lui.
- **Blocco navale e convogli** (§8, passo 6): la parte via mare arriva con un convoglio al giorno, che si può affondare; le flotte di superficie nemiche bloccano i porti della loro zona di mare.
- Scorte iniziali: 3 giorni di produzione.
- Valori nel codice: `shared/src/data/economy.ts`.

### Borsa degli scambi tra nazioni (deciso il 25/10/2026)

Valori in `shared/src/data/diplomacy.ts` (`MARKET`), regole in `shared/src/game/market.ts`, pannello "Commercio" → "Borsa tra nazioni".

- Si scambiano cibo, beni, metallo e petrolio; si paga in denaro (manodopera e denaro non si scambiano).
- Chi vende mette un'**offerta** (quantità e prezzo l'uno), chi compra una **richiesta**. Lo scambio avviene **solo quando qualcuno accetta**: una richiesta incontra le offerte allo stesso prezzo o più basse (prima le più convenienti, poi le più vecchie) e paga il prezzo di chi era già in borsa; lo stesso al contrario per un'offerta.
- Finché un ordine è aperto, la merce (o il denaro) resta **accantonata**; ritirandolo torna indietro. Si può prendere anche solo una parte di un ordine.
- Niente scambi tra nazioni **in guerra** o con un **embargo** in un verso o nell'altro.
- Limiti: prezzo tra 0,05 e 50, quantità tra 100 e 1.000.000, al massimo 12 ordini aperti per nazione.
- I bot per ora non usano la borsa: serve a chi gioca con gli amici.

## 4. Morale

- Ogni provincia ha un **morale 0–100%** e un **valore obiettivo**; a ogni cambio giorno il morale si sposta di circa il **22%** della distanza verso l'obiettivo.
- Obiettivo = base (~100) + bonus − malus:
  - **Malus**: distanza dalla capitale (fino a circa -30), dimensione dell'impero (fino a circa -35), vicini scontenti, eserciti nemici nella provincia, carenza di cibo (fino a -30), bombardamenti, perdita della capitale (-20 immediato ovunque), assenza di capitale (-40).
  - **Bonus**: capitale (+10), fortificazioni/infrastrutture (+5 per livello), vicini contenti, edifici di propaganda.
- **Effetti**: sotto l'80% il morale riduce produzione e velocità di costruzione/addestramento (al 25% i tempi di costruzione sono circa x2,6).
- Le province conquistate partono dal **25%**. Conquistare una capitale nemica dà **+10%** a tutte le proprie province.
- **Rivolte**: sotto circa il **31%**, a ogni cambio giorno c'è una probabilità di rivolta che cresce al calare del morale. Una **guarnigione** al centro della provincia la riduce o la azzera. Se riesce, la provincia passa all'ex proprietario o a un vicino.
- **Deciso il 30/11/2026** (`data/morale.ts`, `game/morale.ts`), al posto di quanto sopra:
  - **Obiettivo** = base (**100** nelle province della propria nazione, **70** nelle conquistate) + influenze, tra 0 e 100; a ogni cambio giorno il morale si sposta del **22%** della distanza. Influenze: **capitale** +10; **lontananza dalla capitale** −1 per ogni ora di viaggio oltre le 4 (fino a −30; niente se la nazione non ha la sua capitale): il viaggio va dalla capitale lungo le strade della rete passando solo per province proprie, in treno a 55 km/h dove c'è la ferrovia e su strada a 40 km/h altrove; una provincia tagliata fuori conta la linea d'aria a 40 km/h; **province vicine** da −10 a +10 (media delle confinanti: proprie o alleate in proporzione al loro morale, di chi è in guerra con il padrone −1, le altre 0); **armata nemica** dentro la provincia −15; **cibo** a zero −30 su tutta la nazione; **guarnigione** +1 per punto di forza fino a +15; **pace** +5 se la nazione non è in guerra con nessuno; **ufficio di propaganda** +10 per livello e compensa il 25% dei malus per livello (al livello 3 +30 e −75% dei malus), in proporzione alla condizione. Una conquistata può così tornare al 100% con vicini contenti e truppe.
  - **Guarnigione**: forza delle armate del padrone ferme nella provincia, somma della difesa contro i non corazzati di ogni unità in proporzione alla vita (una fanteria sana vale 3).
  - **Milizia** (i partigiani): nelle province conquistate con il morale sotto il **30%** la popolazione si arma contro il padrone, con forza **6 per milione di abitanti** in proporzione a quanto il morale è sotto la soglia. A ogni cambio giorno, con il morale nuovo, se la milizia è più forte della guarnigione la provincia **si ribella** e torna alla nazione d'origine (come una riconquista). **Niente caso**: decide la forza.
  - **Caduta della capitale** (una volta sola, quando una nazione perde la propria): tutte le sue province **−20** subito; le province che il conquistatore le ha tolto (capitale compresa) **+10** subito.
  - **Città conquistata** (non con una rivolta): tutte le province conquistate dal vincitore **+3** subito.
  - Nel pannello della provincia: andamento al giorno, obiettivo con le voci, guarnigione e milizia con l'esito previsto a mezzanotte.

## 5. Edifici

- Si costruiscono in una provincia, hanno **livelli**; costi e tempi crescono per livello. Possono essere **danneggiati** dagli attacchi e vanno riparati (funzionano in proporzione alla salute).
- **Città** (fino a 5 livelli):
  - **Caserma** → fanteria
  - **Fabbrica carri** → mezzi corazzati
  - **Fonderia** → artiglieria e supporto
  - **Fabbrica aerei** → aerei, decollo/atterraggio, rifornimento
  - **Base navale** → navi, imbarco/sbarco più veloce
  - **Laboratorio segreto** → unità speciali (fine partita)
  - **Industria** → + produzione di risorse e denaro
  - **Bunker** → bonus difensivo alla guarnigione
  - **Capitale** (1 livello, unica) → centro della nazione per il calcolo della distanza
- **Province rurali** (fino a 3 livelli):
  - **Industria locale** → + produzione
  - **Fortificazioni** → bonus difensivo, + morale
  - **Infrastrutture** → + velocità di movimento, + morale
  - **Pista d'atterraggio** → decollo/atterraggio aerei
- Il livello dell'edificio di produzione determina il **livello massimo di unità** producibile lì.

### Stato attuale (milestone 4)

- Valori in `shared/src/data/buildings.ts`, regole in `shared/src/game/buildings.ts`.
- Livelli **1–3** (aeroporto e porto: 1). Il livello n costa n volte il livello 1 e richiede n volte il tempo.
- **Una costruzione alla volta** per provincia, pagata subito; annullandola le risorse tornano indietro.
- **Città**:
  - **Caserma**: fanteria, fanteria motorizzata (con i camion, quindi più beni), genio, sanità.
  - **Fabbrica di mezzi corazzati**: carri, autoblindo (escono con l'equipaggio).
  - **Fabbrica di artiglieria**: artiglieria, anticarro, antiaerea.
  - **Fabbrica aeronautica** e **cantiere navale** (solo città costiere): si costruiscono già, produrranno con aviazione e marina.
  - Senza l'edificio giusto non si arruola. Ogni livello oltre il primo riduce del **15%** i tempi di arruolamento nella provincia.
- **Ovunque**:
  - **Industria**: +25% per livello di tutto ciò che la provincia produce: risorsa principale (anche il petrolio dei giacimenti) e denaro; la manodopera cresce solo con l'ufficio di reclutamento. Prima (fino al 25/10/2026) i giacimenti non crescevano e davano solo +10% di denaro: alcune economie faticavano troppo.
  - **Ufficio di reclutamento**: +25% di manodopera per livello.
  - **Ufficio di propaganda** (1–3, dal 30/11/2026; 3 ore, 500 beni e 1.000 denaro il livello 1): +10 all'obiettivo di morale per livello e compensa il 25% dei malus per livello (§4).
- **Città, economia**: **impianto di carburante sintetico** (1–3): ogni livello trasforma 500 di metallo in 250 di petrolio al giorno (vedi §3).
- **Genio** (lavoro di un'armata con il genio, ferma in una propria provincia; si paga all'inizio, si recupera interrompendo):
  - **Fortificazioni** (1–3): chi difende nella provincia subisce il 15% di danni in meno per livello.
  - **Aeroporto** e **porto** (solo province costiere): serviranno con aviazione e marina.
  - La durata si divide per il numero di unità del genio (massimo 3).
- **Edifici iniziali**: capitale con caserma 2, fabbrica di mezzi corazzati 1 e fabbrica di artiglieria 1; le altre città con caserma 1.
- **Cambio di padrone** (conquista o rivolta): ogni edificio perde un livello; quelli al livello 1 sono distrutti. Costruzione in corso e coda di arruolamento si perdono.

### Interfaccia degli edifici (deciso il 25/10/2026)

- Nel pannello "Edifici" ogni edificio mostra il suo **effetto per livello** (industria +25% di tutto ciò che la provincia produce tranne la manodopera, ufficio di reclutamento +25% di manodopera, fortificazioni −15% di danni in difesa, caserme e fabbriche −15% sui tempi di arruolamento, porto +1.500 di capacità di importazione…) e, provincia per provincia, **cosa cambierebbe** con il livello successivo (per esempio "Metallo: +639 al giorno, da 2.559 a 3.199").

## 6. Ricerca

- Albero diviso per categoria (fanteria, corazzati, artiglieria, aerei, navi, speciali).
- Ogni ricerca sblocca un'unità o il suo **livello successivo**. I livelli si sbloccano per **giorno di partita** (es. livello 2 dal giorno 3), così la progressione è uguale per tutti.
- Al massimo **due ricerche contemporanee**. Costo e durata crescono per livello.
- Le unità già costruite **non** si aggiornano da sole: si produce la nuova versione (o si paga un aggiornamento in risorse, opzionale).
- **Prima versione** (14/12/2026, `shared/src/data/research.ts`, `game/research.ts`, pannello Ricerca nella barra in basso):
  - una **linea per unità** (10 di terra, 5 aerei, 5 navi); tutte si arruolano dal livello 1, la ricerca porta ai livelli 2–5, in ordine;
  - **giorni di partita**: livello 2 dal giorno 1, 3 dal giorno 3, 4 dal giorno 6, 5 dal giorno 10;
  - **costo e tempo**: si paga all'inizio (denaro, beni e per i mezzi metallo), annullando si riprende tutto; base del livello 2 da 4 ore (fanteria, genio, sanità: 1.500 denaro e 750 beni) a 10 ore (corazzata e portaerei), poi ×1,8 / ×2,8 / ×4 il costo e ×1,6 / ×2,4 / ×3,4 il tempo (fanteria livello 4: circa 10 ore, come nel gioco di riferimento);
  - **effetto**: ogni livello +25% di attacco, difesa, contraerea, danni a navi ed edifici e vita (livello 5: il doppio, circa 4 unità di livello 1 in combattimento), +25% di costo dell'unità (il doppio al livello 5); il tempo di arruolamento cresce già con `UNIT_LEVELS`. Il mantenimento e i punti di morale tolti non cambiano;
  - l'unità nasce al livello ricercato quando si **ordina** l'arruolamento; quelle in campo restano al loro (il tasto Promuovi verrà dopo);
  - i **bot** ricercano, oltre la riserva, la linea delle unità che hanno di più.
  - **genio e sanità** (14/12/2026, richiesta di Lorenzo) hanno solo **3 livelli** e non diventano più forti in combattimento: ogni livello fa lavorare il genio (ponti, fortificazioni, aeroporti, porti, ponti di barche) e curare la sanità il **25% più in fretta** (`supportSpeed`, `roleSpeed`). Il genio fa anche da **guastatore**: in attacco ogni livello dà +50% di danno agli edifici e +25% contro i corazzati leggeri e pesanti (`buildingStrength`, `damageStrength`). Da fare: i guastatori contro gli aerei fermi a terra negli aeroporti (oggi le armate non colpiscono gli aeroporti);
  - **contraerea semovente** (14/12/2026, idea di Lorenzo): contraerea su camion, semicingolato o scafo di carro per seguire le colonne veloci (32 km/h, armatura leggera, contraerea 3 contro 4 della trainata, a terra un po' più debole); i livelli alti (Wirbelwind, Ostwind) diventano mezzi versatili grazie al +25% per livello. Un vantaggio proprio della versione nazista, se servirà, con i vantaggi delle dottrine. Pedina: per ora quella della contraerea trainata;
  - **modelli storici** (14/12/2026): ogni livello di ogni linea ha il nome di un mezzo vero della propria dottrina (`UNIT_MODELS` in `data/unitModels.ts`; dove la dottrina non ne ha, un prototipo, un prestito o un mezzo di una nazione della stessa dottrina), con la sua foto nella scheda (`client/src/assets/units/<dottrina>/models/`, fonti in `fonti.md`).
  - **cacciacarri** (15/12/2026, idea di Lorenzo): cannone anticarro su scafo cingolato, nella fabbrica di mezzi corazzati (produzione e ricerca); 26 km/h, corazza leggera, vita 22; attacco 0,5 / 2,5 / 3,5 e difesa 0,75 / 3,5 / 5 (non corazzati / leggeri / pesanti), in proporzione alla scheda del gioco di riferimento (più forte in difesa, in agguato). L'Hetzer e l'Ho-Ni III sono passati qui dai carri leggeri e dagli anticarro; al loro posto Panzer II Luchs e Type 95 75 mm (foto da trovare). Pedina provvisoria: quella dell'anticarro.
  - **tabellone della ricerca** (15/12/2026, richiesta di Lorenzo, come nel gioco di riferimento): per scegliere cosa potenziare prima bisogna vedere cosa si guadagna. Schede per categoria, righe per linea e colonne per giorno di disponibilità, ogni livello con foto e pallino di stato; a destra dettagli, ricerca richiesta, costo, tempo e Inizia; la scheda tecnica di ogni livello mostra in verde il guadagno sul livello prima e si scorre con ‹ ›.
- Un'unità al livello massimo vale circa **4–6x** in combattimento e **2–3x** in costo rispetto al livello 1.
- **Tempi di arruolamento** (deciso il 6/12/2026): i tempi di prima (fanteria 6 h, carro pesante 20 h, corazzata 120 h) erano troppo lunghi per un'unità di livello 1, specie senza code. Ora sono quelli del **livello massimo (5)** con l'edificio al livello 1; il **livello 1 ci mette un terzo** (fanteria 2 h, anticarro 2 h 40, carro pesante 6 h 40, caccia 4 h: l'anticarro del gioco di riferimento esce in circa 2 ore). Le **navi** ancora più rapide (deciso il 6/12/2026): sottomarino e cacciatorpediniere 4 h, incrociatore 6 h, corazzata 8 h, portaerei 10 h) e ogni livello dell'unità aggiunge il 50% del tempo del livello 1 (`UNIT_LEVELS` e `productionHoursAt` in `data/units.ts`, `recruitMinutes` con il livello dell'unità). I livelli dell'edificio accorciano ancora del 15% ciascuno. I costi in risorse non cambiano: a frenare l'arruolamento sono le scorte.

## 7. Unità

### Classi di armatura (bersaglio)
Fanteria, Corazzato leggero, Corazzato pesante, Aereo, Nave, Sottomarino, Edificio.

### Scheda dell'unità (deciso il 25/10/2026, da realizzare a passi)
Ogni unità avrà:
- **Attacco e difesa** contro: non corazzati, armatura leggera, armatura pesante, aerei, navi, sottomarini, edifici.
- **Danno al morale della provincia** contesa: bombardamenti aerei e artiglieria lo abbassano molto. Una provincia molto bombardata cade più facilmente e si ribella più facilmente.
- **Costo** di produzione, **tempo** e **mantenimento** al giorno.
- **Terreno**: per ogni tipo, un effetto sulla velocità e uno sulla forza (es. fanteria in montagna più lenta ma +30% di forza). Il terreno è **semplificato e per provincia**, assegnato con realismo: vedi §9, "Terreno".
- Classi: **non corazzati** (fanteria, motorizzata, genio, sanità, artiglieria, antiaerea), **armatura leggera** (autoblindo, carro leggero), **armatura pesante** (carri medi e pesanti, in arrivo con l'elenco completo).
- Più avanti: **morale dell'armata**, legato anche ai generali (alcuni tengono alto il morale meglio di altri). I **livelli** delle unità arriveranno con la ricerca.

**Interfaccia (fatta il 25/10/2026)**: nel pannello Produzione una striscia di 5 riquadri (Fanteria, Corazzati, Artiglieria, Aeronautica, Marina); per ogni unità una riga con il riquadro dell'immagine, i costi (solo icone e numeri), il tempo e il tasto Arruola (elenco delle città, evidenziate sulla mappa). Toccando la riga si apre la **scheda** in una colonna al centro: immagine storica dell'unità (in arrivo), descrizione, tabella di combattimento (le voci non ancora definite hanno un trattino), caratteristiche, terreno, costi.

### Statistiche di ogni unità
- **Punti salute**
- **Danno offensivo** e **danno difensivo** *contro ciascuna classe di armatura*
- **Classe di armatura** propria
- **Velocità** (km/h), che cambia con il terreno
- **Raggio visivo** e, per le unità a distanza, **gittata**
- **Costo** (risorse + manodopera + denaro), **tempo di produzione**, **mantenimento giornaliero**
- Flag: *ricognizione* (rivela unità stealth), *stealth*, *ignora bonus difensivi*, *antiaereo*
- **Effetti del terreno** su velocità e forza

### Elenco di partenza (tipi storici generici, statistiche nostre)
- **Fanteria**: milizia, fanteria, fanteria motorizzata, fanteria meccanizzata, truppe da montagna/assalto, paracadutisti
- **Corazzati**: auto blindate, carro leggero, carro medio, carro pesante, cacciacarri
- **Supporto**: artiglieria, artiglieria semovente, antiaerea, anticarro
- **Aerei**: caccia, bombardiere tattico, bombardiere strategico, aereo navale
- **Navi**: cacciatorpediniere, incrociatore, corazzata, sottomarino, portaerei, trasporto (automatico)
- **Speciali** (fine partita, opzionali): razzi, armi atomiche

Le unità nel **ruolo preferito** sono circa 2–3x più efficaci; le "tuttofare" sono più deboli in entrambi i ruoli.

**Aeronautica e Marina** (25/10/2026): nel pannello "Produzione" ci sono già le due categorie con le prime unità **in arrivo** (non ancora arruolabili): caccia e bombardiere (fabbrica aeronautica); sottomarino, cacciatorpediniere, nave da battaglia e portaerei (cantiere navale). Statistiche e costi si decidono insieme al volo e alla navigazione (`PLANNED_UNITS` in `shared/src/data/units.ts`).

## 8. Movimento

- **Fattore di velocità** (17/11/2026): tutte le velocità di tabella (unità, treno, navi, trasporti, convogli, aerei) e le soste per salire e scendere dal treno si moltiplicano per `MOVEMENT.speedFactor`, oggi **×3** (`shared/src/data/movement.ts`, `travelKmh`). Le distanze restano vere: si accorciano solo gli spostamenti (Parigi–Berlino per la fanteria da 54 a 18 ore). Produzione, costruzioni, lavori, rifornimenti degli aerei e i tempi di imbarco e sbarco non cambiano. L'interfaccia mostra le velocità effettive. Valori di tabella qui sotto: quelli prima del fattore. Vedi `docs/proposta-rete-strade.md`.
- Gli eserciti si muovono **verso qualsiasi punto della terraferma**, non solo verso i centri delle province, con tempo di percorrenza reale in base alla distanza e alla velocità dell'unità più lenta.
- **Tappe** ("Aggiungi tappa", 17/11/2026): con Muovi o Attacca scelti, il giocatore può segnare fino a 8 tappe prima di toccare la meta; l'armata le tocca in ordine, ogni tratto per la via più rapida, così prende la strada che vuole lui. Le tappe si raggiungono via terra (solo l'ultimo tratto può andare per mare) e restano se la marcia si ricalcola (dopo una battaglia, per un ponte distrutto, con la partenza ritardata, dividendo l'armata). Sulla mappa sono cerchietti numerati sul percorso.
- **Strade** (rete reale semplificata): velocità piena. **Fuori strada**: metà velocità. Il percorso più rapido è calcolato automaticamente e combina i due.
- **Ferrovia**: in treno tutte le unità vanno alla stessa velocità: **55 km/h nel proprio territorio** dove il morale della provincia è almeno **70%**, **35 km/h** nel resto del proprio territorio e dove si ha il diritto di passaggio (media realistica di un convoglio militare con soste e incroci). Altrove il treno non si usa e si marcia lungo i binari come su una strada. Il treno è **automatico** (dal 19/11/2026): la marcia lo prende da sola dove conviene, e salire e scendere **non costa tempo** (prima 15 minuti per unità, al massimo 2 ore: rendevano il gioco poco scorrevole).
- **Il treno lo sceglie il giocatore**: con l'opzione "Treno" attiva l'ordine di marcia usa il treno nei tratti in cui fa guadagnare tempo (sui tragitti brevi può comunque convenire marciare); senza l'opzione l'armata non sale mai.
- La velocità dell'armata è quella dell'**unità più lenta**; per andare più veloci si divide l'armata.
- **Grandi fiumi** (Danubio, Reno, Volga, Dnepr, Vistola, Elba, Oder, Loira, Po, Don, Dnestr… circa 60): si attraversano **solo sui ponti**, cioè dove una strada o una ferrovia passa il fiume.
- **Ponti distruggibili** (e riparabili) e **ponti di barche** costruiti dal genio: vedi "Lavori sul campo" qui sotto.
- **Territorio straniero**: si può marciare ovunque, ma il percorso automatico passa solo per il proprio territorio, per quello di chi è già in guerra o ha un accordo con noi, e per quello della nazione verso cui si marcia (mai per un paese terzo, per non scatenare guerre per sbaglio).
- Il terreno rallenta la marcia (§9, "Terreno"). Le unità sotto il 50% di salute vanno più lente.
- **Mare**: le unità terrestri diventano **trasporti** (imbarco/sbarco 3–4 ore, ridotto dalla base navale). Il mare è già nella rete di movimento (vedi "Marina" qui sotto).
- **Aerei**: hanno una portata; oltre quella atterrano e proseguono via terra come convoglio (vedi "Aviazione" in §9).

### Marina (iniziata il 26/10/2026)
Passi, ognuno giocabile da solo:
1. ✅ **Il mare sulla mappa**: celle navigabili sulla stessa griglia da 0,1° delle armate; **30 zone di mare** con un nome (Atlantico settentrionale, Mare del Nord, Baltico centrale, Tirreno, Egeo, Mar Nero…; il Caspio dal 5/12/2026 è un lago senza navi) disegnate con un tratteggio leggero e il nome in corsivo; **stretti e canali** che si potranno chiudere (Gibilterra, Øresund, Grande e Piccolo Belt, canale di Kiel, Bosforo, Dardanelli, Messina, Kerč), controllati da chi tiene le rive; un **approdo** per ogni provincia costiera; rotte navali più brevi che girano intorno alla terra senza tagliare gli istmi (`shared/src/nav/sea.ts`).
   **Rete fissa del mare** (5/12/2026, `shared/src/nav/seaNetwork.ts`, come le strade a terra): punti fissi (gli approdi, i punti dei canali e degli stretti, le porte dei convogli e una maglia di incroci al largo ogni ~130 km, ad almeno 25 km dalla costa) e rotte dritte tra punti che si vedono per mare (al massimo 320 km). Si tiene una rotta solo se senza di lei il giro sarebbe più lungo del 20%; tra approdi entro 450 km, se il giro è più lungo del 30% del mare vero, una rotta lungo la costa. Una rotta che attraversa uno stretto ha un estremo nello stretto, così lo stretto chiuso chiude le sue rotte. Flotte, trasporti e convogli vanno **solo lungo le rotte** e si fermano anche a metà di una rotta; il punto toccato con Naviga porta al punto della rete più vicino. Sulla mappa: linee chiare tratteggiate con un pallino sugli incroci, giallo negli stretti; compaiono avvicinandosi. In media le rotte sono il 12% più lunghe del mare vero (al massimo il 37%). Correzioni a mano in `sea.config.json` (`network`). Il Caspio non è più un mare (5/12/2026): un lago senza navi, approdi, cantieri né porta dei convogli. La terra fuori gioco (Africa, Medio Oriente) si vede in un grigio sabbia piatto, così le coste sono chiare.
2. ✅ **Navi e flotte**: si costruiscono nel cantiere navale (città costiere) ed escono in una flotta ormeggiata nel porto della città. La flotta naviga alla velocità della nave più lenta per la rotta più breve; gli stretti sono chiusi a chi è in guerra con il padrone di una delle rive. All'approdo di una provincia propria, o di chi concede il passaggio (o alleata), si ormeggia; nello stesso porto le flotte si uniscono. Ordini: **Naviga** (si tocca un punto di mare o una provincia costiera: si va al suo approdo), **Ferma**; nel pannello i porti vicini. Le flotte vedono intorno a sé come le armate e costano il mantenimento. Valori di partenza (velocità di crociera; il combattimento conterà dal passo 3):

   | Nave | km/h | Vista | Punti vita | Gittata | Navi (att./dif.) | Sottomarini | Contraerea | Costa (non corazz./legg./pes.) | Tempo (liv. 1, dal 6/12/2026) |
   |---|---|---|---|---|---|---|---|---|---|
   | Sottomarino | 25 | 15 | 25 | — | 6 / 1 | 1 / 1 | 0,2 | — | 4 h |
   | Cacciatorpediniere | 40 | 25 | 35 | 12 km | 3 / 3 | 6 / 5 | 2 | 1 / 0,5 / 0,25 | 4 h |
   | Incrociatore | 35 | 30 | 60 | 20 km | 6 / 6 | 1 / 2 | 3 | 3 / 2 / 1 | 6 h |
   | Nave da battaglia | 30 | 30 | 120 | 30 km | 12 / 12 | 0 / 1 | 3 | 6 / 4 / 3 | 8 h |
   | Portaerei | 32 | 40 | 80 | — | 0,5 / 2 | 0 / 1 | 2 | — (i suoi aerei) | 10 h |

   Costi e mantenimento in `shared/src/data/naval.ts`. Le flotte iniziali delle nazioni (la Royal Navy del 1933…) sono da decidere.
3. ✅ **Combattimento navale** (a ogni tick di combattimento, 30 minuti, senza casualità: limite di gruppo ed efficienza per salute come a terra):
   - **Tra flotte**: ogni flotta spara alla flotta nemica più vicina che raggiunge; ogni nave arriva fin dove dice la sua gittata (almeno 5 km, la distanza di contatto: siluri e armi leggere). In navigazione valgono i valori d'attacco, da ferma quelli di difesa; contro i sottomarini i valori "Sottomarini". Le flotte non si fermano da sole al contatto: chi vuole intercettare naviga verso il nemico.
   - **Contro la costa**: senza flotte nemiche a tiro, le navi con i cannoni colpiscono l'armata nemica più vicina entro la gittata. L'artiglieria a terra, ferma e in batteria e senza armate nemiche a tiro, risponde alle navi di superficie entro la sua gittata (i sottomarini da terra non si colpiscono).
   - **Aerei contro navi**: l'attacco aereo si può ordinare anche su una flotta; prima spara la contraerea delle navi (della flotta e delle altre flotte vicine della stessa nazione), poi gli aerei colpiscono con i valori "Navi" (o "Sottomarini"). L'aerosilurante è l'arma migliore.
   - **Portaerei**: base mobile per caccia, bombardieri tattici e aerosiluranti, al massimo **8 aerei** per portaerei. Ci si trasferisce come in un aeroporto (dal pannello della squadriglia o toccando la flotta sulla mappa); gli aerei navigano con lei e, se si è spostata durante il volo, la inseguono finché la portata basta. Se la portaerei affonda, gli aerei a bordo vanno persi.
   - **Riparazioni**: una flotta ormeggiata in un proprio porto e non colpita recupera il 3% dei punti vita a ogni tick.
   - Notizie: battaglia navale (solo all'inizio di uno scontro), flotta affondata, attacchi aerei sulle navi.
4. ✅ **Sottomarini e nebbia sul mare**: le flotte si vedono come le armate (entro la vista delle proprie forze, o in un porto visibile). Una flotta di soli sottomarini fuori dal porto è **in immersione**: il nemico non la vede e non la può colpire (né con le navi, né con gli aerei) finché non la scopre: un **cacciatorpediniere entro 15 km**, un **aereo in volo** che sa cercarli (ricognitore 30 km, aerosilurante 15, bombardiere tattico 10), oppure per **un'ora dopo che ha attaccato** (il primo colpo è senza risposta). In porto i sottomarini stanno in superficie. Una flotta mista si vede come tutte le altre. Sulla mappa la flotta di soli sottomarini ha la sua sagoma e, in immersione, il gettone velato.
   Le flotte della stessa nazione che arrivano entro **5 km** l'una dall'altra (la distanza del combattimento) si uniscono, in porto come in mare aperto. La portaerei porta al massimo **8 aerei** (un aereo del gioco vale un gruppo di circa una decina: l'Ark Royal ne aveva 50–60, l'Illustrious 36, le grandi portaerei giapponesi e americane 70–90).
5. ✅ **Trasporti e sbarchi** (automatici): se la meta di "Muovi" o "Attacca" non si raggiunge via terra, l'armata va per mare. Marcia fino al **porto d'imbarco** più conveniente (un approdo proprio o di chi concede il passaggio; si sceglie il viaggio complessivo più breve), si **imbarca** (3 ore, 2 con un porto o un cantiere navale), naviga come **trasporto** a **25 km/h** fino al tratto di costa più vicino alla meta (mai in un paese terzo), **sbarca** (4 ore su una costa aperta, 2 nel porto attrezzato di una provincia amica) e prosegue a piedi. Il trasporto non spara: in mare lo colpiscono navi e aerei nemici (il danno va alle unità a bordo; se muoiono tutte, l'armata è distrutta), e durante l'imbarco e lo sbarco anche le **armate nemiche entro 5 km** dal punto a terra, senza risposta: sbarcare su una costa difesa costa caro. Una scorta di navi da guerra vicina combatte per lui. Notizie: sbarco completato, sbarco nemico nel proprio territorio.
6. ✅ **Economia del mare** (valori in `CONVOY` di `shared/src/data/naval.ts`):
   - **Convogli mercantili**: le importazioni dal mercato estero che non arrivano via terra (prima si riempie la via di terra, il resto passa per i porti) viaggiano per mare. Ogni giorno a **mezzanotte** parte un convoglio per nazione con il carico del giorno, **pagato alla partenza**. Entra da una **porta sull'oceano** (Atlantico: rotta dell'Islanda, approcci occidentali, rotta di Gibilterra; Suez; in `sea.config.json`) e va al porto non bloccato più vicino a una porta, per la rotta più breve (gli stretti chiusi dal nemico non si passano). Naviga a **20 km/h**. La via di terra arriva a ogni tick come prima.
   - Il convoglio **non spara**: lo attaccano le navi nemiche **entro la loro vista** (si avvicinano per colpirlo, sottomarini compresi, con i valori d'attacco), l'artiglieria della costa e gli aerei. Ha **4 punti vita ogni 1.000 di carico** (almeno 10) e arriva solo il carico rimasto, in proporzione. Una scorta vicina combatte per lui. Se all'arrivo il porto non è più della nazione prosegue verso un altro porto; se non ce n'è, il carico va perso.
   - **Blocco navale** (rivisto il 27/10/2026): un porto è bloccato quando nella zona di mare del suo approdo ci sono **almeno 2 navi di superficie** fuori dal porto di nazioni **in guerra** con il padrone **o che lo hanno messo sotto embargo**. L'embargo permette quindi di bloccare senza dichiarare guerra; non si spara e i convogli non si affondano, ma i porti restano chiusi. Il blocco si **rompe** affondando o cacciando le navi che bloccano, oppure portando nella zona **più navi di superficie** (proprie o alleate, in mare o in porto) di quante ne bloccano: 2 contro 2 il blocco tiene, 3 contro 2 si rompe. Un porto bloccato non dà capacità di importazione e i convogli non ci vanno: i contratti arrivano ridotti in proporzione e si paga solo quello che parte. I **sottomarini non bloccano e non rompono il blocco**: danno la caccia ai convogli.
   - Notizie: convoglio affondato (proprio o nemico). Nel pannello Commercio: capacità persa per il blocco, porti bloccati, quota via mare e convogli in mare. Il convoglio ha il suo gettone (due mercantili) e il suo pannello (meta, arrivo, integrità, carico).
   - **Rifatti il 1/12/2026** (al posto di quanto sopra su partenza, rotta e velocità):
     - Il convoglio **arriva sempre entro 20 ore**: sulle rotte lunghe va più veloce dei suoi 20 km/h. Il primo parte **subito** quando si alza un contratto (con la differenza, per la parte di giorno che manca a mezzanotte), poi uno a mezzanotte.
     - **Scelta della rotta**: tra le porte e i porti possibili (i due più vicini a ogni porta) prende quella che **costa meno in tutto**: **nolo** (3% del valore del carico ogni 1.000 km, pagato alla partenza), **pedaggi e sequestri** negli stretti e **rischio** (10% per ogni nave nemica, sottomarini compresi, entro 50 km dalla rotta; 5% per ogni squadriglia nemica che la raggiunge col suo raggio d'azione).
     - **Stretti** (Gibilterra, Øresund, Belt, Kiel, Bosforo, Dardanelli, Messina, Kerč): li controlla **chi ha la riva**; una flotta di **almeno 2 navi** (anche sottomarini) entro 25 km lo prende al posto della riva, se lì non ci sono navi di chi ha la riva o dei suoi alleati. Chi controlla decide **nazione per nazione** (Diplomazia): passaggio **libero**, **pedaggio** dal 10 al 50% del carico (va a lui) o **sequestro** (tutto il carico va a lui). Gli **alleati passano sempre liberi**; chi è in guerra con la riva non passa (stretto chiuso). Se tutte le rotte passano da un sequestro il convoglio **parte comunque**: tocca al giocatore ridurre i contratti o prendere lo stretto con la flotta. Notizie di pedaggi e sequestri; nel Commercio la rotta del prossimo convoglio con nolo, stretti e rischio.
     - Le navi intercettano il convoglio lungo **tutto il tratto fatto nell'ultima mezz'ora**, non solo dove si trova al turno: un convoglio veloce non scivola più tra un turno e l'altro.
     - Pedaggi e sequestri peggiorano l'**opinione** (§11).
   - Gli **aiuti** (Affitti e prestiti, Murmansk) e gli **sbarchi** della partita storica useranno gli stessi convogli quando arriveranno gli eventi (§13).

### Stato attuale (milestone 3 e 4)
- Unità disponibili: fanteria, fanteria motorizzata, autoblindo, carro leggero, artiglieria, anticarro, antiaerea, genio, sanità (valori in `shared/src/data/units.ts` e nella tabella del §9). Ogni unità ha un valore di **contraerea**.
- Ogni nazione parte con un'armata in ogni città (3 fanterie + 1 artiglieria nella capitale, 2 fanterie nelle altre).
- Si arruola **solo nelle proprie città**: il costo si paga subito, l'unità esce dopo il tempo di produzione; **niente code** (30/11/2026: la coda premia chi è più presente, non chi decide meglio). **Ogni edificio ha la sua linea**: caserma, fabbriche e cantiere della stessa città lavorano insieme, ciascuno un'unità alla volta, e la prossima si ordina quando quella è pronta (a Londra una fanteria e un caccia insieme sì, due fanterie no). Anche gli edifici si costruiscono uno alla volta per provincia. Niente punto di raduno per ora: senza code serve poco.
- Un'armata in marcia che riceve un nuovo ordine cambia strada dal punto in cui si trova; "Fermati qui" la ferma dov'è.
- L'arrivo a destinazione si registra al primo controllo dei 5 minuti (vedi §9).
- Due armate della stessa nazione ferme entro 3 km si **uniscono**; le unità appena arruolate si uniscono all'armata ferma in città.
- **Partenza ritardata** ("Ritarda"): l'armata resta ferma e parte all'ora scelta; il percorso si calcola alla partenza. Partendo si abbandona un eventuale lavoro in corso.
- Valori: `shared/src/data/movement.ts`.

### Lavori sul campo (genio e sanità)
- Due unità di supporto: **Genio** (fa i lavori) e **Sanità** (cura). Si arruolano in città come le altre.
- **Distruggere un ponte** (o un ponte di barche) entro 3 km: qualsiasi armata ferma, **1 ora**. Le armate il cui percorso passava di lì cambiano strada; se non ce n'è un'altra si fermano.
- **Riparare un ponte** entro 3 km: serve il genio, **8 ore**.
- **Ponte di barche**: serve il genio, **6 ore**, sul tratto di fiume più vicino entro 8 km. Lo può usare chiunque e si può distruggere.
- **Ospedale da campo**: servono genio e sanità, **4 ore**. Le armate della stessa nazione ferme entro 5 km guariscono del 10% per tick. Va perso se ci sono nemici entro 5 km e nessuna armata amica a difenderlo.
- **Sabotare i pozzi di petrolio** della provincia (solo nelle proprie, dove c'è un giacimento): qualsiasi armata ferma, **6 ore**. **Ripararli**: serve il genio, **3 giorni**.
- Più genio lavora più in fretta: la durata si divide per il numero di unità del genio, fino a 3 (la distruzione dura sempre 1 ora). Un ordine di marcia o "Fermati qui" interrompe il lavoro.
- **Guarigione** di un'armata ferma senza nemici a contatto: il valore più alto tra 3% per tick nel proprio territorio, 6% se ha la sanità (ovunque), 10% vicino a un proprio ospedale.
- Valori: `shared/src/data/engineering.ts` e `shared/src/data/combat.ts`.

## 9. Combattimento

- **Scala di gioco (5/12/2026).** Come nel gioco di riferimento la mappa è una plancia: i numeri non sono quelli veri ma in proporzione alle province (larghe circa 120 km), perché si capiscano a occhio. Misurato sulle foto del riferimento: l'artiglieria copre circa un terzo di provincia (≈100 km di geografia vera in Tibet) e una milizia fa ≈120 km/h di geografia vera anche in montagna.
  - **Gittate e vista ×3,5** (`SCALE.combatKm`): artiglieria 12 → 42 km sulla mappa, cacciatorpediniere 12 → 42, incrociatore 20 → 70, corazzata 30 → 105; vista e scoperta dei sottomarini allo stesso modo; la composizione di un'armata nemica si conosce entro 52,5 km. Gli aerei restano com'erano (portate già lunghe). Le schede mostrano i valori veri, come per le velocità.
  - **Rallentamenti pochi e chiari**: fuori strada 0,8 della velocità (era 0,5), i cali di velocità dei terreni al 60%, e strada, terreno e territorio nemico insieme non portano mai sotto metà velocità; la vita bassa conta a parte. Prima la fanteria in montagna, fuori strada, in territorio nemico andava al 16% della velocità; ora al 50%.
  - Sulla mappa: con un'armata con artiglieria o una flotta selezionata, il cerchio della gittata e un mirino sui bersagli a tiro (armate, navi, province nemiche da bombardare); con Muovi e Naviga un cerchio tratteggiato nel punto d'arrivo. Nel pannello di un nemico: chi dei tuoi lo colpisce, o "fuori tiro" con le squadriglie che lo raggiungono.

- **Tick ogni 30 minuti** tra eserciti ingaggiati. Distanza di ingaggio ravvicinato: **5 km**.
- **Ritirata possibile**: un'armata a contatto può ricevere un ordine di marcia e allontanarsi; finché resta entro 5 km continua a combattere. Avanzare verso il nemico a contatto invece la ferma di nuovo: non si passa attraverso un'armata nemica.
- **Danno di un esercito contro una classe** = somma del danno delle sue unità contro quella classe, con **limite di gruppo**: oltre 10 unità il danno aggiunto cala, oltre 20 non cresce più.
- **Offensivo vs difensivo**: chi attacca usa i valori offensivi; chi è fermo in difesa usa quelli difensivi; se entrambi sono in movimento valgono entrambi.
- **Efficienza per salute**: `efficienza = 20% + 0,8 × salute%` (100% a piena salute, 60% a metà).
- **Niente fattore casuale**: a parità di condizioni il risultato è sempre lo stesso. L'unica variabilità prevista è quella data dal **generale** al comando dell'armata (vedi sotto, da definire).
- **Distribuzione** (come nel wiki del riferimento, pagina COMBAT, deciso il 19/11/2026): il danno si divide tra le classi di armatura in base al numero di unità; dentro la classe tra i **tipi** di unità in base al numero (2 fanterie e 1 anticarro: 2/3 e 1/3); il danno che avanza da un tipo distrutto passa agli altri tipi della classe.
- **Perdite**: dentro un tipo, finché la sua vita totale è sopra la metà, il danno si divide in parti uguali e nessuna unità muore; sotto la metà le unità muoiono una alla volta (il danno va sulla più malconcia). Il ±20% casuale del riferimento non c'è. La stessa regola vale per le navi (dentro ogni classe: superficie, sottomarini) e per gli aerei colpiti dalla contraerea.
- **Bonus**: terreno (§9, "Terreno"), fortificazioni/bunker (es. -38% di danno subito al livello 1), livello dell'unità.
- **Difesa in casa** (19/11/2026, wiki): in una provincia core della propria nazione, che si controlla, un'armata fa il 15% di danno in più e ne subisce il 15% in meno.
- **Difensori sommati** (19/11/2026, wiki): le armate della stessa nazione ferme in difesa e a contatto tra loro (entro 5 km) rispondono come un'armata sola, con il limite di gruppo sull'insieme.
- **Danno a più armate** (19/11/2026, wiki): ogni colpo raggiunge anche le altre armate nemiche entro 5 km dal bersaglio, diviso in base al numero di unità (morale ed edifici solo sul bersaglio).
- **Controllo del fuoco** (19/11/2026, come nel gioco di riferimento): per le armate con artiglieria. *Non sparare* (niente tiro a distanza), *rispondi al fuoco* (solo se colpita nell'ultima ora), *fuoco a volontà* (di partenza: da ferma, al nemico più vicino a portata), *offensiva* (un nemico che entra a portata ferma la marcia per bombardarlo; finito, la marcia riprende).
- **Marcia forzata** (19/11/2026): solo in marcia, velocità doppia (+100%; deciso il 19/11, prima +50%), ogni unità perde il 5% della vita massima all'ora (mai sotto il 10%); si spegne all'arrivo o fermandosi.
- **Rallentamenti** (30/11/2026, come nel gioco di riferimento): sotto il 50% della vita complessiva l'armata rallenta in proporzione, fino a −50% a vita zero; in territorio nemico (province di chi è in guerra con lei) va a metà velocità, su strada e fuori strada. Il percorso più rapido ne tiene conto; quando scoppia una guerra chi è in marcia nelle due nazioni ricalcola la marcia. Valori in `MOVEMENT` (`lowHealthBelow`, `lowHealthMinSpeed`, `enemyTerritorySpeed`).
- **Unità a distanza** (artiglieria, navi): attaccano entro la gittata ogni 30 minuti; il bersaglio risponde solo se ha gittata sufficiente; sotto i 5 km diventa combattimento ravvicinato.
- **Aerei**: vedi "Aviazione" qui sotto. Le unità di terra/mare rispondono con i valori antiaerei difensivi; gli aerei subiscono prima la difesa, poi infliggono danno.
- **Danni agli edifici** (fatto il 19/11/2026, dal wiki del riferimento senza il caso): chi attacca un'armata entro 5 km dal centro di una provincia nemica (combattimento in assalto, artiglieria, aerei, navi dalla costa) colpisce anche gli edifici con i suoi valori "contro edifici"; artiglieria e navi senza armate a tiro bombardano gli edifici della provincia nemica più vicina a portata, anche vuota. Il danno va prima alle fortificazioni, poi agli altri edifici in parti uguali. Ogni livello ha 20 punti; la **condizione** (0–100%) riduce l'effetto in proporzione (produzione, industria, porto, protezione delle fortificazioni; arruolamento e rifornimento degli aerei più lenti); a zero l'edificio perde un livello e torna intatto. Si ripara solo con il tasto **Ripara**, pagando metà del costo del livello per la parte danneggiata, in metà del suo tempo, come una costruzione.

### Fuoco mirato (proposta del 19/11/2026, da decidere)

Oggi il danno contro un'armata si divide **per classe di armatura in base al numero** di unità (3 fanterie e 1 carro: 75% e
25%), poi dentro la classe va tutto **sulla più malconcia**. Anticarro, contraerea, artiglieria, genio e sanità sono "non
corazzati" come la fanteria, quindi oggi per chi spara sono tutti uguali.

**Fuoco mirato** (regola nostra, non c'è nel gioco di riferimento): ogni unità divide il suo fuoco tra le unità nemiche in
proporzione a **quanto danno fa a ciascuna × quanto quella è pericolosa per lei** (il suo valore contro la classe di chi
spara: difesa se è ferma, attacco se avanza). Così i carri cercano prima gli anticarro, la fanteria lascia stare i carri
pesanti, e lo schieramento di tutte e due le parti conta.

Valori per tick (30 minuti), a piena salute, senza terreno e fortificazioni:

**Esempio 1.** 2 carri leggeri all'assalto contro 3 fanterie, 1 anticarro e 1 contraerea ferme in difesa (tutte non corazzate).

| Chi riceve | Oggi | Fuoco mirato |
|---|---|---|
| 3 fanterie (15 punti l'una) | 7 tutto su una sola unità, la più malconcia: muoiono una alla volta, prima anticarro e contraerea (10 punti) | 3 in tutto (1 a testa) |
| anticarro (10 punti) | | 2,7 (dura ~4 tick) |
| contraerea (10 punti) | | 1,3 |
| i 2 carri, dal difensore | 10,5 | 10,5 (c'è un solo bersaglio possibile) |

**Esempio 2.** 3 fanterie e 1 anticarro all'assalto contro 3 fanterie e 1 carro pesante in difesa.

| Chi riceve | Oggi (per numero) | Per vita (A) | Fuoco mirato |
|---|---|---|---|
| 3 fanterie del difensore | 5,6 | 4,5 | 6,7 |
| carro pesante | 0,75 | 1,2 | 0,5 |
| fanterie dell'attaccante | 12 in tutto, sulla più malconcia | uguale | 8,7 |
| anticarro dell'attaccante | | | 3,3 |

**Cosa si vede.**
- Col fuoco mirato ogni unità spara dove rende di più, quindi il danno totale **cresce un po'** (esempio 2: 6,7 + 0,5 contro
  5,6 + 0,75). Si può riportare al totale di oggi, così cambia solo *chi* viene colpito e non *quanto*.
- Le unità di supporto (anticarro, contraerea) non muoiono più per prime solo perché hanno meno punti vita: vengono colpite
  quanto sono pericolose.
- **Dentro lo stesso tipo** (per esempio 3 fanterie): in parti uguali muoiono tutte nello stesso momento, alla fine; sulla più
  malconcia (oggi, e nel gioco di riferimento: il numero sul cartellino cala uno alla volta) le perdite arrivano una alla
  volta. Proposta: fuoco mirato **tra i tipi**, il più malconcio **dentro il tipo**.
- Nel pannello dell'armata ogni casella mostra la salute del suo tipo; in Info armata si può aggiungere una colonna "danno
  ricevuto" per tipo, come la "Distribuzione danni" del gioco di riferimento.

### Aviazione (deciso il 25/10/2026, da realizzare)

**Portata.** Ogni tipo di aereo ha una sola **portata P**, uguale per tutte le nazioni: la distanza massima in linea d'aria di un volo di trasferimento. Per attaccare e pattugliare bisogna tornare, quindi il **raggio d'azione è P/2**. In volo fiumi e confini non contano e si sorvola anche il territorio nemico. Le portate partono da quelle storiche degli aerei della RAF, ridotte di circa il 10% per la mappa europea (il realismo resta la priorità).

| Tipo | Riferimento RAF (autonomia storica) | Portata | Raggio d'azione | Velocità | Rifornimento | Compito |
|---|---|---|---|---|---|---|
| **Caccia** | Spitfire I, Hurricane I (~700 km) | 630 km | 315 km | 450 km/h | 30 min | intercetta, scorta, pattuglia |
| **Bombardiere tattico** | Fairey Battle, Blenheim IV (1.600–2.300 km) | 1.450 km | 725 km | 350 km/h | 30 min | colpisce le armate |
| **Aerosilurante** | Swordfish, Beaufort (850–2.600 km) | 1.600 km | 800 km | 300 km/h | 45 min | navi (con la marina) |
| **Bombardiere strategico** | Wellington (~2.550 km; Lancaster ~4.000 km, poi con la ricerca) | 2.300 km | 1.150 km | 300 km/h | 45 min | edifici e città |
| **Ricognitore / pattugliatore marittimo** | Hudson, Sunderland (~3.000 km) | 2.700 km | 1.350 km | 300 km/h | 45 min | vista ampia, attacco debole |

Al massimo 5 tipi. I valori staranno in un file di bilanciamento (`shared/src/data/`).

**Basi.**
- Gli aerei partono e atterrano negli **aeroporti** propri e degli **alleati** (con l'alleanza si condividono). Anche la città con la **fabbrica aeronautica** vale come aeroporto, così un aereo appena costruito ha già una base.
- Nessun limite di aerei per aeroporto. I **livelli dell'aeroporto** riducono solo i tempi di tutte le operazioni a terra (rifornimento, riparazione).

**Squadriglie.** Gli aerei formano squadriglie separate dalle armate di terra; si possono mischiare i tipi (bombardieri con la scorta dei caccia). La squadriglia va alla velocità del più lento e ha la portata più corta.

**I tre ordini.**
1. **Spostamento**: se la destinazione è entro la portata, la squadriglia ci vola. Altrimenti atterra nell'aeroporto **più vicino alla destinazione** tra quelli raggiungibili e prosegue come **convoglio** alla velocità dell'artiglieria (18 km/h), con lo stesso percorso delle truppe di terra (territorio proprio o con diritto di passaggio) e, a scelta del giocatore, anche in **treno**. Quando il convoglio entra in una provincia con un aeroporto da cui la destinazione è più vicina, decolla di nuovo e il processo si ripete. Se non c'è nessun aeroporto raggiungibile l'ordine viene rifiutato con il motivo. Il convoglio è **vulnerabile**: senza difesa, viene distrutto se un'armata nemica lo raggiunge.
2. **Attacco**: lo decide **sempre il giocatore**, mai in automatico (un'armata forte contro gli aerei può distruggere l'aviazione). Bersaglio: un'armata nemica entro il raggio d'azione. La squadriglia vola sul bersaglio, subisce la contraerea, sgancia una volta (danno senza casualità, come a terra) e torna alla base. Se il bersaglio si sposta lo insegue finché resta entro il raggio, altrimenti rientra.
   - **Attacco ordinato a una squadriglia in volo** (deciso il 25/10/2026): l'ordine si può dare anche mentre vola (in trasferimento, in pattuglia o di ritorno). Se con la portata rimasta arriva al bersaglio e poi a una base, cambia rotta e attacca subito. Altrimenti la rotta si ricalcola per arrivarci: atterra nella base raggiungibile più vicina al bersaglio, si rifornisce e poi decolla per l'attacco (se serve, prosegue come convoglio fino a una base più vicina, come nello spostamento). L'ordine resta valido finché il bersaglio esiste ed è nemico; altrimenti decade e la squadriglia resta (o rientra) alla base.
   - **Bersaglio in movimento**: la squadriglia lo insegue solo finché resta nel raggio d'azione; se ne esce, l'attacco decade e la squadriglia rientra alla base (così non finisce lontano dalla zona che il giocatore voleva presidiare). Il ricalcolo della rotta vale solo al momento dell'ordine.
   - **Niente missioni di sola andata**: dopo l'attacco la squadriglia deve sempre poter raggiungere una base con la portata rimasta (la più vicina al bersaglio, non per forza quella di partenza); un attacco che non lo permette non si può ordinare.
3. **Pattugliamento**: su un punto entro il raggio d'azione, la squadriglia gira in un **cerchio di 60 km di raggio** (circa una provincia) per **25 minuti**, poi rientra. Attacca da sola solo le armate e gli aerei delle **nazioni in guerra con te**; dopo un attacco torna alla base. È il modo in cui i caccia intercettano i bombardieri nemici.

**A terra: rifornimento e riparazione.**
- Il **rifornimento** non costa nulla (è compreso nel mantenimento, che per gli aerei include petrolio): 30 minuti, 45 per gli aerei a lunga portata.
- Un aereo danneggiato si può **riparare** o usare così com'è: decide il giocatore. La riparazione costa beni e manodopera in proporzione al danno e aggiunge tempo (valori da definire).

**Stato attuale (primo passo, 25/10/2026).** Nel motore (`shared/src/game/air.ts`, valori in `shared/src/data/air.ts`):
- i 5 tipi con portata, velocità, rifornimento, costi, tempi di costruzione e mantenimento (con petrolio);
- gli aerei si costruiscono nelle città con la fabbrica aeronautica ed escono in una **squadriglia** a terra lì;
- **trasferimento** da una base all'altra entro la portata (ordine `fly`), in linea retta, poi rifornimento; l'aeroporto arriva al livello 3 e ogni livello oltre il primo toglie il 15% ai tempi a terra;
- se la base d'arrivo non è più utilizzabile la squadriglia ripiega sulla base più vicina che raggiunge con la portata rimasta; lo stesso per gli aerei a terra in una base conquistata o non più alleata; senza una base raggiungibile la squadriglia va persa.
- **Interfaccia**: gli aerei si costruiscono dal pannello Produzione (categoria Aeronautica); le squadriglie compaiono sulla mappa accanto alla base (in volo lungo la rotta); il pannello della squadriglia mostra stato, composizione e mantenimento, e con "Vola" si tocca sulla mappa una delle basi evidenziate entro il cerchio della portata (oppure si sceglie dall'elenco).
- **Attacco** (25/10/2026): pulsante "Attacca" nel pannello della squadriglia, poi si tocca un'armata nemica (solo nazioni in guerra). Vale anche in volo: la squadriglia cambia rotta se il bersaglio è nel raggio d'azione da dove si trova e dopo può arrivare a una base; altrimenti fa scalo (con rifornimento) nelle basi necessarie e decolla da quella abbastanza vicina. Mira al punto dove il bersaglio sarà al suo arrivo; se il bersaglio cambia strada lo insegue solo dentro il raggio d'azione, poi l'attacco decade e rientra. Un solo passaggio: prima spara la **contraerea** (somma di quella del bersaglio e delle armate della stessa nazione entro 5 km, con limite di gruppo ed efficienza per salute; colpisce prima l'aereo più malconcio), poi gli aerei rimasti colpiscono con i loro valori d'attacco (limite di gruppo, efficienza per salute, fortificazioni). Dopo l'attacco rientro alla base più vicina e rifornimento. L'attacco si può annullare. Valori d'attacco: caccia 1,5/0,5, bombardiere tattico 6/5, aerosilurante 2/1,5, strategico 4/3, ricognitore 0,5/0,25 (contro fanteria/corazzati).
- **Pattuglia** (fatta il 19/11/2026): tasto Pattuglia, poi si tocca un punto entro il raggio d'azione (e da cui si torna a una base). La squadriglia ci vola, gira 25 minuti in un cerchio di 60 km e attacca da sola: intercetta gli aerei nemici in volo che passano nel cerchio (una volta ciascuno: la pattuglia attacca con `vsAir.attack`, gli altri si difendono con `vsAir.defense`, insieme, con il limite di gruppo e la salute; notizia "combattimento aereo") e la prima armata nemica dentro (poi rientra). "Fine pattuglia" la fa rientrare.
- **Riparazione** (fatta il 19/11/2026): a terra, tasto Ripara: metà del costo di costruzione per la parte danneggiata di ogni aereo, un quarto del tempo di costruzione (accorciato dai livelli dell'aeroporto); gli aerei tornano come nuovi ma la squadriglia resta a terra fino a fine lavori.
- **Spostamento oltre la portata** (fatto il 19/11/2026): con Vola si può toccare qualsiasi propria base. Se è oltre la portata la squadriglia fa scalo nelle basi che servono (il percorso più corto, con il rifornimento a ogni scalo); se nemmeno così ci arriva, vola fino alla base raggiungibile più vicina alla meta e prosegue a terra come convoglio, a 18 km/h (per il fattore di velocità) e anche in treno, sulle strade dove passano le truppe. Il convoglio non si difende: un'armata nemica che lo raggiunge (entro 5 km) distrugge gli aerei.
- Prossimi passi: attacchi oltre la portata con il convoglio, unire le squadriglie, controllo del fuoco per gli aerei.

### Stato attuale (milestone 4)
- **Guerra**: si può dichiarare guerra dal pannello di una provincia straniera, oppure entrare senza accordi nel suo territorio: in quel caso è il padrone di casa a dichiarare guerra. Con un accordo (diritto di passaggio o visione condivisa) non succede nulla. Pace e accordi si potranno negoziare con la diplomazia vera (milestone 6); prima di entrare in un paese neutrale l'interfaccia chiede conferma.
- **Controlli ogni 5 minuti** a orari fissi: ingresso nei territori, contatti, conquiste, arrivi. Tra un controllo e l'altro ogni armata si considera in moto rettilineo; gli orari fissi fanno sì che il risultato non dipenda da quante volte si fa avanzare la partita.
- **Contatto**: due armate nemiche che arrivano entro 5 km si fermano. Chi marciava con l'ordine **Attacca** va all'**assalto** (valori offensivi); con **Muovi** si ferma e **difende**, come chi era già fermo (valori difensivi). Durante la marcia si usano i valori offensivi. Vinto lo scontro, l'armata fermata riprende da sola la marcia interrotta.
- **Bersaglio**: ogni armata colpisce l'armata nemica più vicina; i danni del tick si calcolano tutti insieme sullo stato di inizio tick.
- **Classi di armatura**: non corazzati (fanteria, motorizzata, artiglieria, anticarro, antiaerea, genio, sanità), armatura leggera (autoblindo, carro leggero), armatura pesante (carro pesante). Valori in `shared/src/data/units.ts`, parametri in `shared/src/data/combat.ts`.
- **Tiro a distanza** (artiglieria, gittata 12 km): un'armata ferma da almeno 30 minuti (messa in batteria) e non a contatto colpisce a ogni tick l'armata nemica più vicina entro la gittata, con i valori d'attacco delle sole unità a gittata, senza risposta. Le fortificazioni del bersaglio contano. Chi è sotto il fuoco non guarisce. A contatto l'artiglieria combatte normalmente, con i valori di difesa se è ferma.
- **Morale della provincia**: il tiro dell'artiglieria e gli attacchi aerei tolgono punti di morale alla provincia dove si trova il bersaglio (se non è di chi spara), con il limite di gruppo e l'efficienza per salute; da soli non lo portano sotto il **20%** (la storia insegna che i bombardamenti non spezzano il morale: il resto lo fanno conquista e accerchiamento). Gli effetti del morale basso nelle province di casa arriveranno con generali, capi di stato ed eventi storici.
- **Guarigione**: vedi §8, "Lavori sul campo".
- **Terreno**: ogni armata combatte con l'effetto del terreno dove si trova (vedi "Terreno" qui sotto).
- Non ancora: generali, morale dell'armata.

Valori del 15/12/2026, scelta di Lorenzo: **uguali alle schede del gioco di riferimento al livello 1** (attacco / difesa
ogni 30 minuti, come lì; salute uguale). Il carro pesante prende i valori del carro medio del riferimento; genio e
sanità, che lì non ci sono, sono i nostri di prima ×1,5. Velocità, vista, costi e tempi restano i nostri.

| Unità | Classe | Salute | Non corazzati | Armatura leggera | Armatura pesante | Contraerea | Altro (navi, sottomarini, edifici) |
|---|---|---|---|---|---|---|---|
| Fanteria | non corazzata | 15 | 3 / 4,5 | 1,5 / 2,3 | 1 / 1,5 | 1,5 | 0,5 / 0,8; 0,5 / 0,8; 0,2 |
| Fanteria motorizzata | non corazzata | 18 | 6 / 4 | 3 / 2 | 2,3 / 1,5 | 1,5 | 1,5 / 1; 1,5 / 1; 0,4 |
| Autoblindo | armatura leggera | 18 | 3,6 / 5,4 | 1 / 1,5 | 0,7 / 1 | 1,5 | 0,5 / 0,8; 0,5 / 0,8; 0,2 |
| Carro leggero | armatura leggera | 18 | 3,1 / 2,1 | 4,6 / 3,1 | 1,5 / 1 | 0,5 | 0,8 / 0,5; 0,8 / 0,5; 0,4 |
| Carro pesante | armatura pesante | 36 | 4,5 / 3 | 6,5 / 4,3 | 3,5 / 2,3 | 0,5 | 1 / 0,7; 1 / 0,7; 0,6 |
| Cacciacarri | armatura pesante | 36 | 0,7 / 1,1 | 4 / 6 | 6 / 9 | 0,8 | 1 / 1,5; 1 / 1,5; 0,4 |
| Artiglieria | non corazzata | 9 | 1,7 / 0,4 | 2,7 / 0,7 | 2 / 0,5 | 0,2 | 2 / 0,5; 1 / 0,2; 2,5; morale 0,7; gittata 12 km |
| Anticarro | non corazzata | 14 | 0,5 / 1 | 2,3 / 4,6 | 3 / 6 | 1 | 0,5 / 1; 0,5 / 1; 0,4 |
| Antiaerea | non corazzata | 11 | 0,5 / 1 | 0,8 / 1,6 | 1,3 / 2,6 | 5,6 | 0,5 / 1; 0,5 / 1; 0,2 |
| Contraerea semovente | armatura leggera | 20 | 1 / 2 | 2,3 / 4,6 | 1,3 / 2,6 | 9,6 | 1 / 2; 1 / 2; 0,4; 32 km/h, fabbrica di artiglieria |
| Genio | non corazzata | 15 | 1,5 / 2,3 | 0,8 / 1,1 | 0,4 / 0,8 | 0,4 | 0,3 / 0,5; 0,3 / 0,5; 1,5 |
| Sanità | non corazzata | 12 | 0,8 / 1,5 | 0,4 / 0,8 | 0 / 0,4 | 0 | — |

Aerei (riferimento al livello 1; danni per attacco; contro gli aerei attacco / difesa):

| Aereo | Salute | Non corazzati | Armatura leggera | Armatura pesante | Aerei | Navi | Sottomarini | Edifici | Morale |
|---|---|---|---|---|---|---|---|---|---|
| Caccia | 14 | 0,8 | 0,5 | 0,5 | 6,9 / 4,6 | 0,5 | 0,5 | 0,2 | 0,1 |
| Bombardiere tattico | 23 | 4,5 | 3 | 1,5 | 0 / 0,5 | 1,5 | 1 | 1,5 | 1 |
| Aerosilurante (bombardiere navale) | 18 | 1 | 1 | 1 | 0 / 0,5 | 8,1 | 5,8 | 0,2 | 0,1 |
| Bombardiere strategico | 27 | 1,3 | 1,3 | 1,3 | 0 / 1 | 1 | 0,8 | 12 | 2,5 |
| Ricognitore (non c'è nel riferimento) | 11 | 0,8 | 0,4 | 0 | 0 / 0,8 | 0,8 | 1,5 | 0,4 | — |

Navi (riferimento al livello 1; attacco = difesa): sottomarino salute 18, navi 6,5, sottomarini 3, aerei 1, costa 1;
cacciatorpediniere 27, navi 2,5, sottomarini 7,5, aerei 2, costa 0,5; incrociatore 32, navi 4, sottomarini 2,3, aerei
6, costa ed edifici 1,5; corazzata 50, navi 8,3, sottomarini 1,7, aerei 1,7, costa ed edifici 3,3; portaerei 45, navi
2, sottomarini 1,5, aerei 2, costa 1.

Navi, sottomarini, edifici e combattimento tra aerei sono già nei dati ma conteranno con la marina, i bombardamenti degli edifici (20 punti di integrità per livello: a zero l'edificio perde un livello, il genio lo ripara pagando) e l'intercettazione.

Esempio: l'armata di una capitale (3 fanterie + 1 artiglieria) che assalta un'armata uguale in difesa perde, dopo alcune ore di combattimento: chi difende è avvantaggiato.

### Terreno (deciso e fatto il 25/10/2026)

**Un solo terreno per provincia**, più la **zona di città**: nelle province urbane, entro 10 km dal centro, il terreno è "Città"; il resto della provincia ha il suo terreno naturale (Torino è città intorno al capoluogo, montagna fuori). Non si spezzano le province: dove sono miste vale il terreno dove si combatterebbe davvero.

**Come è assegnato** (`data/scripts/build-terrain.ts`, parametri e correzioni in `data/maps/europe-1933/terrain.config.json`):
- **Rilievo** da dati di altitudine reali (~1 km): in ogni cella di 0,1° (~10 km) il dislivello; sotto 120 m è piana, da 450 m montuosa, in mezzo collinare.
- **Foreste** dalla copertura del suolo MODIS (NASA), quella di oggi: va bene per le grandi foreste (Finlandia, Baltico, Russia del nord, Ardenne), con correzioni a mano dove il bosco è recente.
- Provincia **montuosa** se almeno il 45% delle celle lo è; altrimenti **foresta** se il bosco copre almeno il 45%; altrimenti **collinare** se almeno metà delle celle è collinare o montuosa; altrimenti **pianura**.
- Correzioni a mano, con il motivo: Milano pianura (la provincia arriva alle Alpi ma si combatte in pianura padana), Catania collina, Galizia collina (gli eucalipti sono del dopoguerra), Landes foresta, Ardenne foresta, Malmö pianura (la Scania), Brest foresta (le paludi della Polesia).
- Risultato: 72 province di montagna, 103 di collina, 119 di pianura, 67 di foresta, più le zone di città.

**Effetti** (`shared/src/data/terrain.ts`): velocità come percentuale di quella normale · forza (attacco e difesa insieme).

| Unità | Città | Pianura | Collina | Foresta | Montagna |
|---|---|---|---|---|---|
| Fanteria, genio, sanità | 100% · +25% | 100% · — | 85% · +15% | 80% · +20% | 65% · +30% |
| Fanteria motorizzata | 100% · +10% | 100% · — | 80% · +10% | 70% · +10% | 55% · +15% |
| Autoblindo | 90% · −25% | 100% · +10% | 75% · −10% | 55% · −25% | 45% · −35% |
| Carro leggero | 85% · −20% | 100% · +15% | 80% · — | 60% · −20% | 50% · −30% |
| Carro pesante | 80% · −20% | 100% · +10% | 75% · — | 55% · −25% | 40% · −35% |
| Artiglieria | 100% · −15% | 100% · +10% | 80% · +10% | 70% · −15% | 55% · — |
| Anticarro | 100% · +15% | 100% · — | 80% · +10% | 70% · +15% | 55% · +10% |
| Antiaerea | 100% · — | 100% · — | 80% · — | 70% · −10% | 55% · −10% |
| Contraerea semovente | 90% · −15% | 100% · — | 80% · −5% | 60% · −15% | 50% · −20% |

- **Velocità**: il calo vale per intero fuori strada e a metà su strada; il treno non cambia. Un'armata va, su ogni terreno, alla velocità dell'unità più lenta lì. Il percorso automatico ne tiene conto (evita le montagne se c'è una strada migliore).
- **Forza**: ogni armata combatte (anche a distanza) con l'effetto del terreno del punto dove si trova.
- **Aerei**: non risentono del terreno, ma contro un'armata in foresta fanno il 25% di danno in meno.
- Cambia la regola di prima ("solo bonus, mai penalità"): i mezzi corazzati sono penalizzati in città, foresta e montagna.
- Più avanti: valichi come passaggi obbligati, truppe da montagna, generali con bonus su un terreno.

### Nebbia di guerra (deciso e fatto il 26/10/2026)
- **Cosa si vede**: le proprie province (anche quelle appena conquistate), la provincia dove sta ogni propria armata o squadriglia a terra, e tutto quello che sta entro la **vista** delle proprie armate (l'unità che vede più lontano) e degli aerei in volo. Le province confinanti restano nella nebbia: per vedere oltre il confine serve un'armata o un aereo. Calcolo nel motore (`shared/src/game/vision.ts`), così il server potrà mandare a ogni giocatore solo quello che vede.
- **Vista per unità** (`sightKm`, nella scheda): autoblindo 40 km; motorizzata, carro leggero e artiglieria (osservatori) 20 km; fanteria, carro pesante, antiaerea e genio 15 km; anticarro e sanità 10 km. Aerei in volo: caccia e aerosilurante 50 km, bombardieri 40 km, ricognitore 150 km.
- **Mappa condivisa** (o alleanza): si vede anche tutto quello che vede l'altra nazione.
- **Nella nebbia**: proprietario e morale delle province sono noti (come dai giornali); armate, squadriglie, edifici, costruzioni e lavori (ponti distrutti, ponti di barche, ospedali) no. L'arruolamento si vede solo nelle province proprie o di chi condivide la mappa.
- **Armate nemiche avvistate**: si vedono sulla mappa, ma la composizione (unità, salute, forza) solo con una propria armata entro **15 km**.
- Le province nella nebbia hanno un velo grigio in tutte le modalità della mappa.

### Modalità della mappa (deciso e fatto il 26/10/2026)
- Selettore in alto a sinistra, accanto allo zoom (sul telefono lo zoom è a destra); la scelta resta salvata nel browser.
- **Politica**: colori delle nazioni, semitrasparenti sopra il rilievo (lo stesso per morale e diplomazia).
- **Mappa base del rilievo**, sempre sotto: immagine generata da altitudine e copertura del suolo reali (`data/scripts/build-relief.ts`): boschi verdi, campi e prati verde chiaro, zone aride ocra, tundra grigio-verde; salendo di quota roccia e, sulle vette più alte, neve; un'ombreggiatura leggera da nord-ovest su un'altitudine ammorbidita (si vedono le grandi catene, non ogni montagna). Solo grafica: il terreno di gioco delle province non cambia.
- **Terreno dipinto** (5/12/2026, sostituisce la mappa base del rilievo quando c'è): texture ripetute per tipo di terreno (campi a rettangoli, prati, bosco a chiome, macchia, roccia, neve) mescolate punto per punto dalla copertura del suolo vera, corretta con altitudine e pendenza (campi in piano, bosco sui versanti, sopra il limite degli alberi pascoli, roccia e neve, più in basso verso nord), con confini frastagliati; ombreggiatura forte da un'altitudine a circa 110 m. Tessere a più livelli di dettaglio, come le mappe online. Solo grafica.
- **Rilievo**: la mappa base pulita, con i soli confini.
- **Morale**: tutte le province, dal rosso mattone (0%) all'ocra (50%) al verde salvia (100%); il tooltip mostra il valore.
- **Diplomazia**: grigio neutro; la propria nazione in azzurro chiaro, chi condivide la mappa (o è alleato) in verde salvia, tregua in ocra, guerra in rosso spento. Con la nebbia, il proprio blocco risalta sul resto.
- In tutte le modalità: confini delle province sottili e **confini tra stati** marcati (tracciati dove cambia il proprietario); sul mare i confini tratteggiati delle zone di mare e i loro nomi.

### Interfaccia dell'armata
- Toccando un'armata (la figura o il cartellino) si apre il suo pannello. Dall'alto: **comandante**, **stato attuale** (cosa fa e quando finisce, salute complessiva), **azioni**, **composizione** per tipo di unità (quantità, salute, velocità, attacco/difesa; evidenziata l'unità più lenta), riepilogo di forza e mantenimento.
- **Prima si sceglie l'azione, poi si tocca la mappa**: niente ordini dati da un tocco "indovinato". Le azioni di mappa stanno nella **barra degli ordini** sulla mappa (sopra la barra in basso), con un'etichetta al passaggio del mouse: **Aggiungi tappa** (bandierina col più: la meta toccata si aggiunge in fondo alla marcia in corso, che prima arriva dove stava andando), **Muovi** (verde: marcia, al contatto si difende), **Attacca** (rosso: marcia in assetto d'assalto verso un punto o verso la posizione attuale di un'armata nemica), **Fermati**.
- **Frecce di marcia**: ogni armata in marcia ha la sua freccia dalla posizione fino alla meta, anche quando non è selezionata (gialla le tue, rossa le altre; più spessa e chiara al centro quella selezionata). Il pulsante vale per un solo ordine; senza azione scelta un tocco seleziona soltanto. Esc annulla l'azione.
- **Ritarda**: si sceglie prima dell'ordine (da 30 minuti a 24 ore); lo stato mostra il conto alla rovescia e "Annulla partenza".
- Altre azioni nel pannello: Fermati qui, Ritirati (in combattimento), Lavori del genio (grigi con il motivo se non si possono fare, con barra di avanzamento e "Interrompi" quando sono in corso), opzione "Treno" (resta impostata tra un ordine e l'altro).
- **Dividi** (fatto il 10/11/2026): per ogni tipo di unità si sceglie quante staccarne; formano un'armata nuova, ferma dove si trova adesso e subito selezionata. Si può anche in marcia: il resto prosegue verso la stessa meta, alla velocità dell'unità più lenta rimasta (staccare l'artiglieria fa andare più veloce la fanteria). Non in battaglia né durante un lavoro. Lo stesso per le flotte (anche in navigazione; non trasporti e convogli) e per le squadriglie (solo a terra nella base). Le parti si riuniscono solo arrivando dove l'altra è ferma.
- Da fare: inseguimento di un'armata in movimento, generali.
- Spostarsi su un'armata propria (o fermarsi vicino) la **unisce** di default. Il comando passa al militare con **grado ed esperienza** maggiori, salvo scelta diversa del giocatore.
- Aeronautica e marina avranno pannelli analoghi.

### Generali (idea, da definire)
- Ogni armata può avere un **generale** al comando, con caratteristiche proprie (es. bonus in attacco, in difesa, su un terreno, sul morale o sulla velocità).
- È l'elemento che sostituisce la casualità: due battaglie uguali danno risultati diversi perché sono guidate da generali diversi.
- Da decidere: come si ottengono, se possono morire o essere catturati, se migliorano con l'esperienza.

### Dottrine (deciso il 26/10/2026, da realizzare)
- Quattro dottrine: **Alleati, Nipponici, Nazisti, Comunisti**. Ogni nazione ha quella storicamente più vicina. Per ora cambiano solo le foto delle unità (`icone/icone <dottrina>/`).
- Regola: ogni dottrina ha **un vantaggio e uno svantaggio**, niente di più. Entrambi si devono notare, ma senza esagerare: indicativamente **±15%**, da tarare giocando.
- Lo svantaggio non deve peggiorare un punto già debole dell'economia reale (per esempio il petrolio tedesco), altrimenti la nazione diventa ingiocabile.
- Valori indicativi (da tarare):

| Dottrina | Vantaggio | Svantaggio |
|---|---|---|
| Comunisti | Fanteria più economica (−15% sui costi) | Marina più debole (−15% su attacco e difesa delle navi) |
| Nazisti | Corazzati più forti in attacco (+15%) | Le province conquistate hanno un obiettivo di morale più basso (base 60 invece di 70), quindi restano più a lungo a rischio di rivolta |
| Alleati | Commercio: +15% di capacità di importazione dal mercato estero | Arruolamento della fanteria più lento (+15% di tempo) |
| Nipponici | Marina e aviazione navale più forti (+15%) | Carri più deboli (−15% su attacco e difesa dei corazzati) |

- **Dottrina di partenza** (giugno 1933, `shared/src/data/doctrines.ts`):
  - **Nazisti**: Germania, Austria, Città Libera di Danzica, Italia, Ungheria, Romania, Bulgaria.
  - **Comunisti**: Unione Sovietica.
  - **Alleati**: tutte le altre, comprese le neutrali (Irlanda, Svizzera, Svezia, Portogallo, Turchia) e la Spagna, che nel 1933 è la Seconda Repubblica.
  - **Nipponici**: nessuna nazione europea. Le foto sono pronte per quando la mappa si allargherà.
- **La dottrina cambia solo con un evento storico** (§13), quindi solo nella partita storica; nella partita libera resta quella di partenza. Come tutti gli eventi, accade da solo se la nazione è un bot; se è di un giocatore diventa una sua scelta.
- Cambi previsti:
  - **Spagna**: guerra civile (17/7/1936), Repubblica → Comunisti oppure nazionalisti → Nazisti (storico).
  - **Italia**: armistizio (settembre 1943) → Alleati.
  - **Romania e Bulgaria**: cambio di campo (agosto–settembre 1944) → Comunisti.
  - Da valutare più avanti: Francia di Vichy, Finlandia nella guerra di continuazione, Albania occupata, Baltici annessi, Jugoslavia di Tito.
- La nave appoggio per idrovolanti Dédalo, della Repubblica spagnola, fa da portaerei dei Comunisti (l'URSS non ne ebbe mai una).
- Più avanti si deciderà se i generali possono attenuare lo svantaggio o rafforzare il vantaggio.

## 10. Conquista e vittoria

- Una provincia si conquista **passando dal suo nodo** (il centro sulla rete delle strade, anche senza fermarsi), anche se ci sono armate nemiche altrove dentro: la difende solo un'armata nemica sul nodo (deciso il 18/11/2026). Le isole senza strade si conquistano attraversandole quando dentro non ci sono armate nemiche. Serve essere in guerra con il proprietario (entrare senza accordi la fa scattare).
- Alla conquista la provincia passa al conquistatore con morale al **25%**; edifici, costruzioni e arruolamenti come in §5.
- **Province conquistate** (dal 30/11/2026, §4): il morale va verso il loro obiettivo (base 70 più le influenze).
- **Rivolte** (dal 30/11/2026, §4): la milizia delle conquistate sotto il 30% contro la guarnigione; se vince, la provincia torna alla nazione d'origine come se fosse stata riconquistata (morale al 25%, edifici con un livello in meno). Prima: 5% di probabilità al giorno senza armate dentro.
- **Province core**: a ogni cambio giorno il morale si avvicina a 100 del 22% della distanza (bonus e malus arriveranno con il morale completo, §4).
- **Vittoria**: raggiungere una soglia di **punti vittoria** (dalle città possedute) oppure restare l'ultimo. Soglia configurabile per partita.
- **Città e punti** (deciso il 18/11/2026):
  - Ogni città vale **10 punti**, capitali comprese. Perdere la capitale pesa sul morale di tutte le province (−20 subito, −40 finché si resta senza, §4), quindi sulla produzione.
  - Nella mappa Europa ogni nazione giocabile in multiplayer parte con **5 città**. Il Regno Unito riceve Bristol e la Jugoslavia Lubiana; le grandi nazioni ne hanno già 5.
  - **Nazioni giocabili**: le sceglie chi crea la partita, tra quelle con 5 città (Germania, Regno Unito, Francia, Italia, Unione Sovietica, Polonia, Spagna, Turchia, Romania, Jugoslavia, Svezia, Finlandia, Norvegia). Le nazioni piccole restano ai bot e si giocano solo nella partita storica.
  - **Soglia di default**: il **35%** dei punti di tutta la mappa (con 88 città: 308 punti su 880), scelta da chi crea la partita tra il 10% e il 100% ("Nuova partita", poi la lobby). In percentuale vale per ogni mappa.
  - **Fatto il 19/11/2026**: nel motore `game/victory.ts` (punti, soglia, controllo a ogni passo; vincono solo le nazioni giocabili, anche come ultima rimasta con delle città; evento "victory"); in "Nuova partita" la soglia e le nazioni giocabili (spuntate quelle con 5 città), poi la propria tra le giocabili; in alto i propri punti sulla soglia.
  - **Altre mappe**: il numero di città per nazione si decide mappa per mappa. L'idea è che sia in proporzione alla grandezza, magari con tipi di campagna nuovi.

## 11. Diplomazia (deciso il 25/10/2026)

Pannello "Diplomazia" nella barra in basso: elenco delle nazioni con i rapporti, e per ognuna proposte, accordi, embargo e chat. Valori in `shared/src/data/diplomacy.ts`, regole in `shared/src/game/diplomacy.ts`.

- **Guerra**: si dichiara da soli (o scatta entrando senza accordi nel territorio altrui). Fa cadere tregua e accordi.
- **Pace** e **tregua**: si propongono in guerra e l'altro accetta o rifiuta. La **tregua** ferma i combattimenti per **7 giorni**, poi la guerra riprende da sola se nel frattempo non si fa la pace. Dopo una pace o una tregua le armate rimaste nel territorio dell'altro hanno **24 ore** per ritirarsi senza far ripartire la guerra; le province conquistate restano a chi le ha prese.
- **Accordi** (in pace, si propongono, ognuno li può revocare da solo quando vuole):
  - **mappa condivisa** (visione condivisa: si vede quello che vede l'altra nazione, vedi "Nebbia di guerra"; le armate possono entrare senza guerra);
  - **diritto di passaggio** (attraversare il territorio dell'altro, anche in treno);
  - **alleanza** (passaggio e mappa condivisa insieme). Non trascina automaticamente in guerra: chi è alleato decide da sé.
- **Embargo**: si decide da soli contro una nazione; niente scambi in borsa con lei e niente importazioni via terra attraverso il suo territorio; con almeno 2 navi di superficie nella zona di mare di un suo porto si può anche **bloccarlo senza guerra** (§8, passo 6).
- **Proposte**: scadono dopo **72 ore** di gioco senza risposta; si possono ritirare. Tra giocatori restano in attesa; i **bot** rispondono subito con una frase in chat, con regole provvisorie finché non avranno un comportamento proprio: tregua dopo 24 ore di guerra, pace dopo 3 giorni, mappa condivisa sì, passaggio solo agli alleati, alleanza solo con chi ha un nemico in comune.
- **Chat** tra ogni coppia di nazioni (ultimi 100 messaggi), con le proposte e le risposte nello stesso filo. I bot rispondono alle proposte, non ai messaggi.
- Niente coalizioni ufficiali con classifiche o bonus: l'alleanza è un accordo tra due nazioni.

- **Opinione** (1/12/2026, `OPINION` in `shared/src/data/diplomacy.ts`): per ogni nazione l'opinione che ha di ognuna delle altre, da −100 a +100, mostrata nella Diplomazia. Base: +10 tra dottrine uguali, −10 tra dottrine diverse; ogni giorno torna del 5% verso la base. Scende con: guerra dichiarata (−50 a chi la subisce, −20 ai suoi alleati), embargo (−10), sequestro di un convoglio (−20), pedaggio (−1 e −10 × la percentuale, a convoglio). Sale con: pace +10, tregua +5, mappa condivisa e passaggio +10, alleanza +20, ogni scambio in borsa +1 (tutte e due). Una città conquistata abbassa l'opinione di chi la perde (−10) e di tutti gli altri (−2): un conquistatore fa paura.
- **Bot, strato 1: diplomazia** (5/12/2026, `data/bots.ts`, `game/botMind.ts`, `game/bots.ts`). Ogni nazione ha un **carattere** (aggressiva: Germania, Unione Sovietica; opportunista: Italia, Ungheria, Bulgaria, Romania, Albania; neutrale: Svizzera, Svezia, Irlanda, Portogallo, Turchia, Spagna; prudente: le altre) con le sue soglie. Il bot ragiona con l'**atteggiamento** = opinione + **paura** (punti in più per ogni raddoppio della forza del blocco dell'altro, cioè nazione più alleati, sul proprio, × il peso della paura del carattere, fino a +40): si cede ai forti. Risponde alle proposte con le stesse regole (tregua e pace dopo un po', subito se sta perdendo; mappa condivisa, passaggio, alleanza sopra le sue soglie, l'alleanza con un nemico in comune o con molta simpatia). Ogni giorno a mezzanotte propone tregua o pace quando le accetterebbe, propone accordi (una proposta al giorno; a un altro bot solo se l'accetterebbe; dopo un rifiuto aspetta 7 giorni; a un giocatore umano, dal 15/12/2026, ci pensa una volta a settimana nel suo giorno, diverso per ogni bot, e dopo un rifiuto o una proposta lasciata scadere non la ripete per 14 giorni: prima in 3 giorni arrivavano 53 messaggi; tregua e pace restano libere), revoca gli accordi quando l'atteggiamento crolla, mette e toglie l'embargo, fissa le regole negli stretti (pedaggio del 20%, sequestro). **Le guerre dichiarate dai bot sono spente** (`BOTS.declareWars`) finché i bot non sapranno muovere le armate (strati 2 difesa, 3 economia, 4 attacco). Tutto passa dagli stessi ordini dei giocatori. Se l'altro ti ha già proposto una cosa, proporla tu vale come accettarla. **Più avanti**: la storia (Asse, patti) con gli eventi del §13.
- **Bot, strato 2: difesa** (5/12/2026, `BOT_DEFENSE` in `data/bots.ts`, `game/botDefense.ts`), ogni ora di gioco. Il bot **vede come un giocatore** (nebbia di guerra). **Pericolo**: guerra, tensione (un vicino con un blocco più forte e un'opinione sotto la soglia d'embargo del carattere), pace. **Guarnigioni** (forza come per il morale: una fanteria sana vale 3): 6 in pace, 9 in tensione o in guerra lontano dal fronte, 15 al fronte (entro 120 km da un nemico visto o da una provincia nemica), +6 nella capitale; dove manca arruola fanteria (al fronte, ogni 3 fanterie, un'artiglieria se c'è la fabbrica), dalle città più scoperte, **solo se dopo aver pagato gli restano 5 giorni di mantenimento**. **Invasioni**: per ogni nemico visto nelle sue province, in quelle che erano sue o entro 120 km da una sua città, le armate libere entro 200 km (anche la guarnigione della città minacciata) contrattaccano se insieme sono almeno 1,3 volte più forti; altrimenti la più vicina rinforza la città minacciata. Non insegue fuori (strato 4). **Riparazioni**: un edificio danneggiato alla volta, fuori dal fronte, con la stessa riserva. Prova sulla mappa vera: un'invasione tedesca di una fanteria in Grande Polonia viene distrutta e la provincia ripresa in 14 ore; in pace le guarnigioni di partenza bastano e i bot non spendono.
- **Bot, strato 3: economia** (5/12/2026, `BOT_ECONOMY` in `data/bots.ts`, `game/botEconomy.ts`), ogni 6 ore di gioco. Il bot guarda il **saldo giornaliero** di ogni risorsa (produzione − mantenimento + importazioni e carburante sintetico). **Mercato estero**: una risorsa in rosso si copre con un contratto (il buco × 1,2) entro la capacità, se il saldo del denaro lo regge o la cassa lo copre per 10 giorni; quando avanza molto il contratto si riduce. **Costruisce una cosa alla volta**, solo se dopo aver pagato gli restano 10 giorni di mantenimento (la difesa, che viene prima, si ferma a 5): fortificazioni al fronte con un'armata col genio, propaganda dove il morale è sotto il 60%, ufficio di reclutamento se la manodopera basta per meno di 3 fanterie, carburante sintetico se manca petrolio e il metallo avanza, altrimenti industria dove rende di più (per la risorsa più in rosso, o per il denaro). **Borsa**: vende un quarto di quello che supera 30 giorni di mantenimento (e almeno 20.000) al prezzo del mercato estero, compra al prezzo × 1,1 tre giorni del buco che i contratti non coprono; un ordine aperto per risorsa. Prova sulla mappa vera, 10 giorni: 200 livelli di industria, piccoli contratti di cibo e metallo per i paesi piccoli, 44 offerte di vendita in borsa (affari per i giocatori), mezzo secondo di calcolo per giorno di gioco.
- **Bot, strato 4: attacco** (5/12/2026, `BOT_ATTACK` in `data/bots.ts`, `game/botAttack.ts`), ogni ora dopo la difesa; **le guerre dichiarate dai bot sono accese** (`BOTS.declareWars`), anche contro i giocatori, con le stesse regole (confinante, opinione sotto la soglia del carattere, blocco abbastanza più forte, nessun'altra guerra in corso). In guerra un bot non neutrale sceglie la **città nemica più conveniente** (distanza da una sua città o armata + 15 km per punto di difesa; la difesa è quella che vede entro 15 km dal nodo, o 10 se la città non si vede), conta le armate che già ci marciano all'attacco e aggiunge, dalla più vicina, quelle libere (che non servono alla guarnigione) finché il gruppo è **1,5 volte** più forte della difesa: allora attaccano. Le guarnigioni con forza d'avanzo **staccano la parte in più** ("Dividi"), che al giro dopo è libera. Se non basta, **arruola per l'attacco** nella sua città più vicina che può farlo (al fronte un'artiglieria ogni 3 fanterie), con la riserva. **Tregua e pace**: chi vince nettamente (blocco 1,5 volte quello nemico) rifiuta la tregua e accetta la pace solo dopo il doppio del suo tempo; chi perde (sotto 0,6) le accetta subito. Prova sulla mappa vera: Germania contro Austria, tutte le città austriache prese in 2 giorni (le campagne restano: il bot punta solo le città); Germania contro Polonia alla pari (partita "fiction"), nessuno trova la superiorità e al secondo giorno firmano una tregua.
- **Bot rifiniti** (14/12/2026). **Industria**: un livello alla volta per nazione e solo dove ripaga il costo entro 30 giorni di produzione in più (`BOT_ECONOMY.industryPaybackDays`); sulla mappa Europa, 10 giorni di pace: da 240 a circa 85 livelli. **Campagne**: l'attacco punta anche le province non urbane nemiche, che contano 60 km in più di una città (`BOT_ATTACK.ruralKm`, difesa stimata 3 se non si vedono); Germania contro Polonia, 8 giorni: 23 province prese invece di 15.
- **Bot, strato 5: forze armate** (14/12/2026, `BOT_FORCES` in `data/bots.ts`, `game/botForces.ts`), ogni ora. Il bot vuole spendere nel mantenimento delle forze una **quota del denaro che incassa**: 8% in pace, 15% in tensione, 25% in guerra, × 1,5 aggressivi, 1,2 opportunisti, 1 prudenti, 0,7 neutrali (si conta il mantenimento in denaro a pieno servizio, comprese le unità in produzione). Sotto la quota produce, al massimo 4 ordini per giro e uno per linea libera, il **ramo** e il **tipo** più indietro rispetto alla composizione voluta: aerei 20%, navi 0,6 × la frazione di province sulla costa (al massimo 30%, solo con una città sul mare), il resto a terra (fanteria 50%, artiglieria 20%, carri leggeri 15%, anticarro 10%, contraerea 5%); aerei: caccia 50%, bombardieri tattici 35%, aerosiluranti 15%; navi: cacciatorpediniere 40%, sottomarini 30%, incrociatori 30%. Chi è già oltre la sua parte aspetta gli altri, così l'esercito resta misto anche se la caserma è più veloce delle fabbriche. Se manca la fabbrica di un ramo (aeronautica, cantiere navale, artiglieria, corazzati) la costruisce nella città più grande che può, solo se la quota per quel tipo basta a mantenerne almeno uno. Riserva di 7 giorni di mantenimento. Prova sulla mappa Europa, 10 giorni di pace: la Germania passa da 12 a 45 unità (fanteria, artiglieria, carri, anticarro, contraerea) e 9 aerei, Regno Unito, Francia, Italia e Unione Sovietica costruiscono fabbrica aeronautica e cantiere; i paesi piccoli restano con le forze di partenza.
- **Bot, strato 6: marina e aviazione** (14/12/2026, `BOT_SUPPORT` in `data/bots.ts`, `game/botNavy.ts`, `game/botAir.ts`), ogni ora. **Flotte**: sotto metà salute tornano nel porto proprio più vicino e ci restano fino al 90%; in pace restano in porto; in guerra cacciano la flotta nemica vista più vicina (entro 900 km) se sono 1,3 volte più forti, altrimenti bloccano il porto nemico più vicino (entro 1.500 km, uno per flotta, dove il nemico non ha più navi): le navi di superficie solo se sono almeno 2 (il minimo del blocco), i sottomarini anche da soli, ad aspettare i convogli. **Squadriglie** a terra e pronte: sotto il 60% si riparano (anche in pace); in guerra i bombardieri attaccano l'armata nemica vista più vicina alle proprie città (quelle nel proprio territorio prima, le altre contano 150 km in più) entro il raggio d'azione, gli aerosiluranti prima le flotte; se non vedono niente bombardano la città nemica più vicina; i soli caccia pattugliano sulla propria città più vicina a un nemico visto (entro 120 km); con niente a tiro la squadriglia si sposta nella base più vicina al nemico, se ci guadagna almeno 100 km. Prova sulla mappa Europa, Francia e Regno Unito contro l'Italia: attacchi aerei italiani su Roma e battaglie navali nel Tirreno e nel Mar delle Baleari prima della pace.
- **Armate sul nodo della città** (14/12/2026): le armate di partenza e le unità arruolate nascono sul nodo della città, non sul centro: quello di Stoccolma cadeva in una cella di un'altra provincia e l'armata finiva a Västerås, così la difesa dei bot non vedeva la guarnigione e la Svezia arruolava senza fine (100 fanterie in 12 giorni).

## 12. Spionaggio (fase successiva, opzionale)

- Spie che rivelano informazioni, sabotano edifici o abbassano il morale, con mantenimento giornaliero.

## 13. Storia: eventi, scenari e salto nel tempo (deciso il 25/10/2026)

La partita parte da una data storica, ma i giocatori possono cambiare la storia. Per questo gli eventi storici (Anschluss, Monaco, patto Molotov-Ribbentrop…) **non sono un copione**: sono **opportunità con condizioni**, che accadono solo se la partita ci arriva in una situazione in cui hanno senso.

### Tipi di partita (deciso il 26/10/2026)

All'inizio, nella **lobby**, chi crea la partita sceglie il tipo e la data di partenza; poi ognuno sceglie la sua nazione (le altre sono bot).

- **Partita storica**: gli eventi di questo capitolo sono attivi e arrivano le **forze fuori mappa** (Stati Uniti, aiuti all'URSS, più avanti il Giappone). La storia spinge, ma ogni evento ha le sue condizioni: se la partita è andata diversamente, l'evento salta. Con un bot l'evento accade da solo; con un giocatore diventa una sua scelta. Solo qui vale l'opzione *storia fedele / storia libera* per le scelte dei bot.
- **Partita libera**: si sceglie l'anno di partenza e da lì decidono solo i giocatori. Niente eventi, niente forze fuori mappa, niente cambi di dottrina; i capi cambiano solo per data quando il cambio non dipende dalla guerra (elezioni, morti naturali).

In entrambi i tipi la partita può partire da una data diversa dal 1933 (vedi "Partire da una data").

- **Partita fiction** (5/12/2026, `shared/src/game/fiction.ts`, valori in `data/fiction.ts`; scelta in "Nuova partita"): puro gioco, le nazioni **giocabili** partono alla pari; le altre restano come nella storia. La realtà si "trucca": ogni nazione giocabile ha in tutto la **stessa produzione di ogni risorsa** (la media vera delle giocabili) e le **stesse scorte** iniziali; la produzione si divide tra le sue province, una città pesa 3 volte una campagna. Le **5 città** si prendono cibo, beni, metallo e petrolio più, una seconda volta, la **vocazione** della nazione (la risorsa in cui nella realtà era più forte rispetto alla media), che rende il 25% in più; le **campagne** ricevono le risorse a rotazione (cibo, beni, metallo, petrolio, nessuna). Denaro e manodopera su tutte le province. La produzione data a una provincia resta quando cambia padrone: una provincia sovietica, una tra tante, rende meno di una svedese.
- **Il tipo decide la mappa** (12/12/2026): nella "Nuova partita" una scelta sola, **Storica** = il mondo del 1° giugno 1939 con forze, rapporti ed economie vere, **Fiction** = l'Europa con le nazioni alla pari. Nella Storica sono giocabili di partenza le **8 grandi potenze** (Regno Unito, Francia, Germania, Italia, Unione Sovietica, Stati Uniti, Giappone, Cina: `playable` in `scenario.json`), le altre si spuntano a mano. Nella Fiction le giocabili partono anche con lo **stesso esercito di terra** (4 unità nella capitale e 2 in ognuna di altre 4 città; chi ha meno città ha il resto nella capitale; navi e aerei si costruiscono) e i bot non hanno caratteri né simpatie storiche (tutti opportunisti, opinione di partenza 0).
- **Città della partita storica** (5/12/2026, da fare): le città vere, in proporzione alla popolazione e al peso di ogni nazione *nella mappa che si gioca* (in Europa l'URSS e la Germania ne meritano più di 5; in una mappa del mondo Francia e Regno Unito avrebbero il peso negli imperi, non in più città in patria). I numeri per la mappa Europa sono da decidere insieme.

**Forze iniziali** (deciso il 26/10/2026):
- **storica**: ogni nazione parte con quello che aveva davvero alla data di partenza (esercito, aviazione, flotta: la Royal Navy del 1933 è enorme, la Germania quasi senza navi);
- **libera**: tutte le nazioni giocate da persone partono con **lo stesso identico esercito** (unità, aerei, navi). Da decidere se metterle anche nelle stesse condizioni economiche.

Ordine di lavoro: la scelta del tipo e della data va prima nella "Nuova partita" della partita locale; la lobby vera, con gli amici che scelgono le nazioni, arriva con il server multigiocatore (milestone 5).

### Forze fuori mappa (solo partita storica)

Potenze senza province sulla mappa (per ora **Stati Uniti**; il **Giappone** se la mappa si allarga, con la dottrina Nipponici; il **Commonwealth** come rinforzi del Regno Unito). Non costruiscono e non hanno economia: agiscono solo con i loro eventi.

- **Sbarchi**: a una data, se le condizioni ci sono, compaiono armate (dottrina Alleati) su un tratto di costa: Sicilia, Salerno, Anzio, Normandia, Provenza. Sono gestite come un bot alleato di chi è in guerra con il bersaglio, e combattono con le regole normali. Finché manca la marina compaiono direttamente sulla spiaggia; con la marina arriveranno con un convoglio che si può intercettare.
- **Forza proporzionata**: la dimensione dello sbarco dipende dalla situazione (quante armate difendono la zona, come va la guerra), così non schiaccia una difesa preparata e non è inutile contro una costa vuota.
- **Condizioni sempre presenti**: gli Stati Uniti sono in guerra solo con chi è in guerra con il Regno Unito o l'URSS dopo Pearl Harbor (7/12/1941); sbarcano in Sicilia solo se l'Italia è in guerra con gli Alleati; in Normandia solo se la Francia del nord è in mano nemica. Se l'Italia è rimasta neutrale, nessuno sbarca in Sicilia.
- **Aiuti**: risorse al giorno (Affitti e prestiti al Regno Unito da marzo 1941, all'URSS da ottobre 1941), finché la nazione è in guerra con la Germania. Con la marina passeranno da porti e convogli che si possono attaccare (Murmansk).
- Chi è il bersaglio (un giocatore o un bot) riceve l'avviso dello sbarco poche ore prima, come un'informazione dello spionaggio.

### Com'è fatto un evento

- **Finestra di date**: da quando l'evento può accadere e fino a quando (per esempio l'Anschluss dal 12 marzo 1938 a fine 1938). Prima della finestra non succede, dopo decade.
- **Nazioni coinvolte**, ognuna con un ruolo: chi propone (la Germania chiede l'Austria), chi riceve (l'Austria), a volte chi può intervenire (Regno Unito e Francia come garanti a Monaco).
- **Condizioni**: le nazioni esistono ancora, possiedono le province in questione, confinano, sono o non sono in guerra tra loro, è già successo un altro evento (l'invasione sovietica della Polonia richiede il patto Molotov-Ribbentrop), una provincia è in mano a qualcuno (l'armistizio francese richiede Parigi in mano tedesca), ecc.
- **Scelte**: ogni nazione coinvolta ha due o tre risposte (accettare, rifiutare, resistere, intervenire…), ognuna con i suoi **effetti**.
- **Effetti possibili**: province che passano di mano (con morale e regole delle conquiste, §10), annessione di un'intera nazione, guerra, pace, patto di non aggressione, diritto di passaggio, cambio di capo, risorse o morale.
- **Risposta predefinita e scadenza**: ogni scelta ha un tempo per rispondere (di solito 3 giorni di gioco, mai oltre la fine della finestra). Se nessuno risponde vale la risposta predefinita, quasi sempre "rifiuta". Così chi non entra per qualche giorno non blocca la partita.

### Chi decide

1. **Tutte le nazioni coinvolte sono bot**: l'evento accade da solo quando le condizioni sono vere.
2. **C'è almeno un giocatore umano**: l'evento diventa una **scelta** (notifica e riquadro con le risposte). Se gli umani sono più di uno, risponde prima chi propone, poi chi riceve, poi chi può intervenire.
3. **Le condizioni non ci sono più**: l'evento salta, anche se era già in attesa di risposta. Se la Francia non si è arresa, Pétain non arriva.

**Opzione della partita storica**: *storia fedele* (i bot scelgono sempre la risposta storica) oppure *storia libera* (i bot scelgono secondo la situazione, quando avranno un comportamento proprio). Gli umani scelgono sempre liberamente.

Gli eventi si controllano a ogni **cambio giorno**, insieme a morale e rivolte. Le risposte sono ordini come gli altri (validati dal server), e le scelte dei bot dipendono solo dallo stato e dal seme della partita: stesse scelte, stessa storia, anche recuperando molte ore in un colpo.

### Capi delle nazioni

- **Per data**: i cambi che non dipendono dalla guerra (elezioni, rimpasti, morti naturali: Piłsudski 1935, Atatürk 1938, Boris III 1943) seguono il calendario, come già fa `leaderAt`.
- **Per evento**: i capi nati dalla guerra arrivano solo con il loro evento: Seyss-Inquart (Anschluss), Pétain (armistizio francese), Antonescu (abdicazione di Carlo II), Badoglio (caduta di Mussolini), Dönitz (fine del Reich), i governi in esilio, Szálasi, ecc. Se l'evento non accade, resta il capo precedente e i cambi per data successivi di quella nazione si fermano dove la storia ha preso un'altra strada.

### Partire da una data (scenari)

- A inizio partita si sceglie la data dal calendario. La partita parte con la situazione storica di quel giorno: **confini** (si parte dalla mappa del 1933 e si applicano in automatico gli eventi storici accaduti fino a quella data, con le risposte storiche: è lo stesso codice del salto nel tempo; CShapes, che ha i confini giorno per giorno, serve da controllo), **capi** in carica, **guerre e accordi** in corso, eventi già accaduti (che non si ripetono).
- Date proposte per i primi scenari: **1 giugno 1933** (attuale), **1 marzo 1938** (prima dell'Anschluss), **1 settembre 1939** (invasione della Polonia), **22 giugno 1941** (operazione Barbarossa).
- Popolazione ed economia restano quelle del 1933 corrette per i confini (per ora); le riserve di petrolio e le scorte si adeguano alla data.

### Saltare avanti nel tempo (solo partite in solitaria)

- Il giocatore chiede "salta 6 mesi" (o fino a una data): il motore fa scorrere il tempo con le regole normali, molto più in fretta.
- **Il salto si ferma** quando serve il giocatore:
  - un **evento storico** che coinvolge la sua nazione: compare la scelta; dopo la risposta il salto riparte fino alla data chiesta o al prossimo stop;
  - **minacce**: guerra dichiarata contro di lui, provincia persa, rivolta, armata distrutta (deciso: si ferma sempre).
- Gli eventi tra soli bot **non fermano** il salto ma accadono lo stesso; a ogni stop e alla fine compare un **riepilogo** ("Nel frattempo: patto tra Unione Sovietica e Germania, Polonia invasa, nuovo capo in Romania…").
- Il risultato è *una* storia possibile, non per forza quella vera: dipende dalle scelte del giocatore e dall'opzione storia fedele/libera.
- Nel multigiocatore non si salta: le scelte arrivano come notifiche con la loro scadenza.
- Dipende dai **bot**: finché non hanno un comportamento, il salto fa scorrere economia, costruzioni ed eventi, ma le nazioni bot non muovono armate.

### Eventi della partita storica (1933–1945)

Le province coinvolte (Sudeti, Memel, Carelia, Bessarabia, Renania…) si definiranno come gruppi nella configurazione della mappa. Tra parentesi la data storica; "→" indica la risposta storica, quella che scelgono i bot con la storia fedele. Molti eventi sono **spinte storiche per i bot**: un giocatore umano può sempre rifiutare.

Nazioni nuove (Slovacchia, Croazia, Repubblica Sociale Italiana, Francia di Vichy): per ora le loro province passano a chi le controllava storicamente (Germania, Italia, Ungheria); più avanti potranno diventare nazioni bot vere.

**1933–1936: verso il riarmo**

| Evento | Finestra | Coinvolti | Condizioni principali | Scelte ed effetti |
|---|---|---|---|---|
| Patto tedesco-polacco (26/1/1934) | 1934–1938 | GER propone, POL riceve | non in guerra | accetta → non aggressione (decade con la crisi di Danzica) (→ sì) |
| Putsch di luglio in Austria (25/7/1934) | lug–dic 1934 | GER, AUT, ITA | AUT indipendente | i nazisti austriaci uccidono Dollfuss, capo Schuschnigg; ITA sceglie se schierare armate al Brennero (→ sì): GER non può proporre l'Anschluss per 1 anno |
| Plebiscito della Saar (13/1/1935) | gen–dic 1935 | GER | la Saar non è tedesca (se è sulla mappa come zona a parte) | la Saar passa a GER |
| Riarmo tedesco (16/3/1935) | 1935–1936 | GER, poi GBR, FRA, ITA | — | GER sceglie la coscrizione (→ sì): più manodopera, morale −5 nelle nazioni vicine; GBR, FRA e ITA scelgono il fronte di Stresa (→ sì): accordo tra loro per 1 anno |
| Patto franco-sovietico (2/5/1935) | 1935–1937 | FRA propone, SOV riceve | non in guerra | accetta → visione condivisa e garanzia reciproca contro GER (→ sì) |
| Guerra d'Etiopia (3/10/1935) | 1935–1936 | ITA, poi GBR e FRA | ITA non in guerra in Europa | ITA attacca l'Etiopia fuori mappa (→ sì): costo in risorse per 6 mesi; GBR e FRA scelgono le sanzioni (→ sì): embargo verso ITA per 6 mesi, il fronte di Stresa decade |
| Rimilitarizzazione della Renania (7/3/1936) | 1936–1937 | GER, poi FRA e GBR | la Renania è tedesca e smilitarizzata (fino a qui GER non può tenerci armate né fortificazioni) | GER entra (→ sì); FRA sceglie se intervenire (guerra con GER) o lasciar fare (→ lascia fare) |
| Guerra civile spagnola (17/7/1936) | lug 1936 – 1939 | ESP, poi GER, ITA, SOV | ESP esiste e non è in guerra | dottrina della Spagna: Repubblica → Comunisti oppure nazionalisti → Nazisti (→ nazionalisti, capo Franco dal 1/4/1939). GER, ITA e SOV scelgono se mandare aiuti (risorse) alla parte amica. Semplificata: nessuna guerra simulata sulla mappa |
| Asse Roma-Berlino (1/11/1936) | 1936–1939 | GER propone, ITA riceve | non in guerra | accetta → visione condivisa (→ sì); sblocca il patto d'acciaio |

**1938–1939: le crisi**

| Evento | Finestra | Coinvolti | Condizioni principali | Scelte ed effetti |
|---|---|---|---|---|
| Anschluss (12/3/1938) | mar–dic 1938 | GER propone, AUT riceve | entrambe esistono, confinano, non in guerra | accetta → AUT annessa a GER, capo Seyss-Inquart per 2 giorni; rifiuta → nulla, GER può dichiarare guerra |
| Sudeti / Monaco (29/9/1938) | set 1938 – mar 1939 | GER propone, CZE riceve, GBR e FRA garanti | GER confina con i Sudeti, CZE li possiede | CZE cede → Sudeti a GER; CZE rifiuta → GBR e FRA scelgono se garantire (guerra a GER se attacca) o lasciar fare (→ lasciano fare) |
| Primo arbitrato di Vienna (2/11/1938) | nov 1938 – mar 1939 | HUN propone, CZE riceve | dopo i Sudeti | accetta → Slovacchia meridionale a HUN |
| Fine della Cecoslovacchia (15/3/1939) | mar–dic 1939 | GER propone, CZE riceve | dopo i Sudeti | accetta → Boemia e Moravia a GER, Slovacchia protettorato tedesco, Rutenia a HUN, capo Hácha; rifiuta → guerra |
| Memel (22/3/1939) | mar–dic 1939 | GER propone, LTU riceve | GER confina con Memel | accetta → Memel a GER |
| Garanzia alla Polonia (31/3/1939) | mar–ago 1939 | GBR e FRA | dopo la fine della Cecoslovacchia | garantiscono (→ sì): guerra automatica a chi attacca la Polonia (anche a Romania e Grecia dopo l'Albania) |
| Albania (7/4/1939) | apr–dic 1939 | ITA propone, ALB riceve | non in guerra | accetta → ALB annessa a ITA; rifiuta → guerra (→ ITA attacca) |
| Patto d'acciaio (22/5/1939) | 1939–1940 | GER propone, ITA riceve | dopo l'asse Roma-Berlino | accetta → alleanza (→ sì) |
| Patto Molotov-Ribbentrop (23/8/1939) | ago 1939 – giu 1941 | GER propone, SOV riceve | non in guerra tra loro | accetta → non aggressione e sfere d'influenza: sblocca Polonia orientale, Baltici, Bessarabia, guerra d'inverno (→ sì). Senza patto la Polonia orientale non viene invasa e la Polonia resiste più a lungo |
| Danzica e Polonia (1/9/1939) | ago–dic 1939 | GER propone, POL riceve, GBR e FRA garanti | DAN e POL esistono | POL cede Danzica e corridoio → passano a GER; rifiuta → GER sceglie se attaccare (→ attacca), GBR e FRA se dichiarare guerra (→ la dichiarano) |
| Polonia orientale (17/9/1939) | set 1939 – giu 1940 | SOV | dopo il patto, GER in guerra con POL | SOV entra in guerra con POL; alla pace le province a est della linea concordata vanno a SOV |
| Basi sovietiche nei Baltici (set–ott 1939) | 1939–1940 | SOV propone, EST, LVA, LTU ricevono | dopo il patto | accetta → diritto di passaggio per SOV (→ sì); Vilnius a LTU |
| Guerra d'inverno (30/11/1939) | nov 1939 – 1940 | SOV propone, FIN riceve | dopo il patto | FIN cede la Carelia → passa a SOV; rifiuta → guerra (→ rifiuta); pace di Mosca (12/3/1940) proposta da SOV dopo 3 mesi |

**1940–1941: la guerra in Europa**

| Evento | Finestra | Coinvolti | Condizioni principali | Scelte ed effetti |
|---|---|---|---|---|
| Danimarca e Norvegia (9/4/1940) | 1940 | GER | GER in guerra con GBR, DNK e NOR neutrali | GER attacca (→ sì); DNK sceglie se resistere o arrendersi (→ si arrende in un giorno: annessa a GER come occupata) |
| Attacco a occidente (10/5/1940) | 1940–1941 | GER | GER in guerra con FRA, Paesi Bassi e Belgio neutrali | GER dichiara guerra a NLD, BEL, LUX (→ sì); GBR e FRA possono entrare in Belgio con il diritto di passaggio |
| Entrata in guerra dell'Italia (10/6/1940) | mag–dic 1940 | ITA | GER in guerra con FRA | ITA dichiara guerra a FRA e GBR (→ sì) o resta neutrale |
| Armistizio francese (22/6/1940) | 1940–1944 | FRA, GER | Parigi in mano tedesca, FRA e GER in guerra | FRA firma → pace con GER, il nord passa a GER, capo Pétain (Vichy); continua → capo de Gaulle, governo in esilio |
| Baltici (giu 1940) | 1940–1941 | SOV propone, EST, LVA, LTU ricevono | dopo il patto | accetta → annessione a SOV; rifiuta → guerra |
| Bessarabia e Bucovina (28/6/1940) | 1940–1941 | SOV propone, ROU riceve | dopo il patto | accetta → province a SOV; rifiuta → guerra |
| Secondo arbitrato di Vienna (30/8/1940) | 1940–1941 | HUN propone, ROU riceve, GER arbitro | ROU possiede la Transilvania | accetta → Transilvania settentrionale a HUN, poi abdicazione di Carlo II (capo Antonescu) |
| Dobrugia meridionale (7/9/1940) | 1940–1941 | BGR propone, ROU riceve | ROU possiede la Dobrugia meridionale | accetta → passa a BGR |
| Guerra italo-greca (28/10/1940) | 1940–1941 | ITA propone, GRC riceve | ITA possiede l'Albania | ultimatum: GRC accetta (basi italiane) o rifiuta (→ "Όχι": guerra); GBR sceglie se aiutare la Grecia (→ sì) |
| Patto tripartito (nov 1940 – mar 1941) | 1940–1941 | GER propone, HUN, ROU, BGR, YUG ricevono | non in guerra con GER | accetta → diritto di passaggio per GER; per YUG segue il colpo di stato (capo Pietro II) che lo annulla |
| Affitti e prestiti (11/3/1941) | 1941–1945 | Stati Uniti → GBR | GBR in guerra con GER | aiuti in risorse al giorno (forza fuori mappa) |
| Jugoslavia e Grecia (6/4/1941) | 1941 | GER, ITA, HUN, BGR | YUG ha annullato il patto tripartito, oppure GRC in guerra con ITA | GER attacca (→ sì); alla pace province alla Croazia (→ ITA e GER per ora), a HUN e BGR |
| Operazione Barbarossa (22/6/1941) | 1941–1942 | GER, poi ROU, HUN, FIN, ITA | dopo il patto, GER e SOV non in guerra | GER rompe il patto e attacca (→ sì); ROU e ITA scelgono se unirsi (→ sì); HUN (→ sì, 27/6); FIN guerra di continuazione (→ sì, 25/6) |
| Aiuti all'URSS (ott 1941) | 1941–1945 | Stati Uniti e GBR → SOV | SOV in guerra con GER | aiuti in risorse al giorno (forza fuori mappa) |
| Pearl Harbor (7/12/1941) | dic 1941 | Stati Uniti, GER, ITA | — | gli Stati Uniti entrano in guerra; GER e ITA scelgono se dichiarare guerra agli Stati Uniti (→ sì, 11/12): senza, niente sbarchi americani contro di loro |

**1942–1945: la svolta**

| Evento | Finestra | Coinvolti | Condizioni principali | Scelte ed effetti |
|---|---|---|---|---|
| Incursione su Dieppe (19/8/1942) | 1942 | Commonwealth → GER | la costa della Manica è in mano tedesca | piccolo sbarco che si ritira dopo 1 giorno (forza fuori mappa) |
| Sbarco in Nordafrica e occupazione della Francia di Vichy (8–11/11/1942) | 1942–1943 | Stati Uniti, GER | c'è la Francia di Vichy | fuori mappa: risorse e morale; GER sceglie se occupare la Francia meridionale (→ sì) |
| Sbarco in Sicilia (10/7/1943) | 1943–1944 | Stati Uniti e GBR → ITA | ITA in guerra con gli Alleati, la Sicilia è italiana o tedesca | sbarco in Sicilia (forza fuori mappa) |
| Caduta di Mussolini (25/7/1943) | 1943–1945 | ITA | nemici in una provincia italiana, ITA in guerra | il Gran Consiglio sfiducia Mussolini (→ sì): capo Badoglio |
| Armistizio italiano (8/9/1943) | 1943–1945 | ITA, poi GER | dopo la caduta di Mussolini | ITA firma (→ sì): pace con gli Alleati, guerra con GER, dottrina Alleati; GER sceglie l'occupazione dell'Italia del nord (→ sì): province a nord della linea del fronte passano a GER (Repubblica Sociale per ora tedesca) |
| Sbarchi a Salerno e Anzio (9/9/1943, 22/1/1944) | 1943–1944 | Stati Uniti e GBR → GER o ITA | nemici degli Alleati nell'Italia del sud o del centro | sbarchi (forza fuori mappa) |
| Occupazione dell'Ungheria (19/3/1944) | 1944 | GER, HUN | HUN alleata di GER, SOV vicina al confine | GER occupa le province ungheresi (→ sì) |
| Sbarco in Normandia (6/6/1944) | 1944–1945 | Stati Uniti, GBR, Commonwealth → GER | la Francia del nord è in mano a un nemico degli Alleati | grande sbarco in Normandia (forza fuori mappa) |
| Insurrezione di Varsavia (1/8/1944) | 1944 | POL in esilio | Varsavia occupata, SOV a meno di 50 km | rivolta nella provincia: armata polacca che combatte da sola (→ sì); SOV sceglie se aiutarla (→ no) |
| Sbarco in Provenza (15/8/1944) | 1944 | Stati Uniti e Francia libera → GER | la Francia del sud è in mano tedesca | sbarco in Provenza (forza fuori mappa) |
| Liberazione di Parigi (25/8/1944) | 1944–1945 | FRA in esilio | Parigi in mano alleata | torna il governo francese: capo de Gaulle, province liberate a FRA |
| Cambi di campo (ago–set 1944) | 1944–1945 | ROU, BGR, FIN | truppe sovietiche nelle loro province | pace con SOV e guerra a GER con dottrina Comunisti (ROU 23/8, BGR 9/9) o armistizio (FIN 19/9); cambi di capo (Michele I, Georgiev) |
| Szálasi al potere (15/10/1944) | 1944–1945 | HUN, GER | HUN tenta l'armistizio con SOV in guerra | GER impone Szálasi (→ sì): HUN resta nell'Asse |
| Insurrezione del nord Italia (25/4/1945) | 1945 | ITA (del sud) | province italiane in mano tedesca, Alleati vicini | le province del nord senza armate tedesche tornano all'Italia |
| Fine del Reich (30/4/1945) | 1945 | GER | Berlino in mano nemica | capo Dönitz, resa (8/5/1945): pace con tutti, la partita storica finisce |

Regola generale, non legata a una data: una nazione che perde la capitale ma ha ancora province (o è in guerra con un alleato) forma un **governo in esilio** con il suo capo storico, se ne ha uno (Polonia, Paesi Bassi, Norvegia, Belgio, Grecia, Jugoslavia, Lussemburgo).

### Cosa serve prima, nel motore

- **Patto di non aggressione** e **garanzia** nella diplomazia (pace e tregua ci sono già).
- **Forze fuori mappa**: armate che compaiono sulla costa, aiuti in risorse; poi la marina per i convogli.
- **Cambio di dottrina** di una nazione come effetto di un evento (oggi la dottrina è fissa per nazione).
- **Gruppi di province** per gli eventi nella configurazione della mappa.
- **Stato degli eventi** nella partita: accaduti, in attesa di risposta (con scadenza), decaduti.
- **Avanzare fino a uno stop**: una variante di `advance` che si ferma al primo evento che chiede una scelta (o a una minaccia), da usare per il salto.
- Per gli scenari: un file di scenario per data (guerre e accordi in corso, eventi già accaduti), ottenuto applicando gli eventi storici alla mappa del 1933.

---

## Fonti (guide pubbliche della community)

- Combattimento: https://www.playsupremacy.com/en/forums/call-of-war-1942/call-of-war-1942-community-guides-videos/detailed-combat-mechanics-2021-6269bc80
- Province ed edifici: https://www.playsupremacy.com/en/forums/call-of-war-1942/call-of-war-1942-community-guides-videos/7-provinces-and-buildings-946921a0
- Morale e rivolte: https://www.playsupremacy.com/en/forums/call-of-war-1942/call-of-war-1942-questions-and-answers/complete-guide-to-rebellions-and-province-morale-7730c62d
- Economia: https://www.playsupremacy.com/en/forums/call-of-war-1942/call-of-war-1942-community-guides-videos/detailed-economy-military-management-guide-585f1dac
- Risorse: https://www.playsupremacy.com/en/forums/call-of-war-1942/call-of-war-1942-general-discussion/guide-to-collecting-and-managing-resources-e0c9dc0e
- Note di versione 1.5: https://www.playsupremacy.com/en/forums/call-of-war-1942/call-of-war-1942-news/call-of-war-1-5-mechanics-new-balancing-f503c68b
- Province urbane/rurali 1.5: https://www.playsupremacy.com/en/forums/call-of-war-1942/call-of-war-1942-news/call-of-war-1-5-urban-provinces-new-buildings-3ffe0299

## Da decidere

- Includere unità speciali/atomiche?
- Mercato tra giocatori nella prima versione?
- Valori numerici di ogni unità (prossimo passo: `/shared/data/units.ts`).
- **Ostacoli naturali** (idea del 25/10/2026, da riprendere dopo il combattimento): oggi la marcia conosce strade, ferrovie e grandi fiumi, ma non i rilievi. Milano–Rimini è pianura, Milano–Berna attraversa le Alpi: fatto (25/10/2026) il terreno per provincia con effetti su velocità e forza (vedi §9, "Terreno"); restano da decidere i valichi come passaggi obbligati.
