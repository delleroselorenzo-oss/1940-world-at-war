# 1940 World at War

*[English](README.md) · Italiano*

**Demo giocabile:** <https://delleroselorenzo-oss.github.io/1940-world-at-war/> (in solitaria, nel browser; c'è solo la mappa dell'Europa, quindi le partite Fiction)

![Una partita Storica sulla mappa del mondo, inquadrata sull'Europa del 1° giugno 1939](docs/screenshots/europe-1939.jpg)

| | |
|---|---|
| ![Pedine dipinte di armate, aerei e flotte intorno alla Manica](docs/screenshots/tokens-1939.jpg) | ![Il pannello della provincia di Londra](docs/screenshots/province-1939.jpg) |
| Armate, squadriglie e flotte sono miniature dipinte sul terreno, con un cartellino che mostra truppe, salute e bandiera. | Ogni provincia ha popolazione, risorse, edifici e morale propri. |

![Il pannello Produzione con i mezzi corazzati e i loro costi](docs/screenshots/production-1939.jpg)

*Il pannello Produzione: si sceglie l'unità, con costo e tempo di addestramento, poi dove arruolarla.*

Gioco di strategia in tempo reale sulla Seconda guerra mondiale, nel browser. Ogni giocatore guida una nazione: economia, edifici, eserciti, aviazione e marina, diplomazia, commercio e nebbia di guerra. Le partite sono persistenti: durano giorni o settimane e si entra qualche volta al giorno.

Ci sono due tipi di partita:

- **Storica**: tutto il mondo al 1° giugno 1939, colonie comprese, con i confini, gli eserciti, le flotte, le aviazioni, le riserve di petrolio e i capi di quel giorno. Si giocano le otto grandi potenze (Regno Unito, Francia, Germania, Italia, Unione Sovietica, Stati Uniti, Giappone, Cina); le altre nazioni le guidano i bot.
- **Fiction**: l'Europa con i confini del 1933, dove le nazioni giocabili partono alla pari per produzione, scorte ed esercito di terra, e i bot non hanno caratteri storici.

![La schermata Nuova partita: Storica o Fiction, poi la nazione](docs/screenshots/new-game-1939.jpg)

È un progetto amatoriale, nato per giocare con un piccolo gruppo di amici. **Niente acquisti nel gioco e niente modi di andare avanti pagando**: vince chi gioca meglio.

> Il nome è provvisorio. Codice, grafica e testi sono originali.

## Stato

Si gioca in locale, una partita alla volta nel browser (salvata in `localStorage`), contro bot che si occupano di diplomazia, difesa, economia e attacco. Ci sono:

- mappa del mondo del giugno 1939 (circa 1.500 province e 350 città, che si srotola in longitudine) e mappa dell'Europa del 1933 (circa 360 province); ogni città è una piccola provincia a sé che vale punti vittoria; terreno, fiumi, strade, ferrovie e mare;
- produzione di risorse, edifici con livelli, arruolamento;
- armate con movimento a tempi reali, treno, combattimento automatico senza dadi, conquista, morale e rivolte;
- genio (ponti, fortificazioni, aeroporti, porti) e sanità;
- aviazione (trasferimenti, attacchi, contraerea) e marina (flotte, sottomarini, trasporti e sbarchi, blocchi navali, convogli mercantili);
- diplomazia (guerra, pace, tregua, accordi, embargo, chat), mercato estero e borsa degli scambi tra nazioni;
- nebbia di guerra e modalità della mappa (politica, rilievo, morale, diplomazia);
- capi di stato dal 1933 al 1945, quattro dottrine (Alleati, Nipponici, Nazisti, Comunisti) che decidono l'aspetto delle unità.

In corso, in pull request aperte e non ancora unite:

- **Server multiplayer** ([#1](https://github.com/delleroselorenzo-oss/1940-world-at-war/pull/1)): partita condivisa su un server Node, giocatori collegati via WebSocket, ordini validati dal server. Account e salvataggi su Supabase verranno dopo.
- **Bot più capaci** ([#2](https://github.com/delleroselorenzo-oss/1940-world-at-war/pull/2)): industria misurata, campagne, forze armate miste, marina e aviazione.
- **Ricerca** ([#3](https://github.com/delleroselorenzo-oss/1940-world-at-war/pull/3)): livelli dal 2 al 5 per ogni unità e pannello Ricerca.

Poi: generali, eventi storici per la partita storica e salto nel tempo in solitaria. La tabella di marcia è in [CLAUDE.md](CLAUDE.md), le regole del gioco in [docs/game-design.md](docs/game-design.md), la mappa del codice in [docs/architettura.md](docs/architettura.md) e le cose aperte in [docs/da-fare.md](docs/da-fare.md).

## Avvio

Serve Node.js 24.

```bash
npm install
npm run dev
```

Poi si apre <http://localhost:5173>. In alternativa `./start.command` (o `npm start`, anche con un doppio clic dal Finder) controlla Node, installa quello che manca, genera la mappa dell'Europa se serve e apre il gioco; `--check` esegue anche test e tipi, `--map` rigenera la mappa.

La mappa del mondo della partita storica si genera e non sta in git: `npm run build:world -w data` (i dati che servono sono in [docs/architettura.md](docs/architettura.md)). Il terreno dipinto e le città disegnate sono facoltativi (`build:terrain` e `build:cities`).

Altri comandi:

- `npm test`: circa 360 test del motore di gioco e della mappa (Vitest)
- `npm run typecheck`: controllo dei tipi TypeScript
- `npm run map:build`: rigenera la mappa dell'Europa da dati geografici pubblici (vedi [data/maps/europe-1933/README.md](data/maps/europe-1933/README.md))

## Struttura

Monorepo TypeScript con npm workspaces:

```
client/   interfaccia (React) e mappa (PixiJS)
shared/   motore di gioco: regole, dati di bilanciamento, rete di movimento (funzioni pure, con test)
data/     mappa e script che la generano
server/   server multiplayer (in corso)
docs/     game design, guide e crediti
```

Il motore è deterministico: prende lo stato e il tempo trascorso e restituisce il nuovo stato. Il server multiplayer sarà l'unica fonte di verità e il client manderà solo ordini, validati da `shared/src/game/orders.ts`.

## Licenze

- **Codice**: [GNU AGPL 3.0](LICENSE). Si può usare, modificare e ridistribuire; chi mette online una versione modificata deve pubblicarne il codice.
- **Mappa** (`data/maps/`): i confini del 1933 vengono da CShapes 2.0, con licenza CC BY-NC-SA 4.0. La mappa derivata segue la stessa licenza: **solo uso non commerciale**, citando la fonte. Le altre fonti sono elencate nel [README della mappa](data/maps/europe-1933/README.md).
- **Foto delle unità** (`client/src/assets/units/`) e **ritratti dei capi di stato** (`client/src/assets/leaders/`): da Wikimedia Commons, di pubblico dominio o con licenze Creative Commons. Fonte e licenza di ogni immagine sono in [docs/crediti/](docs/crediti/). Le immagini con licenza CC BY-SA restano CC BY-SA anche ritagliate.
- **Pedine dipinte** (`client/src/assets/tokens/`): generate per il gioco (guida e prompt in [docs/pedine.md](docs/pedine.md)).
- **Icone delle risorse** (`client/src/assets/resources/`): disegni originali, con la stessa licenza del codice.

Le immagini storiche sono mostrate come sono, senza ritocchi né censure: è un gioco storico.
