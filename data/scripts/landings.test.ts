import { describe, expect, it } from "vitest";
import { LANDING_TOLERANCE_KM } from "./lib/landings.js";
import { landingsOfMap, mapsWithRoads } from "./lib/mapFiles.js";

// Il puntino dove ci si imbarca e si sbarca sta sulla costa che si vede (13/12/2026). Si misurano i file generati, come li
// carica il gioco: tutte le mappe presenti, quindi il mondo solo dove è stato generato (è fuori da git). Se fallisce:
// `npm run check:landings -w data` fa l'elenco; di solito basta rigenerare la mappa.
describe.each(mapsWithRoads())("approdi di %s", (id) => {
  const list = landingsOfMap(id);
  const names = (bad: (c: (typeof list)[number]) => boolean) => list.filter(bad).map((c) => c.province);

  it("ogni puntino è sulla costa disegnata della sua provincia", () => {
    expect(list.length).toBeGreaterThan(100);
    expect(names((c) => c.offCoastKm > LANDING_TOLERANCE_KM)).toEqual([]);
  });

  it("la strada dell'approdo resta a terra", () => {
    expect(names((c) => c.wetKm > 0.5)).toEqual([]);
  });

  it("le armate si imbarcano e sbarcano proprio lì, e lì sono nella loro provincia", () => {
    expect(names((c) => c.engineKm > LANDING_TOLERANCE_KM)).toEqual([]);
    expect(names((c) => !c.inProvince)).toEqual([]);
  });
});

it("la mappa dell'Europa, che sta in git, si controlla sempre", () => {
  expect(mapsWithRoads()).toContain("europe-1933");
});
