# Cose da fare

*Lista nata il 18/11/2026 confrontando il gioco con quello di riferimento. Prima finiamo l'aspetto grafico della mappa, poi
si prendono le altre una alla volta. Quando una è fatta si toglie da qui (e si scrive nel game design o nel CLAUDE.md).*

## 0. Mondo: cose aperte

- [ ] Da decidere: pedine delle navi per Germania e Italia (mancano: la flotta resta un gettone anche da vicino).
- [ ] Ferrovie, grandi fiumi e ponti, zone di mare con nome, porte dei convogli, edifici dello scenario (Maginot…), liste di
  città a mano per URSS, USA, Giappone e Cina, eventi storici.

## 1. Aspetto della mappa (adesso)

- [ ] **Colori.** Decidere se la mappa di partenza colora per nazione o per rapporto con te (tu chiaro, nemici rossi, gli
  altri verdi, come nell'originale; da noi è la modalità Diplomazia).
- [x] **Isole perse** (5/12): Lofoten e Vesterålen, Åland, Bornholm, Isola di Man, Wight, Dodecaneso non stanno in nessuna
  provincia e restano mare: deciso di lasciarle così.
- [ ] **Strade:** controllare a occhio le linee dritte su tutta la mappa (gomiti strani, linee che si incrociano, approdi in
  posti scomodi) e correggerle a mano dove serve.

## 2. Mare

- [ ] **Rete del mare da controllare a occhio** (come le strade): rotte strane da togliere o aggiungere a mano in
  `sea.config.json` (`network.remove`/`add`); i traghetti a terra restano quelli della rete delle strade.
- [ ] **Bot da rifinire giocando:** fatti il 14/12 industria più misurata, campagne, produzione militare mista (strato 5),
  navi e aerei in guerra (strato 6). Restano: sbarchi e treno di proposito; con forze pari le guerre si spengono in
  tregua; nessuna "ambizione": i bot aggressivi dichiarano guerra solo se l'opinione è già scesa; quote e composizioni
  di `BOT_FORCES` da tarare giocando (anche sulla mappa del mondo).
- [ ] **Traghetti:** una flotta nemica che arriva mentre un'armata attraversa oggi non la ferma (si controlla solo all'ordine).
- [x] **Manica senza traghetto** (per la Gran Bretagna serve uno sbarco) e **isole lontane** (Baleari, Creta, Egeo, Ionie,
  Gotland, Orcadi, Shetland, Ebridi) raggiungibili solo con i trasporti: confermato il 5/12.

## 3. Strade e marcia

- [ ] **Sterrati:** dal 30/11 (ferrovie fino al grado 8 di Natural Earth, che contano anche come strade) sono scesi da 301
  a 176 collegamenti per lo più fuori strada (erano un quarto: Spagna, Francia del sud, Finlandia, Unione Sovietica). Tenerli più lenti o aggiungere a mano le strade principali che mancano.
- [ ] **Valichi** alpini e dei Pirenei come passaggi obbligati.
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
- [x] Ricerca (14/12/2026; poi: Promuovi per aggiornare le unità già in campo, prerequisiti tra le linee, unità da sbloccare).
- [ ] Partite storiche con eventi e scenari.

## Pannello dell'armata e combattimento (19/11, dalle foto del gioco di riferimento)

- [ ] **Aviazione, il resto:** unire le squadriglie, controllo del fuoco per gli aerei.
- [ ] **Morale dell'armata** (legato ai generali).

