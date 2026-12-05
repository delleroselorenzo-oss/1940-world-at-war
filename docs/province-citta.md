# Province-città

*Fatto il 18/11/2026: valori in `cityProvinces` di `data/maps/europe-1933/config.json`, ritaglio in
`data/scripts/build-europe-1933.ts` (`carveCities`). Con Bristol (Regno Unito) e Lubiana (Jugoslavia), aggiunte in
`urban.extra`, le nazioni grandi hanno tutte 5 città; le province sono 447.*

*18/11/2026. Ogni città con lo stemma diventa una provincia piccola a sé (forma irregolare di circa 15-25 km, più grande
per le metropoli), come nel gioco di riferimento. La campagna che resta intorno diventa un'altra provincia con il nome
della regione storica e il nodo centrale sul centro abitato vero più grande (fuori dalla città). Popolazione e
produzione si dividono in proporzione. Danzica (1.983 km²) e Lussemburgo (2.480 km²) restano solo città.*

Una provincia si conquista passando dal suo nodo centrale (anche se ci sono nemici altrove nella provincia).

Il centro abitato è il più grande trovato nella campagna, oltre 30 km dalla città (dati Natural Earth). Dove non c'era
nessun centro nei dati l'ho scelto io. **?** = scelta di cui non sono sicuro.

| Città | Campagna (regione storica) | Nodo della campagna |
|---|---|---|
| Tirana | Elbasan | Elbasan |
| Linz | Alta Austria | Salisburgo **?** (è in un altro Land; in alternativa Wels) |
| Vienna | Bassa Austria | Wiener Neustadt |
| Bruxelles | Fiandre e Brabante | Anversa |
| Plovdiv | Tracia bulgara | Stara Zagora |
| Sofia | Šopluk | Samokov (Pernik restava fuori) |
| Berna | Mittelland | Lucerna |
| Ostrava | Moravia | Olomouc |
| Praga | Boemia | Ústí nad Labem |
| Copenaghen | Selandia | Roskilde |
| Barcellona | Catalogna | Manresa **?** |
| Bilbao | Paesi Baschi | San Sebastián |
| Madrid | Castiglia | Ávila (Toledo restava fuori: la provincia va verso nord-ovest) |
| Saragozza | Aragona | Calatayud (Huesca restava fuori) |
| Siviglia | Andalusia occidentale | Écija **?** |
| Tallinn | Estonia occidentale | Pärnu |
| Helsinki | Uusimaa | Lahti |
| Oulu | Ostrobotnia settentrionale | Raahe (Kajaani restava fuori) |
| Tampere | Häme settentrionale | Valkeakoski **?** |
| Turku | Finlandia Propria | Pori |
| Vyborg | Carelia meridionale | Lappeenranta |
| Lilla | Artois | Calais |
| Lione | Lionese | Saint-Étienne |
| Marsiglia | Provenza | Tolone |
| Parigi | Île-de-France | Melun |
| Rouen | Alta Normandia | Le Havre |
| Birmingham | Midlands occidentali | Stoke-on-Trent |
| Glasgow | Lowlands occidentali | Greenock |
| Londra | Home Counties | Brighton |
| Manchester | Lancashire | Liverpool |
| Amburgo | Schleswig-Holstein | Kiel |
| Berlino | Brandeburgo | Cottbus |
| Essen | Renania settentrionale | Colonia |
| Francoforte | Assia | Kassel |
| Stoccarda | Württemberg e Baden | Mannheim |
| Atene | Grecia centrale | Calcide |
| Salonicco | Macedonia greca | Serres |
| Budapest | Pest | Szolnok |
| Miskolc | Ungheria nordorientale | Debrecen |
| Dublino | Leinster | Drogheda |
| Firenze | Toscana | Pisa |
| Milano | Lombardia | Como |
| Napoli | Campania | Salerno |
| Roma | Lazio | Civitavecchia |
| Torino | Piemonte | Novara |
| Kaunas | Lituania centrale | Marijampolė (Panevėžys restava fuori) |
| Riga | Zemgale | Jelgava |
| Amsterdam | Olanda | Rotterdam |
| Bergen | Hordaland | Voss |
| Drammen | Telemark | Skien |
| Oslo | Østlandet | Moss |
| Stavanger | Sørlandet | Kristiansand |
| Trondheim | Møre e Trøndelag | Støren (19/11: spostato da Ålesund, sulla costa a fiordi, perché le strade non passassero sul mare) |
| Katowice | Piccola Polonia | Kielce |
| Leopoli | Galizia orientale | Drohobyč |
| Łódź | Polonia centrale | Piotrków **?** |
| Poznań | Grande Polonia | Gniezno **?** |
| Varsavia | Masovia | Radom **?** |
| Braga | Entre-Douro-e-Minho | Porto |
| Lisbona | Ribatejo | Santarém |
| Bucarest | Muntenia | Ploiești |
| Chișinău | Bessarabia | Tighina **?** |
| Cluj-Napoca | Transilvania | Târgu Mureș |
| Iași | Moldavia | Galați |
| Timișoara | Banato | Reșița (Arad restava fuori) |
| Odessa | Mykolaïv | Mykolaïv (dal 5/12/2026 al posto di Baku, il Caspio non è più un mare) |
| Gor'kij | Regione di Gor'kij | Dzeržinsk |
| Kiev | Ucraina di destra | Žytomyr |
| Leningrado | Ingria | Gatčina |
| Mosca | Moscovia | Podol'sk |
| Göteborg | Västergötland | Borås |
| Jönköping | Småland e Halland | Halmstad |
| Malmö | Scania | Helsingborg |
| Stoccolma | Svezia centrale | Norrköping |
| Uppsala | Uppland | Västerås |
| Ankara | Anatolia centrale | Zonguldak |
| Diyarbakır | Anatolia sudorientale | Urfa |
| Istanbul | Marmara | Bursa |
| Tarso | Cilicia | Adana |
| Trebisonda | Ponto | Erzincan |
| Belgrado | Šumadija | Kragujevac |
| Sarajevo | Bosnia orientale e Montenegro | Podgorica **?** |
| Skopje | Macedonia del Vardar | Bitola |
| Zagabria | Croazia settentrionale | Maribor **?** |
| Danzica | (resta solo città) | — |
| Lussemburgo | (resta solo città) | — |
