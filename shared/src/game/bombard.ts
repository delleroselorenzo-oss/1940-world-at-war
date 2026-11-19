import { BUILDINGS } from "../data/buildings.js";
import type { LngLat, MapData, NationId, ProvinceId } from "../map/types.js";
import { flatKm, provinceIdAt } from "../nav/grid.js";
import { networkNode } from "../nav/network.js";
import type { NavData } from "../nav/types.js";
import { damageBuildings } from "./buildings.js";
import { moraleDamage } from "./combat.js";
import { atWar } from "./diplomacy.js";
import type { GameState } from "./state.js";

// Danni agli edifici (deciso il 19/11/2026, dal wiki del riferimento): chi attacca vicino al centro di una provincia nemica
// (combattimento, artiglieria, aerei, navi dalla costa) ne colpisce anche gli edifici con i suoi valori "contro edifici";
// artiglieria e navi bombardano gli edifici anche di una provincia vuota, se non hanno armate da colpire. La regola di
// chi prende il danno e degli effetti sta in `buildings.ts` (`damageBuildings`).

type World = { map: MapData; nav?: NavData };

const centres = new WeakMap<MapData, Map<ProvinceId, LngLat>>();

/** Centro di ogni provincia: il nodo della rete se c'è, altrimenti il centro della mappa. */
export function provinceCentres(world: World): Map<ProvinceId, LngLat> {
  let out = centres.get(world.map);
  if (!out) {
    out = new Map();
    for (const p of world.map.provinces) {
      const index = world.nav ? world.nav.provinceIds.indexOf(p.id) + 1 : 0;
      out.set(p.id, (world.nav && index > 0 ? networkNode(world.nav, index) : null) ?? p.center);
    }
    centres.set(world.map, out);
  }
  return out;
}

/** Danno agli edifici per un colpo: somma dei valori con il limite di gruppo, per l'efficienza di chi spara. */
export function buildingDamage(values: number[], efficiency: number): number {
  return moraleDamage(values, efficiency);
}

/** Provincia nemica di `by` il cui centro è vicino al punto colpito, se ha edifici. */
function provinceHitAt(s: GameState, world: World, by: NationId, at: LngLat): ProvinceId | null {
  const id = world.nav ? provinceIdAt(world.nav, at) : nearestProvince(world, at);
  if (!id || !s.buildings[id]) return null;
  const owner = s.provinces[id]?.owner;
  if (!owner || owner === by || !atWar(s, by, owner)) return null;
  const centre = provinceCentres(world).get(id);
  return centre && flatKm(centre, at) <= BUILDINGS.damageNearKm ? id : null;
}

function nearestProvince(world: World, at: LngLat): ProvinceId | null {
  let best: ProvinceId | null = null;
  let bestKm = Infinity;
  for (const [id, c] of provinceCentres(world)) {
    const d = flatKm(c, at);
    if (d < bestKm) [best, bestKm] = [id, d];
  }
  return best;
}

/** Un colpo di `by` sul punto `at` (dove sta il bersaglio): danneggia gli edifici se è vicino al centro di una provincia nemica. */
export function hitBuildingsAt(s: GameState, world: World, by: NationId, at: LngLat, amount: number): boolean {
  if (amount <= 0) return false;
  const id = provinceHitAt(s, world, by, at);
  return id ? damageBuildings(s, id, amount) : false;
}

/** La provincia nemica con edifici più vicina, col centro entro `rangeKm` da `from` (per bombardarla anche se è vuota). */
export function buildingTargetInRange(s: GameState, world: World, by: NationId, from: LngLat, rangeKm: number): { id: ProvinceId; at: LngLat } | null {
  let best: { id: ProvinceId; at: LngLat } | null = null;
  let bestKm = Infinity;
  for (const [id, centre] of provinceCentres(world)) {
    if (!s.buildings[id]) continue;
    const owner = s.provinces[id]?.owner;
    if (!owner || owner === by || !atWar(s, by, owner)) continue;
    const d = flatKm(from, centre);
    if (d <= rangeKm && d < bestKm) [best, bestKm] = [{ id, at: centre }, d];
  }
  return best;
}
