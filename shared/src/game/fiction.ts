import { FICTION } from "../data/fiction.js";
import { RESOURCE_IDS, type EconomyConfig } from "../data/economy.js";
import type { MainResourceId, MapData, NationId, Province } from "../map/types.js";
import { nationProductionPerDay } from "./economy.js";
import type { GameState, ProvinceState, ResourceAmounts } from "./state.js";

// Partita "fiction" (5/12/2026, docs/game-design.md §13): puro gioco, le nazioni giocabili partono alla pari. Si
// "trucca" la realtà: ogni nazione giocabile ha in tutto la stessa produzione di ogni risorsa (la media delle giocabili),
// divisa tra le sue province:
//  - le 5 città si prendono le quattro risorse principali più la vocazione della nazione (la risorsa in cui nella realtà
//    è più forte rispetto alla media: URSS petrolio, Germania metallo...), che così rende `FICTION.vocationBonus` in più;
//  - le campagne le ricevono a rotazione (cibo, beni, metallo, petrolio, nessuna);
//  - denaro e manodopera su tutte le province;
//  - una città pesa `FICTION.cityWeight` volte una campagna.
// Le scorte iniziali sono uguali per tutte (la media). Le nazioni non giocabili restano come nella storia.
// La produzione truccata sta nello stato della provincia (`ProvinceState.fiction`): segue la provincia quando cambia
// padrone (chi conquista una provincia sovietica, una tra tante, guadagna meno che con una svedese).

const MAIN: MainResourceId[] = ["food", "goods", "metal", "oil"];

/** Risorsa principale della provincia in questa partita (nella fiction può essere diversa da quella della mappa). */
export function provinceResource(province: Province, ps: ProvinceState | undefined): MainResourceId | null {
  return ps?.fiction ? ps.fiction.resource : province.resource;
}

/** La provincia ha pozzi di petrolio (che si possono sabotare). */
export function hasOilWells(province: Province, ps: ProvinceState | undefined): boolean {
  return ps?.fiction ? ps.fiction.resource === "oil" : (province.oilMtPerYear ?? 0) > 0;
}

/** Vocazione della nazione: la risorsa principale in cui produce di più rispetto alla media `average`. */
export function vocationOf(real: ResourceAmounts, average: ResourceAmounts): MainResourceId {
  let best: MainResourceId = "goods";
  let ratio = -1;
  for (const r of MAIN) {
    const k = average[r] > 0 ? real[r] / average[r] : 0;
    if (k > ratio) [best, ratio] = [r, k];
  }
  return best;
}

/** Trasforma una partita appena creata in una partita fiction (modifica `state`). */
export function applyFiction(state: GameState, map: MapData, economy: EconomyConfig): void {
  const playable = (state.victory?.playable ?? []).filter((n) => map.nations.some((x) => x.id === n));
  if (playable.length === 0) return;
  state.mode = "fiction";

  // La media vera delle giocabili, risorsa per risorsa.
  const real = new Map<NationId, ResourceAmounts>(playable.map((n) => [n, nationProductionPerDay(map, state, n, economy)]));
  const average = Object.fromEntries(RESOURCE_IDS.map((r) => [r, [...real.values()].reduce((s, a) => s + a[r], 0) / playable.length])) as ResourceAmounts;

  for (const nation of playable) {
    const mine = map.provinces.filter((p) => p.nation === nation);
    const cities = mine.filter((p) => p.type === "urban").sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.population - a.population || (a.id < b.id ? -1 : 1));
    const rural = mine.filter((p) => p.type !== "urban").sort((a, b) => (a.id < b.id ? -1 : 1));
    const vocation = vocationOf(real.get(nation)!, average);
    // Città: prima la vocazione (la capitale), poi le quattro risorse; oltre la quinta di nuovo a rotazione.
    const cityPlan: MainResourceId[] = [vocation, ...MAIN];
    const resourceOf = new Map<Province, MainResourceId | null>();
    cities.forEach((p, i) => resourceOf.set(p, cityPlan[i % cityPlan.length]!));
    const ruralPlan: (MainResourceId | null)[] = [...MAIN, null];
    rural.forEach((p, i) => resourceOf.set(p, ruralPlan[i % ruralPlan.length]!));

    const weight = (p: Province) => (p.type === "urban" ? FICTION.cityWeight : 1);
    const base = new Map<Province, Partial<ResourceAmounts>>(mine.map((p) => [p, {}]));
    for (const r of MAIN) {
      const providers = mine.filter((p) => resourceOf.get(p) === r);
      const total = average[r] * (r === vocation ? 1 + FICTION.vocationBonus : 1);
      const w = providers.reduce((s, p) => s + weight(p), 0);
      for (const p of providers) base.get(p)![r] = w > 0 ? (total * weight(p)) / w : 0;
    }
    const all = mine.reduce((s, p) => s + weight(p), 0);
    for (const r of ["money", "manpower"] as const) for (const p of mine) base.get(p)![r] = (average[r] * weight(p)) / all;

    for (const p of mine) {
      const ps = state.provinces[p.id];
      if (ps) state.provinces[p.id] = { ...ps, fiction: { resource: resourceOf.get(p) ?? null, base: base.get(p)! } };
    }
  }

  // Scorte iniziali uguali: la media delle giocabili.
  const stocks = playable.map((n) => state.nations[n]!.stock);
  const equal = Object.fromEntries(RESOURCE_IDS.map((r) => [r, stocks.reduce((s, x) => s + x[r], 0) / stocks.length])) as ResourceAmounts;
  for (const n of playable) state.nations[n] = { ...state.nations[n]!, stock: { ...equal } };
}
