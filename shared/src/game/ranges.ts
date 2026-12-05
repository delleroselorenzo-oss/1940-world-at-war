import { SHIP_TYPES } from "../data/naval.js";
import type { LngLat, NationId, ProvinceId } from "../map/types.js";
import { flatKm } from "../nav/grid.js";
import { provinceCentres } from "./bombard.js";
import { armyRangeKm } from "./combat.js";
import { atWar } from "./diplomacy.js";
import { armyPosition } from "./movement.js";
import { firesAtShore, fleetReachKm } from "./navalCombat.js";
import { fleetPosition } from "./navy.js";
import type { World } from "./orders.js";
import type { Army, Fleet, GameState } from "./state.js";

// Gittate leggibili (5/12/2026): per l'interfaccia, chi è a tiro di chi con le stesse regole del combattimento.
//  - Armata con artiglieria: armate nemiche, navi nemiche e edifici delle province nemiche entro la gittata (da ferma).
//  - Flotta: navi nemiche entro la gittata delle sue navi, armate nemiche e edifici entro la gittata dei cannoni che
//    sparano sulla costa.
// Contano solo le nazioni in guerra con chi spara.

/** Fin dove arriva chi spara, per tipo di bersaglio (0 = non lo colpisce). */
export interface FireReach {
  armies: number;
  fleets: number;
  buildings: number;
}

export function armyFireReach(army: Army): FireReach {
  const km = armyRangeKm(army);
  return { armies: km, fleets: km, buildings: km };
}

export function fleetFireReach(fleet: Fleet): FireReach {
  const shore = Math.max(0, ...fleet.ships.filter((s) => firesAtShore(s.type)).map((s) => SHIP_TYPES[s.type].rangeKm));
  return { armies: shore, fleets: fleet.ships.length > 0 ? fleetReachKm(fleet) : 0, buildings: shore };
}

/** La gittata più lunga (il cerchio da disegnare). */
export function reachKm(reach: FireReach): number {
  return Math.max(reach.armies, reach.fleets, reach.buildings);
}

export interface TargetsInReach {
  armies: string[];
  fleets: string[];
  /** Province nemiche con edifici da bombardare, con il punto dove si mira (il centro). */
  provinces: { id: ProvinceId; at: LngLat }[];
}

/**
 * Bersagli di `owner` a tiro da `at` con la gittata `reach`, al minuto `t`. `visible` limita armate e flotte a quelle che
 * il giocatore vede (nebbia, sottomarini in immersione).
 */
export function targetsInReach(
  state: GameState,
  world: World,
  owner: NationId,
  at: LngLat,
  reach: FireReach,
  t: number,
  visible?: { armies: ReadonlySet<string>; fleets: ReadonlySet<string> },
): TargetsInReach {
  const out: TargetsInReach = { armies: [], fleets: [], provinces: [] };
  if (reach.armies > 0)
    for (const a of Object.values(state.armies))
      if (a.units.length > 0 && atWar(state, owner, a.owner) && (!visible || visible.armies.has(a.id)) && flatKm(at, armyPosition(a, t)) <= reach.armies)
        out.armies.push(a.id);
  if (reach.fleets > 0)
    for (const f of Object.values(state.fleets))
      if (atWar(state, owner, f.owner) && (!visible || visible.fleets.has(f.id)) && flatKm(at, fleetPosition(f, t)) <= reach.fleets) out.fleets.push(f.id);
  if (reach.buildings > 0)
    for (const [id, centre] of provinceCentres(world)) {
      const o = state.provinces[id]?.owner;
      if (o && state.buildings[id] && atWar(state, owner, o) && flatKm(at, centre) <= reach.buildings) out.provinces.push({ id, at: centre });
    }
  return out;
}

/** Armate e flotte di `owner` che arrivano a colpire un'armata (o una flotta) nemica in `at`, al minuto `t`. */
export function shootersOf(state: GameState, owner: NationId, at: LngLat, target: "army" | "fleet", t: number): { armies: Army[]; fleets: Fleet[] } {
  const key = target === "army" ? "armies" : "fleets";
  return {
    armies: Object.values(state.armies).filter((a) => a.owner === owner && flatKm(armyPosition(a, t), at) <= armyFireReach(a)[key] && armyFireReach(a)[key] > 0),
    fleets: Object.values(state.fleets).filter((f) => f.owner === owner && !f.convoy && !f.transport && fleetFireReach(f)[key] > 0 && flatKm(fleetPosition(f, t), at) <= fleetFireReach(f)[key]),
  };
}
