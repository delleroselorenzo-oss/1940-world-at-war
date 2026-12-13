// Controllo degli approdi di tutte le mappe: il puntino dove ci si imbarca e si sbarca sta sulla costa disegnata, la strada
// che ci arriva non passa sull'acqua, il motore usa lo stesso punto. Da rilanciare dopo aver rigenerato una mappa (lo stesso
// controllo è in `npm test`, `landings.test.ts`).
//   npm run check:landings -w data
import { LANDING_TOLERANCE_KM } from "./lib/landings.js";
import { landingsOfMap, mapsWithRoads } from "./lib/mapFiles.js";

for (const id of mapsWithRoads()) {
  const list = landingsOfMap(id);
  const worst = (name: string, of: (c: (typeof list)[number]) => number, limit: number) => {
    const out = list.filter((c) => of(c) > limit).sort((a, b) => of(b) - of(a));
    const top = out.slice(0, 8).map((c) => `${c.province} ${of(c).toFixed(1)} km`).join(", ");
    console.log(`  ${name}: ${out.length}${top ? ` (${top})` : ""}`);
  };
  console.log(`${id}: ${list.length} approdi`);
  worst("puntini fuori dalla costa", (c) => c.offCoastKm, LANDING_TOLERANCE_KM);
  worst("strade di approdi sull'acqua", (c) => c.wetKm, 0.5);
  worst("imbarco lontano dal puntino", (c) => c.engineKm, LANDING_TOLERANCE_KM);
  worst("navi a più di 25 km dal puntino", (c) => c.shipsKm, 25);
  const lost = list.filter((c) => !c.inProvince).map((c) => c.province);
  console.log(`  puntini in una cella di un'altra provincia: ${lost.length}${lost.length ? ` (${lost.join(", ")})` : ""}`);
}
