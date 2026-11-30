# Confronto con il gioco di riferimento

Appunti dal giro nella partita di Lorenzo (30/11/2026, partita "Dominion", Filippine), solo osservando: nessun ordine dato.
Per ogni parte: come l'hanno risolta loro, cosa abbiamo noi, cosa proporre. Le cose a pagamento (oro, accelerazioni,
"Cura l'armata" con l'oro, premium) non si copiano.

## Disposizione generale dello schermo

| Parte | Loro | Noi | Proposta |
|---|---|---|---|
| Barra in alto | Ritratto e titolo del giocatore, bandiera, 6 risorse (riserva grande, guadagno all'ora sotto), a destra Generali, Inventario, Operazioni, Comandi mappa, Oggetti salvati, Impostazioni | Capo di stato con ritratto, risorse con saldo, calendario, punti vittoria | Va bene così. Al passaggio del mouse su una risorsa loro mostrano riserva, produzione al giorno e consumo (unità, spie): noi lo abbiamo al tocco, controllare che ci siano anche le voci di consumo |
| Sotto la barra | Posizione in classifica (stella con "8°"): al passaggio dice cosa serve per vincere | `VictoryChip` | Aggiungere al passaggio la frase con l'obiettivo ("tieni X punti per N giorni" o la nostra soglia) |
| Menu | Colonna di 8 icone a sinistra con nome al passaggio: Giornale, Diplomazia, Mercato azionario, Spionaggio, Amministrazione provincia, Armate, Ricerca, Rapporti dal fronte | Barra in basso: Diplomazia, Commercio, Edifici, Produzione | Tenere la nostra barra in basso, ma aggiungere le liste che ci mancano: **Armate**, **Amministrazione province**, **Rapporti dal fronte** (vedi sotto) |
| In basso al centro | "Giorno 12 · Prossimo giorno tra 7h 44min" e velocità di gioco (×1) | Calendario in alto | Utile il conto alla rovescia al prossimo giorno (morale, rivolte, convogli succedono a mezzanotte) |
| Notizie | Giornale (pagina di giornale del giorno) e Rapporti dal fronte | `EventFeed` | Vedi "Rapporti dal fronte" |

## Comandi della mappa (pulsante "Comandi mappa")

Una finestrella con: zoom + e −, **cerca sulla mappa** (per nome), schermo intero, ricarica, e quattro menu a tendina:

- **Icone sulla mappa**: nomi delle province, risorse, nebbia di guerra, icone del terreno (interruttori).
- **Nazioni**: colori della nazione, relazioni (proprio/alleato/nemico), morale della provincia. Sono le nostre modalità della mappa, ma come interruttori.
- **Icone delle unità**: figure (sprite), cartellini, proprie armate, nemiche, alleate, neutrali.
- **Stato**: mostra solo le armate in un certo stato (in marcia, ferme, in battaglia…).

Proposta: aggiungere a `MapModeSwitch` la **ricerca per nome** e i filtri delle unità (proprie / nemiche / per stato). Sono poco costosi e molto utili con tante armate.

## Mappa

- **Icona della risorsa** di ogni provincia sul suo centro (quadratino scuro con l'icona). Noi non le mostriamo: proposta, un interruttore "Risorse".
- **Cerchi chiari** intorno alle proprie città e ai propri porti: sono i raggi di vista (nebbia). Noi la nebbia la stendiamo come velo: valutare il bordo del cerchio, che fa capire *perché* si vede.
- **Etichette delle province** in maiuscoletto spaziato su una fascia scura; le capitali con la bandiera davanti.
- **Composizione nemica sconosciuta**: il cartellino mostra "?" al posto dei numeri (noi: `knowsComposition`, controllare che il cartellino faccia lo stesso).
- **Cartellino al passaggio del mouse** su un'armata: scheda piccola con bandiera, nome dell'armata, nazione, stato ("In attesa"), luogo. Da noi manca: **proposta da fare**.
- **Armata selezionata**: anello viola intorno alla figura e cartellino giallo. Noi usiamo il contorno giallo della figura: aggiungere l'anello sotto, si vede anche da lontano.

## Armata

### Barra dei comandi (sopra il pannello)

Promuovi (frecce verdi: porta le unità al livello più alto ricercato; durante l'aggiornamento stanno ferme e possono solo difendersi), Muovi (verde), Attacca (rosso), Controllo del fuoco (solo se c'è artiglieria: "fuoco automatico per le unità a distanza"), Dividi. Il nome compare in un'etichetta sopra il pulsante, la spiegazione lunga in un riquadro sotto.
Noi abbiamo già tutto tranne **Promuovi**, che dipende dalla ricerca.

### Anteprima della marcia

Con Muovi scelto, la strada fino al cursore è **tratteggiata bianca** con la punta a freccia; nel pannello, colonna "Attività", compaiono **tempo di viaggio** (clessidra, 02:50:08) e **ora d'arrivo** (bandierina, 13:02:47). Noi scriviamo l'arrivo sulla freccia: va bene, ma conviene metterlo **anche** nel pannello (sulla mappa a volte è coperto).

### Pannello in basso

Ritratto del generale (con "+ Aggiungi generale"), banner con bandiera e nome ("10°/Divisione auto corazzate", sigla BH 10), frecce ◀ ▶ per passare all'armata precedente/successiva, pulsanti i, puntina (salva), ✕.
Sotto: stato ("Inattiva"), una casella per tipo di unità (foto, grado a gallone, numero, icona della classe), poi:

- **Protezione** 15% (bonus di difesa: in casa e fortificazioni);
- **Punti vita** 165/165 con barra;
- **Danni** "contro [classe principale]" attacco 34,7 e difesa 63,2;
- **Dimensioni armata** 10/10 (rosso se oltre: 13/10);
- **Velocità** 36;
- **Attività**: luogo, poi tempo di viaggio e arrivo.

Proposta: aggiungere a `ArmyPanel` frecce ◀ ▶ tra le proprie armate, la riga "Protezione %" e "Dimensioni x/10" in rosso oltre il limite.

### Info armata (tasto i), tre schede

1. **Danni**: per ogni classe (non corazzati, leggeri, pesanti, aerei, navi, sottomarini, edifici, morale) il potenziale in attacco e difesa, l'**efficacia** (100% se sana e entro 10 unità) e la **distribuzione dei danni ricevuti** (90% fanteria, 10% leggeri: quota per classe). Sotto, spiegazione numerata di ogni colonna.
2. **Stato**: punti vita (unità uguali raggruppate; sotto lo 0% del gruppo si perdono una alla volta), efficienza delle dimensioni (contano le 10 unità migliori per classe), **velocità: sotto il 50% della vita l'armata rallenta**.
3. **Protezione**: bonus delle fortificazioni (al centro delle province proprie o alleate con fortificazioni) e **bonus patria** (in tutte le province core, forza e difesa, qui 15%).

Il nostro `ArmyInfo` ha la forza per classe: mancano le colonne **efficacia** e **distribuzione dei danni** e la scheda **Protezione**. Facili, i numeri li abbiamo già nel motore.

### Scheda dell'unità

Foto grande con grado e stemma della dottrina, nome e livello ("Tipo 94 37 mm, Anticarro Lvl. 1"); barre per danni medi, difesa, punti vita, velocità, vista, gittata; **Ruoli** come etichette verdi (Anti-armatura pesante, Difesa, Furtività parziale…); descrizione; tabella dei danni contro ogni classe con la classe del bersaglio principale evidenziata; **abilità speciali** (furtività in foresta e città); costo (tempo di produzione, **mantenimento giornaliero**); **effetti del terreno**: per ogni terreno vita, classe (in mare l'unità diventa una nave con meno vita), velocità e forza, con **il terreno dove si trova evidenziato**, e in fondo "Territorio nemico: velocità −50%".

Proposta per `UnitSheet`: le etichette dei ruoli, l'evidenza del terreno attuale e la riga del territorio nemico.

## Provincia

Pannello in basso (stessa altezza di quello dell'armata):

- a sinistra **produzione giornaliera** con icone e bandiera;
- **Morale** con barra e freccia di andamento; il tasto i apre: andamento giornaliero (+4), **obiettivo di morale** (118), **forza della guarnigione** (89,1), influenze (vicini +6, capitale +10);
- **edifici** come caselline con livello e barra della condizione, su uno sfondo a mappa topografica; al passaggio "Industria locale Lvl. 2 · Punti vita 60 di 60";
- a destra **costruzione in corso** e **produzione in corso** con il tempo che resta (e un tasto per accelerare con l'oro: da non copiare);
- nell'intestazione: nome, punti vittoria, terreno, spie, **punto di raduno** (dove vanno le unità nuove), salva, chiudi; ◀ ▶ per passare alla provincia vicina.

Toccando il martello si apre la finestra della provincia: in alto costruzione corrente, produzione corrente e **coda (0/8)**; sotto gli edifici divisi per gruppi (Economia della provincia, Supporto unità…), per ognuno livello, costi (**in rosso quelli che non hai**), tempo, i, "Aggiungi alla coda", "Costruisci".

Ci mancano: **coda di costruzione**, **costi in rosso**, **punto di raduno**, **forza della guarnigione** (difesa propria della provincia legata al morale), **obiettivo di morale** con le influenze.

## Liste

- **Armate**: tabella ordinabile per colonna (tipo, nome, dimensioni in rosso oltre 10, vita, forza, protezione, velocità, luogo, stato), caselle per scegliere più armate, puntina. **Da fare**: con molte armate è indispensabile.
- **Amministrazione province**: una riga per città con produzione, morale, costruzione e produzione in corso, punto di raduno ed edifici con livello e condizione; scheda "Coda di costruzione". **Da fare**.
- **Rapporti dal fronte**: elenco con icona, titolo ("Edificio costruito", "Unità prodotta"), dettaglio, data e ora, e il **segnaposto per andare sul posto**; interruttori Conflitti / Diplomazia / Amministrazione. Il nostro `EventFeed` può diventare questo: aggiungere filtri e salto sulla mappa.
- **Diplomazia**: tabella con nazione, giocatore, dottrina, le loro relazioni, punteggio, IA o umano, la tua relazione (menu), posta, info; ricerca e filtri (nascondi inattivi, solo vicini). La nostra ha le stesse cose in forma di elenco: aggiungere ricerca e filtro "solo vicini".
- **Mercato**: tre colonne (cibo, metallo, petrolio) con offerte di acquisto e di vendita "quantità @ prezzo" e il tasto per accettare al volo; in fondo "Aggiungi offerta". La nostra borsa funziona allo stesso modo: valutare la disposizione a colonne.

## Ricerca

Schede per ramo (Fanteria, Artiglieria, Carri, Aerei, Navi, Segreto); griglia con una riga per linea di unità e **colonne per giorno di disponibilità** (Giorno 1, 2, 3, 4, 6…: un livello si sblocca solo da quel giorno della partita); frecce tra i livelli; a destra **due ricerche in corso** con percentuale e tempo, dettagli, sblocchi, ricerca richiesta, costo e tempo (Fanteria livello 4: 10 ore). È la prossima grande parte che ci manca.

## Tempi osservati (partita a velocità normale)

| Cosa | Tempo |
|---|---|
| Industria locale livello 3 | 20 ore |
| Stazione di reclutamento livello 1 | 6 ore |
| Ufficio di propaganda livello 1 | 3 ore |
| Pista d'atterraggio livello 1 | 2 ore |
| Fortificazioni livello 1 | 6 ore |
| Infrastruttura livello 1 | 4 ore |
| Anticarro (produzione) | 2 ore |
| Ricerca fanteria livello 4 | 10 ore |
| Morale di una città propria | +4 al giorno verso l'obiettivo |
| Marcia di un'armata a 36 km/h tra due province vicine | circa 2 h 50 min |

Da confrontare con `data/buildings.ts` e `data/units.ts` (ricordando che da noi gli spostamenti vanno ×6).

## Meccaniche viste che non abbiamo

In ordine di importanza per giocare:

1. ✅ **Rallentamento sotto il 50% della vita** e **−50% di velocità in territorio nemico** (30/11/2026).
2. ✅ **Liste Armate e Province** (tabelle ordinabili; 30/11/2026, voci Armate e Province nella barra in basso).
3. ~~**Coda di costruzione e produzione** (fino a 8) e **punto di raduno**~~: scelto di **non** avere code (30/11/2026): un'unità alla volta per edificio, un edificio alla volta per provincia; il punto di raduno si rivaluta se ne sentiamo la mancanza.
4. ✅ **Forza della guarnigione** e obiettivo di morale con le influenze di vicini e capitale (30/11/2026; da noi in più la milizia contro la guarnigione al posto della rivolta a caso).
5. **Cartellino al passaggio** su armate e province; anello della selezione; frecce ◀ ▶ nei pannelli.
6. **Ricerca** con disponibilità per giorno e Promuovi.
7. **Furtività** (anticarro e altri nascosti in foresta e città finché non sparano o li scopre un esploratore).
8. Spionaggio e generali (già nelle decisioni aperte).
